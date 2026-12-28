// `blobs` — L2. Os arquivos mandados nas conversas (§13): o que se sabe pelo nome (`tipos`), o que fica anotado (`guarda`)
// e quem grava, baixa e entrega (`gerente`).
export * from './tipos.ts';
export {
  BLOB_CACHE_MAX_BYTES_DEFAULT, STAGING_ORPHAN_MS_DEFAULT, STAGING_TICKET_TTL_MS_DEFAULT, DownloadCache, StagingManager, TicketStore,
  type BlobCacheState, type CacheRow, type Faixa, type StagingRow, type StagingState, type StagingTicket, type TicketIssue,
} from './guarda.ts';
export {
  BLOB_CHUNK_BYTES, BLOB_PROGRESS_MS, BlobManager, nomeDoRegistro,
  type BlobEvent, type BlobManagerOptions, type BlobsReaderPort, type BlobsWriterPort, type DownloadOpts, type Recorte, type StageResult,
} from './gerente.ts';
