// `view` — L0. `view.db`: abre, recria no bump de schema, transação (§4, §3.3, §10.3, §10.4).
//
// Responsabilidade estrita: o arquivo, os PRAGMAs, o schema e a transação. **Nenhuma regra
// de domínio** — quem decide o que escrever é o `projector` (§4, §8.4). O `projector` é o
// único escritor (§21.1); este módulo não abre para mais ninguém.
//
// §3.3: "Abre `view.db`; se `schema_version` ≠ binário, agenda reprojeção total (§10.5)".
// Aqui a abertura **sinaliza** o descompasso (`schemaVersionMismatch()`); quem executa a
// reprojeção é o `projector` (`reproject()`), que é o módulo de §10.5.

import Database from 'better-sqlite3';

import {
  CS_TABLES,
  DM_TABLES,
  META_VIEW_SCHEMA_VERSION,
  SCHEMA,
} from './schema.ts';
import { Diario } from './diario.ts';

/**
 * A versão de schema deste binário (§10.3). Bump aqui = bump de `view_schema_version`, e o
 * boot seguinte reprojeta do zero (§10.5).
 *
 * `2` — `ftsIndexScope` entrou em §8.4 (a forma inversa do `ftsRemoveScope` do ban, H-20).
 * §8.4 é explícito: acrescentar uma forma é mudança de contrato com bump. O schema em si não
 * mudou de colunas; o que mudou foi o conteúdo derivável, e uma `view.db` da versão 1 tem o
 * índice de busca incompleto para todo autor que já teve ban revogado.
 * `3` — `observed_ops` passou a registrar a presença de cada operação `APPLIED` para a
 * reconciliação da outbox por `opId` (§11.6).
 * `4` — `message_links` ganhou produtor: o `fold` extrai os links do conteúdo em
 * `message.send`/`message.edit` e os remove no tombstone (§15.6.1, DR-38). O schema não
 * mudou de colunas; o que mudou foi o **conteúdo derivável**, e uma `view.db` da versão 3
 * tem a tabela vazia para toda mensagem já projetada — exatamente o caso que §10.5 resolve
 * reprojetando.
 * `5` — `channels` ganha `speech_mode`/`queue_turn_seconds` (emenda de 2026-08-28, §6.6
 * R-29). Aqui o schema MUDOU de colunas e o `ds_snapshot` da versão anterior carrega um
 * `Channel` sem os campos novos — reprojetar do zero é o que evita herdar snapshot
 * incompatível (§10.6).
 * `6` — as seis tabelas `dm_*` de §31.12 (B56). `view.db` é derivada, e §31.12 autoriza
 * `DROP` e refazer: uma `view.db` da versão 5 não tem tabela nenhuma de conversa direta, e o
 * `CREATE TABLE IF NOT EXISTS` sozinho deixaria o `ds_snapshot` da comunidade intacto sem
 * nunca projetar as conversas. O bump é o que faz o boot passar pelo `wipe` e reprojetar.
 * `7` — `messages_fts` passa a declarar `contentless_delete=1` (§10.3). Aqui a MUDANÇA é de
 * schema da tabela virtual, e o conteúdo herdado é pior que incompleto: numa `view.db` da
 * versão 6 a remoção nunca subtraiu termo nenhum, então o índice guarda o texto de toda
 * mensagem já deletada, oculta por ban ou órfã, além do conteúdo pré-edição de toda mensagem
 * editada. Reprojetar do zero é o único jeito de o índice voltar a casar com `messages`.
 * `8` — `channels` ganha `max_participants` (emenda de 2026-12-01, §6.6, B38). Mesmo caso
 * da versão 5: coluna nova, e um `ds_snapshot` anterior carrega `Channel` sem o campo.
 * `9` — cor livre e foto de perfil (emenda de 2026-12-08, §6.4.2): `members` ganha
 * `avatar_rgb`, `avatar_image_id` e `avatar_image`, `roles` ganha `color_rgb` e
 * `dm_participants` ganha as mesmas três de `members`. Registros antigos não mudam de
 * sentido; quem ganha é a projeção dos novos.
 * `10` — imagem da comunidade (emenda de 2026-12-24, §6.4.2): `communities` ganha
 * `icon_image_id` e `icon_image`.
 * `11` — `communities` perde `origin_community_id` e `successor_keys` (emenda de 2026-12-25,
 * §18.8): a sucessão saiu do produto.
 * `12` — a comunidade sem host único: a ordem pode mudar no fim, e o banco sabe voltar (`desfazer`,
 * `pontos`). Saem `observed_ops`, `ds_snapshot` e `communities.host_key`.
 * `13` — a conversa direta volta atrás do mesmo jeito: `dm_pontos` no lugar de `dm_ds_snapshot` e dos marcadores de
 * `meta`, e `desfazer.escopo` no lugar de `community_id`.
 * `14` — `communities.private_room` distingue as salas por convite, inclusive no histórico local.
 */
export const VIEW_SCHEMA_VERSION = '14';

/** O PRAGMA `synchronous` é por conexão, não por tabela — é a razão de dois bancos (§10.4). */
const PRAGMAS = [
  ['journal_mode', 'WAL'],
  ['synchronous', 'NORMAL'],
  ['foreign_keys', 'OFF'],
  ['busy_timeout', 5000],
  ['temp_store', 'MEMORY'],
  ['mmap_size', 268435456],
  ['cache_size', -32000],
] as const;

export type ViewStatement = {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
};

export type ViewDb = {
  readonly path: string;
  /** Transação com rollback em exceção — a "uma transação por lote" de §10.5. */
  transaction<T>(fn: () => T): T;
  prepare(sql: string): ViewStatement;
  exec(sql: string): void;
  /** Leitura de PRAGMA — para a paridade de §10.4 e para nada mais. */
  pragma(name: string): unknown;
  /** §10.5 passo 2 — `DROP`/recria **todas** as tabelas (`DS` snapshot, `CS`, FTS). */
  wipe(): void;
  metaGet(key: string): string | null;
  metaSet(key: string, value: string): void;
  /** §3.3 — `view_schema_version` ≠ binário ⇒ reprojeção total na agenda do boot. */
  schemaVersionMismatch(): boolean;
  /** O que permite voltar atrás na ordem de uma comunidade ou de uma conversa direta. */
  readonly diario: Diario;
  /**
   * §18.4 passo 6 (`removed.purge`) — apaga o que há desta comunidade: as tabelas de CS, o log de
   * recusas, o ponto salvo e o diário. O índice FTS é limpo na MESMA transação, pelo mesmo comando
   * contentless-delete do projector — linha de `messages` sem entrada no índice é lixo de busca órfão.
   */
  purgeCommunityData(communityId: string): void;
  /**
   * O mesmo para uma conversa direta (§31.12): as tabelas `dm_*`, as recusas, os pontos salvos e o diário dela.
   * Não há FTS a limpar, e nada em `manifest.db` é tocado.
   */
  purgeConversationData(conversationId: string): void;
  close(): void;
};

/** As consultas são sempre as mesmas, e preparar cada uma custa mais do que rodá-la. O teto é contra as que levam uma lista no texto. */
const PRONTAS_MAX = 500;

class ViewDbImpl implements ViewDb {
  readonly path: string;
  readonly #db: Database.Database;
  readonly #prontas = new Map<string, ViewStatement>();
  readonly diario: Diario;

  constructor(path: string) {
    this.path = path;
    this.#db = new Database(path);
    this.diario = new Diario(this.#db);
    for (const [k, v] of PRAGMAS) this.#db.pragma(`${k} = ${v}`);
    // §10.5 — um `view.db` de versão anterior **não** recebe o schema atual por cima: as
    // tabelas dele continuam na forma antiga (o `CREATE TABLE IF NOT EXISTS` não as toca), e
    // um índice novo sobre coluna nova falha nelas. Foi o que derrubou o boot de toda
    // instalação da 1.3.0 na 1.4.0: `idx_members_avatar` sobre `members` sem
    // `avatar_image_id`, a exceção engolida pelo shell e o boot quebrando adiante num `view`
    // nulo. Na versão antiga só se sinaliza (`schemaVersionMismatch()`); o `wipe()` do boot
    // (§10.5 passo 2) apaga e cria o schema inteiro.
    const gravada = this.#versaoGravada();
    if (gravada === null || gravada === VIEW_SCHEMA_VERSION) { this.#db.exec(SCHEMA); this.diario.instala(); }
    // §10.3.1 — `view_schema_version` é escrita "na criação e na recria do schema". O `exec`
    // acima **é** a criação, e só o `wipe()` carimbava: um `view.db` novo nascia reportando
    // `schemaVersionMismatch()`, e todo consumidor que não passasse pelo `wipe` do boot (§3.3)
    // reprojetava do `seq` 0 em **todo** boot — inclusive com um `ds_snapshot` válido na mão.
    // Só carimba quando não há versão nenhuma: uma versão ANTIGA tem de sobreviver, senão o
    // boot perde o bump que manda apagar e recriar (§10.5).
    if (gravada === null) this.metaSet(META_VIEW_SCHEMA_VERSION, VIEW_SCHEMA_VERSION);
  }

  /** A versão carimbada no arquivo, lida antes de qualquer `CREATE`; `null` sem `meta` ou sem carimbo. */
  #versaoGravada(): string | null {
    const temMeta = this.#db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
    return temMeta === undefined ? null : this.metaGet(META_VIEW_SCHEMA_VERSION);
  }

  transaction<T>(fn: () => T): T {
    return this.#db.transaction(fn)();
  }

  prepare(sql: string): ViewStatement {
    let s = this.#prontas.get(sql);
    if (s === undefined) {
      s = this.#db.prepare(sql) as ViewStatement;
      if (this.#prontas.size >= PRONTAS_MAX) this.#prontas.clear();
      this.#prontas.set(sql, s);
    }
    return s;
  }

  exec(sql: string): void {
    this.#db.exec(sql);
  }

  pragma(name: string): unknown {
    return this.#db.pragma(name);
  }

  wipe(): void {
    // §10.5: nada em `manifest.db` é tocado; `meta` cai junto e a versão volta a ser a do
    // binário — a reprojeção é o próprio estado limpo.
    this.transaction(() => {
      // Todas as que houver, e não só as deste binário: a versão anterior podia ter outras.
      const tabelas = this.#db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite!_%' ESCAPE '!' AND name NOT LIKE 'messages!_fts!_%' ESCAPE '!'").all() as { name: string }[];
      for (const { name } of tabelas) this.#db.exec(`DROP TABLE IF EXISTS "${name}"`);
      this.#db.exec(SCHEMA);
      this.diario.instala();
      this.metaSet(META_VIEW_SCHEMA_VERSION, VIEW_SCHEMA_VERSION);
    });
  }

  metaGet(key: string): string | null {
    const row = this.#db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  metaSet(key: string, value: string): void {
    this.#db
      .prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  schemaVersionMismatch(): boolean {
    return this.metaGet(META_VIEW_SCHEMA_VERSION) !== VIEW_SCHEMA_VERSION;
  }

  purgeConversationData(conversationId: string): void {
    const tx = this.#db.transaction(() => {
      this.diario.anota(null);
      for (const table of DM_TABLES) this.prepare(`DELETE FROM ${table} WHERE conversation_id = ?`).run(conversationId);
      this.prepare('DELETE FROM desfazer WHERE escopo = ?').run(conversationId);
    });
    tx();
  }

  purgeCommunityData(communityId: string): void {
    const tx = this.#db.transaction(() => {
      this.diario.anota(null);
      // Remoção do FTS ANTES de apagar `messages`: a consulta casa por `rowid` das linhas
      // ainda vivas. Com `contentless_delete=1` a forma é `DELETE FROM` (§10.3) — o comando
      // especial `'delete'` é recusado por essa tabela, e a forma antiga, além de recusada,
      // nunca subtraía termo nenhum.
      this.#db
        .prepare(
          'DELETE FROM messages_fts WHERE rowid IN (SELECT rowid FROM messages WHERE community_id = ?)',
        )
        .run(communityId);
      for (const table of CS_TABLES) {
        this.#db.prepare(`DELETE FROM ${table} WHERE community_id = ?`).run(communityId);
      }
      for (const table of ['rejected_records', 'pontos']) {
        this.#db.prepare(`DELETE FROM ${table} WHERE community_id = ?`).run(communityId);
      }
      this.#db.prepare('DELETE FROM desfazer WHERE escopo = ?').run(communityId);
    });
    tx();
  }

  close(): void {
    this.#db.close();
  }
}

/** Abre `view.db` com os PRAGMAs de §10.4 e o schema de §10.3. Não reprojeta sozinho. */
export function openViewDb(path: string): ViewDb {
  return new ViewDbImpl(path);
}

export { Diario } from './diario.ts';
export { dmDumpHash, dmDumpText, dumpHash, dumpText, type DumpResult } from './dump.ts';
export {
  ALL_TABLES,
  CS_TABLES,
  DM_CONTENT_TABLES,
  DM_KEY_COLS,
  DM_TABLES,
  KEY_COLS,
  META_GLOBAL_KEYS,
  META_OP_VERSION,
  META_VIEW_SCHEMA_VERSION,
  SCHEMA,
  TABELAS_DO_DIARIO,
  type CsTableName,
  type DmContentTableName,
} from './schema.ts';
