// §6.6/§17.4 (emenda de 2026-12-01, B38) — limite de participantes por canal de voz,
// escolhido por quem administra.
//
// O que este arquivo trava:
//   1. **O registro antigo continua legível.** O campo é extensão de §7.2 regra 1, no fim do
//      payload; um `channel.create` escrito antes dele termina antes, e o leitor o vê ausente
//      — sem isso todo canal já criado viraria `IGNORED` na reprojeção. Truncar a forma
//      ORIGINAL continua malformado.
//   2. **O campo nunca muda uma decisão do `fold`.** Um binário anterior lê o registro sem o
//      campo; se o novo recusasse por causa dele, as duas versões divergiriam sobre o mesmo
//      log. Cada variante decide igual com e sem o campo.
//   3. **O host barra só entrada.** Sala cheia recusa com `E_CHANNEL_FULL`; quem está dentro
//      renova; baixar o limite não tira ninguém; `manage_channels` passa; o recusado continua
//      na chamada em que estava.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { decodePayload, encodePayload, KINDS } from '../src/l1/opCodec/index.ts';
import { foldRecord } from '../src/l1/fold/index.ts';
import { VoiceHostSessions } from '../src/l2/voiceCoordinator/index.ts';
import { MEDIA_TICKET_TTL_MS } from '../src/l1/fold/constants.ts';
import { genesis, joinMember, keypairFromSeed, makeRecord, T0, type Genesis } from './helpers/world.ts';

const HOST = keypairFromSeed('host-limite');

describe('§7.2 regra 1 — a extensão no fim do payload', () => {
  const base = { categoryId: 'cat-1', type: 1, name: 'voz', readOnlyForRoleIds: [] as string[] };

  it('registro escrito antes da extensão decodifica, com o campo ausente', () => {
    const novo = encodePayload('channel.create', base);
    // O escritor anterior não tinha o byte de presença do campo novo: é o último.
    const antigo = novo.subarray(0, novo.length - 1);
    assert.deepEqual(decodePayload('channel.create', antigo), base);
    const upd = encodePayload('channel.update', { channelId: 'ch-1', name: 'outro' });
    assert.deepEqual(decodePayload('channel.update', upd.subarray(0, upd.length - 1)), { channelId: 'ch-1', name: 'outro' });
  });

  it('o campo presente faz round-trip', () => {
    const v = { ...base, maxParticipants: 12 };
    assert.deepEqual(decodePayload('channel.create', encodePayload('channel.create', v)), v);
  });

  it('truncar a forma ORIGINAL continua malformado — a tolerância é só da extensão', () => {
    const novo = encodePayload('channel.create', base);
    // Tira o byte da extensão E o de `beforeRank`: falta campo original.
    assert.equal(decodePayload('channel.create', novo.subarray(0, novo.length - 2)), null);
  });

  it('a extensão presente mas cortada no meio é malformada, não ausente', () => {
    const cheio = encodePayload('channel.create', { ...base, maxParticipants: 300 });
    assert.equal(decodePayload('channel.create', cheio.subarray(0, cheio.length - 1)), null);
  });
});

/** Canal de voz criado pelo fundador, opcionalmente com limite. */
function canalDeVoz(g: Genesis, name: string, maxParticipants?: number): string {
  const seq = g.world.next(g.founder);
  g.world.push(
    makeRecord(g.world.core, {
      kind: 'channel.create',
      author: g.founder,
      authorSeq: seq,
      hostTs: T0 + 50,
      payload: {
        categoryId: g.categoryId,
        type: 1,
        name,
        readOnlyForRoleIds: [],
        ...(maxParticipants !== undefined ? { maxParticipants } : {}),
      },
    }),
  );
  return g.world.id('channel', g.founder, seq);
}

function atualizar(g: Genesis, channelId: string, maxParticipants: number): void {
  const r = g.world.submit({ kind: 'channel.update', author: g.founder, hostTs: T0 + 60, payload: { channelId, maxParticipants } });
  assert.equal(r.decision, 'APPLIED', `channel.update recusou: ${r.reason}`);
}

describe('§6.6 — o fold grava o limite e nunca recusa por causa dele', () => {
  it('voz com limite grava; 0 na criação é "sem limite"; texto ignora', () => {
    const g = genesis();
    const com = canalDeVoz(g, 'com', 5);
    const zero = canalDeVoz(g, 'zero', 0);
    assert.equal(g.world.state.channels.get(com)?.maxParticipants, 5);
    assert.equal(g.world.state.channels.get(zero)?.maxParticipants, undefined);

    const seq = g.world.next(g.founder);
    const r = g.world.push(
      makeRecord(g.world.core, {
        kind: 'channel.create',
        author: g.founder,
        authorSeq: seq,
        hostTs: T0 + 70,
        payload: { categoryId: g.categoryId, type: 0, name: 'texto', readOnlyForRoleIds: [], maxParticipants: 9 },
      }),
    );
    assert.equal(r.decision, 'APPLIED');
    assert.equal(g.world.state.channels.get(g.world.id('channel', g.founder, seq))?.maxParticipants, undefined);
  });

  it('update troca, 0 remove, e em canal de texto não faz nada — sem recusar', () => {
    const g = genesis();
    const voz = canalDeVoz(g, 'voz', 5);
    atualizar(g, voz, 2);
    assert.equal(g.world.state.channels.get(voz)?.maxParticipants, 2);
    atualizar(g, voz, 0);
    assert.equal(g.world.state.channels.get(voz)?.maxParticipants, undefined);
    atualizar(g, g.channelId, 4);
    assert.equal(g.world.state.channels.get(g.channelId)?.maxParticipants, undefined);
  });

  it('cada variante decide igual com e sem o campo — o que um binário anterior veria', () => {
    const g = genesis();
    const voz = canalDeVoz(g, 'voz');
    const casos: Array<{ kind: 'channel.create' | 'channel.update'; payload: Record<string, unknown> }> = [
      { kind: 'channel.create', payload: { categoryId: g.categoryId, type: 1, name: 'nova', readOnlyForRoleIds: [] } },
      { kind: 'channel.create', payload: { categoryId: g.categoryId, type: 0, name: 'nova-t', readOnlyForRoleIds: [] } },
      { kind: 'channel.create', payload: { categoryId: g.categoryId, type: 1, name: 'voz', readOnlyForRoleIds: [] } }, // nome tomado
      { kind: 'channel.create', payload: { categoryId: 'cat-fantasma', type: 1, name: 'x', readOnlyForRoleIds: [] } },
      { kind: 'channel.update', payload: { channelId: voz } },
      { kind: 'channel.update', payload: { channelId: g.channelId } },
      { kind: 'channel.update', payload: { channelId: 'canal-fantasma' } },
    ];
    for (const valor of [0, 1, 7, 65_535]) {
      for (const c of casos) {
        const authorSeq = g.world.next(g.founder);
        const rec = (extra: Record<string, unknown>) =>
          makeRecord(g.world.core, {
            kind: c.kind,
            author: g.founder,
            authorSeq,
            hostTs: T0 + 80,
            payload: { ...c.payload, ...extra } as never,
          });
        const sem = foldRecord(g.world.state, rec({}), g.world.seq);
        const com = foldRecord(g.world.state, rec({ maxParticipants: valor }), g.world.seq);
        assert.equal(com.decision, sem.decision, `${c.kind} ${JSON.stringify(c.payload)} com ${valor}`);
        assert.equal(com.reason, sem.reason);
      }
    }
  });
});

function rig() {
  let t = T0 + 500_000;
  let n = 0;
  const rosters: Array<{ participants: Array<{ keyHex: string }> }> = [];
  const sessions = new VoiceHostSessions({
    hostSecretKey: HOST.secretKey,
    hostTurnSecret: Buffer.alloc(32, 5),
    clock: { now: () => t },
    ttlMs: MEDIA_TICKET_TTL_MS,
    isVoiceChannelType: (type) => type === 1,
    sessionIdFactory: () => `sess-${++n}`,
    iceServers: () => [],
    onRevoked: () => {},
    onRosterChanged: (s) => rosters.push(s as never),
  });
  return { sessions, rosters, avancar: (ms: number) => (t += ms) };
}

const hex = (k: { publicKey: Buffer }) => k.publicKey.toString('hex');

describe('§17.4 — o host aplica o limite só na entrada', () => {
  it('sala cheia recusa com E_CHANNEL_FULL; quem está dentro renova', () => {
    const g = genesis();
    const voz = canalDeVoz(g, 'voz', 2);
    const [ana, bia, caio] = ['ana', 'bia', 'caio'].map((n) => joinMember(g, n));
    const { sessions } = rig();
    const entrar = (k: { publicKey: Buffer }) => sessions.join({ state: g.world.state, channelId: voz, memberKeyHex: hex(k) });
    assert.equal(entrar(ana!).ok, true);
    assert.equal(entrar(bia!).ok, true);
    const cheio = entrar(caio!);
    assert.equal(cheio.ok ? 'ok' : cheio.code, 'E_CHANNEL_FULL');
    // Renovação de tickets e credencial é o mesmo `join`, idempotente.
    assert.equal(entrar(ana!).ok, true);
  });

  it('baixar o limite não tira ninguém; a sala fica acima dele até esvaziar', () => {
    const g = genesis();
    const voz = canalDeVoz(g, 'voz', 3);
    const [ana, bia, caio] = ['ana', 'bia', 'caio'].map((n) => joinMember(g, n));
    const { sessions } = rig();
    const entrar = (k: { publicKey: Buffer }) => sessions.join({ state: g.world.state, channelId: voz, memberKeyHex: hex(k) });
    const sessao = entrar(ana!);
    assert.ok(sessao.ok);
    entrar(bia!);
    atualizar(g, voz, 1);
    assert.equal(sessions.participantKeys(sessao.sessionId).size, 2, 'ninguém saiu');
    assert.equal(entrar(bia!).ok, true, 'quem está dentro continua renovando');
    const r = entrar(caio!);
    assert.equal(r.ok ? 'ok' : r.code, 'E_CHANNEL_FULL');
    sessions.leave({ sessionId: sessao.sessionId, memberKeyHex: hex(bia!) });
    sessions.leave({ sessionId: sessao.sessionId, memberKeyHex: hex(ana!) });
    assert.equal(entrar(caio!).ok, true, 'esvaziou: entra');
  });

  it('manage_channels passa do limite — quem poderia subi-lo não precisa de outro caminho', () => {
    const g = genesis();
    const voz = canalDeVoz(g, 'voz', 1);
    const ana = joinMember(g, 'ana');
    const { sessions } = rig();
    assert.equal(sessions.join({ state: g.world.state, channelId: voz, memberKeyHex: hex(ana) }).ok, true);
    assert.equal(sessions.join({ state: g.world.state, channelId: voz, memberKeyHex: hex(g.founder) }).ok, true);
  });

  it('o recusado continua na chamada em que estava', () => {
    const g = genesis();
    const cheia = canalDeVoz(g, 'cheia', 1);
    const outra = canalDeVoz(g, 'outra');
    const [ana, bia] = ['ana', 'bia'].map((n) => joinMember(g, n));
    const { sessions } = rig();
    assert.equal(sessions.join({ state: g.world.state, channelId: cheia, memberKeyHex: hex(ana!) }).ok, true);
    const onde = sessions.join({ state: g.world.state, channelId: outra, memberKeyHex: hex(bia!) });
    assert.ok(onde.ok);
    const r = sessions.join({ state: g.world.state, channelId: cheia, memberKeyHex: hex(bia!) });
    assert.equal(r.ok ? 'ok' : r.code, 'E_CHANNEL_FULL');
    assert.deepEqual(sessions.currentSessionOf(hex(bia!)), { sessionId: onde.sessionId, channelId: outra });
  });

  it('sem limite, ninguém é barrado (§90 continua valendo)', () => {
    const g = genesis();
    const voz = canalDeVoz(g, 'voz');
    const membros = ['a1', 'a2', 'a3', 'a4', 'a5'].map((n) => joinMember(g, n));
    const { sessions } = rig();
    for (const m of membros) assert.equal(sessions.join({ state: g.world.state, channelId: voz, memberKeyHex: hex(m) }).ok, true);
  });

  it('KINDS não mudou: a extensão não é kind novo', () => {
    assert.equal(KINDS['channel.create'], 10);
    assert.equal(KINDS['channel.update'], 11);
  });
});
