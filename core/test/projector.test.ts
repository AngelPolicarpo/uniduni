import { deserializeDs, serializeDs } from './helpers/projector.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { dumpHash, META_OP_VERSION, type ViewDb } from '../src/l0/view/index.ts';
import { genesis, joinMember, keypairFromSeed, makeRecord, type Genesis } from './helpers/world.ts';
import { BUILD_A, BUILD_B, projeta, setup } from './helpers/projector.ts';

function count(view: ViewDb, sql: string, ...p: unknown[]): number {
  return (view.prepare(sql).get(...p) as { n: number }).n;
}

function miniLog(): { log: import('../src/l1/fold/index.ts').RawRecord[]; g: Genesis } {
  const g = genesis();
  const membro = joinMember(g, 'ana');
  for (let i = 0; i < 12; i++) {
    g.world.submit({
      kind: 'message.send',
      author: membro,
      hostTs: 1_755_000_000_000 + 200 + i,
      payload: { channelId: g.channelId, content: `olá ${i}`, mentions: [] },
    });
  }
  // Cópia: o mundo continua sendo usado por alguns testes depois de a foto ser tirada.
  return { log: [...g.world.log], g };
}

const buildId = BUILD_A;

describe('projector — efeitos (§8.4) e a rede de segurança (§8.5)', () => {
  it('ban esconde e tira da FTS; revokeBan reexibe **e** reindexa (§8.4, H-20)', async () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    for (let i = 0; i < 4; i++) {
      g.world.submit({ kind: 'message.send', author: ana, hostTs: 1_755_000_000_000 + 300 + i, payload: { channelId: g.channelId, content: `mensagem ${i}`, mentions: [] } });
    }
    const alvoSeq = g.world.seq;
    g.world.submit({ kind: 'mod.ban', author: g.founder, hostTs: 1_755_000_000_000 + 400, payload: { targetKey: ana.publicKey, reason: 'teste' } });
    g.world.submit({ kind: 'mod.revokeBan', author: g.founder, hostTs: 1_755_000_000_000 + 401, payload: { targetKey: ana.publicKey } });
    const h = await setup(g.world.log);
    try {
      const ds = projeta(h);
      // ban: todas as mensagens de ana ocultas; revoke: reexibidas.
      const hidden = h.view.prepare('SELECT COUNT(*) AS n FROM messages WHERE community_id=? AND hidden_by_ban=1').get(h.communityId) as { n: number };
      assert.equal(hidden.n, 0);
      const banned = h.view.prepare('SELECT COUNT(*) AS n FROM bans WHERE community_id=? AND revoked_at IS NOT NULL').get(h.communityId) as { n: number };
      assert.equal(banned.n, 1);
      // §8.4 `ftsIndexScope`: o revoke devolve as quatro mensagens à busca. Era exatamente
      // isto que faltava — §18.2 promete reversibilidade, e sem a forma inversa as mensagens
      // voltavam às listagens e ficavam fora da busca para sempre.
      const fts = h.view.prepare('SELECT COUNT(*) AS n FROM messages_fts').get() as { n: number };
      assert.equal(fts.n, 4);
      const achadas = h.view
        .prepare("SELECT COUNT(*) AS n FROM messages_fts WHERE messages_fts MATCH 'mensagem'")
        .get() as { n: number };
      assert.equal(achadas.n, 4, 'as mensagens do banido perdoado precisam voltar à busca');
      // a auditoria registrou ban e revokeBan
      const audit = h.view.prepare('SELECT type FROM moderation_log WHERE community_id=? ORDER BY seq').all(h.communityId) as Array<{ type: string }>;
      assert.deepEqual(audit.map((a) => a.type), ['ban', 'revokeBan']);
      assert.ok(alvoSeq > 0);
    } finally {
      await h.close();
    }
  });

  it('R-28 — ban preventivo materializa a linha em `banned` sem mexer no `member_count`', async () => {
    const g = genesis();
    joinMember(g, 'ana');
    const forasteiro = keypairFromSeed('forasteiro-proj');
    g.world.submit({
      kind: 'mod.ban',
      author: g.founder,
      hostTs: 1_755_000_000_000 + 400,
      payload: { targetKey: forasteiro.publicKey, reason: 'preventivo' },
    });
    const h = await setup(g.world.log);
    try {
      const ds = projeta(h);

      const linha = h.view
        .prepare('SELECT display_name, banned, left_at, blobs_core_key FROM members WHERE community_id=? AND identity_key=?')
        .get(h.communityId, forasteiro.publicKey) as { display_name: string; banned: number; left_at: number | null; blobs_core_key: Buffer | null };
      assert.equal(linha.banned, 1);
      assert.equal(linha.left_at, null);
      assert.equal(linha.blobs_core_key, null, 'quem nunca entrou não publicou core de blobs');
      assert.equal(linha.display_name, forasteiro.publicKey.toString('hex').slice(0, 8));

      assert.equal(count(h.view, `SELECT COUNT(*) AS n FROM bans WHERE community_id='${h.communityId}' AND revoked_at IS NULL`), 1);
      // §8.4: a população de `memberCount` é `left_at IS NULL AND banned = 0` — fundador e ana.
      const c = h.view.prepare('SELECT member_count AS n FROM communities WHERE community_id=?').get(h.communityId) as { n: number };
      assert.equal(c.n, 2);

      // A marca `preBan` precisa sobreviver ao snapshot: é ela que impede o `member.join`
      // posterior de herdar o `joinedAt` do ban (R-28).
      const volta = deserializeDs(serializeDs(ds));
      assert.equal(volta.members.get(forasteiro.publicKey.toString('hex'))?.preBan, true);
      assert.deepEqual(deserializeDs(serializeDs(volta)), volta);

      assert.deepEqual(h.view.pragma('integrity_check'), [{ integrity_check: 'ok' }]);
    } finally {
      await h.close();
    }
  });

  it('a reindexação do revoke não ressuscita mensagem deletada nem órfã (§8.4)', async () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const seq = g.world.next(ana);
      g.world.submit({ kind: 'message.send', author: ana, authorSeq: seq, hostTs: 1_755_000_000_000 + 300 + i, payload: { channelId: g.channelId, content: `viva ${i}`, mentions: [] } });
      ids.push(g.world.id('message', ana, seq));
    }
    // Uma das três é apagada **antes** do ban: o tombstone zera `content` (§10.3, DR-17), e
    // reindexar por escopo não pode trazê-la de volta — o predicado é o complemento das três
    // remoções, não "tudo do autor".
    g.world.submit({ kind: 'message.delete', author: ana, hostTs: 1_755_000_000_000 + 350, payload: { messageId: ids[0] as string } });
    g.world.submit({ kind: 'mod.ban', author: g.founder, hostTs: 1_755_000_000_000 + 400, payload: { targetKey: ana.publicKey } });
    g.world.submit({ kind: 'mod.revokeBan', author: g.founder, hostTs: 1_755_000_000_000 + 401, payload: { targetKey: ana.publicKey } });
    const h = await setup(g.world.log);
    try {
      const ds = projeta(h);
      assert.equal(count(h.view, 'SELECT COUNT(*) AS n FROM messages_fts'), 2, 'a deletada voltou à busca');
      assert.deepEqual(h.view.pragma('integrity_check'), [{ integrity_check: 'ok' }]);
    } finally {
      await h.close();
    }
  });

  it('ban e revoke repetidos não duplicam linha na FTS — guarda de pertença nos dois sentidos', async () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    for (let i = 0; i < 3; i++) {
      g.world.submit({ kind: 'message.send', author: ana, hostTs: 1_755_000_000_000 + 300 + i, payload: { channelId: g.channelId, content: `eco ${i}`, mentions: [] } });
    }
    let ts = 1_755_000_000_000 + 400;
    for (let ciclo = 0; ciclo < 3; ciclo++) {
      g.world.submit({ kind: 'mod.ban', author: g.founder, hostTs: ts++, payload: { targetKey: ana.publicKey } });
      g.world.submit({ kind: 'mod.revokeBan', author: g.founder, hostTs: ts++, payload: { targetKey: ana.publicKey } });
    }
    const h = await setup(g.world.log);
    try {
      const ds = projeta(h);
      // Três mensagens, três ciclos: sem a guarda, a FTS teria 9 linhas para 3 rowids.
      assert.equal(count(h.view, 'SELECT COUNT(*) AS n FROM messages_fts'), 3);
      assert.deepEqual(h.view.pragma('integrity_check'), [{ integrity_check: 'ok' }]);
    } finally {
      await h.close();
    }
  });

  it('channel.delete orfana as mensagens e não as apaga (§8.4.1)', async () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    const w = g.world;
    const seqCat = w.next(g.founder);
    const cat2 = w.id('category', g.founder, seqCat);
    w.submit({ kind: 'category.create', author: g.founder, authorSeq: seqCat, hostTs: 1_755_000_000_000 + 299, payload: { name: 'ÁREA' } } as never);
    const seqCh = w.next(g.founder);
    const ch2 = w.id('channel', g.founder, seqCh);
    w.submit({ kind: 'channel.create', author: g.founder, authorSeq: seqCh, hostTs: 1_755_000_000_000 + 300, payload: { categoryId: cat2, type: 0, name: 'outro', readOnlyForRoleIds: [] } } as never);
    w.submit({ kind: 'message.send', author: ana, hostTs: 1_755_000_000_000 + 301, payload: { channelId: g.channelId, content: 'vai ser órfã', mentions: [] } });
    w.submit({ kind: 'channel.delete', author: g.founder, hostTs: 1_755_000_000_000 + 302, payload: { channelId: g.channelId } });
    const h = await setup(g.world.log);
    try {
      const ds = projeta(h);
      const orphaned = h.view.prepare('SELECT COUNT(*) AS n FROM messages WHERE community_id=? AND orphaned=1').get(h.communityId) as { n: number };
      assert.equal(orphaned.n, 1);
      const total = h.view.prepare('SELECT COUNT(*) AS n FROM messages WHERE community_id=?').get(h.communityId) as { n: number };
      assert.equal(total.n, 1); // não apagada
      const ch = h.view.prepare('SELECT deleted_at FROM channels WHERE community_id=?').get(h.communityId) as { deleted_at: number };
      assert.ok(ch.deleted_at !== null);
      assert.ok(ch2 !== undefined);
    } finally {
      await h.close();
    }
  });

  it('ban repetido não corrompe a FTS contentless-delete', async () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    for (let i = 0; i < 3; i++) {
      g.world.submit({ kind: 'message.send', author: ana, hostTs: 1_755_000_000_000 + 300 + i, payload: { channelId: g.channelId, content: `alvo ${i}`, mentions: [] } });
    }
    g.world.submit({ kind: 'mod.ban', author: g.founder, hostTs: 1_755_000_000_000 + 400, payload: { targetKey: ana.publicKey } });
    g.world.submit({ kind: 'mod.revokeBan', author: g.founder, hostTs: 1_755_000_000_000 + 401, payload: { targetKey: ana.publicKey } });
    g.world.submit({ kind: 'mod.ban', author: g.founder, hostTs: 1_755_000_000_000 + 402, payload: { targetKey: ana.publicKey } });
    g.world.submit({ kind: 'mod.revokeBan', author: g.founder, hostTs: 1_755_000_000_000 + 403, payload: { targetKey: ana.publicKey } });
    g.world.submit({ kind: 'mod.ban', author: g.founder, hostTs: 1_755_000_000_000 + 404, payload: { targetKey: ana.publicKey } });
    const h = await setup(g.world.log);
    try {
      const ds = projeta(h);
      const integridade = h.view.pragma('integrity_check');
      assert.deepEqual(integridade, [{ integrity_check: 'ok' }]);
      const fts = h.view.prepare('SELECT COUNT(*) AS n FROM messages_fts').get() as { n: number };
      assert.equal(fts.n, 0); // ocultas e fora do índice
    } finally {
      await h.close();
    }
  });
});
