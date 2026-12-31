import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { openViewDb } from '../src/l0/view/index.ts';
import { encodeCursor, decodeCursor } from '../src/composition/queries.ts';
import { SearchService } from '../src/l2/search/service.ts';

describe('Fase 3 — Correções de Auditoria e Estabilização', () => {
  it('queries: decodeCursor rejeita cursor com escopo incompatível (E_BAD_CURSOR)', () => {
    const cursor = encodeCursor({ seq: 10, id: 'msg-1', scope: 'ch-geral' });
    assert.deepEqual(decodeCursor(cursor, 'ch-geral'), { seq: 10, id: 'msg-1' });

    assert.throws(
      () => decodeCursor(cursor, 'ch-outro'),
      (e: any) => e.code === 'E_BAD_CURSOR',
    );
  });

  it('SearchService: busca puramente filtrada não gera erro e executa sem MATCH', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'search-'));
    const viewDb = openViewDb(path.join(dir, 'view.db'));
    try {
      // Cria canal de texto (type 0) e insere mensagem
      viewDb.prepare(
        "INSERT INTO channels (community_id, id, category_id, type, name, rank, read_only_role_ids) VALUES ('c1', 'ch1', 'cat1', 0, 'geral', 'a', '[]')",
      ).run();
      viewDb.prepare(
        "INSERT INTO messages (id, community_id, channel_id, author_key, seq, content, author_ts, host_ts, clock_skewed, orphaned, pinned, hidden_by_ban) " +
          "VALUES ('m1', 'c1', 'ch1', 'author1', 1, 'mensagem teste', 1000, 1000, 0, 0, 1, 0)",
      ).run();

      const search = new SearchService({ view: viewDb, clock: { now: () => 1000 } });
      // Busca puramente filtrada (sem texto, match === null): consulta direto messages sem JOIN com messages_fts
      const res = search.search({
        communityId: 'c1',
        query: '',
        filters: { kind: 'pinned' },
        limitPerGroup: 10,
      });

      assert.equal(res.messages.length, 1);
      assert.equal(res.messages[0]?.id, 'm1');
    } finally {
      viewDb.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
