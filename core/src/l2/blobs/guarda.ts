// O que fica anotado de cada arquivo: o bilhete de quem escolheu, o envio em andamento e o que já está neste computador
// (§13.3, §13.5, §13.4). O conteúdo é do gerente.
import crypto from 'node:crypto';
import path from 'node:path';
import type { ManifestDb } from '../../l0/manifest/index.ts';
import { ATTACHMENT_MAX_BYTES, BLOB_KIND, isValidAttachmentName, kindFromFilename, type BlobKindNumber } from './tipos.ts';

export const STAGING_TICKET_TTL_MS_DEFAULT = 15 * 60 * 1000;
export const STAGING_ORPHAN_MS_DEFAULT = 24 * 60 * 60 * 1000;
export const BLOB_CACHE_MAX_BYTES_DEFAULT = 20 * 1024 * 1024 * 1024;

export const erro = (code: string, texto: string, mais: Readonly<Record<string, unknown>> = {}): Error => Object.assign(new Error(texto), { code, ...mais });

// ─── O bilhete (§13.3) ────────────────────────────────────────────────────────────────────

/** O caminho do arquivo nunca chega à tela: ela só recebe o número do bilhete. */
export type StagingTicket = {
  readonly ticketId: string;
  readonly path: string;
  readonly sizeBytes: number;
  /** A comunidade ou a conversa para a qual foi escolhido. */
  readonly communityId: string;
  readonly createdAt: number;
  readonly name: string;
  readonly kind: BlobKindNumber;
};
export type TicketIssue = Pick<StagingTicket, 'ticketId' | 'name' | 'sizeBytes' | 'kind'>;

export const isValidTicketId = (id: string): boolean => /^[0-9a-f]{32}$/i.test(id);

export class TicketStore {
  readonly #tickets = new Map<string, StagingTicket & { used: boolean }>();
  readonly ttlMs: number;
  readonly #clock: () => number;

  constructor(opts: { ttlMs?: number; clock?: () => number } = {}) {
    this.ttlMs = opts.ttlMs ?? STAGING_TICKET_TTL_MS_DEFAULT;
    this.#clock = opts.clock ?? Date.now;
  }

  issue(communityId: string, filePath: string, sizeBytes: number): StagingTicket {
    const name = path.basename(filePath);
    if (!isValidAttachmentName(name)) throw erro('E_VALIDATION', 'Nome de anexo inválido', { field: 'name' });
    if (sizeBytes < 1 || sizeBytes > ATTACHMENT_MAX_BYTES) throw erro('E_ATTACHMENT_TOO_LARGE', 'Anexo acima do limite');
    const ticket: StagingTicket = { ticketId: crypto.randomBytes(16).toString('hex'), path: filePath, sizeBytes, communityId, createdAt: this.#clock(), name, kind: kindFromFilename(name) };
    this.#tickets.set(ticket.ticketId, { ...ticket, used: false });
    return ticket;
  }

  /** Este processo o conhece? O vencido e o usado continuam aqui: não podem passar por um bilhete de antes de reiniciar. */
  get(ticketId: string): StagingTicket | undefined { return this.#tickets.get(ticketId); }

  /** Vale uma vez, no prazo e para onde foi escolhido. */
  consume(ticketId: string, expectedCommunityId?: string): StagingTicket {
    const t = this.#tickets.get(ticketId);
    if (t === undefined || t.used) throw erro('E_TICKET_INVALID', 'Ticket inválido ou já usado');
    if (this.#clock() - t.createdAt > this.ttlMs) throw erro('E_TICKET_INVALID', 'Ticket expirado');
    if (expectedCommunityId !== undefined && t.communityId !== expectedCommunityId) throw erro('E_TICKET_INVALID', 'Ticket fora do escopo da comunidade');
    t.used = true;
    const { used: _, ...ticket } = t;
    return ticket;
  }
}

// ─── O envio em andamento (§13.5) ─────────────────────────────────────────────────────────

export type StagingState = 'pending' | 'writing' | 'done' | 'failed' | 'cancelled';
/** Uma faixa de blocos de um registro de anexos. */
export type Faixa = { readonly blockOffset: number; readonly blockLength: number };

export type StagingRow = {
  readonly ticketId: string;
  readonly path: string;
  readonly bytesWritten: number;
  readonly state: StagingState;
  readonly communityId: string | null;
  readonly sizeBytes: number | null;
  readonly name: string | null;
  readonly kind: number | null;
  readonly hash: Buffer | null;
  readonly createdAt: number | null;
  /** O que o envio já gravou no meu registro: é o que se apaga se ele não for adiante. */
  readonly blobRanges: Faixa | null;
};

function lerFaixa(raw: unknown): Faixa | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  try {
    const { blockOffset: de, blockLength: quantos } = JSON.parse(raw) as { blockOffset?: unknown; blockLength?: unknown };
    return Number.isInteger(de) && (de as number) >= 0 && Number.isInteger(quantos) && (quantos as number) > 0 ? { blockOffset: de as number, blockLength: quantos as number } : null;
  } catch { return null; }
}

export class StagingManager {
  readonly #manifest: ManifestDb;
  readonly #clock: () => number;
  readonly #orphanMs: number;

  constructor(manifest: ManifestDb, opts: { clock?: () => number; orphanMs?: number } = {}) {
    this.#manifest = manifest;
    this.#clock = opts.clock ?? Date.now;
    this.#orphanMs = opts.orphanMs ?? STAGING_ORPHAN_MS_DEFAULT;
  }

  #linhas(onde: string, ...v: unknown[]): StagingRow[] {
    return (this.#manifest.raw.prepare(`SELECT * FROM local_blob_staging ${onde}`).all(...v) as Record<string, unknown>[]).map((r) => ({
      ticketId: r['ticket_id'] as string, path: r['path'] as string, bytesWritten: r['bytes_written'] as number, state: r['state'] as StagingState,
      communityId: r['community_id'] as string | null, sizeBytes: r['size_bytes'] as number | null, name: r['name'] as string | null,
      kind: r['kind'] as number | null, hash: r['hash'] as Buffer | null, createdAt: r['created_at'] as number | null, blobRanges: lerFaixa(r['blob_ranges']),
    }));
  }
  #muda(sql: string, ...v: unknown[]): void { this.#manifest.raw.prepare(sql).run(...v); }

  createFromTicket(t: StagingTicket): void {
    this.#muda(
      'INSERT OR REPLACE INTO local_blob_staging(ticket_id, path, bytes_written, state, community_id, size_bytes, name, kind, created_at) VALUES (?,?,0,?,?,?,?,?,?)',
      t.ticketId, t.path, 'pending', t.communityId, t.sizeBytes, t.name, t.kind, this.#clock(),
    );
  }
  get(ticketId: string): StagingRow | null { return this.#linhas('WHERE ticket_id = ?', ticketId)[0] ?? null; }
  list(): StagingRow[] { return this.#linhas(''); }
  updateProgress(ticketId: string, bytesWritten: number): void { this.#muda("UPDATE local_blob_staging SET bytes_written = ?, state = 'writing' WHERE ticket_id = ?", bytesWritten, ticketId); }
  markDone(ticketId: string, hash: Buffer, bytesWritten: number, faixa: Faixa): void {
    this.#muda("UPDATE local_blob_staging SET state = 'done', hash = ?, bytes_written = ?, blob_ranges = ? WHERE ticket_id = ?", hash, bytesWritten, JSON.stringify(faixa), ticketId);
  }
  markFailed(ticketId: string): void { this.#muda("UPDATE local_blob_staging SET state = 'failed' WHERE ticket_id = ?", ticketId); }
  /** A cada lote: se o envio morrer no meio, é por aqui que se acham os blocos que ficaram. */
  registrarFaixa(ticketId: string, faixa: Faixa): void { this.#muda('UPDATE local_blob_staging SET blob_ranges = ? WHERE ticket_id = ?', JSON.stringify(faixa), ticketId); }
  remove(ticketId: string): void { this.#muda('DELETE FROM local_blob_staging WHERE ticket_id = ?', ticketId); }

  /**
   * Apaga os blocos dos envios que morreram no meio. O que falhou some depois disso; o que ficou `writing` continua,
   * sem a faixa: o mesmo bilhete ainda pode recomeçá-lo do zero. A linha só muda quando o disco confirma.
   */
  async limparAbandonados(opts: { readonly emVoo: (ticketId: string) => boolean; readonly clear: (row: StagingRow) => Promise<boolean> }): Promise<number> {
    let podados = 0;
    for (const row of this.#linhas("WHERE state IN ('failed', 'writing') AND blob_ranges IS NOT NULL")) {
      if (row.blobRanges === null || opts.emVoo(row.ticketId) || !(await opts.clear(row).catch(() => false))) continue;
      if (row.state === 'failed') this.remove(row.ticketId);
      else this.#muda('UPDATE local_blob_staging SET blob_ranges = NULL WHERE ticket_id = ?', row.ticketId);
      podados++;
    }
    return podados;
  }

  /** O arquivo guardado que nenhuma mensagem usou, e o bilhete que ninguém gastou, depois de um dia. Volta quantos saíram. */
  async gcOrphan(opts: { readonly hasReference: (row: StagingRow) => boolean; readonly clearBlobs: (row: StagingRow) => Promise<void> }): Promise<number> {
    let saiu = 0;
    for (const row of this.#linhas("WHERE created_at <= ? AND (state = 'done' OR (state != 'writing' AND blob_ranges IS NULL))", this.#clock() - this.#orphanMs)) {
      if (row.state === 'done') {
        if (opts.hasReference(row)) continue;
        // Se o disco não deixou apagar, a linha fica: é por ela que se acha a faixa na próxima vez.
        try { await opts.clearBlobs(row); } catch { continue; }
      }
      this.remove(row.ticketId);
      saiu++;
    }
    return saiu;
  }
}

// ─── O que já está aqui (§13.4) ───────────────────────────────────────────────────────────

export type BlobCacheState = 'not-downloaded' | 'queued' | 'downloading' | 'verifying' | 'downloaded' | 'corrupt' | 'unavailable' | 'cancelled';

export type CacheRow = {
  readonly blobsCoreKeyHex: string;
  readonly blobIdHex: string;
  readonly bytesDownloaded: number;
  readonly state: BlobCacheState;
  readonly path: string | null;
  readonly verifiedAt: number | null;
  readonly declaredSize: number | null;
  /** A comunidade ou a conversa em que foi baixado: só quem é de lá o recebe daqui. */
  readonly escopo: string | null;
  readonly faixa: Faixa | null;
};
/** O que muda numa linha. O que não vem fica como estava. */
export type MudancaDoCache = Partial<Pick<CacheRow, 'bytesDownloaded' | 'path' | 'declaredSize' | 'escopo' | 'faixa'>>;

const chave = (k: Buffer | string): Buffer => (typeof k === 'string' ? Buffer.from(k, 'hex') : k);

export const pastaDoEscopo = (escopo: string | null): string => escopo === null ? 'avulsos' : escopo.slice(0, 16);
export const pastaDoArquivo = (keyHex: string, blobIdHex: string): string => keyHex.slice(0, 8) + blobIdHex.slice(0, 12);

export class DownloadCache {
  readonly #manifest: ManifestDb;
  readonly #clock: () => number;
  readonly #raiz: string;

  constructor(manifest: ManifestDb, opts: { dataDir: string; clock?: () => number }) {
    this.#manifest = manifest;
    this.#clock = opts.clock ?? Date.now;
    this.#raiz = path.resolve(opts.dataDir);
  }

  // A pasta da conta pode mudar de disco. Os registros antigos têm o endereço absoluto,
  // inclusive o da conta original quando a pasta é copiada. Só a parte dentro do cache vale.
  #caminho(gravado: string | null, escopo: string | null, keyHex: string, blobIdHex: string): string | null {
    if (!gravado) return null;
    const partes = gravado.split(/[/\\]/);
    const relativo = path.isAbsolute(gravado) || path.win32.isAbsolute(gravado) ? partes.slice(-3) : partes;
    if (relativo.length !== 3 || !relativo.every(isValidAttachmentName)) return null;
    if (relativo[0] !== pastaDoEscopo(escopo) || relativo[1] !== pastaDoArquivo(keyHex, blobIdHex)) return null;
    return path.join(this.#raiz, ...relativo);
  }

  #linhas(onde: string, ...v: unknown[]): CacheRow[] {
    const linhas = this.#manifest.raw.prepare(`SELECT * FROM local_blob_cache ${onde}`).all(...v) as Record<string, unknown>[];
    return linhas.map((r) => {
      const blobsCoreKeyHex = (r['blobs_core_key'] as Buffer).toString('hex');
      const blobIdHex = r['blob_id_hex'] as string;
      const escopo = r['escopo'] as string | null;
      return {
        blobsCoreKeyHex, blobIdHex, escopo, bytesDownloaded: r['bytes_downloaded'] as number,
        state: r['state'] as BlobCacheState, path: this.#caminho(r['path'] as string | null, escopo, blobsCoreKeyHex, blobIdHex),
        verifiedAt: r['verified_at'] as number | null, declaredSize: r['declared_size'] as number | null,
        faixa: r['block_offset'] === null || r['block_length'] === null ? null : { blockOffset: r['block_offset'] as number, blockLength: r['block_length'] as number },
      };
    });
  }
  get(blobsCoreKey: Buffer | string, blobIdHex: string): CacheRow | null { return this.#linhas('WHERE blobs_core_key = ? AND blob_id_hex = ?', chave(blobsCoreKey), blobIdHex)[0] ?? null; }
  list(): CacheRow[] { return this.#linhas(''); }
  preferencias(): Record<string, boolean> {
    const dados = this.#manifest.raw.prepare('SELECT resource, keep FROM local_blob_keep').all() as { resource: string; keep: number }[];
    return Object.fromEntries(dados.map((d) => [d.resource, d.keep === 1]));
  }
  preservar(id: string, valor: boolean | null): void {
    if (!/^(image|video|file|[0-9a-f]{64}\.[0-9a-f]{32})$/.test(id)) throw erro('E_VALIDATION', 'Recurso inválido');
    if (valor === null) this.#manifest.raw.prepare('DELETE FROM local_blob_keep WHERE resource = ?').run(id);
    else this.#manifest.raw.prepare('INSERT OR REPLACE INTO local_blob_keep(resource, keep) VALUES (?, ?)').run(id, Number(valor));
  }
  recurso(row: CacheRow) {
    const name = row.path ? path.basename(row.path) : '';
    const kind = kindFromFilename(name);
    return { id: row.blobsCoreKeyHex + '.' + row.blobIdHex, name, sizeBytes: row.declaredSize ?? row.bytesDownloaded,
      type: kind === BLOB_KIND.image ? 'image' : kind === BLOB_KIND.video ? 'video' : 'file' };
  }
  /** O que foi pedido neste lugar e ainda não chegou. */
  pendentes(escopo: string): CacheRow[] { return this.#linhas("WHERE escopo = ? AND state IN ('queued', 'downloading', 'verifying', 'unavailable')", escopo); }
  doEscopo(escopo: string): CacheRow[] { return this.#linhas('WHERE escopo = ?', escopo); }
  /** De quais registros há arquivo inteiro aqui, e de onde cada um é. */
  registros(): { readonly chave: Buffer; readonly escopo: string }[] {
    return this.#manifest.raw.prepare("SELECT DISTINCT blobs_core_key AS chave, escopo FROM local_blob_cache WHERE state = 'downloaded' AND escopo IS NOT NULL").all() as { chave: Buffer; escopo: string }[];
  }

  upsert(row: { blobsCoreKey: Buffer; blobIdHex: string; state: BlobCacheState } & MudancaDoCache): void {
    const antes = this.get(row.blobsCoreKey, row.blobIdHex);
    const faixa = row.faixa ?? antes?.faixa ?? null;
    const arquivo = row.path === undefined ? antes?.path : row.path;
    this.#manifest.raw
      .prepare('INSERT OR REPLACE INTO local_blob_cache(blobs_core_key, blob_id_hex, bytes_downloaded, state, path, verified_at, declared_size, escopo, block_offset, block_length) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(
        row.blobsCoreKey, row.blobIdHex, row.bytesDownloaded ?? antes?.bytesDownloaded ?? 0, row.state, arquivo ? path.relative(this.#raiz, arquivo) : null,
        row.state === 'downloaded' ? this.#clock() : (antes?.verifiedAt ?? null), row.declaredSize ?? antes?.declaredSize ?? null,
        row.escopo ?? antes?.escopo ?? null, faixa?.blockOffset ?? null, faixa?.blockLength ?? null,
      );
  }
  /** Muda uma linha que já existe. */
  setState(blobsCoreKey: Buffer | string, blobIdHex: string, state: BlobCacheState, extra: MudancaDoCache = {}): void {
    if (this.get(blobsCoreKey, blobIdHex) !== null) this.upsert({ blobsCoreKey: chave(blobsCoreKey), blobIdHex, state, ...extra });
  }
  remove(blobsCoreKey: Buffer | string, blobIdHex: string): void {
    this.#manifest.raw.prepare('DELETE FROM local_blob_cache WHERE blobs_core_key = ? AND blob_id_hex = ?').run(chave(blobsCoreKey), blobIdHex);
    this.preservar(chave(blobsCoreKey).toString('hex') + '.' + blobIdHex, null);
  }
}
