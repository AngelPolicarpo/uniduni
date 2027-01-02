/**
 * §17.5 (emenda de 2026-12-22) — a recusa da captura diz o motivo, e janela não leva o som da
 * máquina. É `dist/main/captura.js`, a função que o handler do main chama, sem Electron: roda
 * com `npm run build && npm run test:captura`, sem tela nem `xvfb`. A captura de verdade é do
 * `smoke:captura`.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { atenderPedidoDeCaptura, audioDaCaptura, responderCaptura, suporteDeCaptura } = require('../dist/main/captura.js');

const TELA = { id: 'screen:0:0', name: 'Tela inteira' };
const JANELA = { id: 'window:42:0', name: 'Editor' };
const CONCEDE = { allowed: true, sourceTypes: ['screen', 'window'], audio: true };

/** Um pedido inteiro. Conta as respostas: o callback do Electron é de uso único. */
async function pedir({
  sessao = 's'.repeat(64),
  declarada = {},
  decisao = CONCEDE,
  fontes = async () => [TELA, JANELA],
  doSistema = false,
  plataforma = 'win32',
  versao = '10.0.22631',
  temPipeWire = true,
}) {
  const respostas = [];
  await new Promise((resolve) => {
    atenderPedidoDeCaptura(
      {
        sessaoDeclarada: () => sessao,
        declaracao: () => ({ kind: 'screen', sourceId: null, audio: false, mode: 'share', ...declarada }),
        perguntarAoNucleo: async () => decisao,
        getSources: fontes,
        seletorDoSistema: () => doSistema,
        plataforma: () => plataforma,
        versao: () => versao,
        temPipeWire: () => temPipeWire,
      },
      (concessao, desfecho) => {
        respostas.push({ video: concessao.video?.id ?? null, audio: concessao.audio ?? null, desfecho });
        resolve();
      },
    );
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(respostas.length, 1, 'um pedido tem uma resposta');
  return respostas[0];
}

const falha = async () => {
  throw new Error('Failed to get sources.');
};

test('a recusa chega ao Electron como null e uma concessão mantém a fonte e o áudio', () => {
  const respostas = [];
  const recebe = (x) => respostas.push(x);
  responderCaptura(recebe, {});
  responderCaptura(recebe, { video: undefined });
  responderCaptura(recebe, { video: TELA, audio: 'loopback' });
  assert.deepEqual(respostas, [null, null, { video: TELA, audio: 'loopback' }]);
});

test('a resposta do portal dispensa miniatura da tela ou janela escolhida', async () => {
  for (const kind of ['screen', 'window']) {
    const fonte = kind === 'screen' ? TELA : JANELA;
    const opcoes = [];
    const r = await pedir({
      declarada: { kind }, plataforma: 'linux', doSistema: true,
      fontes: async (o) => { opcoes.push(o); return [fonte]; },
    });
    assert.equal(r.video, fonte.id);
    assert.deepEqual(opcoes, [{ types: [kind], thumbnailSize: { width: 0, height: 0 } }]);
  }
});

for (const [nome, pedido, desfecho] of [
  ['sem sessão declarada', { sessao: null }, 'sem-sessao'],
  ['o núcleo nega', { decisao: { allowed: false, sourceTypes: [], audio: false } }, 'nucleo-negou'],
  [
    'o núcleo não autoriza o tipo',
    { declarada: { kind: 'window', sourceId: JANELA.id }, decisao: { ...CONCEDE, sourceTypes: ['screen'] } },
    'fonte-nao-autorizada',
  ],
  ['janela sem escolha', { declarada: { kind: 'window' } }, 'janela-sem-fonte'],
  ['a janela escolhida fechou', { declarada: { kind: 'window', sourceId: 'window:7:0' } }, 'fonte-sumiu'],
  ['o sistema não lista nada', { fontes: async () => [] }, 'sem-fonte'],
  ['a listagem quebra', { fontes: falha }, 'falha-no-caminho'],
  ['a caixa do portal volta vazia', { doSistema: true, plataforma: 'linux', fontes: async () => [] }, 'seletor-cancelado'],
  ['a caixa do portal é fechada', { doSistema: true, plataforma: 'linux', fontes: falha }, 'seletor-cancelado'],
]) {
  test(`recusa com motivo: ${nome}`, async () => {
    assert.deepEqual(await pedir(pedido), { video: null, audio: null, desfecho });
  });
}

test('a concessão entrega a fonte escolhida e diz que concedeu', async () => {
  assert.deepEqual(await pedir({ declarada: { audio: true } }), {
    video: TELA.id,
    audio: 'loopback',
    desfecho: 'concedida',
  });
});

test('janela com som pedido sobe muda no Windows: o loopback é o som da máquina inteira', async () => {
  const r = await pedir({ declarada: { kind: 'window', sourceId: JANELA.id, audio: true } });
  assert.deepEqual(r, { video: JANELA.id, audio: null, desfecho: 'concedida' });
});

test('o som só é oferecido para tela inteira, e o seletor fica sabendo', async () => {
  for (const plataforma of ['win32', 'linux', 'darwin']) {
    assert.equal(audioDaCaptura('window', true, plataforma), undefined);
    const s = await suporteDeCaptura(plataforma, { XDG_SESSION_TYPE: 'x11' }, undefined, '10.0.22631');
    assert.deepEqual([s.screen, s.window], [plataforma !== 'darwin', false], plataforma);
  }
});

test('o Electron só recebe loopback onde consegue excluir o próprio áudio', async () => {
  for (const [plataforma, versao, esperado] of [
    ['win32', '10.0.22000', 'loopback'],
    ['win32', '10.0.19045', undefined],
    ['win32', '10.0.20348', undefined],
    ['win32', '', undefined],
    ['linux', '6.18.1', 'pipewire'],
    ['darwin', '24.0.0', undefined],
  ]) {
    assert.equal(audioDaCaptura('screen', true, plataforma, versao), esperado);
    const suporte = await suporteDeCaptura(plataforma, {}, undefined, versao);
    assert.equal(suporte.screen, Boolean(esperado));
    assert.equal(suporte.excludesOwnAudio, Boolean(esperado));
  }
});

test('Linux separa o áudio da imagem, também em Modo Música', async () => {
  for (const mode of ['music', 'share']) {
    const declarada = { mode, audio: true };
    const r = await pedir({ declarada, plataforma: 'linux' });
    assert.equal(r.audio, 'pipewire');
    responderCaptura((v) => assert.deepEqual(v, { video: TELA }), { video: TELA, audio: r.audio });
    for (const restricao of [{ temPipeWire: false }, { decisao: { ...CONCEDE, audio: false } }]) {
      const semSom = await pedir({ declarada, plataforma: 'linux', ...restricao });
      assert.equal(semSom.audio, null);
      assert.equal(semSom.video, mode === 'music' ? null : TELA.id);
    }
  }
  const suporte = await suporteDeCaptura('linux', {}, undefined, '6.18.1', false);
  assert.equal(suporte.screen, false);
  assert.equal(suporte.excludesOwnAudio, false);
});

test('o portal não pode ampliar a permissão de janela para som do computador', async () => {
  const r = await pedir({ declarada: { kind: 'window', audio: true }, plataforma: 'linux', doSistema: true });
  assert.equal(r.audio, null);
});

test('uma versão sem isolamento mantém a imagem e recusa o Modo Música', async () => {
  for (const mode of ['music', 'share']) {
    const r = await pedir({ declarada: { mode, audio: true }, versao: '10.0.19045' });
    assert.equal(r.audio, null);
    assert.equal(r.video, mode === 'music' ? null : TELA.id);
  }
});
