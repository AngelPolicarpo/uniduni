/**
 * §7.2 regra 5 — interpretação parcial da comunidade (emenda de 2026-11-30, B72), e as peças
 * de §11.1 que a saída pendente usa.
 *
 * O que se afirma:
 * - o `fold` guarda os `kind`s e as versões desconhecidas, ordenados, sem repetir e com teto,
 *   e `E_MALFORMED` não entra (não é versão nova);
 * - as listas atravessam o snapshot, e é por isso que `community.partialInterpretation` sai
 *   UMA vez por lote em que cresceram e não volta a disparar num boot que herda snapshot;
 * - a reserva de `authorSeq` fica acima do que o log já tem (§7.1 item 2);
 * - o que outra versão selou sai da fila no boot com `client-outdated`;
 * - o giro da saída pendente encerra pelos três sinais e só enfileira com host acessível.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import type { OutboxRow } from '../src/l0/manifest/index.ts';
import { MAX_UNKNOWN_TAGS } from '../src/l1/fold/index.ts';
import { KINDS, OP_VERSION, decodeHostRecord } from '../src/l1/opCodec/index.ts';
import { deserializeDs, serializeDs, type ProjectedEvent } from '../src/l1/projector/index.ts';
import { Outbox } from '../src/l2/outbox/index.ts';
import { girarSaidas, saidaConcluida, seladoPorOutraVersao, temSaidaViva, versaoDoEnvelope } from '../src/composition/saidaPendente.ts';
import { genesis, joinMember, makeRecord, type Genesis, type Keypair } from './helpers/world.ts';
import { makeProjector, setup } from './helpers/projector.ts';
import { tempDir } from './helpers/composition.ts';

const HOST_TS = 1_755_000_000_000 + 500;

/** Um `message.send` com versão ou `kind` trocado — o registro que um binário mais novo faria. */
function desconhecido(g: Genesis, autor: Keypair, sobre: { v?: number; kindNumber?: number }): void {
  g.world.submit({
    kind: 'message.send',
    author: autor,
    hostTs: HOST_TS,
    payload: { channelId: g.channelId, content: 'de uma versão mais nova', mentions: [] },
    ...sobre,
  });
}

describe('§7.2 regra 5 — o `fold` guarda o que não soube ler', () => {
  it('versões e `kind`s desconhecidos entram ordenados e sem repetir', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    desconhecido(g, ana, { v: 99 });
    desconhecido(g, ana, { kindNumber: 4242 });
    desconhecido(g, ana, { v: 7 });
    desconhecido(g, ana, { v: 99 });
    desconhecido(g, ana, { kindNumber: 4000 });
    assert.equal(g.world.state.partialInterpretation, true);
    assert.deepEqual(g.world.state.unknownVersions, [7, 99]);
    assert.deepEqual(g.world.state.unknownKinds, [4000, 4242]);
  });

  it('a lista para no teto, e a marca continua ligada', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    for (let v = 10; v < 10 + MAX_UNKNOWN_TAGS + 4; v++) desconhecido(g, ana, { v });
    assert.equal(g.world.state.unknownVersions.length, MAX_UNKNOWN_TAGS);
    assert.deepEqual(g.world.state.unknownVersions, Array.from({ length: MAX_UNKNOWN_TAGS }, (_, i) => 10 + i));
    assert.equal(g.world.state.partialInterpretation, true);
  });

  it('registro normal não toca as listas', () => {
    const g = genesis();
    joinMember(g, 'ana');
    assert.deepEqual(g.world.state.unknownKinds, []);
    assert.deepEqual(g.world.state.unknownVersions, []);
    assert.equal(g.world.state.partialInterpretation, false);
  });

  it('as listas atravessam o snapshot', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    desconhecido(g, ana, { v: 99 });
    desconhecido(g, ana, { kindNumber: 4242 });
    const volta = deserializeDs(serializeDs(g.world.state));
    assert.deepEqual(volta.unknownVersions, [99]);
    assert.deepEqual(volta.unknownKinds, [4242]);
    assert.equal(volta.partialInterpretation, true);
  });
});

describe('§15.5 — `community.partialInterpretation` sai do projetor, por lote', () => {
  const doTopico = (eventos: ProjectedEvent[]) => eventos.filter((e) => e.topic === 'community.partialInterpretation');

  it('um lote com várias versões desconhecidas é UM evento, com as listas inteiras', async () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    desconhecido(g, ana, { v: 99 });
    desconhecido(g, ana, { v: 99 });
    desconhecido(g, ana, { kindNumber: 4242 });
    const h = await setup([...g.world.log]);
    try {
      const eventos: ProjectedEvent[] = [];
      const p = makeProjector(h, { foldBuildId: 'parcial', onEvent: (evs) => eventos.push(...evs) });
      await p.boot();
      const parciais = doTopico(eventos);
      assert.equal(parciais.length, 1);
      assert.deepEqual(parciais[0]!.data, { communityId: h.communityId, unknownKinds: [4242], unknownVersions: [99] });
    } finally {
      await h.close();
    }
  });

  it('log sem nada desconhecido não emite o tópico', async () => {
    const g = genesis();
    joinMember(g, 'ana');
    const h = await setup([...g.world.log]);
    try {
      const eventos: ProjectedEvent[] = [];
      const p = makeProjector(h, { foldBuildId: 'parcial', onEvent: (evs) => eventos.push(...evs) });
      await p.boot();
      assert.equal(doTopico(eventos).length, 0);
    } finally {
      await h.close();
    }
  });

  it('o boot que herda o snapshot não volta a disparar pelo que a réplica já sabia', async () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    desconhecido(g, ana, { v: 99 });
    const h = await setup([...g.world.log]);
    try {
      const primeiro = makeProjector(h, { foldBuildId: 'parcial' });
      await primeiro.boot();
      primeiro.snapshot(); // o `draining` do processo anterior (§10.6)
      const eventos: ProjectedEvent[] = [];
      const segundo = makeProjector(h, { foldBuildId: 'parcial', onEvent: (evs) => eventos.push(...evs) });
      await segundo.boot();
      assert.deepEqual(segundo.ds.unknownVersions, [99], 'as listas vieram do snapshot');
      assert.equal(doTopico(eventos).length, 0);
    } finally {
      await h.close();
    }
  });
});

describe('§7.1 item 2 — `authorSeq` acima do que o log já tem', () => {
  it('o contador local vazio não reusa número que o log já consumiu', () => {
    const dir = tempDir('authorseq');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    try {
      // O `member.join` do convite consumiu o 1 fora da ponte; o log o mostra.
      assert.equal(manifest.nextAuthorSeq('c', 'community', 1), 2);
      assert.equal(manifest.nextAuthorSeq('c', 'community', 1), 3, 'o piso não puxa o contador para trás');
      // Contador local à frente do log (ops ainda na fila): manda o local.
      assert.equal(manifest.nextAuthorSeq('c', 'channel:x', 0), 1);
      assert.equal(manifest.nextAuthorSeq('c', 'channel:x', 0), 2);
      // Log à frente do contador (manifest restaurado de backup): manda o log.
      assert.equal(manifest.nextAuthorSeq('c', 'channel:x', 40), 41);
    } finally {
      manifest.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('§16.3 no boot — o que outra versão selou sai da fila', () => {
  it('`queued` de outra versão vira `dropped/client-outdated`; o da versão corrente fica', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    const corrente = makeRecord(g.world.core, {
      kind: 'member.leave',
      author: ana,
      authorSeq: 2,
      hostTs: HOST_TS,
      payload: {},
    });
    const velho = makeRecord(g.world.core, {
      kind: 'member.leave',
      author: ana,
      authorSeq: 3,
      hostTs: HOST_TS,
      payload: {},
      v: OP_VERSION - 1,
    });
    const dir = tempDir('stale');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    try {
      assert.equal(versaoDoEnvelope(Buffer.from('lixo')), null);
      const desfechos: string[] = [];
      const outbox = new Outbox({
        manifest,
        communityId: 'c',
        submit: async () => [],
        observation: {
          observedOp: () => null,
          watermark: () => 0,
          interpretedSeq: () => -1,
          resolveTarget: () => null,
        },
        onOutcome: (ev) => desfechos.push(`${ev.topic}:${(ev.data as { reason?: string }).reason ?? ''}`),
        now: () => HOST_TS,
      });
      const envCorrente = envelopeDoRegistro(corrente);
      const envVelho = envelopeDoRegistro(velho);
      assert.equal(versaoDoEnvelope(envCorrente), OP_VERSION);
      assert.equal(versaoDoEnvelope(envVelho), OP_VERSION - 1);
      for (const [opId, env, seq] of [['op-novo', envCorrente, 2], ['op-velho', envVelho, 3]] as const) {
        outbox.enqueue(env, { opId, channelId: null, sequenceScope: 'community', kind: KINDS['member.leave'], authorSeq: seq });
      }
      assert.equal(outbox.discardForStaleVersion(seladoPorOutraVersao), 1);
      const estados = Object.fromEntries(manifest.all('c').map((l) => [l.op_id, [l.state, l.dropped_reason]]));
      assert.deepEqual(estados, { 'op-novo': ['queued', null], 'op-velho': ['dropped', 'client-outdated'] });
      assert.deepEqual(desfechos, ['message.dropped:client-outdated']);
    } finally {
      manifest.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('§11.1 — o giro da saída pendente', () => {
  const linha = (sobre: Partial<OutboxRow>): OutboxRow =>
    ({
      local_seq: 1,
      op_id: 'op',
      community_id: 'c',
      channel_id: null,
      sequence_scope: 'community',
      kind: KINDS['member.leave'],
      author_seq: 2,
      envelope: Buffer.alloc(0),
      client_ref: null,
      created_at: 0,
      attempts: 0,
      next_attempt_at: 0,
      state: 'queued',
      acked_seq: null,
      last_error: null,
      dropped_reason: null,
      ...sobre,
    }) as OutboxRow;
  const base = { communityId: 'c', estadoDoMembro: 'active', statusDoHost: 'online', filaDaComunidade: [] as OutboxRow[] };

  it('encerra pelos três sinais: réplica, ACK do host e recusa do host', () => {
    assert.equal(saidaConcluida({ ...base, estadoDoMembro: 'left' }), true);
    assert.equal(saidaConcluida({ ...base, filaDaComunidade: [linha({ state: 'awaiting-confirmation', acked_seq: 9 })] }), true);
    assert.equal(saidaConcluida({ ...base, statusDoHost: 'unauthorized' }), true);
    assert.equal(saidaConcluida(base), false);
    // A réplica que ainda não projetou a própria entrada não encerra — perderia a saída.
    assert.equal(saidaConcluida({ ...base, estadoDoMembro: undefined }), false);
  });

  it('enfileira só com host acessível e sem saída viva', () => {
    const acoes = { encerradas: [] as string[], enfileiradas: [] as string[] };
    const fazer = { encerrar: (c: string) => acoes.encerradas.push(c), enfileirar: (c: string) => acoes.enfileiradas.push(c) };
    girarSaidas(
      [
        { ...base, communityId: 'offline', statusDoHost: 'reconnecting' },
        { ...base, communityId: 'incompativel', statusDoHost: 'incompatible' },
        { ...base, communityId: 'com-fila', filaDaComunidade: [linha({ state: 'queued' })] },
        { ...base, communityId: 'descartada', filaDaComunidade: [linha({ state: 'dropped', dropped_reason: 'client-outdated' })] },
        { ...base, communityId: 'saiu', estadoDoMembro: 'left' },
      ],
      fazer,
    );
    assert.deepEqual(acoes.encerradas, ['saiu']);
    // A que perdeu a op para a versão antiga sela outra; as demais esperam.
    assert.deepEqual(acoes.enfileiradas, ['descartada']);
  });

  it('`temSaidaViva` olha só o `member.leave` em estado entregável', () => {
    assert.equal(temSaidaViva([linha({ state: 'failed' })]), true);
    assert.equal(temSaidaViva([linha({ state: 'dropped' })]), false);
    assert.equal(temSaidaViva([linha({ state: 'queued', kind: KINDS['message.send'] })]), false);
  });
});

/** O envelope dentro do registro do host — o que a fila guarda (§7.1). */
function envelopeDoRegistro(rec: Buffer): Buffer {
  const hr = decodeHostRecord(rec);
  assert.ok(hr !== null);
  return Buffer.from(hr.envelope);
}
