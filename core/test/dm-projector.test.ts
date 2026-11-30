/**
 * `dmProjector` — §31.12 (persistência), §31.13 (reinterpretação por inserção retroativa),
 * §31.16.2 (eventos), sob §10.5/§10.6/§10.7.
 *
 * **O teste que fecha o item é o oráculo que G14 usou:** a projeção precisa ser igual à que
 * sai de um nó que recebeu os dois logs inteiros de uma vez — hash de dump idêntico —, depois
 * de inserção retroativa, com snapshot e sem, e com `fold_build_id` trocado.
 *
 * Um oráculo que não pudesse falhar não mediria nada, e por isso cada cenário de
 * reinterpretação vem com o seu **contrafactual**: um nó que recebeu os mesmos blocos na
 * mesma ordem e **não** reinterpretou. O corpus é escolhido para que os dois divirjam — uma
 * reação cujo alvo chega depois muda de `REJECTED` para `APPLIED`, e a linha de
 * `dm_rejected_records` que a primeira leitura escreveu precisa **sumir**.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { dmDumpHash, dmDumpText, openViewDb } from '../src/l0/view/index.ts';
import { dmFoldLogs, dmFoldRecord, type DmState } from '../src/l1/dmFold/index.ts';
import {
  DmProjector,
  corteDoEstado,
  estadoDoCorte,
  lerCorte,
  serializarCorte,
} from '../src/l1/dmProjector/index.ts';
import { loadDmSnapshot } from '../src/l1/dmProjector/snapshot.ts';

import { dmHello, dmRecord, dmWorld, type DmWorld } from './helpers/dm.ts';
import {
  DM_BUILD_A,
  DM_BUILD_B,
  harness,
  projetor,
  referencia,
  tempDirDm,
  type DmHarness,
} from './helpers/dmProjector.ts';

// ─── Corpus ──────────────────────────────────────────────────────────────────────────────

/**
 * O par de logs do empate: a mensagem de `lo` e a reação de `hi` têm o **mesmo** `ordSum`, e
 * o desempate de §31.6 (chave do autor, `lo` primeiro) é o que decide a ordem.
 *
 * Escolhido assim de propósito: se `hi` chegar antes, a reação é interpretada sem alvo e vira
 * `REJECTED` com linha em `dm_rejected_records`; quando a mensagem de `lo` chega, ela se
 * insere **antes** dela — retroativa por desempate, não por `ordSum` menor —, e a
 * reinterpretação precisa transformar a recusa em reação aplicada. Um projetor que comparasse
 * só `ordSum` não veria inserção nenhuma aqui.
 */
function corpusEmpate(w: DmWorld): { lo: Buffer[]; hi: Buffer[]; messageId: string } {
  const msg = dmRecord(w, w.lo, {
    kind: 'dm.message',
    authorSeq: 2,
    ack: 0,
    payload: { content: 'oi' },
  });
  const lo = [dmHello(w, w.lo), msg];
  const idDaMensagem = idDe(w, lo, []);
  const hi = [
    dmHello(w, w.hi),
    dmRecord(w, w.hi, {
      kind: 'dm.react',
      authorSeq: 2,
      ack: 0,
      payload: { messageId: idDaMensagem, emoji: '👍', present: true },
    }),
  ];
  return { lo, hi, messageId: idDaMensagem };
}

/** O id que o `dmFold` deriva para a única mensagem de um par de logs (§31.4). */
function idDe(w: DmWorld, lo: readonly Uint8Array[], hi: readonly Uint8Array[]): string {
  const r = dmFoldLogs(w.state(), lo, hi, w.ctx);
  const id = r.results.find((x) => x.messageId !== undefined)?.messageId;
  assert.ok(id !== undefined, 'o corpus precisa ter uma mensagem aplicada');
  return id;
}

/**
 * O par de logs longo: `lo` escreve seis registros sem reconhecer nada, `hi` escreve dois que
 * reconhecem o primeiro. Os de `hi` caem **no meio** da ordem de `lo` (`ordSum` 3 e 4 contra
 * 2..7), que é o caso em que o snapshot de §31.13 tem alguma chance de servir.
 */
function corpusMeio(w: DmWorld): { lo: Buffer[]; hi: Buffer[] } {
  const lo: Buffer[] = [dmHello(w, w.lo)];
  for (let i = 0; i < 5; i++) {
    lo.push(
      dmRecord(w, w.lo, {
        kind: 'dm.message',
        authorSeq: lo.length + 1,
        ack: 0,
        payload: { content: `lo-${i}` },
      }),
    );
  }
  const hi: Buffer[] = [dmHello(w, w.hi)];
  for (let i = 0; i < 2; i++) {
    hi.push(
      dmRecord(w, w.hi, {
        kind: 'dm.message',
        authorSeq: hi.length + 1,
        ack: 1,
        payload: { content: `hi-${i}` },
      }),
    );
  }
  return { lo, hi };
}

/** Leitura estável do `DmState`, para comparar o estado em memória com o do `dmFoldLogs`. */
function retrato(s: DmState): string {
  const lado = (o: 'lo' | 'hi'): unknown => {
    const x = s.sides[o];
    return {
      identity: x.identityKey.toString('hex'),
      coreKey: x.coreKey?.toString('hex') ?? null,
      displayName: x.displayName,
      avatarColor: x.avatarColor,
      length: x.length,
      lastAuthorSeq: x.lastAuthorSeq,
      lastAck: x.lastAck,
      lastTs: x.lastTs,
      invalid: x.invalid,
    };
  };
  return JSON.stringify({
    interpretedOrdSum: s.interpretedOrdSum,
    dmVersionSeen: s.dmVersionSeen,
    partialInterpretation: s.partialInterpretation,
    lo: lado('lo'),
    hi: lado('hi'),
    msgs: [...s.messages.entries()]
      .map(([id, m]) => ({
        id,
        ordSum: m.ordSum,
        deletedAt: m.deletedAt ?? null,
        editedAt: m.editedAt ?? null,
        reactions: [...m.reactionEmojis].sort(),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
}

function fechar(...hs: DmHarness[]): void {
  for (const h of hs) h.close();
}

// ─── §31.12 — a projeção de um lote ──────────────────────────────────────────────────────

describe('§31.12 — projeção de um lote', () => {
  it('as quatro tabelas de conteúdo saem dos DmEffect, na ordem', async () => {
    const w = dmWorld();
    const { lo, hi, messageId } = corpusEmpate(w);
    const h = harness(w);
    try {
      h.cores.lo.push(...lo);
      h.cores.hi.push(...hi);
      await projetor(h).boot();

      const msg = h.view
        .prepare('SELECT * FROM dm_messages WHERE conversation_id = ?')
        .all(w.conversationId) as Array<Record<string, unknown>>;
      assert.equal(msg.length, 1);
      assert.equal(msg[0]?.id, messageId);
      assert.equal(msg[0]?.content, 'oi');
      assert.equal(msg[0]?.ord_sum, 2);

      const react = h.view
        .prepare('SELECT * FROM dm_reactions WHERE conversation_id = ?')
        .all(w.conversationId) as Array<Record<string, unknown>>;
      assert.equal(react.length, 1, 'a reação chegou depois da mensagem e foi aplicada');
      assert.equal(react[0]?.emoji, '👍');

      // §31.12 — `length`/`invalid` são estado de lado, materializados pelo projetor.
      const part = h.view
        .prepare('SELECT identity_key, display_name, length, invalid FROM dm_participants WHERE conversation_id = ? ORDER BY identity_key')
        .all(w.conversationId) as Array<{ display_name: string; length: number; invalid: number }>;
      assert.equal(part.length, 2);
      assert.deepEqual(part.map((p) => p.length).sort(), [2, 2]);
      assert.deepEqual(part.map((p) => p.invalid), [0, 0]);
      assert.deepEqual(part.map((p) => p.display_name).sort(), ['nome-hi', 'nome-lo']);
    } finally {
      fechar(h);
    }
  });

  it('o estado em memória é o do dmFoldLogs — o projetor não interpreta nada por conta', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusMeio(w);
    const h = harness(w);
    try {
      h.cores.lo.push(...lo);
      h.cores.hi.push(...hi);
      const p = projetor(h);
      await p.boot();
      assert.equal(retrato(p.state), retrato(dmFoldLogs(w.state(), lo, hi, w.ctx).state));
    } finally {
      fechar(h);
    }
  });

  it('meta.dm_interpreted carrega as três coordenadas do último lote commitado', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusMeio(w);
    const h = harness(w);
    try {
      h.cores.lo.push(...lo);
      h.cores.hi.push(...hi);
      const p = projetor(h);
      await p.boot();
      assert.deepEqual(h.view.dmInterpretedMarker(w.conversationId), {
        ordSum: p.state.interpretedOrdSum,
        loLength: lo.length,
        hiLength: hi.length,
      });
    } finally {
      fechar(h);
    }
  });

  it('dm_rejected_records: kind é NULL exatamente quando o cabeçalho não decodificou', async () => {
    const w = dmWorld();
    const h = harness(w);
    try {
      // `lo`: gênese boa, depois um envelope que não decodifica (IGNORED, estágio 1) e um
      // registro de outra conversa (REJECTED, estágio 2 — o cabeçalho decodificou).
      const outra = dmWorld('carol', 'dave');
      h.cores.lo.push(
        dmHello(w, w.lo),
        Buffer.from('nao é envelope nenhum'),
        dmRecord(w, w.lo, {
          kind: 'dm.message',
          authorSeq: 3,
          ack: 0,
          conversationKey: outra.conversationKey,
          payload: { content: 'x' },
        }),
      );
      h.cores.hi.push(dmHello(w, w.hi));
      await projetor(h).boot();

      const linhas = h.view
        .prepare('SELECT origin, idx, kind, reason FROM dm_rejected_records WHERE conversation_id = ? ORDER BY idx')
        .all(w.conversationId) as Array<{ origin: string; idx: number; kind: number | null; reason: string }>;
      assert.deepEqual(
        linhas.map((l) => [l.origin, l.idx, l.kind === null, l.reason]),
        [
          ['lo', 1, true, 'E_MALFORMED'],
          ['lo', 2, false, 'E_WRONG_COMMUNITY'],
        ],
      );
    } finally {
      fechar(h);
    }
  });

  it('§10.5 passo 6 — buraco de replicação para o lote, e não consome o outro lado', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusMeio(w);
    const h = harness(w);
    try {
      // `lo` tem um buraco no índice 1: o `length` conta, o bloco não está lá.
      h.cores.lo.push(lo[0] as Uint8Array, null);
      h.cores.hi.push(...hi);
      const p = projetor(h);
      await p.boot();
      // A gênese de `hi` (`ordSum` 1) passa: o piso de RD-4 para o bloco que falta em `lo` é
      // `ordSum` 2, e nada que chegue depois pode se inserir antes dela. Os outros registros
      // de `hi` (`ordSum` 3 e 4) ficam atrás da barreira.
      assert.equal(p.state.sides.lo.length, 1);
      assert.equal(p.state.sides.hi.length, 1);

      h.cores.lo.fill(1, lo[1] as Uint8Array);
      await p.catchUp();
      assert.equal(p.state.sides.lo.length, 2);
      assert.equal(p.state.sides.hi.length, 3, 'com o buraco preenchido, os dois lados andam');
    } finally {
      fechar(h);
    }
  });
});

// ─── §31.13 — o oráculo da reinterpretação ───────────────────────────────────────────────

describe('§31.13 — inserção retroativa: a projeção é função do par de logs', () => {
  it('empate de ordSum desempatado por autor: a recusa vira reação, e o hash bate', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusEmpate(w);
    const { hash: esperado, h: ref } = await referencia(w, lo, hi);

    // Chegada fora de ordem: `hi` inteiro primeiro, `lo` depois.
    const h = harness(w);
    try {
      h.cores.hi.push(...hi);
      const p = projetor(h);
      await p.boot();
      p.start();

      // Contrafactual: sem a mensagem, a reação é recusada e a linha de diagnóstico existe.
      const antes = h.view
        .prepare('SELECT COUNT(*) AS n FROM dm_rejected_records WHERE conversation_id = ?')
        .get(w.conversationId) as { n: number };
      assert.equal(antes.n, 1, 'a reação sem alvo é recusada — é isto que a reinterpretação desfaz');
      assert.notEqual(h.hash(), esperado, 'o oráculo precisa poder falhar');

      h.cores.lo.push(...lo);
      await p.catchUp();

      assert.equal(h.hash(), esperado, dmDumpText(h.view, w.conversationId));
      const sobrou = h.view
        .prepare('SELECT COUNT(*) AS n FROM dm_rejected_records WHERE conversation_id = ?')
        .get(w.conversationId) as { n: number };
      assert.equal(sobrou.n, 0, 'a linha de recusa antiga precisa SUMIR, não sobreviver');
      assert.equal(retrato(p.state), retrato(dmFoldLogs(w.state(), lo, hi, w.ctx).state));
    } finally {
      fechar(h, ref);
    }
  });

  it('dm.reordered{fromOrdSum} sai DEPOIS do commit, com a projeção já corrente', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusEmpate(w);
    const { hash: esperado, h: ref } = await referencia(w, lo, hi);
    const h = harness(w);
    try {
      let hashNoEvento: string | null = null;
      const p = projetor(h, {
        onEvent: (evs) => {
          h.eventos.push(...evs);
          if (evs.some((e) => e.topic === 'dm.reordered')) hashNoEvento = h.hash();
        },
      });
      h.cores.hi.push(...hi);
      await p.boot();
      h.cores.lo.push(...lo);
      await p.catchUp();

      const ev = h.eventos.filter((e) => e.topic === 'dm.reordered');
      assert.equal(ev.length, 1);
      // O ponto de inserção é a **gênese** de `lo` (`ordSum` 1), não a mensagem: quando o log
      // de `lo` chega inteiro, o primeiro registro dele já precede tudo o que `hi` escreveu.
      assert.deepEqual(ev[0]?.data, { conversationId: w.conversationId, fromOrdSum: 1 });
      // §10.7 — evento é sinal, e quem o recebe precisa achar no banco o que ele anuncia.
      assert.equal(hashNoEvento, esperado);
    } finally {
      fechar(h, ref);
    }
  });

  it('ACHADO-G14-03 — com snapshot e sem, a reinterpretação converge para o mesmo hash', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusMeio(w);
    const { hash: esperado, h: ref } = await referencia(w, lo, hi);
    const abertos: DmHarness[] = [ref];
    try {
      for (const intervalo of [1, 2, 3, 5, Number.MAX_SAFE_INTEGER]) {
        const h = harness(w);
        abertos.push(h);
        const p = projetor(h, { snapshotInterval: intervalo });
        // `lo` inteiro e a gênese de `hi`: a interpretação chega ao fim de `lo`…
        h.cores.lo.push(...lo);
        h.cores.hi.push(hi[0] as Uint8Array);
        await p.boot();
        assert.equal(p.state.interpretedOrdSum, 6);
        // …e então os registros de `hi` que caem no MEIO da ordem chegam.
        h.cores.hi.push(...hi.slice(1));
        await p.catchUp();
        assert.equal(h.hash(), esperado, `intervalo ${intervalo}: ${dmDumpText(h.view, w.conversationId)}`);
        assert.equal(retrato(p.state), retrato(dmFoldLogs(w.state(), lo, hi, w.ctx).state));
      }
    } finally {
      fechar(...abertos);
    }
  });

  it('o snapshot que deixou de ser prefixo da ordem canônica é descartado, não reusado', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusMeio(w);
    const { hash: esperado, h: ref } = await referencia(w, lo, hi);
    const h = harness(w);
    try {
      // Snapshot a cada 5: o único que existe fica em `ordSum` 5 (lo_length 5), depois do
      // ponto de inserção (3). Ele **não** pode ser recarregado.
      const p = projetor(h, { snapshotInterval: 5 });
      h.cores.lo.push(...lo);
      h.cores.hi.push(hi[0] as Uint8Array);
      await p.boot();
      const antes = loadDmSnapshot(h.view, w.conversationId, DM_BUILD_A);
      assert.ok(antes !== null && antes.interpretedOrdSum >= 5, 'o cenário exige snapshot adiante do ponto');

      h.cores.hi.push(...hi.slice(1));
      await p.catchUp();
      assert.equal(h.hash(), esperado, dmDumpText(h.view, w.conversationId));
    } finally {
      fechar(h, ref);
    }
  });

  it('fold_build_id trocado descarta o snapshot e reprojeta do zero (§10.6)', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusMeio(w);
    const { hash: esperado, h: ref } = await referencia(w, lo, hi);
    const dir = tempDirDm();
    try {
      const viewPath = path.join(dir, 'view.db');
      const view = openViewDb(viewPath);
      const cores = harness(w).cores;
      cores.lo.push(...lo);
      cores.hi.push(...hi);

      const a = new DmProjector(view, cores, w.ctx, {
        foldBuildId: DM_BUILD_A,
        snapshotInterval: 2,
        now: () => 1,
      });
      await a.boot();
      assert.equal(dmDumpHash(view, w.conversationId).hash, esperado);
      assert.ok(loadDmSnapshot(view, w.conversationId, DM_BUILD_A) !== null);
      assert.equal(loadDmSnapshot(view, w.conversationId, DM_BUILD_B), null, 'procedência que não bate ⇒ null');

      // Boot com outro binário do `dmFold`: o snapshot não é herdável, e o resultado é o mesmo.
      const b = new DmProjector(view, cores, w.ctx, {
        foldBuildId: DM_BUILD_B,
        snapshotInterval: 2,
        now: () => 1,
      });
      await b.boot();
      assert.equal(dmDumpHash(view, w.conversationId).hash, esperado);
      assert.equal(retrato(b.state), retrato(dmFoldLogs(w.state(), lo, hi, w.ctx).state));
      view.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
      fechar(ref);
    }
  });

  it('reprojetar a conversa do zero dá o mesmo hash — §28.4 teste 1, no escopo de §31.12', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusMeio(w);
    const h = harness(w);
    try {
      h.cores.lo.push(...lo);
      h.cores.hi.push(...hi);
      const p = projetor(h, { snapshotInterval: 2 });
      await p.boot();
      const antes = h.hash();
      await p.reproject();
      assert.equal(h.hash(), antes, dmDumpText(h.view, w.conversationId));
    } finally {
      fechar(h);
    }
  });
});

// ─── §31.7.1 — pânico, e o boot seguinte ─────────────────────────────────────────────────

// ─── §31.16.2 — os dois campos que só o projetor pode preencher ─────────────────────────

describe('§31.16.2 — `hasIncoming` e `dm.partialInterpretation`', () => {
  it('`dm.appended` carrega `hasIncoming` booleano, e o lote de dois lados faz o OU da faixa', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusEmpate(w);
    const h = harness(w);
    try {
      h.cores.lo.push(...lo);
      h.cores.hi.push(...hi);
      // `meuLado: 'lo'` — a mensagem de `lo` é minha, e nada de `hi` é `dm.message`.
      await projetor(h, { meuLado: 'lo' }).boot();
      const meus = h.eventos.filter((e) => e.topic === 'dm.appended');
      assert.equal(meus.length, 1, '§31.16.2 — um evento por lote, não um por registro');
      assert.deepEqual(Object.keys(meus[0]?.data ?? {}).sort(), [
        'conversationId',
        'fromOrdSum',
        'hasIncoming',
        'toOrdSum',
      ]);
      assert.equal(meus[0]?.data['hasIncoming'], false, 'a única mensagem do lote é minha');

      // O mesmo par de logs, lido do outro lado: agora a mensagem é entrante.
      const h2 = harness(w);
      try {
        h2.cores.lo.push(...lo);
        h2.cores.hi.push(...hi);
        await projetor(h2, { meuLado: 'hi' }).boot();
        const dele = h2.eventos.filter((e) => e.topic === 'dm.appended');
        assert.equal(dele[0]?.data['hasIncoming'], true);
      } finally {
        fechar(h2);
      }
    } finally {
      fechar(h);
    }
  });

  it('`kind` desconhecido emite `dm.partialInterpretation` com as listas, e só quando a lista cresce', async () => {
    const w = dmWorld();
    const h = harness(w);
    try {
      const estranho = (authorSeq: number, kindNumber: number): Buffer =>
        dmRecord(w, w.lo, { kind: 'dm.message', kindNumber, authorSeq, ack: 0, payload: { content: 'x' } });
      h.cores.hi.push(dmHello(w, w.hi));
      // Dois registros do MESMO kind desconhecido, depois um de outro: dois eventos, não três.
      h.cores.lo.push(dmHello(w, w.lo), estranho(2, 99), estranho(3, 99), estranho(4, 98));
      const p = projetor(h);
      await p.boot();

      const evs = h.eventos.filter((e) => e.topic === 'dm.partialInterpretation');
      assert.equal(evs.length, 1, 'um lote só, um evento só — a lista cresceu dentro dele');
      assert.deepEqual(evs[0]?.data, {
        conversationId: w.conversationId,
        unknownKinds: [98, 99],
        unknownVersions: [],
      });
      assert.equal(p.state.partialInterpretation, true);

      // Nada novo a aprender: o mesmo `kind` de novo não emite outro evento.
      h.cores.lo.push(estranho(5, 99));
      await p.catchUp();
      assert.equal(h.eventos.filter((e) => e.topic === 'dm.partialInterpretation').length, 1);
    } finally {
      fechar(h);
    }
  });

  it('a versão desconhecida entra em `unknownVersions`, e o snapshot a devolve', async () => {
    const w = dmWorld();
    const h = harness(w);
    try {
      h.cores.hi.push(dmHello(w, w.hi));
      h.cores.lo.push(
        dmHello(w, w.lo),
        dmRecord(w, w.lo, { kind: 'dm.message', v: 7, authorSeq: 2, ack: 0, payload: { content: 'x' } }),
      );
      const p = projetor(h, { snapshotInterval: 1 });
      await p.boot();
      assert.deepEqual(p.state.unknownVersions, [7]);

      const snap = loadDmSnapshot(h.view, w.conversationId, DM_BUILD_A);
      assert.deepEqual(snap?.state.unknownVersions, [7], 'o snapshot precisa carregar a lista');
    } finally {
      fechar(h);
    }
  });
});

describe('§31.7.1 — a rede de segurança do dmFold, vista do projetor', () => {
  it('um fold que lança vira IGNORED, marca dm_fold_panic e o boot seguinte reprojeta', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusMeio(w);
    const { hash: esperado, h: ref } = await referencia(w, lo, hi);
    const h = harness(w);
    try {
      h.cores.lo.push(...lo);
      h.cores.hi.push(...hi);
      let panico: { ordSum: number; kind: number | null } | null = null;
      let lancou = false;
      const p = projetor(h, {
        onPanic: (ordSum, kind) => {
          panico = { ordSum, kind };
        },
        fold: (state, rec, origin, index, ctx, metrics) => {
          if (origin === 'lo' && index === 2 && !lancou) {
            lancou = true;
            throw new Error('bug de implementação');
          }
          return dmFoldRecord(state, rec, origin, index, ctx, metrics);
        },
      });
      await p.boot();
      assert.ok(panico !== null, '§31.7.1 — o pânico é contado, nunca engolido');
      // O `fold` injetado lançou para FORA: não há `DmFoldResult`, e portanto não há `kind`.
      assert.equal((panico as { kind: number | null }).kind, null);
      assert.equal(h.view.dmFoldPanicOrdSum(w.conversationId), (panico as { ordSum: number }).ordSum);
      assert.equal(p.metrics.panic, 1);
      // A interpretação **continua**: um bug nunca vira perda de conversa.
      assert.equal(p.state.sides.lo.length, lo.length);

      // O marcador sobrevive ao processo, e o boot seguinte reprojeta (§10.5, §31.12).
      const q = projetor(h);
      await q.boot();
      assert.equal(h.view.dmFoldPanicOrdSum(w.conversationId), null, 'a reprojeção limpa o marcador');
      assert.equal(h.hash(), esperado, dmDumpText(h.view, w.conversationId));
    } finally {
      fechar(h, ref);
    }
  });
});

// ─── §31.19 (B78) — retomar do ponto de corte ─────────────────────────────────────────

describe('§31.19 regra 1/2 — o projetor retoma do corte, sem os blocos esquecidos (B78)', () => {
  /**
   * Antes do esquecimento: `lo` escreveu duas mensagens sem ter visto nada de `hi`, e `hi`
   * respondeu já tendo visto as três de `lo`. Depois: os blocos abaixo das marcas são
   * buracos (o `core.clear` de §31.19), e `lo` escreve de novo tendo visto só o `dm.hello`
   * de `hi` — um registro que, na ordem canônica, empata com a resposta esquecida de `hi` e
   * a precede pelo desempate de chave (§31.6).
   */
  function antesEDepois(w: DmWorld) {
    const lo = [
      dmHello(w, w.lo),
      dmRecord(w, w.lo, { kind: 'dm.message', authorSeq: 2, ack: 0, payload: { content: 'esquecida 1' } }),
      dmRecord(w, w.lo, { kind: 'dm.message', authorSeq: 3, ack: 0, payload: { content: 'esquecida 2' } }),
    ];
    const hi = [
      dmHello(w, w.hi),
      dmRecord(w, w.hi, { kind: 'dm.message', authorSeq: 2, ack: 3, payload: { content: 'resposta esquecida' } }),
    ];
    const nova = dmRecord(w, w.lo, { kind: 'dm.message', authorSeq: 4, ack: 1, payload: { content: 'depois do corte' } });
    return { lo, hi, nova };
  }

  // O prazo não é folga: sem o piso de `#lastRefOf`, este caso reinterpreta para sempre, e um
  // teste que trava não diz o que quebrou.
  it('um registro que cairia entre os esquecidos é projetado, sem reinterpretação em laço', { timeout: 15_000 }, async () => {
    const w = dmWorld();
    const { lo, hi, nova } = antesEDepois(w);

    // O estado no esquecimento, interpretado de verdade.
    const antes = harness(w);
    const p1 = projetor(antes);
    antes.cores.lo.push(...lo);
    antes.cores.hi.push(...hi);
    await p1.boot();
    assert.equal(p1.state.sides.lo.length, 3);
    assert.equal(p1.state.sides.hi.length, 2);
    const corte = lerCorte(serializarCorte(corteDoEstado(p1.state, { lo: 3, hi: 2 })));
    assert.notEqual(corte, null, 'o corte sobrevive à ida e volta pelo texto');
    antes.close();

    // Depois: os blocos esquecidos não existem mais nesta máquina.
    const depois = harness(w);
    depois.cores.lo.push(null, null, null);
    depois.cores.hi.push(null, null);
    const p2 = projetor(depois, { base: () => estadoDoCorte(corte!, w.ctx) });
    await p2.boot();
    p2.start();
    depois.cores.lo.push(nova);
    await p2.catchUp();

    const conteudos = (
      depois.view.prepare('SELECT content FROM dm_messages WHERE conversation_id = ?').all(w.conversationId) as Array<{
        content: string | null;
      }>
    ).map((r) => r.content);
    assert.deepEqual(conteudos, ['depois do corte'], 'só o que veio depois do corte é projetado');
    assert.equal(
      depois.eventos.some((e) => e.topic === 'dm.reordered'),
      false,
      'nada anterior ao corte é fronteira de inserção retroativa (§31.13)',
    );
    assert.equal(p2.state.sides.lo.length, 4);
    // Os participantes já são conhecidos pelo corte: o nome do par não some na retomada.
    const nomes = depois.view
      .prepare('SELECT display_name FROM dm_participants WHERE conversation_id = ? ORDER BY display_name')
      .all(w.conversationId) as Array<{ display_name: string }>;
    assert.equal(nomes.length, 2);
    assert.ok(nomes.every((n) => n.display_name.length > 0));
    p2.stop();
    depois.close();
  });

  it('corte ilegível ou de outra versão é ausente, nunca um estado inventado', () => {
    assert.equal(lerCorte(null), null);
    assert.equal(lerCorte('não é json'), null);
    assert.equal(lerCorte(JSON.stringify({ v: 2 })), null);
    const w = dmWorld();
    const bom = JSON.parse(serializarCorte(corteDoEstado(w.state(), { lo: 1, hi: 1 }))) as Record<string, unknown>;
    assert.notEqual(lerCorte(JSON.stringify(bom)), null);
    const semLado = { ...bom, sides: { lo: (bom['sides'] as Record<string, unknown>)['lo'] } };
    assert.equal(lerCorte(JSON.stringify(semLado)), null);
  });
});

describe('§31.6 / L-27 — `ackAhead` é relativo à ordem canônica, e só marca o que é provisório (B79)', () => {
  // A dúvida do B79 era se "o comprimento conhecido do log do par" devia ser o comprimento
  // físico do core em vez do que a dobra já interpretou. Não: um `ack` k legítimo garante,
  // pela causalidade de §31.6, que os registros 0..k−1 do par vêm ANTES na ordem canônica —
  // logo já foram interpretados quando este chega. E o comprimento físico depende do estado
  // da replicação, que não é entrada do `fold`: duas réplicas do mesmo par de logs
  // divergiriam (§31.1). Estes quatro casos fixam a semântica.
  const marcas = (lo: Buffer[], hi: Buffer[], w: DmWorld): Array<boolean | null> =>
    dmFoldLogs(w.state(), lo, hi, w.ctx).results.map((r) => (r as { ackAhead?: boolean }).ackAhead ?? null);

  function corpusReconhece(w: DmWorld, ack: number): { lo: Buffer[]; hi: Buffer[] } {
    const lo = [dmHello(w, w.lo), dmRecord(w, w.lo, { kind: 'dm.message', authorSeq: 2, ack: 0, payload: { content: 'lo-1' } })];
    const hi = [dmHello(w, w.hi), dmRecord(w, w.hi, { kind: 'dm.message', authorSeq: 2, ack, payload: { content: 'hi-1' } })];
    return { lo, hi };
  }

  it('ack legítimo, com os dois logs: nenhuma marca', () => {
    const w = dmWorld();
    const { lo, hi } = corpusReconhece(w, 2);
    assert.deepEqual(marcas(lo, hi, w), [null, null, null, null]);
  });

  it('ack mentiroso: marcado, com os dois logs inteiros', () => {
    const w = dmWorld();
    const { lo, hi } = corpusReconhece(w, 9);
    assert.equal(marcas(lo, hi, w).filter((m) => m === true).length, 1);
  });

  it('escrita concorrente com empate de ordSum: nenhum falso positivo', () => {
    const w = dmWorld();
    const lo = [dmHello(w, w.lo), dmRecord(w, w.lo, { kind: 'dm.message', authorSeq: 2, ack: 1, payload: { content: 'lo' } })];
    const hi = [dmHello(w, w.hi), dmRecord(w, w.hi, { kind: 'dm.message', authorSeq: 2, ack: 1, payload: { content: 'hi' } })];
    assert.deepEqual(marcas(lo, hi, w), [null, null, null, null]);
  });

  it('antes de o reconhecido chegar a marca acende, e a reinterpretação de §31.13 a apaga', async () => {
    const w = dmWorld();
    const { lo, hi } = corpusReconhece(w, 2);
    const h = harness(w);
    try {
      const ler = (): Array<{ content: string; ack_ahead: number }> =>
        h.view
          .prepare('SELECT content, ack_ahead FROM dm_messages WHERE conversation_id = ? ORDER BY ord_sum')
          .all(w.conversationId) as Array<{ content: string; ack_ahead: number }>;
      h.cores.hi.push(...hi);
      const p = projetor(h);
      await p.boot();
      p.start();
      // `hi-1` diz ter visto dois registros de `lo` que ainda não estão aqui: a posição dele
      // é provisória de fato, e a marca diz isso.
      assert.deepEqual(ler(), [{ content: 'hi-1', ack_ahead: 1 }]);

      h.cores.lo.push(...lo);
      await p.catchUp();
      // Eles chegaram, entraram antes (`ordSum` menor) e a reinterpretação recalculou a marca.
      assert.deepEqual(ler(), [
        { content: 'lo-1', ack_ahead: 0 },
        { content: 'hi-1', ack_ahead: 0 },
      ]);
    } finally {
      h.close();
    }
  });
});
