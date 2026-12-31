// Os arquivos mandados nas conversas (§13): guardar os meus, baixar os dos outros e entregar os dois a quem pode tê-los.
//
//   · cada pessoa grava os próprios arquivos num registro só dela, um por comunidade ou conversa;
//   · quem baixa guarda a cópia dos pedaços que pediu, e a entrega a quem pedir depois: o arquivo continua chegando com
//     quem o mandou desligado;
//   · uma cópia é do lugar em que foi baixada. O mesmo registro citado noutra comunidade é outra cópia, noutra pasta: o
//     que veio de uma não sai para quem só é da outra.
import fs from 'node:fs';
import { Previas, extensaoDaImagem } from './previa.ts';
import path from 'node:path';
import crypto from 'hypercore-crypto';
import type { ManifestDb } from '../../l0/manifest/index.ts';
import {
  BLOB_CACHE_MAX_BYTES_DEFAULT, DownloadCache, StagingManager, TicketStore, erro, isValidTicketId, pastaDoEscopo, pastaDoArquivo,
  type BlobCacheState, type CacheRow, type Faixa, type StagingRow, type StagingTicket,
} from './guarda.ts';
import { ATTACHMENT_MAX_BYTES, BLOB_KIND, ResumoDoArquivo, extOf, isExecutableExtension, isRevealAllowed, isValidAttachmentName, kindFromExtension, type BlobKindNumber } from './tipos.ts';

/** O tamanho de cada bloco gravado, e portanto a unidade de `blockLength` (§13.2). */
export const BLOB_CHUNK_BYTES = 64 * 1024;
/** O lote de gravação ocupa no máximo 4 MiB. A imagem colada já está em memória. */
const STAGE_BATCH_BLOCKS = 64;
const LIMITE_COLAGEM = 32 * 1024 * 1024;
/** O que ocupa o lugar de um bloco perdido, e quantos por vez (§31.14). */
const BLOCO_PULADO = Buffer.alloc(1);
const PULO_POR_LOTE = 4_096;
/** De quanto em quanto tempo se diz quanto já chegou (§22.1). */
export const BLOB_PROGRESS_MS = 500;
/** Sem nada novo por este tempo, ninguém está entregando o arquivo. */
const PARADO_MS = 20_000;
/** Ninguém dos que estão ligados tem o arquivo: depois disto, chama quem possa ter. */
const CHAMA_MS = 1_500;
/** Uma cópia aberta custa memória. Sem uso por este tempo, fecha; se pedirem, abre de novo. */
const COPIA_PARADA_MS = 120_000;
/** Quantas cópias se deixam abertas a pedido dos outros. */
const COPIAS_ABERTAS_MAX = 32;
/** De quantos registros diferentes um par pode ter pedido a lembrança. */
const PEDIDOS_POR_CONEXAO = 512;

/** O meu registro de anexos de uma comunidade ou conversa. */
export type BlobsWriterPort = {
  readonly key: Buffer;
  replicate(mux: unknown): void;
  unreplicate?(mux: unknown): void;
  /** Grava e volta em que bloco começou. */
  appendBlocks(chunks: readonly Uint8Array[]): Promise<number>;
  /** Apaga do disco os blocos de `startBlock` a `endBlock`, os dois incluídos. */
  clearRange?(startBlock: number, endBlock: number): Promise<void>;
  getBlock?(seq: number): Promise<Uint8Array | null>;
  readonly length?: number;
  /** Quantos blocos deste registro cada par conectado disse ter (§31.14). */
  remoteLengths?(): number[];
  close(): Promise<void>;
};

/** A cópia que há aqui do registro de outra pessoa. */
export type BlobsReaderPort = {
  readonly key: Buffer;
  replicate(mux: unknown): void;
  unreplicate?(mux: unknown): void;
  /** Pede a faixa e volta quando ela chegou inteira. O sinal desfaz o pedido. */
  downloadRange(startBlock: number, endBlock: number, sinal?: AbortSignal): Promise<void>;
  /** O bloco, se já está aqui. */
  getBlock(seq: number): Promise<Uint8Array | null>;
  /** Quantos blocos da faixa já estão aqui, e quem diz ter todos. */
  rangeStatus?(startBlock: number, endBlock: number): Promise<{ readonly blocksHave: number; readonly peers: readonly string[] }>;
  clearRange?(startBlock: number, endBlock: number): Promise<void>;
  /** Alguém recebeu um pedaço daqui. Volta o que desfaz. */
  aoEntregar?(cb: () => void): () => void;
  close(): Promise<void>;
};

export type BlobEvent = {
  readonly topic: 'blob.progress' | 'blob.peerLost' | 'blob.completed' | 'blob.unavailable' | 'blob.failed' | 'attachment.corrupt';
  /** Exatamente os campos da tabela de §15.5. */
  readonly data: {
    readonly blobsCoreKey: string;
    readonly blobIdHex: string;
    readonly path?: string;
    readonly cause?: 'hash' | 'size';
    /** De 0 a 1. */
    readonly progress?: number;
    readonly bytesDownloaded?: number;
    /** Quantas pessoas ligadas têm o arquivo inteiro. */
    readonly peers?: number;
    readonly remaining?: number;
    readonly code?: string;
  };
  /** Para onde vai o evento (§15.1): viaja ao lado dele, nunca dentro. */
  readonly communityId?: string;
};

export type StageResult = {
  readonly blobsCoreKey: Buffer;
  readonly blobId: Recorte;
  readonly blobIdHex: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly kind: BlobKindNumber;
  readonly hash: Buffer;
};
/** Onde o arquivo está no registro de quem o mandou (§7.2.1). */
export type Recorte = Faixa & { readonly byteOffset: number; readonly byteLength: number };

export type DownloadOpts = {
  readonly blobsCoreKey: Buffer;
  readonly blobIdHex: string;
  readonly declaredSize: number;
  readonly hash: Buffer;
  readonly name: string;
  readonly blobId: Recorte;
  /** A comunidade ou a conversa da mensagem. */
  readonly communityId?: string;
  /** Quem mandou o arquivo. */
  readonly autor?: Buffer;
};

export type BlobManagerOptions = {
  readonly manifest: ManifestDb;
  /** Onde ficam os arquivos prontos para abrir. */
  readonly dataDir: string;
  readonly clock?: () => number;
  readonly ttlMs?: number;
  readonly orphanMs?: number;
  readonly cacheMaxBytes?: number;
  /** Abre a cópia do registro de outra pessoa. Cada lugar tem a sua. */
  openReader?(blobsCoreKey: Buffer, escopo: string | null): Promise<BlobsReaderPort | null> | BlobsReaderPort | null;
  /** Ninguém dos que estão ligados tem o arquivo: chama quem pode ter. Volta o que desfaz isso. */
  chama?(a: { readonly nome: string; readonly escopo: string; readonly autor: Buffer | null }): () => void;
  /** Sem avançar por este tempo, desiste. */
  readonly downloadTimeoutMs?: number;
  readonly progressIntervalMs?: number;
  startInterval?(fn: () => void, ms: number): () => void;
  onEvent?(ev: BlobEvent): void;
  /** Cabem mais estes bytes, com folga? Encher o disco pararia tudo o que o app grava. */
  cabeNoDisco?(bytes: number): Promise<boolean>;
  /** Por que esta conversa ainda não pode receber anexo, ou `null` (§31.14). */
  recusaDeAnexo?(escopo: string): Promise<string | null>;
};

type Aberto = {
  readonly id: string;
  readonly keyHex: string;
  /** Como um par o chama sem dizer a chave. */
  readonly nome: string;
  /** A comunidade ou a conversa dele: é por ela que se decide a quem ele é entregue. */
  readonly escopo: string | null;
  readonly port: BlobsWriterPort | BlobsReaderPort;
  readonly meu: boolean;
  /** Quantos downloads usam esta cópia agora. */
  usos: number;
  /** Aberta para o outro lado ver até onde eu a tenho. */
  fica: boolean;
  usadoEm: number;
  readonly solta: () => void;
};
type Conexao = { readonly ligados: Set<string>; readonly pediu: Set<string>; autoriza: (escopo: string | null) => boolean };
/** Um download em curso. `calado`: foi o app que voltou a pedir, e só se fala dele se aparecer quem tenha o arquivo. */
type Descida = { readonly para: AbortController; calado: boolean; fim: Promise<{ path: string }> };
type Diz = (topic: BlobEvent['topic'], mais?: Partial<BlobEvent['data']>) => void;

const idDe = (escopo: string | null, chave: Buffer): string => `${escopo ?? ''}/${chave.toString('hex')}`;
export const nomeDoRegistro = (chave: Buffer): string => crypto.discoveryKey(chave).toString('hex');
const faixaDe = (b: Recorte): { ini: number; fim: number } => ({ ini: b.blockOffset, fim: b.blockOffset + Math.max(1, b.blockLength) - 1 });
const codigoDe = (e: unknown): string => {
  const { code } = e as { code?: unknown };
  return code === 'ENOSPC' || code === 'EDQUOT' || code === 'EFBIG' ? 'E_STORAGE_FULL' : typeof code === 'string' && code.startsWith('E_') ? code : 'E_INTERNAL';
};

export class BlobManager {
  readonly previas = new Previas();
  readonly tickets: TicketStore;
  readonly staging: StagingManager;
  readonly cache: DownloadCache;
  readonly #o: BlobManagerOptions;
  readonly #clock: () => number;
  readonly #abertos = new Map<string, Aberto>();
  readonly #abrindo = new Map<string, Promise<Aberto | null>>();
  readonly #fechando = new Map<string, Promise<void>>();
  /** Onde eu escrevo, por comunidade ou conversa. */
  readonly #locais = new Map<string, Aberto>();
  readonly #muxes = new Map<object, Conexao>();
  /** De que registros há arquivo aqui, pelo nome. `null`: mudou, e precisa ser lido de novo. */
  #guardados: Map<string, { readonly chave: Buffer; readonly escopo: string }[]> | null = null;
  readonly #baixando = new Map<string, Descida>();
  readonly #retomando = new Set<string>();
  /** Os bilhetes em uso agora: cada um vale uma vez, mesmo com dois cliques juntos. */
  readonly #enviando = new Set<string>();
  /** Um arquivo por vez em cada registro meu: a faixa de cada um tem de ser contígua. */
  readonly #escritas = new Map<string, Promise<void>>();
  /**
   * O que cada bilhete gravou. É a única fonte do anexo de uma mensagem (§13.7): nada que o descreva vem da tela. Ao
   * reiniciar se perde, e o envio começa de novo.
   */
  readonly #staged = new Map<string, StageResult>();
  #fechado = false;

  constructor(opts: BlobManagerOptions) {
    this.#o = opts;
    const clock = (this.#clock = opts.clock ?? Date.now);
    this.tickets = new TicketStore({ clock, ...(opts.ttlMs === undefined ? {} : { ttlMs: opts.ttlMs }) });
    this.staging = new StagingManager(opts.manifest, { clock, ...(opts.orphanMs === undefined ? {} : { orphanMs: opts.orphanMs }) });
    this.cache = new DownloadCache(opts.manifest, { clock, dataDir: opts.dataDir });
  }

  // ── Os registros abertos ──────────────────────────────────────────────────────────────

  #registra(port: BlobsWriterPort | BlobsReaderPort, escopo: string | null, meu: boolean): Aberto {
    const x: Aberto = {
      id: idDe(escopo, port.key), keyHex: port.key.toString('hex'), nome: nomeDoRegistro(port.key), escopo, port, meu, usos: 0, fica: false,
      usadoEm: performance.now(), solta: (port as BlobsReaderPort).aoEntregar?.(() => { x.usadoEm = performance.now(); }) ?? (() => {}),
    };
    this.#abertos.set(x.id, x);
    this.#acertaTodas(x);
    return x;
  }
  #fecha(x: Aberto): Promise<void> {
    if (this.#abertos.get(x.id) !== x) return this.#fechando.get(x.id) ?? Promise.resolve();
    this.#abertos.delete(x.id);
    x.solta();
    for (const [mux, c] of this.#muxes) if (c.ligados.delete(x.id)) this.#daVez(mux, c, x);
    const p = x.port.close().catch(() => {}).finally(() => { if (this.#fechando.get(x.id) === p) this.#fechando.delete(x.id); });
    this.#fechando.set(x.id, p);
    return p;
  }

  /** O registro em que eu escrevo nesta comunidade ou conversa. */
  attachLocalCore(escopo: string, writer: BlobsWriterPort): void {
    const antes = this.#locais.get(escopo);
    if (antes?.port === writer) return;
    if (antes !== undefined) void this.#fecha(antes);
    this.#locais.set(escopo, this.#registra(writer, escopo, true));
  }
  async detachLocalCore(escopo: string): Promise<void> {
    const x = this.#locais.get(escopo);
    this.#locais.delete(escopo);
    if (x !== undefined) await this.#fecha(x);
  }
  localCoreKey(escopo: string): Buffer | null { return this.#locais.get(escopo)?.port.key ?? null; }

  /** A cópia do registro de outra pessoa. Uma abertura só: duas da mesma pasta se atrapalham. */
  #copia(chave: Buffer, escopo: string | null): Promise<Aberto | null> {
    const id = idDe(escopo, chave);
    const aberta = this.#abertos.get(id);
    if (aberta !== undefined) return Promise.resolve(aberta);
    const ja = this.#abrindo.get(id);
    if (ja !== undefined) return ja;
    const p = (async () => {
      await this.#fechando.get(id);
      const port = this.#fechado ? null : ((await this.#o.openReader?.(chave, escopo)) ?? null);
      if (port !== null && this.#fechado) { await port.close().catch(() => {}); return null; }
      return port === null ? null : this.#registra(port, escopo, false);
    })().finally(() => { this.#abrindo.delete(id); });
    this.#abrindo.set(id, p);
    return p;
  }
  /** Fecha as cópias que ninguém usa. Volta quantas eram. */
  async fechaParadas(paradaMs = COPIA_PARADA_MS): Promise<number> {
    const emConexao = (x: Aberto): boolean => [...this.#muxes.values()].some((c) => c.ligados.has(x.id));
    const v = [...this.#abertos.values()].filter((x) => !x.meu && x.usos === 0 && performance.now() - x.usadoEm >= paradaMs && !(x.fica && emConexao(x)));
    await Promise.all(v.map((x) => this.#fecha(x)));
    return v.length;
  }
  /** Quantas cópias estão abertas. */
  openReaderCount(): number { return [...this.#abertos.values()].filter((x) => !x.meu).length; }

  // ── A quem cada um é entregue (§14.3) ─────────────────────────────────────────────────

  /** Um registro só corre numa conexão quando quem está do outro lado pode tê-lo, e um dos dois o quer. */
  #acerta(mux: object, c: Conexao, x: Aberto): void {
    const quer = x.usos > 0 || x.fica || c.pediu.has(x.nome);
    // Duas cópias do mesmo registro atendem pelo mesmo nome: numa conexão cabe uma.
    const liga = quer && c.autoriza(x.escopo) && ![...c.ligados].some((id) => id !== x.id && id.endsWith(x.keyHex));
    if (liga === c.ligados.has(x.id)) return;
    if (liga) { c.ligados.add(x.id); x.port.replicate(mux); return; }
    c.ligados.delete(x.id);
    x.port.unreplicate?.(mux);
    this.#daVez(mux, c, x);
  }
  /** Esta saiu da conexão: outra cópia do mesmo registro, de outro lugar, pode entrar. */
  #daVez(mux: object, c: Conexao, x: Aberto): void { for (const y of this.#abertos.values()) if (y !== x && y.nome === x.nome) this.#acerta(mux, c, y); }
  #acertaTodas(x: Aberto): void { for (const [mux, c] of this.#muxes) this.#acerta(mux, c, x); }

  /** Uma conexão nova, ou o que ela pode receber mudou. `autoriza` responde pela pessoa do outro lado. */
  serveMux(mux: object, autoriza: (escopo: string | null) => boolean): void {
    let c = this.#muxes.get(mux);
    if (c === undefined) this.#muxes.set(mux, (c = { ligados: new Set(), pediu: new Set(), autoriza }));
    c.autoriza = autoriza;
    for (const x of this.#abertos.values()) this.#acerta(mux, c, x);
  }
  /** Quem pode receber o quê mudou: quem perdeu o direito para de receber na hora. */
  reavaliar(escopo?: string): void {
    for (const [mux, c] of this.#muxes) for (const x of this.#abertos.values()) if (escopo === undefined || x.escopo === escopo) this.#acerta(mux, c, x);
  }
  forgetMux(mux: object): void { this.#muxes.delete(mux); }

  /**
   * Quem está do outro lado pediu o registro de nome `dk`. Se é o meu, ou de alguém de quem já baixei algo, entra na
   * conexão. O pedido espera a promessa; `null` é "não tenho". Fica lembrado: o meu registro pode ainda estar abrindo.
   */
  serve(dk: Buffer, mux: object): Promise<void> | null {
    const c = this.#muxes.get(mux);
    if (c === undefined) return null;
    const nome = dk.toString('hex');
    if (c.pediu.size < PEDIDOS_POR_CONEXAO) c.pediu.add(nome);
    for (const x of this.#abertos.values()) {
      if (x.nome !== nome) continue;
      this.#acerta(mux, c, x);
      if (c.ligados.has(x.id)) return Promise.resolve();
    }
    const g = this.#indice().get(nome)?.find((r) => c.autoriza(r.escopo));
    if (g === undefined || this.openReaderCount() >= COPIAS_ABERTAS_MAX) return null;
    return this.#copia(g.chave, g.escopo).then(() => {}, () => {});
  }
  /** Tenho algum arquivo deste registro, baixado neste lugar ou meu? */
  tem(nome: string, escopo: string): boolean {
    return this.#locais.get(escopo)?.nome === nome || this.#indice().get(nome)?.some((r) => r.escopo === escopo) === true;
  }
  #indice(): Map<string, { readonly chave: Buffer; readonly escopo: string }[]> {
    if (this.#guardados === null) {
      this.#guardados = new Map();
      for (const r of this.cache.registros()) {
        const nome = nomeDoRegistro(r.chave);
        const v = this.#guardados.get(nome);
        if (v === undefined) this.#guardados.set(nome, [r]); else v.push(r);
      }
    }
    return this.#guardados;
  }

  // ── Conversa direta de quem restaurou o backup (§31.14) ───────────────────────────────

  /** Abre a cópia sem baixar nada, para quem escreve saber até onde os blocos dele chegaram aqui. */
  async abrirCopia(blobsCoreKey: Buffer, escopo: string): Promise<void> {
    const x = await this.#copia(blobsCoreKey, escopo);
    if (x === null || x.meu) return;
    x.fica = true;
    this.#acertaTodas(x);
  }
  /**
   * Alguém conectado disse o que tem do meu registro, e ele já chegou a isso? Só então o próximo bloco cai num lugar
   * que ninguém tem ocupado.
   */
  alcancaOsPares(escopo: string): boolean {
    const w = this.#locais.get(escopo)?.port as BlobsWriterPort | undefined;
    const pares = w?.remoteLengths?.() ?? [];
    return pares.length > 0 && (w?.length ?? 0) >= Math.max(...pares);
  }
  /**
   * Leva o meu registro até `blocos` sem guardar nada: o próximo anexo começa depois do que a conversa já aponta. Quem
   * pedir um anexo dali ouve que não está disponível, em vez de receber outro conteúdo. `false`: o registro já fechou.
   */
  async pularAte(escopo: string, blocos: number): Promise<boolean> {
    return this.#umPorVez(escopo, async () => {
      const w = this.#locais.get(escopo)?.port as BlobsWriterPort | undefined;
      if (w?.length === undefined) return false;
      const inicio = w.length;
      if (inicio >= blocos) return true;
      for (let i = inicio; i < blocos; i += PULO_POR_LOTE) await w.appendBlocks(new Array<Uint8Array>(Math.min(PULO_POR_LOTE, blocos - i)).fill(BLOCO_PULADO));
      await w.clearRange?.(inicio, blocos - 1);
      return true;
    });
  }
  async exigirAnexoPossivel(escopo: string): Promise<void> {
    const code = (await this.#o.recusaDeAnexo?.(escopo)) ?? null;
    if (code !== null) throw erro(code, 'Esta conversa ainda não pode receber anexo');
  }

  // ── Mandar (§13.2) ────────────────────────────────────────────────────────────────────

  /** A pessoa escolheu um arquivo na caixa do sistema. O caminho para aqui: quem pediu recebe o bilhete. */
  createTicketForMain(communityId: string, filePath: string, sizeBytes: number): StagingTicket {
    const t = this.tickets.issue(communityId, filePath, sizeBytes);
    this.staging.createFromTicket(t);
    return t;
  }

  /** A colagem entrega apenas bytes no envio. A tela não escolhe caminho, extensão ou chave. */
  async stageImage(communityId: string, bytes: ArrayBuffer): Promise<{ ticketId: string; attachment: StageResult }> {
    if (bytes.byteLength > LIMITE_COLAGEM) throw erro('E_IMAGE_TOO_LARGE', 'Imagem acima de 32 MB');
    const imagem = Buffer.from(bytes);
    const ext = extensaoDaImagem(imagem);
    if (!ext) throw erro('E_IMAGE_INVALID', 'Formato de imagem inválido');
    const name = 'imagem-colada.' + ext;
    await this.exigirAnexoPossivel(communityId);
    const ticketId = crypto.randomBytes(16).toString('hex');
    const t: StagingTicket = { ticketId, path: '', communityId, createdAt: this.#clock(), name, kind: BLOB_KIND.image, sizeBytes: imagem.length };
    this.#enviando.add(ticketId);
    try {
      this.staging.createFromTicket(t);
      const attachment = await this.#umPorVez(communityId, () => this.#grava(t, imagem));
      return { ticketId, attachment };
    } finally { this.#enviando.delete(ticketId); }
  }

  /** Grava o arquivo do bilhete no meu registro e devolve o que a mensagem vai levar. */
  async stage(ticketId: string): Promise<StageResult> {
    const linha = isValidTicketId(ticketId) ? this.staging.get(ticketId) : null;
    if (linha === null || !linha.path || linha.state === 'done' || this.#enviando.has(ticketId)) throw erro('E_TICKET_INVALID', 'Ticket inválido ou já usado');
    this.#enviando.add(ticketId);
    try {
      if (linha.communityId !== null) await this.exigirAnexoPossivel(linha.communityId);
      const t = this.#bilhete(linha);
      return await this.#umPorVez(t.communityId, () => this.#grava(t));
    } finally { this.#enviando.delete(ticketId); }
  }
  /** O bilhete vale no pedido, e não na vez. O de antes de reiniciar só existe no disco, e ainda serve. */
  #bilhete(linha: StagingRow): StagingTicket {
    if (this.tickets.get(linha.ticketId) !== undefined || (linha.state !== 'pending' && linha.state !== 'writing')) return this.tickets.consume(linha.ticketId, linha.communityId ?? undefined);
    return {
      ticketId: linha.ticketId, path: linha.path, sizeBytes: linha.sizeBytes ?? 0, communityId: linha.communityId ?? '', createdAt: linha.createdAt ?? this.#clock(),
      name: linha.name ?? path.basename(linha.path), kind: (linha.kind as BlobKindNumber | null) ?? BLOB_KIND.other,
    };
  }
  /** Cada um espera o anterior do mesmo registro terminar, mesmo que ele falhe. */
  async #umPorVez<T>(escopo: string, corpo: () => Promise<T>): Promise<T> {
    const minha = (this.#escritas.get(escopo) ?? Promise.resolve()).then(corpo);
    const elo = minha.then(() => {}, () => {});
    this.#escritas.set(escopo, elo);
    try { return await minha; } finally { if (this.#escritas.get(escopo) === elo) this.#escritas.delete(escopo); }
  }

  async #grava(t: StagingTicket, imagem?: Buffer): Promise<StageResult> {
    const { ticketId, communityId, name, kind } = t;
    try {
      const stat = imagem ? null : await fs.promises.stat(t.path).catch(() => null);
      const size = imagem?.length ?? (stat?.isFile() ? stat.size : 0);
      // Vazio não tem bloco nenhum: quem baixasse esperaria para sempre.
      if (size < 1) throw erro('E_FILE_UNREADABLE', 'Arquivo não legível');
      const local = this.#locais.get(communityId);
      if (local === undefined) throw erro('E_NOT_READY', 'Ainda sem onde gravar os anexos daqui');
      // O arquivo é gravado duas vezes: em blocos, para os outros, e inteiro, para abrir aqui.
      if ((await this.#o.cabeNoDisco?.(size * 2)) === false) throw erro('E_STORAGE_FULL', 'O anexo não cabe no disco');
      const { hash, faixa } = await this.#poeEmBlocos(ticketId, imagem ?? t.path, size, local.port as BlobsWriterPort);
      const blobIdHex = hash.toString('hex', 0, 16);
      const destino = this.#ondeFica(communityId, local.keyHex, blobIdHex, name);
      await fs.promises.mkdir(path.dirname(destino), { recursive: true });
      // Onde o sistema de arquivos permite, a cópia não ocupa espaço nenhum.
      if (imagem) await fs.promises.writeFile(destino, imagem, { mode: 0o600 });
      else await fs.promises.copyFile(t.path, destino, fs.constants.COPYFILE_FICLONE);
      this.staging.markDone(ticketId, hash, size, faixa);
      this.cache.upsert({ blobsCoreKey: local.port.key, blobIdHex, state: 'downloaded', bytesDownloaded: size, declaredSize: size, path: destino, escopo: communityId, faixa });
      this.#guardados = null;
      const r: StageResult = { blobsCoreKey: local.port.key, blobId: { byteOffset: 0, ...faixa, byteLength: size }, blobIdHex, name, sizeBytes: size, kind, hash };
      this.#staged.set(ticketId, r);
      return r;
    } catch (e) {
      // O banco pode estar no mesmo disco cheio. A faixa já gravada fica anotada, e a limpeza a acha de qualquer jeito.
      try { this.staging.markFailed(ticketId); } catch { /* fica `writing` */ }
      throw codigoDe(e) === 'E_STORAGE_FULL' ? erro('E_STORAGE_FULL', 'Disco cheio ao guardar o anexo') : e;
    }
  }
  async #poeEmBlocos(ticketId: string, arquivo: string | Buffer, tamanho: number, w: BlobsWriterPort): Promise<{ hash: Buffer; faixa: Faixa }> {
    this.staging.updateProgress(ticketId, 0);
    const resumo = new ResumoDoArquivo();
    let faixa: Faixa | null = null;
    let lidos = 0;
    let lote: Buffer[] = [];
    const descarrega = async (): Promise<void> => {
      if (lote.length === 0) return;
      const em = await w.appendBlocks(lote);
      faixa = { blockOffset: faixa?.blockOffset ?? em, blockLength: (faixa?.blockLength ?? 0) + lote.length };
      lote = [];
      this.staging.updateProgress(ticketId, lidos);
      this.staging.registrarFaixa(ticketId, faixa);
    };
    const origem = typeof arquivo === 'string' ? await fs.promises.open(arquivo, 'r') : arquivo;
    try {
      while (lidos < tamanho) {
        const tamanhoDoBloco = Math.min(BLOB_CHUNK_BYTES, tamanho - lidos);
        let bloco: Buffer;
        if (Buffer.isBuffer(origem)) {
          bloco = origem.subarray(lidos, lidos + tamanhoDoBloco);
        } else {
          bloco = Buffer.allocUnsafeSlow(tamanhoDoBloco);
          // Uma leitura pode vir menor do que o pedido. Só o último bloco pode ser menor.
          let n = 0;
          while (n < bloco.length) {
            const { bytesRead } = await origem.read(bloco, n, bloco.length - n, lidos + n);
            if (bytesRead === 0) throw erro('E_FILE_UNREADABLE', 'O arquivo mudou enquanto era lido');
            n += bytesRead;
          }
        }
        resumo.poe(bloco);
        lote.push(bloco);
        lidos += bloco.length;
        if (lote.length >= STAGE_BATCH_BLOCKS) await descarrega();
      }
      await descarrega();
    } finally { if (!Buffer.isBuffer(origem)) await origem.close(); }
    return { hash: resumo.fim(), faixa: faixa! };
  }
  /** O nome é o de quem mandou, numa pasta só dele: é o que a pessoa vê ao abrir. */
  #ondeFica(escopo: string | null, keyHex: string, blobIdHex: string, name: string): string {
    return path.join(this.#o.dataDir, pastaDoEscopo(escopo), pastaDoArquivo(keyHex, blobIdHex), name);
  }

  /** O que este bilhete gravou, ou `null`. */
  stagedResult(ticketId: string): StageResult | null { return this.staging.get(ticketId)?.state === 'done' ? (this.#staged.get(ticketId) ?? null) : null; }
  /**
   * Fui eu que gravei este arquivo aqui? Na conversa direta a tela manda a descrição do anexo (§31.16.1), e sem esta
   * conferência a mensagem poderia apontar para bytes que ninguém tem.
   */
  stagedMatching(a: { readonly blobsCoreKey: Buffer; readonly blobIdHex: string; readonly hash: Buffer }): StageResult | null {
    for (const [ticketId, r] of this.#staged) {
      if (r.hash.equals(a.hash) && r.blobsCoreKey.equals(a.blobsCoreKey) && r.blobIdHex === a.blobIdHex.toLowerCase() && this.stagedResult(ticketId) !== null) return r;
    }
    return null;
  }

  // ── Baixar (§13.4) ────────────────────────────────────────────────────────────────────

  /** Baixa, confere e deixa pronto para abrir. O andamento e o fim também saem por evento. */
  download(o: DownloadOpts): Promise<{ path: string }> { return this.#desce(o, false); }
  async #desce(o: DownloadOpts, calado: boolean): Promise<{ path: string }> {
    if (o.declaredSize < 1 || o.declaredSize > ATTACHMENT_MAX_BYTES) throw erro('E_VALIDATION', 'Tamanho declarado inválido', { field: 'sizeBytes' });
    if (!isValidAttachmentName(o.name)) throw erro('E_VALIDATION', 'Nome inválido', { field: 'name' });
    const id = `${o.blobsCoreKey.toString('hex')}/${o.blobIdHex}`;
    const ja = this.#baixando.get(id);
    if (ja !== undefined) {
      if (!calado) ja.calado = false;
      if (!ja.para.signal.aborted) return ja.fim;
      // O que foi cancelado ainda está terminando.
      await ja.fim.catch(() => {});
      return this.#desce(o, calado);
    }
    const d = { para: new AbortController(), calado } as Descida;
    d.fim = this.#baixa(o, d).finally(() => { this.#baixando.delete(id); });
    this.#baixando.set(id, d);
    return d.fim;
  }

  async #baixa(o: DownloadOpts, d: Descida): Promise<{ path: string }> {
    const { blobsCoreKey: chave, blobIdHex, declaredSize, communityId } = o;
    const { signal: sinal } = d.para;
    const escopo = communityId ?? null;
    const { ini, fim } = faixaDe(o.blobId);
    const dado = { blobsCoreKey: chave.toString('hex'), blobIdHex };
    const diz: Diz = (topic, mais) => { if (!d.calado) this.#o.onEvent?.({ topic, data: { ...dado, ...mais }, ...(communityId === undefined ? {} : { communityId }) }); };
    const pronto = await this.#jaEsta(o);
    if (pronto !== null) { d.calado = false; diz('blob.completed', { path: pronto }); return { path: pronto }; }
    this.cache.upsert({ blobsCoreKey: chave, blobIdHex, state: d.calado ? 'unavailable' : 'queued', declaredSize, bytesDownloaded: 0, ...(escopo === null ? {} : { escopo }), faixa: { blockOffset: ini, blockLength: fim - ini + 1 } });
    let copia: Aberto | null = null;
    try {
      if ((await this.#o.cabeNoDisco?.(declaredSize * 2)) === false) throw erro('E_STORAGE_FULL', 'O anexo não cabe no disco');
      const meu = this.#abertos.get(idDe(escopo, chave));
      if (meu?.meu === true) return { path: await this.#monta(o, meu.port, d, diz) };
      copia = await this.#copia(chave, escopo);
      if (copia === null) throw erro('E_NO_PEERS', 'Ninguém tem o arquivo');
      copia.usos++;
      this.#acertaTodas(copia);
      if (!d.calado) this.cache.setState(chave, blobIdHex, 'downloading');
      await this.#espera(o, copia.port as BlobsReaderPort, d, diz);
      return { path: await this.#monta(o, copia.port, d, diz) };
    } catch (e) {
      // Fechando, a linha fica como está: é o que diz o que retomar na próxima vez.
      if (this.#fechado) throw erro('E_CANCELLED', 'O app está fechando');
      const code = sinal.aborted ? 'E_CANCELLED' : codigoDe(e);
      if (code === 'E_CANCELLED' || code === 'E_BLOB_CORRUPT') await (copia?.port as BlobsReaderPort | undefined)?.clearRange?.(ini, fim).catch(() => {});
      if (code === 'E_CANCELLED') { this.cache.setState(chave, blobIdHex, 'cancelled', { bytesDownloaded: 0 }); throw erro(code, 'Download cancelado'); }
      if (code === 'E_BLOB_CORRUPT') { this.cache.setState(chave, blobIdHex, 'corrupt', { bytesDownloaded: 0 }); diz('attachment.corrupt', { cause: (e as { cause?: 'hash' | 'size' }).cause ?? 'hash' }); throw e; }
      if (code === 'E_NO_PEERS') { this.cache.setState(chave, blobIdHex, 'unavailable'); diz('blob.unavailable'); throw e; }
      this.cache.setState(chave, blobIdHex, 'not-downloaded');
      diz('blob.failed', { code });
      throw erro(code, (e as Error).message);
    } finally {
      if (copia !== null) { copia.usos--; copia.usadoEm = performance.now(); this.#acertaTodas(copia); }
    }
  }
  /** O arquivo já foi baixado, ainda está no lugar e é o mesmo? */
  async #jaEsta(o: DownloadOpts): Promise<string | null> {
    const row = this.cache.get(o.blobsCoreKey, o.blobIdHex);
    if (row?.state !== 'downloaded' || row.path === null) return null;
    const stat = await fs.promises.stat(row.path).catch(() => null);
    if (stat === null || stat.size !== o.blobId.byteLength) return null;
    const resumo = new ResumoDoArquivo();
    try { for await (const parte of fs.createReadStream(row.path, { highWaterMark: 1024 * 1024 })) resumo.poe(parte as Buffer); } catch { return null; }
    return resumo.fim().equals(o.hash) ? row.path : null;
  }

  /**
   * Até a faixa chegar inteira. O prazo é de quem parou de avançar, e não do arquivo: um arquivo grande pode levar
   * horas. Sem ninguém que o tenha entre os ligados, chama quem possa ter.
   */
  #espera(o: DownloadOpts, port: BlobsReaderPort, d: Descida, diz: Diz): Promise<void> {
    const { signal: sinal } = d.para;
    const { ini, fim } = faixaDe(o.blobId);
    const total = fim - ini + 1;
    const prazoMs = this.#o.downloadTimeoutMs ?? PARADO_MS;
    return new Promise((ok, falha) => {
      const pedido = new AbortController();
      const comecou = performance.now();
      let tem = 0;
      let dito = '';
      let antes: ReadonlySet<string> = new Set();
      let olhando = false;
      let acabou = false;
      let deixaDeChamar: (() => void) | null = null;
      let prazo: NodeJS.Timeout;
      const acaba = (e?: unknown): void => {
        if (acabou) return;
        acabou = true;
        clearTimeout(prazo);
        paraDeOlhar();
        sinal.removeEventListener('abort', cancelou);
        deixaDeChamar?.();
        if (e === undefined) { ok(); return; }
        pedido.abort();
        falha(e as Error);
      };
      const cancelou = (): void => { acaba(erro('E_CANCELLED', 'Download cancelado')); };
      const andou = (): void => { clearTimeout(prazo); prazo = setTimeout(() => { acaba(erro('E_NO_PEERS', 'Ninguém entregou o arquivo')); }, prazoMs); };
      const olha = async (): Promise<void> => {
        const s = await port.rangeStatus!(ini, fim);
        if (acabou) return;
        const pares = new Set(s.peers);
        if (s.blocksHave > tem) { tem = s.blocksHave; andou(); }
        if (pares.size > 0) d.calado = false;
        const agora = `${s.blocksHave}/${pares.size}`;
        if (agora !== dito && !d.calado) {
          dito = agora;
          const bytesDownloaded = Math.min(s.blocksHave * BLOB_CHUNK_BYTES, o.blobId.byteLength);
          this.cache.setState(o.blobsCoreKey, o.blobIdHex, 'downloading', { bytesDownloaded });
          diz('blob.progress', { progress: Math.min(1, s.blocksHave / total), bytesDownloaded, peers: pares.size });
        }
        if ([...antes].some((p) => !pares.has(p))) diz('blob.peerLost', { remaining: pares.size });
        antes = pares;
        if (pares.size > 0) { deixaDeChamar?.(); deixaDeChamar = null; }
        else if (deixaDeChamar === null && o.communityId !== undefined && performance.now() - comecou >= CHAMA_MS) deixaDeChamar = this.#o.chama?.({ nome: nomeDoRegistro(o.blobsCoreKey), escopo: o.communityId, autor: o.autor ?? null }) ?? null;
      };
      const paraDeOlhar = port.rangeStatus === undefined ? () => {} : this.#repete(() => {
        if (olhando || acabou) return;
        olhando = true;
        void olha().catch(() => {}).finally(() => { olhando = false; });
      }, this.#o.progressIntervalMs ?? BLOB_PROGRESS_MS);
      andou();
      sinal.addEventListener('abort', cancelou);
      if (sinal.aborted) { cancelou(); return; }
      port.downloadRange(ini, fim, pedido.signal).then(() => { acaba(); }, acaba);
    });
  }
  #repete(fn: () => void, ms: number): () => void {
    if (this.#o.startInterval !== undefined) return this.#o.startInterval(fn, ms);
    const t = setInterval(fn, ms);
    return () => { clearInterval(t); };
  }

  /** Junta os blocos num arquivo e o confere. Só aparece com o nome dele depois de conferido. */
  async #monta(o: DownloadOpts, port: BlobsWriterPort | BlobsReaderPort, d: Descida, diz: Diz): Promise<string> {
    const { blobsCoreKey: chave, blobIdHex, declaredSize, blobId } = o;
    const { signal: sinal } = d.para;
    const { ini, fim } = faixaDe(blobId);
    d.calado = false;
    this.cache.setState(chave, blobIdHex, 'verifying', { bytesDownloaded: blobId.byteLength });
    const destino = this.#ondeFica(o.communityId ?? null, chave.toString('hex'), blobIdHex, o.name);
    const parcial = path.join(path.dirname(destino), 'parcial');
    await fs.promises.mkdir(path.dirname(destino), { recursive: true });
    const resumo = new ResumoDoArquivo();
    const fd = await fs.promises.open(parcial, 'w');
    try {
      let pula = blobId.byteOffset;
      let falta = blobId.byteLength;
      let vieram = 0;
      for (let seq = ini; seq <= fim; seq++) {
        const bloco = (await port.getBlock?.(seq)) ?? null;
        if (sinal.aborted) throw erro('E_CANCELLED', 'Download cancelado');
        if (bloco === null) throw erro('E_NO_PEERS', 'Falta um pedaço do arquivo');
        vieram += bloco.byteLength;
        if (vieram > declaredSize) throw erro('E_BLOB_CORRUPT', 'Maior do que o declarado', { cause: 'size' });
        const parte = Buffer.from(bloco.buffer, bloco.byteOffset, bloco.byteLength).subarray(pula, pula + falta);
        pula = Math.max(0, pula - bloco.byteLength);
        falta -= parte.byteLength;
        resumo.poe(parte);
        await fd.writeFile(parte);
      }
      if (!resumo.fim().equals(o.hash)) throw erro('E_BLOB_CORRUPT', 'O conteúdo não é o que foi mandado', { cause: 'hash' });
      await fd.close();
      if (sinal.aborted) throw erro('E_CANCELLED', 'Download cancelado');
      await fs.promises.rename(parcial, destino);
    } catch (e) {
      await fd.close().catch(() => {});
      await fs.promises.rm(path.dirname(destino), { recursive: true, force: true }).catch(() => {});
      throw e;
    }
    this.cache.setState(chave, blobIdHex, 'downloaded', { bytesDownloaded: blobId.byteLength, path: destino, declaredSize });
    this.#guardados = null;
    diz('blob.completed', { path: destino });
    return destino;
  }

  /** Para o download e solta o que já tinha vindo. O que terminou não é tocado. */
  cancelDownload(blobsCoreKey: Buffer | string, blobIdHex: string): void {
    const estado = this.getDownloadState(blobsCoreKey, blobIdHex);
    if (estado === 'downloaded' || estado === 'corrupt') return;
    this.cache.setState(blobsCoreKey, blobIdHex, 'cancelled');
    this.#baixando.get(`${typeof blobsCoreKey === 'string' ? blobsCoreKey.toLowerCase() : blobsCoreKey.toString('hex')}/${blobIdHex}`)?.para.abort();
  }
  getDownloadState(blobsCoreKey: Buffer | string, blobIdHex: string): BlobCacheState | null { return this.cache.get(blobsCoreKey, blobIdHex)?.state ?? null; }

  /**
   * Volta a pedir o que ficou pelo meio neste lugar quando o app fechou, e o que ninguém tinha. `acha` diz o que a
   * mensagem conta do arquivo, se ela ainda existe. Um de cada vez.
   */
  async retoma(escopo: string, acha: (row: CacheRow) => DownloadOpts | null): Promise<void> {
    if (this.#retomando.has(escopo)) return;
    this.#retomando.add(escopo);
    try {
      for (const row of this.cache.pendentes(escopo)) {
        if (this.#fechado) return;
        if (this.#baixando.has(`${row.blobsCoreKeyHex}/${row.blobIdHex}`)) continue;
        const o = acha(row);
        if (o === null) this.cache.setState(row.blobsCoreKeyHex, row.blobIdHex, 'not-downloaded', { bytesDownloaded: 0 });
        else await this.#desce(o, true).catch(() => {});
      }
    } finally { this.#retomando.delete(escopo); }
  }

  // ── Abrir (§13.6) ─────────────────────────────────────────────────────────────────────

  /** Mostrar na pasta vale para qualquer arquivo; abrir, só para os tipos que não são programa. */
  canReveal(blobsCoreKey: Buffer | string, blobIdHex: string, mode: 'open' | 'folder' = 'open'): { allowed: boolean; reason?: string } {
    const row = this.cache.get(blobsCoreKey, blobIdHex);
    if (row?.state !== 'downloaded' || row.path === null || !fs.existsSync(row.path)) return { allowed: false, reason: 'E_NOT_DOWNLOADED' };
    if (mode === 'folder') return { allowed: true };
    const ext = extOf(row.path);
    return !isExecutableExtension(ext) && isRevealAllowed(kindFromExtension(ext), ext) ? { allowed: true } : { allowed: false, reason: 'E_TYPE_NOT_OPENABLE' };
  }

  // ── Limpar (§13.5, §22.4) ─────────────────────────────────────────────────────────────

  /** Apaga do disco uma faixa do meu registro. Falso se ele não está aberto. */
  async clearLocalRange(escopo: string, startBlock: number, endBlock: number): Promise<boolean> {
    const w = this.#locais.get(escopo)?.port;
    if (w?.clearRange === undefined) return false;
    await w.clearRange(startBlock, endBlock);
    return true;
  }
  /** Os blocos dos envios que morreram no meio. */
  limparStagingAbandonado(): Promise<number> {
    return this.staging.limparAbandonados({
      emVoo: (ticketId) => this.#enviando.has(ticketId),
      clear: async ({ communityId, blobRanges: f }) => communityId !== null && f !== null && (await this.clearLocalRange(communityId, f.blockOffset, f.blockOffset + f.blockLength - 1)),
    });
  }
  /**
   * Apaga o que não tem mais mensagem e, passando do limite, o que se usou há mais tempo. `destino` diz de cada arquivo:
   * `guarda` não se mexe (é meu, e alguém pode querer); `pode` sai se faltar lugar; `apaga` sai já.
   */
  async limpa(destino: (row: CacheRow) => 'guarda' | 'pode' | 'apaga'): Promise<{ removed: number; freedBytes: number }> {
    const max = this.#o.cacheMaxBytes ?? BLOB_CACHE_MAX_BYTES_DEFAULT;
    // Em disco há duas cópias de cada: os blocos, que se entregam aos outros, e o arquivo.
    const peso = (r: CacheRow): number => 2 * (r.declaredSize ?? r.bytesDownloaded);
    const saem: CacheRow[] = [];
    const podem: CacheRow[] = [];
    const preferencias = this.cache.preferencias();
    for (const row of this.cache.list()) {
      if (row.state !== 'downloaded') continue;
      const d = destino(row);
      if (d === 'apaga') saem.push(row);
      else if (d === 'pode') {
        const { id, type } = this.cache.recurso(row);
        if (!(preferencias[id] ?? preferencias[type])) podem.push(row);
      }
    }
    let total = podem.reduce((n, r) => n + peso(r), 0);
    for (const row of podem.sort((a, b) => (a.verifiedAt ?? 0) - (b.verifiedAt ?? 0))) {
      if (total <= max) break;
      total -= peso(row);
      saem.push(row);
    }
    let freedBytes = 0;
    for (const row of saem) { await this.#apaga(row); freedBytes += peso(row); }
    return { removed: saem.length, freedBytes };
  }
  async #apaga(row: CacheRow): Promise<void> {
    const chave = Buffer.from(row.blobsCoreKeyHex, 'hex');
    if (row.faixa !== null) {
      const { blockOffset: de, blockLength: quantos } = row.faixa;
      const aberto = this.#abertos.get(idDe(row.escopo, chave));
      const x = aberto ?? (await this.#copia(chave, row.escopo).catch(() => null));
      await x?.port.clearRange?.(de, de + quantos - 1).catch(() => {});
      if (aberto === undefined && x !== null && x.usos === 0) await this.#fecha(x);
    }
    // Só se apaga o que o app guardou na pasta dele.
    const raiz = path.resolve(this.#o.dataDir) + path.sep;
    if (row.path !== null && path.resolve(row.path).startsWith(raiz)) {
      await fs.promises.rm(row.path, { force: true }).catch(() => {});
      await fs.promises.rmdir(path.dirname(row.path)).catch(() => {});
    }
    this.cache.remove(chave, row.blobIdHex);
    this.#guardados = null;
  }
  /** Este lugar sai deste computador: fecha e apaga os arquivos dele. As pastas dos registros são de quem os abre. */
  async apagaEscopo(escopo: string): Promise<void> {
    const linhas = this.cache.doEscopo(escopo);
    for (const r of linhas) this.#baixando.get(`${r.blobsCoreKeyHex}/${r.blobIdHex}`)?.para.abort();
    await Promise.allSettled(linhas.map((r) => this.#baixando.get(`${r.blobsCoreKeyHex}/${r.blobIdHex}`)?.fim));
    this.#locais.delete(escopo);
    await Promise.all([...this.#abertos.values()].filter((x) => x.escopo === escopo).map((x) => this.#fecha(x)));
    for (const r of linhas) this.cache.remove(r.blobsCoreKeyHex, r.blobIdHex);
    this.#guardados = null;
    await fs.promises.rm(path.join(this.#o.dataDir, pastaDoEscopo(escopo)), { recursive: true, force: true }).catch(() => {});
  }

  /** Volta com tudo solto: quem apaga as pastas em seguida não encontra nada aberto. */
  async close(): Promise<void> {
    this.#fechado = true;
    for (const d of this.#baixando.values()) d.para.abort();
    await Promise.allSettled([...this.#baixando.values()].map((d) => d.fim));
    await Promise.allSettled([...this.#abrindo.values()]);
    this.#locais.clear();
    await Promise.all([...this.#abertos.values()].map((x) => this.#fecha(x)));
    await Promise.all([...this.#fechando.values()]);
    // Um envio em andamento falha assim que o registro fecha.
    await Promise.allSettled([...this.#escritas.values()]);
    this.#muxes.clear();
  }
}
