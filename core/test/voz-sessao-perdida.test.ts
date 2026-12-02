// §17.4 (emenda de 2026-12-01, B48) — a sessão de voz do MEMBRO morre quando o host a perde,
// e morre com nome.
//
// O defeito medido: host morto com `kill -9` e de volta pelo mesmo disco, nada em voo no
// instante da queda. Os membros não recebiam evento de voz nenhum — nem durante a queda, nem
// depois da volta —, `query.voiceQueue` seguia devolvendo a fila de antes, e toda ação depois
// da volta era respondida `E_SESSION_GONE` e engolida em silêncio pelo núcleo. A chamada ficava
// de pé na tela, sem ninguém poder falar nem entrar na fila.
//
// Aqui o despachante do membro contra o host REAL do outro lado do fio (VoiceHostSessions e
// ShareHostSessions por §16.2, sobre um par de canais em memória). O que mudou:
//
//   - a queda do canal com o host encerra a sessão no ato, com aviso;
//   - `E_SESSION_GONE` sobre a sessão de voz que ninguém revogou é perda anunciada;
//   - `E_SESSION_GONE` que fala de OUTRA coisa (sessão de tela, alvo de `voiceMute`, fila de
//     outro canal) deixou de apagar a sessão de voz — apagava, em silêncio;
//   - sair com o host mudo não vira perda; e um aviso por perda, nunca dois.
//
// Verificado por mutação, cada uma derrubando ao menos um caso: voltar o `E_SESSION_GONE` da
// voz a ser silencioso; tratar todo `E_SESSION_GONE` como da voz (o comportamento anterior);
// anunciar perda na saída; e deixar a renovação trocar de sessão em silêncio.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { DecisionState } from '../src/l1/fold/index.ts';
import { MEDIA_TICKET_TTL_MS } from '../src/l1/fold/constants.ts';
import { ShareHostSessions } from '../src/l2/shareStar/index.ts';
import { VoiceHostSessions } from '../src/l2/voiceCoordinator/index.ts';
import { remoteMediaDispatcher } from '../src/l3/ipcRenderer/media.ts';
import { RpcClient } from '../src/l3/rpcClient/index.ts';
import { RpcServer } from '../src/l3/rpcServer/index.ts';
import { keypairFromSeed } from './helpers/world.ts';
import { rpcPair, voiceStateOf, wireHostMediaRpc } from './helpers/composition.ts';

const HOSTKEY = keypairFromSeed('host-perda');
const MEMBRO = keypairFromSeed('membro-perda');
const OUTRA = keypairFromSeed('outra-perda');
const MEMBRO_HEX = MEMBRO.publicKey.toString('hex');
const OUTRA_HEX = OUTRA.publicKey.toString('hex');
const CANAL = 'ch-voz';

function fixture() {
  return {
    community: { exists: true },
    channels: new Map([
      [CANAL, { type: 1 }],
      ['ch-voz-2', { type: 1 }],
    ]),
    members: new Map([
      [MEMBRO_HEX, { state: 'active' as const, roleIds: ['r'] }],
      [OUTRA_HEX, { state: 'active' as const, roleIds: ['r'] }],
    ]),
    // 9 = voice_speak, 10 = voice_mute_others, 11 = voice_share_screen (§9.1)
    roles: new Map([['r', { permissions: [9, 10, 11] }]]),
  };
}

function rig() {
  const clock = { now: () => 1_700_000_000_000 };
  const estado = () => voiceStateOf(fixture() as unknown as DecisionState);
  // Sem `onRevoked` ligado: a revogação do host NÃO chega ao membro — que é exatamente a
  // situação de um host que reiniciou, ou que desfez a sessão com o cabo caído.
  const voice = new VoiceHostSessions({
    hostSecretKey: HOSTKEY.secretKey,
    hostTurnSecret: Buffer.alloc(32, 7),
    clock,
    ttlMs: MEDIA_TICKET_TTL_MS,
    isVoiceChannelType: (type) => type === 1,
  });
  const share = new ShareHostSessions({
    hostSecretKey: HOSTKEY.secretKey,
    clock,
    ttlMs: MEDIA_TICKET_TTL_MS,
    captureTokenTtlMs: 60_000,
    isVoiceChannelType: (type) => type === 1,
    voiceParticipants: (channelId) => {
      const s = voice.sessionOf(channelId);
      return s === null ? null : new Set(s.participants.map((p) => p.keyHex));
    },
  });
  const [hostSide, memberSide] = rpcPair();
  wireHostMediaRpc(new RpcServer({ protocol: 'community', transport: hostSide }), {
    peerKeyHex: MEMBRO_HEX,
    stateFor: estado,
    voice,
    share,
    fila: { entrar: () => ({ ok: true as const }), sair: () => undefined, moderar: () => ({ ok: true as const }) },
  });
  const cliente = new RpcClient({ protocol: 'community', transport: memberSide });
  const perdas: string[] = [];
  const dispatcher = remoteMediaDispatcher(cliente, {
    captureTokenTtlMs: 60_000,
    now: clock.now,
    mintToken: () => 'token-de-teste',
    onSessionLost: (reason) => perdas.push(reason),
  });
  return { voice, share, dispatcher, perdas, memberSide, estado };
}

async function entrar(r: ReturnType<typeof rig>): Promise<string> {
  const joined = await r.dispatcher.voiceJoin({ communityId: 'c', channelId: CANAL });
  assert.ok(joined.ok, `voiceJoin recusou: ${JSON.stringify(joined)}`);
  return joined.sessionId;
}

describe('§17.4 (B48) — o membro perde a sessão com nome quando o host a perde', () => {
  it('o canal com o host cai: a sessão morre no ato, com um aviso só', async () => {
    const r = rig();
    await entrar(r);
    r.dispatcher.observarFila({ channelId: CANAL, open: true, items: [], turn: { keyHex: MEMBRO_HEX, endsAt: 1 } });
    assert.notEqual(r.dispatcher.snapshotFila(CANAL), null);

    r.dispatcher.hostChannelDown!();
    assert.deepEqual(r.perdas, ['host-unavailable']);
    assert.equal(r.dispatcher.currentSessionId(), null);
    // A fila de antes não sobrevive à sessão — era ela que `query.voiceQueue` devolvia velha.
    assert.equal(r.dispatcher.snapshotFila(CANAL), null);

    r.dispatcher.hostChannelDown!();
    assert.deepEqual(r.perdas, ['host-unavailable'], 'a segunda queda sem sessão não avisa de novo');
  });

  it('fora de chamada, a queda do canal não avisa nada', () => {
    const r = rig();
    r.dispatcher.hostChannelDown!();
    assert.deepEqual(r.perdas, []);
  });

  it('o host responde `E_SESSION_GONE` sobre a sessão que ninguém revogou: é perda, anunciada', async () => {
    const r = rig();
    await entrar(r);
    // O host esqueceu este membro (reiniciou, ou o tirou com o cabo caído) e a revogação
    // não chegou. Antes: `E_SESSION_GONE` zerava o estado aqui em silêncio.
    r.voice.dropPeer(MEMBRO_HEX);
    const res = await r.dispatcher.voiceSetSelf({ speaking: true });
    assert.equal((res as { code?: string }).code, 'E_SESSION_GONE');
    assert.deepEqual(r.perdas, ['host-unavailable']);
    assert.equal(r.dispatcher.currentSessionId(), null);
  });

  it('com a revogação entregue antes, a resposta do mesmo encerramento não repete o aviso', async () => {
    const r = rig();
    await entrar(r);
    r.voice.dropPeer(MEMBRO_HEX);
    // O `voice.revoked` para mim chega pelo mesmo cabo ordenado, ANTES da resposta: é o
    // `forgetSession` que o runtime de mídia chama.
    r.dispatcher.forgetSession();
    const res = await r.dispatcher.voiceSetSelf({ speaking: true });
    assert.equal(res.ok, false);
    assert.deepEqual(r.perdas, [], 'a revogação já encerrou; um segundo aviso disputaria a mesma tela');
  });

  it('`E_SESSION_GONE` da sessão de TELA não derruba a chamada de voz', async () => {
    const r = rig();
    const sessao = await entrar(r);
    // "Assistir" uma transmissão que acabou de acabar, e a amostra de saúde em voo quando o
    // apresentador parou: o host responde sobre a sessão de tela.
    const assistir = await r.dispatcher.shareJoin({ sessionId: 'tela-que-acabou' });
    assert.equal(assistir.ok, false);
    assert.equal((assistir as { code: string }).code, 'E_SESSION_GONE');
    const amostra = await r.dispatcher.shareReport({ sessionId: 'tela-que-acabou', samples: [] });
    assert.equal(amostra.ok, false);

    assert.equal(r.dispatcher.currentSessionId(), sessao, 'a sessão de voz seguia viva no host e precisa seguir aqui');
    assert.deepEqual(r.perdas, []);
    const fala = await r.dispatcher.voiceSetSelf({ speaking: true });
    assert.equal(fala.ok, true, 'antes, o comando seguinte morria no `sessionId === null` local');
  });

  it('silenciar quem já saiu da chamada não derruba a sessão de quem silencia', async () => {
    const r = rig();
    const sessao = await entrar(r);
    // `voiceMute` responde `E_SESSION_GONE` quando o ALVO não está na sessão.
    const res = await r.dispatcher.voiceMuteParticipant({ communityId: 'c', identityKey: OUTRA_HEX, muted: true });
    assert.equal((res as { code?: string }).code, 'E_SESSION_GONE');
    assert.equal(r.dispatcher.currentSessionId(), sessao);
    assert.deepEqual(r.perdas, []);
  });

  it('a fila de OUTRO canal não fala da chamada; a do canal da chamada fala', async () => {
    const r = rig();
    const sessao = await entrar(r);
    const outro = await r.dispatcher.queueJoin({ channelId: 'ch-voz-2' });
    assert.equal((outro as { code?: string }).code, 'E_SESSION_GONE');
    assert.equal(r.dispatcher.currentSessionId(), sessao);
    assert.deepEqual(r.perdas, []);

    r.voice.dropPeer(MEMBRO_HEX);
    const desta = await r.dispatcher.queueJoin({ channelId: CANAL });
    assert.equal(desta.ok, false);
    assert.deepEqual(r.perdas, ['host-unavailable'], 'Bia clicando "Entrar na fila" depois da volta do host');
  });

  it('sair com o host mudo não é perder a chamada', async () => {
    const r = rig();
    await entrar(r);
    // O cabo caiu e o `RpcClient` já sabe; o pedido de saída volta `E_HOST_UNAVAILABLE`.
    r.memberSide.drop();
    const res = await r.dispatcher.voiceLeave();
    assert.equal((res as { code?: string }).code, 'E_HOST_UNAVAILABLE');
    assert.deepEqual(r.perdas, [], 'quem clicou em sair não pode ver "Reconectando"');
    assert.equal(r.dispatcher.currentSessionId(), null);
  });

  it('pedido em voo quando o canal cai: um aviso só', async () => {
    const r = rig();
    await entrar(r);
    const emVoo = r.dispatcher.voiceSetSelf({ speaking: true });
    // A ordem do boot: o `RpcClient` falha os pendentes no `onDown` dele, e logo depois o
    // `onDown` da composição avisa o despachante.
    r.memberSide.drop();
    r.dispatcher.hostChannelDown!();
    await emVoo;
    assert.deepEqual(r.perdas, ['host-unavailable']);
  });

  it('a renovação que volta com sessão NOVA é perda da velha, e a nova fica para a reentrada', async () => {
    const r = rig();
    const velha = await entrar(r);
    r.voice.dropPeer(MEMBRO_HEX);
    const res = await r.dispatcher.refreshSession();
    assert.equal(res.ok, false);
    assert.deepEqual(r.perdas, ['host-unavailable']);
    const nova = r.dispatcher.currentSessionId();
    assert.ok(nova !== null && nova !== velha, 'o host criou outra sessão, e é com ela que se sai ou se reentra');
    // A reentrada do renderer é o `voice.join` idempotente: encontra a mesma sessão nova.
    const reentrada = await r.dispatcher.voiceJoin({ communityId: 'c', channelId: CANAL });
    assert.ok(reentrada.ok);
    assert.equal(reentrada.sessionId, nova);
  });
});
