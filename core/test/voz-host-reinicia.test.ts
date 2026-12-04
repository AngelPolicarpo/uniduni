// B48 — o host morre de verdade (`kill -9`) com uma chamada em modo fila de pé, e volta pelo
// mesmo disco. É a reprodução que fechou o item, transformada em teste.
//
// Antes (medido em 2026-12-01): com nada em voo no instante da queda, os membros não recebiam
// evento de voz NENHUM — nem quando o transporte percebeu a queda, nem quando o host voltou.
// `query.voiceQueue` seguia dizendo que a Ana tinha a vez, e toda ação depois da volta era
// respondida `E_SESSION_GONE` e engolida em silêncio. A chamada ficava de pé na tela, muda.
//
// Agora:
//   1. a queda do canal encerra a sessão dos dois membros com `voice.failed{host-unavailable}`
//      — é o sinal de que o renderer precisa para mostrar "Reconectando" e voltar sozinho;
//   2. a fila de antes some junto com a sessão;
//   3. quem reconecta recebe a ocupação zero do canal (o host novo não tem chamada nenhuma);
//   4. a reentrada funciona: sessão nova, fila recomeçando vazia, e o primeiro a entrar nela
//      volta a ter a vez.
//
// O host roda num processo à parte porque só assim ele morre sem `close`: um host fechado de
// forma limpa revoga as sessões ao sair, e o defeito não aparece.
//
// Verificado por mutação: tirar de `boot.ts` o aviso da queda ao despachante (o caso volta a
// ser o medido — nenhum evento) e tirar o zero do instantâneo de ocupação derrubam este teste.

import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

import createTestnet from 'hyperdht/testnet.js';

import { tempDir } from './helpers/composition.ts';
import { COMMUNITY_ID, mundoDoKaraoke, subirNoDoKaraoke, type NoDoKaraoke } from './helpers/karaoke.ts';

const mundo = mundoDoKaraoke();
const VOZ = mundo.canalDeVoz;

/** Os eventos de voz de um nó, na ordem em que chegaram — é a evidência quando a fila diverge. */
function resumoDeVoz(m: NoDoKaraoke): string {
  return m.eventos
    .filter((e) => e.topic.startsWith('voice.'))
    .map((e) => `${e.topic} ${JSON.stringify(e.data)}`)
    .join(' | ')
    .slice(0, 6_000);
}

async function ate(cond: () => boolean, msg: string, ms = 60_000): Promise<void> {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`${msg} (esperou ${ms} ms)`);
}

describe('B48 — host morto com `kill -9` no meio de uma chamada em modo fila', { timeout: 240_000 }, () => {
  let testnet: Awaited<ReturnType<typeof createTestnet>> | null = null;
  let host: ChildProcess | null = null;
  const membros: NoDoKaraoke[] = [];

  after(async () => {
    host?.kill('SIGKILL');
    for (const m of membros) await m.fechar().catch(() => {});
    await testnet?.destroy();
  });

  it('os membros perdem a sessão com nome, a fila velha some, e a chamada volta com a fila vazia', async () => {
    testnet = await createTestnet(3);
    const bootstrap = testnet.bootstrap;
    const dirDoHost = tempDir('host-karaoke');
    const subirHost = (primeiraVez: boolean): Promise<ChildProcess> =>
      new Promise((resolve, reject) => {
        const filho = fork(fileURLToPath(new URL('./helpers/hostDoKaraoke.js', import.meta.url)), [], {
          env: {
            ...process.env,
            KARAOKE_BOOTSTRAP: JSON.stringify(bootstrap),
            KARAOKE_DIR: dirDoHost,
            KARAOKE_PRIMEIRA: primeiraVez ? '1' : '0',
          },
          stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        });
        filho.once('error', reject);
        filho.on('message', (m) => {
          if ((m as { pronto?: boolean }).pronto === true) resolve(filho);
        });
      });

    host = await subirHost(true);
    const ana = await subirNoDoKaraoke({ rotulo: 'ana-karaoke', bootstrap, identity: mundo.ana, hosted: false });
    membros.push(ana);
    const bia = await subirNoDoKaraoke({ rotulo: 'bia-karaoke', bootstrap, identity: mundo.bia, hosted: false });
    membros.push(bia);
    const online = (m: NoDoKaraoke): boolean =>
      m.runtime.hostStatus?.statusOf(COMMUNITY_ID) === 'online' && m.transport.channelCount() === 1;
    await ate(() => online(ana) && online(bia), 'os membros não ficaram online no baseline');

    // ── A chamada: Ana tem a vez, Bia espera ───────────────────────────────────────────
    const anaHex = mundo.ana.publicKey.toString('hex');
    const biaHex = mundo.bia.publicKey.toString('hex');
    const arg = { communityId: COMMUNITY_ID, channelId: VOZ };
    const sessaoVelha = ((await ana.ipc.request('voice.join', arg)) as { sessionId: string }).sessionId;
    await bia.ipc.request('voice.join', arg);
    await ana.ipc.request('voice.queueJoin', arg);
    await bia.ipc.request('voice.queueJoin', arg);
    await ate(
      () => bia.eventos.some((e) => e.topic === 'voice.queueChanged' && (e.data['turn'] as { keyHex?: string } | null)?.keyHex === anaHex),
      'a fila não chegou a dar a vez à Ana',
    );
    const filaAntes = (await bia.ipc.request('query.voiceQueue', arg)) as { turn?: { keyHex: string } | null };
    assert.equal(
      filaAntes.turn?.keyHex,
      anaHex,
      `a fila lida na Bia não tem a vez da Ana: ${JSON.stringify(filaAntes)}; voz da Bia: ${resumoDeVoz(bia)}`,
    );

    // Nada em voo: é o caso em que, antes, nenhum método falhava e nada era anunciado.
    await new Promise((r) => setTimeout(r, 1_500));
    const marca = { ana: ana.eventos.length, bia: bia.eventos.length };

    // ── O host morre de verdade ────────────────────────────────────────────────────────
    host.kill('SIGKILL');
    const depois = (m: NoDoKaraoke, de: number) => m.eventos.slice(de);
    await ate(
      () =>
        depois(ana, marca.ana).some((e) => e.topic === 'voice.failed') &&
        depois(bia, marca.bia).some((e) => e.topic === 'voice.failed'),
      'a queda do host não chegou aos membros como `voice.failed`',
    );
    for (const [m, de] of [[ana, marca.ana], [bia, marca.bia]] as const) {
      const falhas = depois(m, de).filter((e) => e.topic === 'voice.failed');
      assert.deepEqual(
        falhas.map((e) => e.data),
        [{ communityId: COMMUNITY_ID, reason: 'host-unavailable' }],
        `${m.rotulo}: um aviso só, com o motivo que o renderer usa para reconectar`,
      );
    }
    // A fila de antes não sobrevive: "Ana tem a vez" era o que `query.voiceQueue` repetia.
    assert.deepEqual(await bia.ipc.request('query.voiceQueue', arg), {});

    // ── O main sobe o host de novo, pelo mesmo disco ───────────────────────────────────
    const marcaVolta = { ana: ana.eventos.length, bia: bia.eventos.length };
    host = await subirHost(false);
    await ate(() => online(ana) && online(bia), 'os membros não voltaram ao online com o host de volta');
    // §17.6 — o host novo não tem chamada nenhuma, e só o zero corrige a barra lateral.
    await ate(
      () =>
        depois(bia, marcaVolta.bia).some(
          (e) => e.topic === 'voice.occupancyChanged' && e.data['channelId'] === VOZ && e.data['count'] === 0,
        ),
      'a ocupação zero do canal não chegou a quem reconectou',
      15_000,
    );

    // ── A reentrada que o renderer faz sozinho: sessão nova, fila vazia ─────────────────
    const sessaoNova = ((await ana.ipc.request('voice.join', arg)) as { sessionId: string }).sessionId;
    assert.notEqual(sessaoNova, sessaoVelha, 'o host novo não conhece a sessão de antes');
    await bia.ipc.request('voice.join', arg);
    await bia.ipc.request('voice.queueJoin', arg);
    // `query.voiceQueue` lê o instantâneo que ESTE nó recebeu, sem ida ao host (§16.3). A espera
    // é pelo evento na Ana, que é quem se lê: esperar o da Bia e ler a Ana dependia de os dois
    // chegarem juntos, e sob carga o da Ana chegava depois — era a falha intermitente da suíte.
    const deuAVezABia = (m: NoDoKaraoke, de: number): boolean =>
      m.eventos
        .slice(de)
        .some((e) => e.topic === 'voice.queueChanged' && (e.data['turn'] as { keyHex?: string } | null)?.keyHex === biaHex);
    await ate(
      () => deuAVezABia(ana, marcaVolta.ana) && deuAVezABia(bia, marcaVolta.bia),
      'a fila recomeçada não deu a vez a quem entrou primeiro',
    );
    const filaDepois = (await ana.ipc.request('query.voiceQueue', arg)) as { items?: unknown[]; turn?: { keyHex: string } | null };
    assert.equal(
      filaDepois.turn?.keyHex,
      biaHex,
      `a fila lida na Ana não tem a vez da Bia: ${JSON.stringify(filaDepois)}; voz da Ana: ${resumoDeVoz(ana)}`,
    );
    assert.deepEqual(filaDepois.items, [], 'a Ana perdeu o lugar: a fila não sobrevive ao host');
  });
});
