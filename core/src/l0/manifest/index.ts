// `manifest` — L0. Estado local durável de §10.2 e §11.2.
//
// Este módulo conhece apenas armazenamento local: o que é desta instalação e não se refaz a partir dos
// registros da comunidade. A regra de domínio vive em L2.

import Database from 'better-sqlite3';
import crypto from 'node:crypto';

/** O que esta pessoa é, daqui, numa comunidade. */
export type EstadoDaComunidade =
  /** O pedido de entrada foi feito e ainda não valeu na ordem de todos. */
  | 'entrando'
  | 'dentro'
  /** A pessoa saiu. Continua aberta em segundo plano até a saída chegar aos outros. */
  | 'saindo'
  /** Saiu, foi tirada, ou a comunidade acabou. O que há aqui é só leitura. */
  | 'fora';

export type CommunityRow = {
  readonly community_id: string;
  /** Onde estão os registros e a cadeia dela, dentro da pasta dos registros. O nome é sorteado. */
  readonly pasta: string;
  readonly estado: EstadoDaComunidade;
  readonly joined_at: number;
  readonly left_at: number | null;
  readonly removed_reason: string | null;
  readonly retain_until: number | null;
  /** O pedido de entrada, enquanto a entrada não está confirmada. */
  readonly pedido: string | null;
  /** O nome e o ícone que se conhecia antes de entrar: `{name, iconColor, iconEmoji?}`. */
  readonly previa: string | null;
};

/** Uma ação que a pessoa fez e que ainda não está no registro dela. */
export type FilaRow = {
  readonly local_seq: number;
  /** Nome sorteado aqui: a ação só ganha o seu ao ser assinada. */
  readonly op_id: string;
  readonly community_id: string;
  readonly channel_id: string | null;
  readonly kind: string;
  readonly payload: Buffer;
  readonly client_ref: string | null;
  /** Quando a pessoa a fez. É a hora que vai no registro. */
  readonly created_at: number;
  /**
   * O número com que ela ia ser gravada. Se o app fechar entre guardar isto e gravar, é por ele que se descobre se
   * chegou a gravar: sem ele, ou a mensagem se perdia ou saía duas vezes.
   */
  readonly numero: number | null;
  readonly state: 'queued' | 'failed';
  readonly last_error: string | null;
};

/** §11.2 — o que se sabe de uma escrita pelo nome que a tela lhe deu: ela espera na fila, ou já foi gravada. */
export type JaPosta = {
  readonly opId: string;
  readonly aceita: { readonly messageId: string | null; readonly channelId: string | null } | null;
};

/**
 * §27.4 — quantas escritas gravadas `local_accepted` lembra por comunidade. A tela só repete a que ficou sem resposta quando
 * o núcleo reiniciou: o número só precisa passar das que se fazem nesse intervalo.
 */
export const ACEITES_LEMBRADOS_POR_COMUNIDADE = 100;
/** O mesmo, por conversa direta. */
const DM_LEMBRADAS = 100;

export type FilaInput = {
  readonly opId: string;
  readonly communityId: string;
  readonly channelId: string | null;
  readonly kind: string;
  readonly payload: Buffer;
  readonly clientRef: string | null;
  readonly createdAt: number;
  readonly numero?: number | null;
};

/** Até onde a pessoa leu um canal: a posição, e a mensagem que estava nela. */
export type ReadStateRow = {
  readonly lastReadSeq: number;
  /** A posição muda quando algo antigo entra no meio; a mensagem, não. */
  readonly lastReadId: string | null;
  readonly firstUnreadSeq: number | null;
  readonly unreadCount: number;
  readonly pendingMentions: number;
};

/** §31.12 — os cinco estados de `dm_conversations.state`. A transição é de L2 (§31.9). */
export type DmConversationState = 'pending-out' | 'pending-in' | 'accepted' | 'blocked' | 'left';

export type DmConversationInput = {
  readonly conversationId: string;
  readonly peerKey: Buffer;
  readonly selfCoreKey: Buffer;
  readonly selfCoreSeedEnc?: Buffer | null;
  readonly peerCoreKey?: Buffer | null;
  readonly state: DmConversationState;
  readonly createdAt: number;
  readonly acceptedAt?: number | null;
  readonly blockedAt?: number | null;
  readonly selfHighWater: number;
  readonly forgottenSelfLength?: number | null;
  readonly forgottenPeerLength?: number | null;
  readonly removedAt?: number | null;
  readonly retainUntil?: number | null;
  /** §31.19 regra 2 (emenda de 2026-11-28, B78) — o ponto de corte, opaco aqui (L1 o define). */
  readonly forgetCut?: string | null;
  /**
   * §31.13 (emenda de 2026-12-25) — a conversa nasce sem saber o que já foi escrito nela. Só vale
   * na **criação** da linha: vai no mesmo `INSERT`, para não existir conversa sem a marca que
   * deveria ter, e a atualização de estado não a toca.
   */
  readonly unconfirmedAt?: number | null;
};

export type DmConversationRow = {
  readonly conversation_id: string;
  readonly peer_key: Buffer;
  readonly self_core_key: Buffer;
  readonly self_core_seed_enc: Buffer | null;
  readonly peer_core_key: Buffer | null;
  readonly state: DmConversationState;
  readonly created_at: number;
  readonly accepted_at: number | null;
  readonly blocked_at: number | null;
  readonly self_high_water: number;
  readonly forgotten_self_length: number | null;
  readonly forgotten_peer_length: number | null;
  readonly removed_at: number | null;
  readonly retain_until: number | null;
  readonly forget_cut: string | null;
  /** §31.19 — quantos registros a outra ponta já disse ter escrito. Só `dmDisse` o grava. */
  readonly peer_said?: number | null;
  /** §31.11 — quantos dos meus ela disse ter recebido. Só `dmEntregou` o grava. */
  readonly delivered_up_to?: number | null;
  /**
   * §31.13 (emenda de 2026-12-02, B70) — quando o hypercore achou o próprio core desta conversa
   * divergente. Fora de `DmConversationInput` de propósito: o upsert de estado não o toca, e
   * só `marcarDmBifurcada` o grava ou apaga.
   */
  readonly forked_at?: number | null;
  /**
   * §31.13 (emenda de 2026-12-25) — a identidade veio de um backup, e o par ainda não disse o que
   * tem do meu log nesta conversa. Enquanto não disser, escrever pode repetir um índice.
   */
  readonly log_unconfirmed_at?: number | null;
  /** §31.14 (emenda de 2026-12-25) — o mesmo, para o meu core de anexos nesta conversa. */
  readonly blobs_unconfirmed_at?: number | null;
};

export type DmReadStateRow = {
  readonly conversation_id: string;
  /** Até que registro da outra pessoa já li, contado como `author_seq` (§31.12). `0`: nada. */
  readonly read_up_to: number;
  readonly unread_count: number;
};

const PRAGMAS: readonly (readonly [string, string | number])[] = [
  ['journal_mode', 'WAL'],
  ['synchronous', 'FULL'],
  ['foreign_keys', 'OFF'],
  ['busy_timeout', 5000],
  ['temp_store', 'MEMORY'],
  ['cache_size', -8000],
];

const SCHEMA = `
-- O que a pessoa fez e ainda não pôde ser gravado no registro dela: ela está entrando, ou o disco encheu.
CREATE TABLE IF NOT EXISTS local_queue (
  local_seq INTEGER PRIMARY KEY AUTOINCREMENT,
  op_id TEXT UNIQUE NOT NULL,
  community_id TEXT NOT NULL,
  channel_id TEXT,
  kind TEXT NOT NULL,
  payload BLOB NOT NULL,
  client_ref TEXT,
  created_at INT NOT NULL,
  numero INT,
  state TEXT NOT NULL DEFAULT 'queued',
  last_error TEXT);
CREATE INDEX IF NOT EXISTS idx_queue_community ON local_queue(community_id, local_seq);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS secrets (
  name TEXT PRIMARY KEY,
  ciphertext BLOB NOT NULL,
  nonce BLOB
);

CREATE TABLE IF NOT EXISTS communities (
  community_id TEXT PRIMARY KEY,
  pasta TEXT UNIQUE NOT NULL,
  estado TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  left_at INTEGER,
  removed_reason TEXT,
  retain_until INTEGER,
  pedido TEXT,
  previa TEXT
);

CREATE TABLE IF NOT EXISTS member_blobs_core (
  community_id TEXT PRIMARY KEY,
  core_key BLOB,
  secret_seed_enc BLOB
);

CREATE TABLE IF NOT EXISTS invite_secrets (
  invite_public_key BLOB PRIMARY KEY,
  community_id TEXT,
  secret BLOB,
  label TEXT
);

CREATE TABLE IF NOT EXISTS local_read_state (
  community_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  last_read_seq INTEGER NOT NULL,
  first_unread_seq INTEGER,
  unread_count INTEGER NOT NULL,
  pending_mentions INTEGER NOT NULL,
  last_read_id TEXT,
  PRIMARY KEY (community_id, channel_id)
);

-- Mensagens que entraram ANTES do ponto já lido: quem as escreveu estava sem conexão. Pela posição
-- nasceriam lidas, sem ninguém ver. Ficam aqui até a pessoa ler o canal.
CREATE TABLE IF NOT EXISTS local_late (
  community_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  thread_id TEXT,
  PRIMARY KEY (community_id, message_id)
);

CREATE TABLE IF NOT EXISTS local_thread_read_state (
  community_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  last_read_seq INTEGER NOT NULL,
  unread_count INTEGER NOT NULL,
  last_read_id TEXT,
  PRIMARY KEY (community_id, thread_id)
);

CREATE TABLE IF NOT EXISTS local_channel_pref (
  channel_id TEXT PRIMARY KEY,
  muted INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS local_community_pref (
  community_id TEXT PRIMARY KEY,
  notification_level TEXT,
  collapsed_categories TEXT,
  recent_channels TEXT
);

CREATE TABLE IF NOT EXISTS local_navigation (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- §11.2 — o que já foi gravado, pelo nome que a tela deu ('client_ref'), na MESMA transação que
-- tira a linha de 'local_queue'. Quando o núcleo reinicia com um pedido no ar, a tela o repete com
-- o mesmo nome, e é por aqui que ele não é gravado duas vezes. Guarda as últimas
-- ACEITES_LEMBRADOS_POR_COMUNIDADE.
CREATE TABLE IF NOT EXISTS local_accepted (
  community_id TEXT NOT NULL,
  client_ref TEXT NOT NULL,
  op_id TEXT NOT NULL,
  message_id TEXT,
  channel_id TEXT,
  accepted_at INTEGER NOT NULL,
  PRIMARY KEY (community_id, client_ref)
);

CREATE TABLE IF NOT EXISTS local_device_pref (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_participant_volume (
  community_id TEXT NOT NULL,
  identity_key BLOB NOT NULL,
  volume INTEGER NOT NULL,
  PRIMARY KEY (community_id, identity_key)
);

CREATE TABLE IF NOT EXISTS local_blob_keep (
  resource TEXT PRIMARY KEY,
  keep INTEGER NOT NULL CHECK (keep IN (0, 1))
);
CREATE TABLE IF NOT EXISTS local_blob_cache (
  blobs_core_key BLOB NOT NULL,
  blob_id_hex TEXT NOT NULL,
  bytes_downloaded INTEGER NOT NULL,
  state TEXT NOT NULL,
  path TEXT,
  verified_at INTEGER,
  declared_size INTEGER,
  escopo TEXT,
  block_offset INTEGER,
  block_length INTEGER,
  PRIMARY KEY (blobs_core_key, blob_id_hex)
);

CREATE TABLE IF NOT EXISTS local_blob_staging (
  ticket_id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  bytes_written INTEGER NOT NULL,
  rolling_hash_state BLOB,
  state TEXT NOT NULL,
  community_id TEXT,
  size_bytes INTEGER,
  name TEXT,
  kind INTEGER,
  hash BLOB,
  created_at INTEGER
);

-- ─── §31.12 — conversa direta (LS, nunca apagado por reprojeção) ───────────────────────
--
-- As três tabelas de manifest.db. Elas NÃO seguem a regra de view.db: aqui o banco é
-- Estado Local, synchronous=FULL, e nada disto é recomputável do log. dm_conversations é
-- **a enumeração autoritativa de conversas** (§31.12), e self_high_water é a detecção de
-- perda local de §31.13 — B56 cria a coluna; quem a escreve antes de cada append é B57.
--
-- Não existe dm_author_seq (§31.12): o contador é core.length + 1, recuperado do próprio
-- core no boot (RD-3). Uma tabela a menos do que a comunidade precisa.

CREATE TABLE IF NOT EXISTS dm_conversations (
  conversation_id TEXT PRIMARY KEY,
  peer_key BLOB NOT NULL,
  self_core_key BLOB NOT NULL,
  self_core_seed_enc BLOB,
  peer_core_key BLOB,
  state TEXT NOT NULL,
  created_at INT NOT NULL,
  accepted_at INT,
  blocked_at INT,
  self_high_water INT NOT NULL,
  forgotten_self_length INT,
  forgotten_peer_length INT,
  removed_at INT,
  retain_until INT,
  forget_cut TEXT,
  peer_said INT,
  delivered_up_to INT,
  forked_at INT,
  log_unconfirmed_at INT,
  blobs_unconfirmed_at INT
);
CREATE INDEX IF NOT EXISTS idx_dm_conv_peer ON dm_conversations(peer_key);
CREATE INDEX IF NOT EXISTS idx_dm_conv_state ON dm_conversations(state);

CREATE TABLE IF NOT EXISTS dm_local_read_state (
  conversation_id TEXT PRIMARY KEY,
  read_up_to INT NOT NULL,
  unread_count INT NOT NULL
);

-- O que mandei gravar em cada conversa, pelo nome que a tela deu, e em que lugar do meu registro.
-- Entra antes de gravar: se o lugar existe, foi gravado.
CREATE TABLE IF NOT EXISTS dm_local_written (
  conversation_id TEXT NOT NULL,
  client_ref TEXT NOT NULL,
  idx INT NOT NULL,
  PRIMARY KEY (conversation_id, client_ref)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS dm_prefs (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/**
 * `4` — a comunidade deixa de ter um computador que a hospeda. O que muda de forma são as tabelas que
 * só faziam sentido com ele: a de comunidades, a fila e os contadores. O número existe para que um
 * binário mais velho recuse abrir um banco mais novo.
 */
export const MANIFEST_SCHEMA_VERSION = '4';

export class ManifestDb {
  readonly #db: Database.Database;
  /** Caminho do arquivo — o que `db.maintenance` precisa para medir o WAL (§22.2). */
  readonly path: string;

  constructor(path: string) {
    this.path = path;
    this.#db = new Database(path);
    for (const [key, value] of PRAGMAS) this.#db.pragma(`${key} = ${value}`);
    // As comunidades do formato antigo tinham um só registro, escrito por quem hospedava. Não há como continuá-las
    // aqui. As linhas ficam guardadas com outro nome, e os arquivos, onde estavam.
    const antigas = this.#db.pragma('table_info(communities)') as Array<{ name: string }>;
    if (antigas.some((c) => c.name === 'core_key')) this.#db.exec('ALTER TABLE communities RENAME TO communities_antigas');
    // A marca antiga era um lugar na conversa, e dele não se tira quantas mensagens da outra pessoa já foram lidas.
    const marca = this.#db.pragma('table_info(dm_local_read_state)') as Array<{ name: string }>;
    if (marca.some((c) => c.name === 'last_read_ord_sum')) this.#db.exec('DROP TABLE dm_local_read_state');
    this.#db.exec(SCHEMA);
    for (const tabela of ['local_read_state', 'local_thread_read_state']) {
      const colunas = this.#db.pragma(`table_info(${tabela})`) as Array<{ name: string }>;
      if (!colunas.some((c) => c.name === 'last_read_id')) this.#db.exec(`ALTER TABLE ${tabela} ADD COLUMN last_read_id TEXT`);
    }
    // De onde é cada arquivo baixado e que faixa ele ocupa: sem isso, não se sabe a quem entregá-lo nem o que apagar.
    const cache = new Set((this.#db.pragma('table_info(local_blob_cache)') as Array<{ name: string }>).map((c) => c.name));
    for (const [coluna, tipo] of [['escopo', 'TEXT'], ['block_offset', 'INTEGER'], ['block_length', 'INTEGER']] as const) {
      if (!cache.has(coluna)) this.#db.exec(`ALTER TABLE local_blob_cache ADD COLUMN ${coluna} ${tipo}`);
    }
    // Migração incremental de fase 5 — staging por ticket (A15) + ownership por autor (A09)
    // DBs criados antes de 4709493 têm local_blob_staging com 5 colunas; novos têm 11.
    // ALTER é idempotente e preserva dados existentes.
    const stagingCols = this.#db.pragma('table_info(local_blob_staging)') as Array<{ name: string }>;
    const stagingNames = new Set(stagingCols.map((c) => c.name));
    const addStagingCol = (col: string, def: string): void => {
      if (!stagingNames.has(col)) this.#db.exec(`ALTER TABLE local_blob_staging ADD COLUMN ${col} ${def}`);
    };
    addStagingCol('community_id', 'TEXT');
    addStagingCol('size_bytes', 'INTEGER');
    addStagingCol('name', 'TEXT');
    addStagingCol('kind', 'INTEGER');
    addStagingCol('hash', 'BLOB');
    addStagingCol('created_at', 'INTEGER');
    // §13.5/§22.4 — a faixa de blocos que o stage escreveu no core do autor; é o que deixa
    // o `core.clear` do GC preciso (anexos vivos no mesmo core não são tocados).
    addStagingCol('blob_ranges', 'TEXT');
    // §31.19 regra 2 (emenda de 2026-11-28, B78) — o ponto de corte de uma conversa esquecida.
    // Coluna anulável, acrescentada como as de staging: um binário mais velho a ignora, então
    // não há bump de versão que o impeça de abrir este banco.
    const dmConvCols = new Set((this.#db.pragma('table_info(dm_conversations)') as Array<{ name: string }>).map((c) => c.name));
    if (!dmConvCols.has('forget_cut')) this.#db.exec('ALTER TABLE dm_conversations ADD COLUMN forget_cut TEXT');
    if (!dmConvCols.has('peer_said')) this.#db.exec('ALTER TABLE dm_conversations ADD COLUMN peer_said INT');
    if (!dmConvCols.has('delivered_up_to')) this.#db.exec('ALTER TABLE dm_conversations ADD COLUMN delivered_up_to INT');
    if (!dmConvCols.has('forked_at')) this.#db.exec('ALTER TABLE dm_conversations ADD COLUMN forked_at INT');
    // §31.13 e §31.14 (emenda de 2026-12-25) — idem.
    if (!dmConvCols.has('log_unconfirmed_at')) this.#db.exec('ALTER TABLE dm_conversations ADD COLUMN log_unconfirmed_at INT');
    if (!dmConvCols.has('blobs_unconfirmed_at')) this.#db.exec('ALTER TABLE dm_conversations ADD COLUMN blobs_unconfirmed_at INT');
    const version = this.metaGet('manifest_schema_version');
    if (version !== null && Number(version) > Number(MANIFEST_SCHEMA_VERSION)) {
      throw Object.assign(new Error('manifest schema is ahead of this binary'), { code: 'E_SCHEMA_AHEAD' });
    }
    if (version !== MANIFEST_SCHEMA_VERSION) this.metaSet('manifest_schema_version', MANIFEST_SCHEMA_VERSION);
  }

  get raw(): Database.Database {
    return this.#db;
  }

  pragma(name: string): unknown {
    return this.#db.pragma(name);
  }

  // --- local_queue (§11.2) ---------------------------------------------------------

  /** Guarda uma ação antes de gravá-la no registro. `false`: já estava aqui. */
  enfileira(item: FilaInput): boolean {
    return (
      this.#db
        .prepare(
          'INSERT OR IGNORE INTO local_queue(op_id, community_id, channel_id, kind, payload, client_ref, created_at, numero) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(item.opId, item.communityId, item.channelId, item.kind, item.payload, item.clientRef, item.createdAt, item.numero ?? null).changes > 0
    );
  }

  /** O número com que ela vai ser gravada, guardado antes de gravar. */
  numeraDaFila(opId: string, numero: number): void {
    this.#db.prepare('UPDATE local_queue SET numero = ? WHERE op_id = ?').run(numero, opId);
  }

  falhouNaFila(opId: string, motivo: string): void {
    this.#db.prepare("UPDATE local_queue SET state = 'failed', last_error = ?, numero = NULL WHERE op_id = ?").run(motivo, opId);
  }

  /** De novo à espera, com a hora de agora: quem repete está escrevendo agora. */
  repeteDaFila(opId: string, agora: number): boolean {
    return (
      this.#db
        .prepare("UPDATE local_queue SET state = 'queued', last_error = NULL, numero = NULL, created_at = ? WHERE op_id = ? AND state = 'failed'")
        .run(agora, opId).changes > 0
    );
  }

  daFila(opId: string): FilaRow | null {
    return (this.#db.prepare('SELECT * FROM local_queue WHERE op_id = ?').get(opId) as FilaRow | undefined) ?? null;
  }

  fila(communityId: string): FilaRow[] {
    return this.#db.prepare('SELECT * FROM local_queue WHERE community_id = ? ORDER BY local_seq').all(communityId) as FilaRow[];
  }

  contaDaFila(communityId?: string): number {
    const row = (
      communityId === undefined
        ? this.#db.prepare("SELECT COUNT(*) AS n FROM local_queue WHERE state = 'queued'").get()
        : this.#db.prepare("SELECT COUNT(*) AS n FROM local_queue WHERE community_id = ? AND state = 'queued'").get(communityId)
    ) as { n: number };
    return row.n;
  }

  tiraDaFila(opId: string): boolean {
    return this.#db.prepare('DELETE FROM local_queue WHERE op_id = ?').run(opId).changes > 0;
  }

  /**
   * §11.6 — a ação está no registro. Sai da fila e, se tinha `client_ref`, entra em `local_accepted` na MESMA transação:
   * um crash entre as duas a deixaria fora das duas, e o pedido repetido a gravaria outra vez. Poda as mais antigas da
   * comunidade.
   */
  aceitaDaFila(
    row: Pick<FilaRow, 'community_id' | 'client_ref' | 'op_id'>,
    alvo: { readonly messageId: string | null; readonly channelId: string | null },
    at: number,
  ): void {
    const tx = this.#db.transaction(() => {
      this.#db.prepare('DELETE FROM local_queue WHERE op_id = ?').run(row.op_id);
      if (row.client_ref === null) return;
      this.#db
        .prepare(
          'INSERT OR REPLACE INTO local_accepted(community_id, client_ref, op_id, message_id, channel_id, accepted_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(row.community_id, row.client_ref, row.op_id, alvo.messageId, alvo.channelId, at);
      this.#db
        .prepare(
          'DELETE FROM local_accepted WHERE community_id = ? AND rowid NOT IN (SELECT rowid FROM local_accepted WHERE community_id = ? ORDER BY rowid DESC LIMIT ?)',
        )
        .run(row.community_id, row.community_id, ACEITES_LEMBRADOS_POR_COMUNIDADE);
    });
    tx();
  }

  /** A mensagem que valia aqui deixou de valer: quem a manda de novo, com o mesmo nome, está mandando outra. */
  esqueceAceita(communityId: string, messageId: string): void {
    this.#db.prepare('DELETE FROM local_accepted WHERE community_id = ? AND message_id = ?').run(communityId, messageId);
  }

  /** O que a tela mandou com este nome já está aqui? */
  jaPosta(communityId: string, clientRef: string): JaPosta | null {
    const feita = this.#db
      .prepare('SELECT op_id, message_id, channel_id FROM local_accepted WHERE community_id = ? AND client_ref = ?')
      .get(communityId, clientRef) as { op_id: string; message_id: string | null; channel_id: string | null } | undefined;
    if (feita !== undefined) return { opId: feita.op_id, aceita: { messageId: feita.message_id, channelId: feita.channel_id } };
    const espera = this.#db
      .prepare('SELECT op_id FROM local_queue WHERE community_id = ? AND client_ref = ?')
      .get(communityId, clientRef) as { op_id: string } | undefined;
    return espera === undefined ? null : { opId: espera.op_id, aceita: null };
  }

  metaGet(key: string): string | null {
    const row = this.#db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  metaSet(key: string, value: string): void {
    this.#db
      .prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  // --- secrets (§10.2) -----------------------------------------------------------

  setSecret(name: string, ciphertext: Buffer, nonce: Buffer | null = null): void {
    this.#db
      .prepare('INSERT INTO secrets(name, ciphertext, nonce) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET ciphertext = excluded.ciphertext, nonce = excluded.nonce')
      .run(name, ciphertext, nonce);
  }

  getSecret(name: string): { ciphertext: Buffer; nonce: Buffer | null } | null {
    const row = this.#db.prepare('SELECT ciphertext, nonce FROM secrets WHERE name = ?').get(name) as
      | { ciphertext: Buffer; nonce: Buffer | null }
      | undefined;
    return row ?? null;
  }

  deleteSecret(name: string): void {
    this.#db.prepare('DELETE FROM secrets WHERE name = ?').run(name);
  }

  hasSecret(name: string): boolean {
    const row = this.#db.prepare('SELECT 1 FROM secrets WHERE name = ?').get(name) as unknown | undefined;
    return row !== undefined;
  }

  // --- wipe_state (§18.6, §10.8) ------------------------------------------------

  getWipeState(): string {
    return this.metaGet('wipe_state') ?? 'none';
  }

  setWipeState(state: string): void {
    this.metaSet('wipe_state', state);
  }

  // --- install_id (§10.8) ------------------------------------------------------

  getInstallId(): string | null {
    return this.metaGet('install_id');
  }

  setInstallId(id: string): void {
    this.metaSet('install_id', id);
  }

  ensureInstallId(): string {
    let id = this.getInstallId();
    if (id === null || id.length === 0) {
      id = crypto.randomBytes(16).toString('hex');
      this.setInstallId(id);
    }
    return id;
  }

  // --- communities (§10.2) -----------------------------------------------------

  /**
   * Uma pasta nova para uma comunidade. O nome é sorteado, e só quem está na tabela existe: refazer a comunidade
   * numa pasta em que já houve outra misturaria os registros das duas.
   */
  novaPasta(): string {
    return `c-${crypto.randomBytes(8).toString('hex')}`;
  }

  /** Quem volta a uma comunidade em que já esteve começa outra linha, com outra pasta. */
  guardaComunidade(row: { communityId: string; pasta: string; estado: EstadoDaComunidade; joinedAt: number; pedido?: string | null; previa?: string | null }): void {
    this.#db
      .prepare(
        'INSERT INTO communities(community_id, pasta, estado, joined_at, pedido, previa) VALUES (?, ?, ?, ?, ?, ?) ' +
          'ON CONFLICT(community_id) DO UPDATE SET pasta = excluded.pasta, estado = excluded.estado, joined_at = excluded.joined_at, ' +
          'pedido = excluded.pedido, previa = excluded.previa, left_at = NULL, removed_reason = NULL, retain_until = NULL',
      )
      .run(row.communityId, row.pasta, row.estado, row.joinedAt, row.pedido ?? null, row.previa ?? null);
  }

  getCommunity(communityId: string): CommunityRow | null {
    return (this.#db.prepare('SELECT * FROM communities WHERE community_id = ?').get(communityId) as CommunityRow | undefined) ?? null;
  }

  listCommunities(): CommunityRow[] {
    return this.#db.prepare('SELECT * FROM communities ORDER BY joined_at').all() as CommunityRow[];
  }

  /** A entrada valeu para quem está por perto. O pedido fica até ela se confirmar: quem o gravou pode sumir com ele. */
  marcarDentro(communityId: string): void {
    this.#db
      .prepare("UPDATE communities SET estado = 'dentro', previa = NULL, left_at = NULL, removed_reason = NULL, retain_until = NULL WHERE community_id = ?")
      .run(communityId);
  }
  /** A entrada está confirmada: não há mais o que pedir. */
  entradaConfirmada(communityId: string): void {
    this.#db.prepare('UPDATE communities SET pedido = NULL WHERE community_id = ?').run(communityId);
  }
  /** A entrada não chegou a valer, e o pedido volta a ser apresentado. */
  voltaAEntrar(communityId: string, previa: string): void {
    this.#db.prepare("UPDATE communities SET estado = 'entrando', previa = ? WHERE community_id = ? AND pedido IS NOT NULL").run(previa, communityId);
  }

  /** §11.1 — sair é imediato aqui; a comunidade segue aberta em segundo plano até a saída chegar aos outros. */
  marcarSaindo(communityId: string, leftAt: number): void {
    this.#db.prepare("UPDATE communities SET estado = 'saindo', left_at = ?, pedido = NULL WHERE community_id = ?").run(leftAt, communityId);
  }

  /**
   * §18.4 passo 2 — só leitura daqui em diante: motivo nomeado e prazo de guarda. Tudo na mesma
   * escrita porque é a mesma decisão; deixar `retain_until` para depois criaria a janela em que
   * `removed.purge` não sabe o prazo e a cópia ficaria para sempre.
   */
  marcarFora(communityId: string, a: { reason: string; leftAt: number; retainUntil: number | null }): void {
    this.#db
      .prepare("UPDATE communities SET estado = 'fora', left_at = ?, removed_reason = ?, retain_until = ?, pedido = NULL WHERE community_id = ?")
      .run(a.leftAt, a.reason, a.retainUntil, communityId);
  }

  /** §31.13 (emenda de 2026-12-02, B70) — o par de `marcarBifurcada` para a conversa direta. */
  marcarDmBifurcada(conversationId: string, at: number | null): void {
    this.#db.prepare('UPDATE dm_conversations SET forked_at = ? WHERE conversation_id = ?').run(at, conversationId);
  }

  /**
   * §31.13 (emenda de 2026-12-25) — o par disse o que tem do meu log, e o daqui chegou a isso.
   * `length` sobe a marca de perda junto: a linha nasceu com zero, e um core que encurtasse antes
   * da primeira escrita passaria pela barreira.
   */
  confirmarDm(conversationId: string, length: number): void {
    this.#db
      .prepare(
        'UPDATE dm_conversations SET log_unconfirmed_at = NULL, self_high_water = MAX(self_high_water, ?) WHERE conversation_id = ?',
      )
      .run(length, conversationId);
  }

  /** §31.14 (emenda de 2026-12-25) — o mesmo, para o meu core de anexos nesta conversa. */
  confirmarAnexosDm(conversationId: string): void {
    this.#db.prepare('UPDATE dm_conversations SET blobs_unconfirmed_at = NULL WHERE conversation_id = ?').run(conversationId);
  }

  /**
   * §5.5 (emenda de 2026-12-25) — esta instalação recebeu a identidade de um backup, que não traz
   * as conversas. Guarda a chave, e não um sim ou não: a marca vale para aquela identidade, e
   * nunca para outra que venha a ser criada aqui depois de um `wipe` ou de um import que falhou.
   */
  marcarIdentidadeRestaurada(publicKeyHex: string): void {
    this.metaSet('identity_restored_key', publicKeyHex);
  }

  identidadeRestaurada(publicKeyHex: string): boolean {
    return this.metaGet('identity_restored_key') === publicKeyHex;
  }

  /**
   * §31.13 — a pasta é uma cópia, e pode ter parado antes do que cada par já recebeu de mim. Todas as conversas voltam a
   * esperar por ele, também as esquecidas, e as que nascerem agora: a cópia pode ser de antes de elas existirem. Numa
   * comunidade não há o que esperar: a chave dos meus anexos é sorteada (§13.1), e daqui em diante é outra.
   */
  poePorConferir(publicKeyHex: string | null, at: number): void {
    this.#db.transaction(() => {
      this.#db.prepare('UPDATE dm_conversations SET log_unconfirmed_at = ifnull(log_unconfirmed_at, @at), blobs_unconfirmed_at = ifnull(blobs_unconfirmed_at, @at)').run({ at });
      this.#db.prepare('DELETE FROM member_blobs_core').run();
      if (publicKeyHex !== null) this.marcarIdentidadeRestaurada(publicKeyHex);
    })();
  }

  deleteCommunity(communityId: string): void {
    this.#db.prepare('DELETE FROM communities WHERE community_id = ?').run(communityId);
  }

  /**
   * Core de blobs local do membro (§13.1, §10.2): a semente cifrada pela Data Key é o que
   * torna o core recuperável sem depender de estado em memória. `community.create` grava a
   * linha do fundador; `invite.redeem`, a de quem entra.
   */
  setMemberBlobsCore(row: { communityId: string; coreKey: Buffer; secretSeedEnc: Buffer }): void {
    this.#db
      .prepare(
        'INSERT INTO member_blobs_core(community_id, core_key, secret_seed_enc) VALUES (?, ?, ?) ' +
          'ON CONFLICT(community_id) DO UPDATE SET core_key = excluded.core_key, secret_seed_enc = excluded.secret_seed_enc',
      )
      .run(row.communityId, row.coreKey, row.secretSeedEnc);
  }

  getMemberBlobsCore(communityId: string): { communityId: string; coreKey: Buffer; secretSeedEnc: Buffer } | null {
    const row = this.#db
      .prepare('SELECT community_id AS communityId, core_key AS coreKey, secret_seed_enc AS secretSeedEnc FROM member_blobs_core WHERE community_id = ?')
      .get(communityId) as { communityId: string; coreKey: Buffer; secretSeedEnc: Buffer } | undefined;
    return row ?? null;
  }

  /**
   * §18.4 passo 6 (`removed.purge`) — apaga TODO o estado local da comunidade: a fila, o LS do
   * leitor e a própria linha de `communities`. As linhas
   * de preferência por canal não têm comunidade na chave (o id de canal é único, §7.3), então
   * a lista delas chega pronta de quem também enxerga a `view.db`. Nunca roda para comunidade
   * aberta — quem chama esqueceu-a do runtime antes.
   */
  purgeCommunityData(communityId: string, channelIds: readonly string[]): void {
    const tx = this.#db.transaction(() => {
      for (const sql of [
        'DELETE FROM local_queue WHERE community_id = ?',
        'DELETE FROM local_late WHERE community_id = ?',
        'DELETE FROM local_read_state WHERE community_id = ?',
        'DELETE FROM local_thread_read_state WHERE community_id = ?',
        'DELETE FROM local_community_pref WHERE community_id = ?',
        'DELETE FROM local_accepted WHERE community_id = ?',
        'DELETE FROM local_participant_volume WHERE community_id = ?',
        'DELETE FROM member_blobs_core WHERE community_id = ?',
        'DELETE FROM invite_secrets WHERE community_id = ?',
        'DELETE FROM local_blob_staging WHERE community_id = ?',
      ]) {
        this.#db.prepare(sql).run(communityId);
      }
      if (channelIds.length > 0) {
        const placeholders = channelIds.map(() => '?').join(', ');
        this.#db.prepare(`DELETE FROM local_channel_pref WHERE channel_id IN (${placeholders})`).run(...channelIds);
      }
      const ativa = this.getNavigation();
      if (ativa.activeCommunityId === communityId) this.setNavigationField('activeCommunityId', null);
      if (ativa.activeChannelId !== undefined && channelIds.includes(ativa.activeChannelId)) {
        this.setNavigationField('activeChannelId', null);
      }
      this.deleteCommunity(communityId);
    });
    tx();
  }

  // --- invite_secrets (§12.2, §10.2) ------------------------------------------

  setInviteSecret(row: { invitePublicKey: Buffer; communityId: string; secret: Buffer; label?: string | null }): void {
    this.#db
      .prepare(
        'INSERT INTO invite_secrets(invite_public_key, community_id, secret, label) VALUES (?, ?, ?, ?) ' +
          'ON CONFLICT(invite_public_key) DO UPDATE SET community_id = excluded.community_id, secret = excluded.secret, label = excluded.label',
      )
      .run(row.invitePublicKey, row.communityId, row.secret, row.label ?? null);
  }

  getInviteSecret(invitePublicKeyHex: string): { invitePublicKey: Buffer; communityId: string; secret: Buffer; label: string | null } | null {
    const row = this.#db
      .prepare('SELECT invite_public_key AS invitePublicKey, community_id AS communityId, secret, label FROM invite_secrets WHERE invite_public_key = ?')
      .get(Buffer.from(invitePublicKeyHex, 'hex')) as
      | { invitePublicKey: Buffer; communityId: string; secret: Buffer; label: string | null }
      | undefined;
    return row ?? null;
  }

  getInviteSecretBySecret(secret: Buffer): { invitePublicKey: Buffer; communityId: string; secret: Buffer; label: string | null } | null {
    const row = this.#db
      .prepare('SELECT invite_public_key AS invitePublicKey, community_id AS communityId, secret, label FROM invite_secrets WHERE secret = ?')
      .get(secret) as
      | { invitePublicKey: Buffer; communityId: string; secret: Buffer; label: string | null }
      | undefined;
    return row ?? null;
  }

  listInviteSecrets(communityId?: string): Array<{ invitePublicKey: Buffer; communityId: string; secret: Buffer; label: string | null }> {
    if (communityId === undefined) {
      return this.#db.prepare('SELECT invite_public_key AS invitePublicKey, community_id AS communityId, secret, label FROM invite_secrets').all() as Array<{
        invitePublicKey: Buffer;
        communityId: string;
        secret: Buffer;
        label: string | null;
      }>;
    }
    return this.#db
      .prepare('SELECT invite_public_key AS invitePublicKey, community_id AS communityId, secret, label FROM invite_secrets WHERE community_id = ?')
      .all(communityId) as Array<{ invitePublicKey: Buffer; communityId: string; secret: Buffer; label: string | null }>;
  }

  deleteInviteSecret(invitePublicKeyHex: string): void {
    this.#db.prepare('DELETE FROM invite_secrets WHERE invite_public_key = ?').run(Buffer.from(invitePublicKeyHex, 'hex'));
  }

  checkpoint(): void {
    this.#db.pragma('wal_checkpoint(TRUNCATE)');
  }

  // --- estado local de leitura e preferência de exibição (§10.2) ------------------
  //
  // Estas quatro tabelas são **locais e não replicam**: quem as escreve são as preferências
  // de §15.4 (`channel.markRead`, `channel.setMuted`, `category.setCollapsed`) e nada mais.
  // Aqui há só leitura por chave — a derivação de "não lidas" pertence a quem escreve.

  /** `local_read_state` — linha ausente é o estado inicial: nada lido, nada por ler. */
  getReadState(communityId: string, channelId: string): ReadStateRow {
    const row = this.#db
      .prepare(
        'SELECT last_read_seq AS lastReadSeq, last_read_id AS lastReadId, first_unread_seq AS firstUnreadSeq, unread_count AS unreadCount, ' +
          'pending_mentions AS pendingMentions FROM local_read_state WHERE community_id = ? AND channel_id = ?',
      )
      .get(communityId, channelId) as ReadStateRow | undefined;
    return row ?? { lastReadSeq: -1, lastReadId: null, firstUnreadSeq: null, unreadCount: 0, pendingMentions: 0 };
  }

  /** `local_thread_read_state` — mesma regra da linha ausente. */
  getThreadReadState(communityId: string, threadId: string): { lastReadSeq: number; lastReadId: string | null; unreadCount: number } {
    const row = this.#db
      .prepare(
        'SELECT last_read_seq AS lastReadSeq, last_read_id AS lastReadId, unread_count AS unreadCount FROM local_thread_read_state WHERE community_id = ? AND thread_id = ?',
      )
      .get(communityId, threadId) as { lastReadSeq: number; lastReadId: string | null; unreadCount: number } | undefined;
    return row ?? { lastReadSeq: -1, lastReadId: null, unreadCount: 0 };
  }

  // --- local_late: o que entrou antes do ponto já lido ---------------------------

  guardaAtrasadas(communityId: string, itens: ReadonlyArray<{ messageId: string; channelId: string; threadId: string | null }>): void {
    const st = this.#db.prepare('INSERT OR IGNORE INTO local_late(community_id, message_id, channel_id, thread_id) VALUES (?, ?, ?, ?)');
    this.#db.transaction(() => {
      for (const x of itens) st.run(communityId, x.messageId, x.channelId, x.threadId);
    })();
  }

  atrasadas(communityId: string): Array<{ messageId: string; channelId: string; threadId: string | null }> {
    return this.#db
      .prepare('SELECT message_id AS messageId, channel_id AS channelId, thread_id AS threadId FROM local_late WHERE community_id = ?')
      .all(communityId) as Array<{ messageId: string; channelId: string; threadId: string | null }>;
  }

  /** A pessoa leu o canal, ou só um fio dele. */
  leuAtrasadas(communityId: string, onde: { readonly channelId: string } | { readonly threadId: string }): void {
    if ('threadId' in onde) this.#db.prepare('DELETE FROM local_late WHERE community_id = ? AND thread_id = ?').run(communityId, onde.threadId);
    else this.#db.prepare('DELETE FROM local_late WHERE community_id = ? AND channel_id = ? AND thread_id IS NULL').run(communityId, onde.channelId);
  }

  esqueceAtrasada(communityId: string, messageId: string): void {
    this.#db.prepare('DELETE FROM local_late WHERE community_id = ? AND message_id = ?').run(communityId, messageId);
  }

  /** `local_channel_pref.muted` — a chave é o canal, que já é único por comunidade (§7.3). */
  isChannelMuted(channelId: string): boolean {
    const row = this.#db.prepare('SELECT muted FROM local_channel_pref WHERE channel_id = ?').get(channelId) as { muted: number } | undefined;
    return row !== undefined && row.muted !== 0;
  }

  /** `local_community_pref.collapsed_categories` — JSON de ids; forma inválida é lista vazia. */
  collapsedCategories(communityId: string): ReadonlySet<string> {
    const row = this.#db.prepare('SELECT collapsed_categories AS collapsed FROM local_community_pref WHERE community_id = ?').get(communityId) as
      | { collapsed: string | null }
      | undefined;
    if (row?.collapsed == null) return new Set();
    try {
      const parsed: unknown = JSON.parse(row.collapsed);
      return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
    } catch {
      return new Set();
    }
  }

  // --- escrita do estado local de §6.15 ------------------------------------------
  //
  // As tabelas existem desde o schema de §10.2; quem as escreve são as preferências de
  // §15.4 e o recalculo de não-lidas disparado no lote projetado (§6.15 emendado). Aqui só
  // forma de armazenamento: upsert por chave e leitura em lista — nenhuma regra de domínio.

  /** Upsert da linha de não-lidas de um canal. Quem calcula é o recalcador, não este método. */
  setReadState(communityId: string, channelId: string, row: ReadStateRow): void {
    this.#db
      .prepare(
        'INSERT INTO local_read_state(community_id, channel_id, last_read_seq, last_read_id, first_unread_seq, unread_count, pending_mentions) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
          'ON CONFLICT(community_id, channel_id) DO UPDATE SET last_read_seq = excluded.last_read_seq, last_read_id = excluded.last_read_id, first_unread_seq = excluded.first_unread_seq, unread_count = excluded.unread_count, pending_mentions = excluded.pending_mentions',
      )
      .run(communityId, channelId, row.lastReadSeq, row.lastReadId, row.firstUnreadSeq, row.unreadCount, row.pendingMentions);
  }

  listReadStates(communityId?: string): Array<ReadStateRow & { communityId: string; channelId: string }> {
    const sql =
      'SELECT community_id AS communityId, channel_id AS channelId, last_read_seq AS lastReadSeq, last_read_id AS lastReadId, ' +
      'first_unread_seq AS firstUnreadSeq, unread_count AS unreadCount, pending_mentions AS pendingMentions FROM local_read_state';
    return (communityId === undefined ? this.#db.prepare(sql).all() : this.#db.prepare(`${sql} WHERE community_id = ?`).all(communityId)) as Array<
      ReadStateRow & { communityId: string; channelId: string }
    >;
  }

  setThreadReadState(communityId: string, threadId: string, row: { lastReadSeq: number; lastReadId: string | null; unreadCount: number }): void {
    this.#db
      .prepare(
        'INSERT INTO local_thread_read_state(community_id, thread_id, last_read_seq, last_read_id, unread_count) VALUES (?, ?, ?, ?, ?) ' +
          'ON CONFLICT(community_id, thread_id) DO UPDATE SET last_read_seq = excluded.last_read_seq, last_read_id = excluded.last_read_id, unread_count = excluded.unread_count',
      )
      .run(communityId, threadId, row.lastReadSeq, row.lastReadId, row.unreadCount);
  }

  listThreadReadStates(communityId?: string): Array<{ communityId: string; threadId: string; lastReadSeq: number; lastReadId: string | null; unreadCount: number }> {
    const sql =
      'SELECT community_id AS communityId, thread_id AS threadId, last_read_seq AS lastReadSeq, last_read_id AS lastReadId, unread_count AS unreadCount FROM local_thread_read_state';
    return (communityId === undefined ? this.#db.prepare(sql).all() : this.#db.prepare(`${sql} WHERE community_id = ?`).all(communityId)) as Array<{
      communityId: string;
      threadId: string;
      lastReadSeq: number;
      lastReadId: string | null;
      unreadCount: number;
    }>;
  }

  setChannelMuted(channelId: string, muted: boolean): void {
    this.#db
      .prepare('INSERT INTO local_channel_pref(channel_id, muted) VALUES (?, ?) ON CONFLICT(channel_id) DO UPDATE SET muted = excluded.muted')
      .run(channelId, muted ? 1 : 0);
  }

  listMutedChannels(): Array<{ channelId: string }> {
    return this.#db.prepare('SELECT channel_id AS channelId FROM local_channel_pref WHERE muted <> 0').all() as Array<{ channelId: string }>;
  }

  /** Grava o conjunto de categorias recolhidas — a ordem é a da lista dada, estável. */
  setCollapsedCategories(communityId: string, ids: readonly string[]): void {
    this.#db
      .prepare('INSERT INTO local_community_pref(community_id, notification_level, collapsed_categories, recent_channels) VALUES (?, NULL, ?, NULL) ' +
        'ON CONFLICT(community_id) DO UPDATE SET collapsed_categories = excluded.collapsed_categories')
      .run(communityId, JSON.stringify([...ids]));
  }

  getNotificationLevel(communityId: string): string | null {
    const row = this.#db.prepare('SELECT notification_level AS level FROM local_community_pref WHERE community_id = ?').get(communityId) as { level: string | null } | undefined;
    return row?.level ?? null;
  }

  setNotificationLevel(communityId: string, level: string): void {
    this.#db
      .prepare('INSERT INTO local_community_pref(community_id, notification_level, collapsed_categories, recent_channels) VALUES (?, ?, NULL, NULL) ' +
        'ON CONFLICT(community_id) DO UPDATE SET notification_level = excluded.notification_level')
      .run(communityId, level);
  }

  listNotificationLevels(): Array<{ communityId: string; level: string }> {
    return this.#db
      .prepare('SELECT community_id AS communityId, notification_level AS level FROM local_community_pref WHERE notification_level IS NOT NULL')
      .all() as Array<{ communityId: string; level: string }>;
  }

  /** `local_navigation` — singleton chave/valor; DR-32 dono único da navegação. */
  getNavigation(): { activeCommunityId?: string; activeChannelId?: string } {
    const rows = this.#db.prepare("SELECT key, value FROM local_navigation WHERE key IN ('activeCommunityId', 'activeChannelId')").all() as Array<{ key: string; value: string }>;
    const out: { activeCommunityId?: string; activeChannelId?: string } = {};
    for (const r of rows) {
      if (r.key === 'activeCommunityId') out.activeCommunityId = r.value;
      if (r.key === 'activeChannelId') out.activeChannelId = r.value;
    }
    return out;
  }

  setNavigationField(key: 'activeCommunityId' | 'activeChannelId', value: string | null): void {
    if (value === null) {
      this.#db.prepare('DELETE FROM local_navigation WHERE key = ?').run(key);
      return;
    }
    this.#db.prepare('INSERT INTO local_navigation(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  /** `local_device_pref` — singleton chave/valor (§6.15); valor `null` apaga a chave. */
  devicePref(key: string): string | null {
    const row = this.#db.prepare('SELECT value FROM local_device_pref WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  devicePrefKeys(): string[] {
    return (this.#db.prepare('SELECT key FROM local_device_pref').all() as Array<{ key: string }>).map((r) => r.key);
  }

  setDevicePref(key: string, value: string | null): void {
    if (value === null) {
      this.#db.prepare('DELETE FROM local_device_pref WHERE key = ?').run(key);
      return;
    }
    this.#db.prepare('INSERT INTO local_device_pref(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  setParticipantVolume(communityId: string, identityKey: Buffer, volume: number): void {
    this.#db
      .prepare('INSERT INTO local_participant_volume(community_id, identity_key, volume) VALUES (?, ?, ?) ON CONFLICT(community_id, identity_key) DO UPDATE SET volume = excluded.volume')
      .run(communityId, identityKey, volume);
  }

  listParticipantVolumes(): Array<{ communityId: string; identityKey: string; volume: number }> {
    return (this.#db.prepare('SELECT community_id AS communityId, lower(hex(identity_key)) AS identityKey, volume FROM local_participant_volume').all() as Array<{
      communityId: string;
      identityKey: string;
      volume: number;
    }>).map((r) => ({ ...r, identityKey: r.identityKey.toLowerCase() }));
  }

  // ─── §31.12 — conversa direta ────────────────────────────────────────────────────────
  //
  // Armazenamento, e só. A regra de domínio — os cinco estados, o aceite, o bloqueio, a
  // gravação de `self_high_water` **antes** de cada append e a detecção de `desynced` — é de
  // `directMessages` (L2, B57). Aqui não há política nenhuma: `manifest` é L0 (§4).

  /** §31.12 — a enumeração autoritativa de conversas; `state` é validado em L2, não aqui. */
  upsertDmConversation(row: DmConversationInput): void {
    this.#db
      .prepare(
        'INSERT INTO dm_conversations(conversation_id, peer_key, self_core_key, self_core_seed_enc, ' +
          'peer_core_key, state, created_at, accepted_at, blocked_at, self_high_water, ' +
          'forgotten_self_length, forgotten_peer_length, removed_at, retain_until, forget_cut, ' +
          'log_unconfirmed_at, blobs_unconfirmed_at) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
          'ON CONFLICT(conversation_id) DO UPDATE SET peer_key = excluded.peer_key, ' +
          'self_core_key = excluded.self_core_key, self_core_seed_enc = excluded.self_core_seed_enc, ' +
          'peer_core_key = excluded.peer_core_key, state = excluded.state, ' +
          'accepted_at = excluded.accepted_at, blocked_at = excluded.blocked_at, ' +
          'self_high_water = excluded.self_high_water, ' +
          'forgotten_self_length = excluded.forgotten_self_length, ' +
          'forgotten_peer_length = excluded.forgotten_peer_length, ' +
          'removed_at = excluded.removed_at, retain_until = excluded.retain_until, ' +
          'forget_cut = excluded.forget_cut',
      )
      .run(
        row.conversationId,
        row.peerKey,
        row.selfCoreKey,
        row.selfCoreSeedEnc ?? null,
        row.peerCoreKey ?? null,
        row.state,
        row.createdAt,
        row.acceptedAt ?? null,
        row.blockedAt ?? null,
        row.selfHighWater,
        row.forgottenSelfLength ?? null,
        row.forgottenPeerLength ?? null,
        row.removedAt ?? null,
        row.retainUntil ?? null,
        row.forgetCut ?? null,
        row.unconfirmedAt ?? null,
        row.unconfirmedAt ?? null,
      );
  }

  /** Só cresce, e só escreve quando cresce: a outra ponta diz isto a cada conexão. */
  dmDisse(conversationId: string, registros: number): void {
    this.#db.prepare('UPDATE dm_conversations SET peer_said = @registros WHERE conversation_id = @conversationId AND ifnull(peer_said, 0) < @registros').run({ registros, conversationId });
  }

  /** Só cresce. `false`: não há nada de novo nisto. */
  dmEntregou(conversationId: string, ate: number): boolean {
    return this.#db.prepare('UPDATE dm_conversations SET delivered_up_to = @ate WHERE conversation_id = @conversationId AND ifnull(delivered_up_to, 0) < @ate').run({ ate, conversationId }).changes > 0;
  }

  getDmConversation(conversationId: string): DmConversationRow | null {
    const row = this.#db
      .prepare('SELECT * FROM dm_conversations WHERE conversation_id = ?')
      .get(conversationId) as DmConversationRow | undefined;
    return row ?? null;
  }

  listDmConversations(): DmConversationRow[] {
    return this.#db
      .prepare('SELECT * FROM dm_conversations ORDER BY conversation_id')
      .all() as DmConversationRow[];
  }

  /**
   * §31.13 — `self_high_water` é gravado **antes** de cada append, e só cresce. O `MAX` é o
   * que impede que uma escrita fora de ordem devolva a marca para trás; a comparação com
   * `core.length` que decide `desynced` é de B57.
   */
  raiseDmSelfHighWater(conversationId: string, length: number): void {
    this.#db
      .prepare('UPDATE dm_conversations SET self_high_water = MAX(self_high_water, ?) WHERE conversation_id = ?')
      .run(length, conversationId);
  }

  /**
   * Antes de gravar: em que lugar do meu registro vai, e como a tela o chamou, se chamou. O que se ia pôr dali em diante e
   * ainda está anotado não chegou a entrar.
   */
  dmVouGravar(conversationId: string, idx: number, clientRef?: string): void {
    const tx = this.#db.transaction(() => {
      this.#db.prepare('DELETE FROM dm_local_written WHERE conversation_id = ? AND (idx >= ? OR idx < ?)').run(conversationId, idx, idx - DM_LEMBRADAS);
      if (clientRef !== undefined) this.#db.prepare('INSERT OR REPLACE INTO dm_local_written(conversation_id, client_ref, idx) VALUES (?, ?, ?)').run(conversationId, clientRef, idx);
    });
    tx();
  }
  dmJaGravei(conversationId: string, clientRef: string): number | null {
    const row = this.#db.prepare('SELECT idx FROM dm_local_written WHERE conversation_id = ? AND client_ref = ?').get(conversationId, clientRef) as { idx: number } | undefined;
    return row?.idx ?? null;
  }

  /** §31.12 — até onde se leu. `unread_count` é **recomputado**, nunca acumulado (A28). */
  getDmReadState(conversationId: string): DmReadStateRow | null {
    const row = this.#db
      .prepare('SELECT * FROM dm_local_read_state WHERE conversation_id = ?')
      .get(conversationId) as DmReadStateRow | undefined;
    return row ?? null;
  }

  setDmReadState(conversationId: string, readUpTo: number, unreadCount: number): void {
    this.#db
      .prepare(
        'INSERT INTO dm_local_read_state(conversation_id, read_up_to, unread_count) VALUES (?, ?, ?) ' +
          'ON CONFLICT(conversation_id) DO UPDATE SET read_up_to = excluded.read_up_to, unread_count = excluded.unread_count',
      )
      .run(conversationId, readUpTo, unreadCount);
  }

  /** §31.12 — `dm_prefs`. Hoje só `contactPolicy` (§31.9 regra 5); a política mora em L2. */
  dmPref(key: string): string | null {
    const row = this.#db.prepare('SELECT value FROM dm_prefs WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setDmPref(key: string, value: string): void {
    this.#db
      .prepare('INSERT INTO dm_prefs(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  close(): void {
    this.#db.close();
  }
}

export function openManifestDb(path: string): ManifestDb {
  return new ManifestDb(path);
}
