// Os arquivos mandados nas comunidades e nas conversas diretas, do lado de fora do gerente (`l2/blobs`): em que registro eu
// escrevo em cada lugar, quem mais pode ter um arquivo, e o que já não serve para nada.
//
// Um arquivo chega de qualquer membro que o tenha. Quem está ligado direto é perguntado pela própria conexão. Numa
// comunidade grande, quem o tem pode estar ligado só a outros: quem procura diz a todos o que procura, e quem tem vai até lá.
import path from 'node:path';
import type { ManifestDb } from '../l0/manifest/index.ts';
import type { Swarm } from '../l0/swarm/index.ts';
import type { ViewDb } from '../l0/view/index.ts';
import { BlobManager, type BlobEvent, type CacheRow, type DownloadOpts, type StagingRow } from '../l2/blobs/index.ts';
import type { Comunidade } from './comunidade.ts';
import type { Comunidades } from './comunidades.ts';
import { abrirCoreDeAnexos, temOsBlocos } from './coreDeAnexos.ts';
import { RegistrosDeAnexos, anexoGuardado, nomeNoCache, type BlobsWriterMedido } from './ports.ts';

/** Quantos registros se procuram por vez. */
const NOMES = 8;
/** Quem tem o arquivo espera até isto, ao acaso, antes de ir: um só basta. */
const ESPERA_MS = 3_000;
/** Por quanto tempo se tenta chegar a quem procura, e a quantas pessoas ao mesmo tempo. */
const VOU_MS = 60_000;
const VOU_A = 4;
/** Alguém chegou: um instante depois se pede de novo o que faltava. E, com gente ligada, de tempos em tempos. */
const CHEGOU_MS = 4_000;
const ENTRE_MS = 30_000;
const DE_NOVO_MS = 5 * 60_000;

export type OpcoesDosAnexos = {
  readonly manifest: ManifestDb;
  readonly view: ViewDb;
  readonly dataKey: Buffer;
  readonly dataDir: string;
  readonly coresDir: string;
  readonly swarm: Pick<Swarm, 'joinPeer' | 'leavePeer'>;
  readonly eu: () => Buffer | null;
  /** Quem está invisível não diz o que procura, nem vai a quem procura: seria dizer que está aqui. */
  readonly visivel: () => boolean;
  readonly emite: (ev: BlobEvent) => void;
  readonly cabeNoDisco: (bytes: number) => Promise<boolean>;
  readonly recusaDeAnexo: (escopo: string) => Promise<string | null>;
  /** O que escrevi nesta conversa direta já foi todo lido do disco? Antes disso, não se sabe que arquivo ainda tem mensagem. */
  readonly conversaLida: (conversationId: string) => boolean;
  readonly limites: { readonly ttlMs: number; readonly orphanMs: number; readonly cacheMaxBytes: number };
  readonly agora: () => number;
  readonly diz?: (nivel: 'info' | 'warn' | 'error', texto: string, dado: Readonly<Record<string, unknown>>) => void;
  /** Só nos testes. */
  readonly vezes?: number;
};

type Lugar = {
  readonly c: Comunidade;
  /** O que se procura agora, e quantos downloads esperam por cada um. */
  readonly procuro: Map<string, number>;
  readonly solta: () => void;
  estavam: ReadonlySet<string>;
  retomou: number;
  timer: NodeJS.Timeout | null;
  quando: number;
};

export class Anexos {
  readonly blobs: BlobManager;
  readonly #o: OpcoesDosAnexos;
  readonly #vezes: number;
  readonly #registros: RegistrosDeAnexos;
  readonly #lugares = new Map<string, Lugar>();
  readonly #meus = new Map<string, BlobsWriterMedido>();
  /** Abrir, fechar e apagar o que é do mesmo lugar, um de cada vez: são os mesmos arquivos. */
  readonly #filas = new Map<string, Promise<unknown>>();
  readonly #vou = new Map<string, NodeJS.Timeout>();
  readonly #retomei = new Map<string, number>();
  #comunidades: Comunidades | null = null;
  #pedidos = 0;

  constructor(o: OpcoesDosAnexos) {
    this.#o = o;
    this.#vezes = o.vezes ?? 1;
    const registros = (this.#registros = new RegistrosDeAnexos(o.coresDir, (escopo) => o.manifest.getCommunity(escopo) !== null));
    this.blobs = new BlobManager({
      manifest: o.manifest, dataDir: path.join(o.dataDir, 'anexos'), clock: o.agora, ...o.limites,
      openReader: (chave, escopo) => registros.openReader(chave, escopo), cabeNoDisco: o.cabeNoDisco, recusaDeAnexo: o.recusaDeAnexo, onEvent: o.emite,
      chama: (a) => this.#chama(a),
      ...(o.vezes === undefined ? {} : { downloadTimeoutMs: 20_000 / o.vezes }),
    });
  }
  /** Chamado uma vez, com as comunidades já montadas. */
  liga(comunidades: Comunidades): void { this.#comunidades = comunidades; }

  #umPorVez<T>(escopo: string, fn: () => Promise<T>): Promise<T> {
    const p = (this.#filas.get(escopo) ?? Promise.resolve()).then(fn, fn);
    const elo = p.catch(() => {}).finally(() => { if (this.#filas.get(escopo) === elo) this.#filas.delete(escopo); });
    this.#filas.set(escopo, elo);
    return p;
  }

  // ── Onde eu escrevo ───────────────────────────────────────────────────────────────────

  async abre(c: Comunidade): Promise<void> {
    this.#vigia(c);
    if (c.estado === 'fora') return;
    // Se o que está aqui do meu registro bate com o que as mensagens dizem dele, só se sabe com a comunidade toda lida.
    if (!c.ordem.carregado) c.ordem.once('carregou', () => { void this.#umPorVez(c.communityId, () => this.#confere(c)).catch((e: unknown) => { this.#falhou(c.communityId, e); }); });
    await this.#umPorVez(c.communityId, () => this.#abreMeu(c));
  }
  async #abreMeu(c: Comunidade): Promise<void> {
    const { manifest, view, dataKey } = this.#o;
    const { communityId } = c;
    if (this.#lugares.get(communityId)?.c !== c) return;
    const meu = await abrirCoreDeAnexos({ manifest, dataKey, communityId, view, eu: Buffer.from(c.eu, 'hex'), openWriter: (seed, escopo) => this.#registros.openWriter(seed, escopo) });
    this.#meus.set(communityId, meu);
    this.blobs.attachLocalCore(communityId, meu);
  }
  async #confere(c: Comunidade): Promise<void> {
    const meu = this.#meus.get(c.communityId);
    if (meu === undefined || this.#lugares.get(c.communityId)?.c !== c || temOsBlocos(this.#o.view, c.communityId, Buffer.from(c.eu, 'hex'), meu)) return;
    await this.#fechaMeu(c.communityId);
    await this.#abreMeu(c);
  }
  async #fechaMeu(escopo: string): Promise<void> { this.#meus.delete(escopo); await this.blobs.detachLocalCore(escopo); }
  #falhou(communityId: string, e: unknown): void { this.#o.diz?.('warn', 'anexos indisponíveis', { communityId, code: (e as { code?: string }).code ?? 'E_INTERNAL' }); }

  fecha(communityId: string): Promise<void> {
    this.#esqueceLugar(communityId);
    return this.#umPorVez(communityId, () => this.#fechaMeu(communityId));
  }
  /** Tudo o que há aqui dos arquivos desta comunidade, os meus e os dos outros. */
  apaga(communityId: string): Promise<void> {
    this.#esqueceLugar(communityId);
    return this.#umPorVez(communityId, async () => {
      this.#meus.delete(communityId);
      await this.blobs.apagaEscopo(communityId);
      await this.#registros.apagaComunidade(communityId);
    });
  }

  abreConversa(conversationId: string, seed: Buffer): Promise<Buffer> {
    return this.#umPorVez(conversationId, async () => {
      const meu = await this.#registros.openWriter(seed, conversationId);
      this.#meus.set(conversationId, meu);
      this.blobs.attachLocalCore(conversationId, meu);
      return meu.key;
    });
  }
  fechaConversa(conversationId: string): Promise<void> { return this.#umPorVez(conversationId, () => this.#fechaMeu(conversationId)); }
  /**
   * Os arquivos vão embora, os meus e os do outro lado. Do meu registro fica a contagem (§31.19): a chave dele não muda, e
   * recomeçar do zero seria escrever por cima do que o outro lado já tem.
   */
  esqueceConversa(conversationId: string): Promise<void> {
    return this.#umPorVez(conversationId, async () => {
      const meu = this.#meus.get(conversationId);
      if (meu !== undefined && meu.length > 0) await meu.clearRange?.(0, meu.length - 1).catch(() => {});
      const doOutro = new Set(this.blobs.cache.doEscopo(conversationId).map((r) => r.blobsCoreKeyHex).filter((k) => k !== meu?.key.toString('hex')));
      this.#meus.delete(conversationId);
      await this.blobs.apagaEscopo(conversationId);
      for (const k of doOutro) await this.#registros.apaga(conversationId, Buffer.from(k, 'hex')).catch(() => {});
    });
  }

  // ── Quem mais pode ter um arquivo ─────────────────────────────────────────────────────

  #vigia(c: Comunidade): void {
    this.#esqueceLugar(c.communityId);
    const recado = (k: string, autor: string, corpo: { readonly r?: unknown } | null): void => { if (k === 'procura' && autor !== c.eu && corpo !== null) this.#procuram(c, autor, corpo.r); };
    const vizinhos = (): void => {
      const agora = new Set(c.ordem.conectados);
      const chegou = [...agora].some((id) => !l.estavam.has(id));
      l.estavam = agora;
      if (chegou) this.#agenda(l, CHEGOU_MS);
    };
    c.viva.on('recado', recado);
    c.ordem.on('vizinhos', vizinhos);
    const l: Lugar = { c, procuro: new Map(), solta: () => { c.viva.off('recado', recado); c.ordem.off('vizinhos', vizinhos); }, estavam: new Set(), retomou: -Infinity, timer: null, quando: Infinity };
    this.#lugares.set(c.communityId, l);
  }
  #esqueceLugar(communityId: string): void {
    const l = this.#lugares.get(communityId);
    if (l === undefined) return;
    this.#lugares.delete(communityId);
    l.solta();
    if (l.timer !== null) clearTimeout(l.timer);
  }

  /** Ninguém dos que estão ligados a mim tem o arquivo. Numa conversa direta não há mais ninguém a quem pedir. */
  #chama({ nome, escopo, autor }: { readonly nome: string; readonly escopo: string; readonly autor: Buffer | null }): () => void {
    const l = this.#lugares.get(escopo);
    if (l === undefined) return () => {};
    const { viva, eu } = l.c;
    const id = autor?.toString('hex');
    const motivo = `anexo:${++this.#pedidos}`;
    // Quem mandou é quem com certeza o teve, se está por aí.
    const vou = id !== undefined && id !== eu && (viva.alcanca(id) || viva.um('presenca', id) !== null);
    if (vou) this.#o.swarm.joinPeer(id, motivo);
    l.procuro.set(nome, (l.procuro.get(nome) ?? 0) + 1);
    this.#digo(l);
    let feito = false;
    return () => {
      if (feito) return;
      feito = true;
      if (vou) this.#o.swarm.leavePeer(id, motivo);
      const n = (l.procuro.get(nome) ?? 1) - 1;
      if (n > 0) l.procuro.set(nome, n); else l.procuro.delete(nome);
      this.#digo(l);
    };
  }
  #digo(l: Lugar): void {
    const r = [...l.procuro.keys()].slice(0, NOMES);
    if (r.length > 0 && this.#o.visivel()) l.c.viva.diz('procura', { r }); else l.c.viva.cala('procura');
  }
  /** Alguém que não está ligado a mim procura um arquivo. Se o tenho, vou até lá: a conexão nova faz o resto. */
  #procuram(c: Comunidade, id: string, r: unknown): void {
    if (!Array.isArray(r) || this.#vou.has(id) || this.#vou.size >= VOU_A || !this.#o.visivel() || c.viva.ligados.includes(id)) return;
    if (!r.slice(0, NOMES).some((nome) => typeof nome === 'string' && this.blobs.tem(nome, c.communityId))) return;
    const { swarm } = this.#o;
    const motivo = `procuram:${c.communityId}`;
    const depois = (ms: number, fn: () => void): void => { this.#vou.set(id, setTimeout(fn, ms / this.#vezes).unref()); };
    depois(Math.random() * ESPERA_MS, () => {
      this.#vou.delete(id);
      if (this.#lugares.get(c.communityId)?.c !== c || c.viva.um('procura', id) === null || c.viva.ligados.includes(id)) return;
      swarm.joinPeer(id, motivo);
      depois(VOU_MS, () => { this.#vou.delete(id); swarm.leavePeer(id, motivo); });
    });
  }

  // ── O que ficou por baixar ────────────────────────────────────────────────────────────

  #agenda(l: Lugar, ms: number): void {
    const quando = Math.max(performance.now() + ms / this.#vezes, l.retomou + ENTRE_MS / this.#vezes);
    if (l.timer !== null) { if (l.quando <= quando) return; clearTimeout(l.timer); }
    l.quando = quando;
    l.timer = setTimeout(() => {
      l.timer = null;
      l.retomou = performance.now();
      const { communityId, ordem } = l.c;
      if (ordem.conectados.length === 0 || this.blobs.cache.pendentes(communityId).length === 0) return;
      void this.#retoma(communityId).finally(() => { if (this.#lugares.get(communityId) === l) this.#agenda(l, DE_NOVO_MS); });
    }, quando - performance.now());
    l.timer.unref();
  }
  /** O outro lado da conversa está ligado. */
  retomaConversa(conversationId: string): void {
    if (performance.now() - (this.#retomei.get(conversationId) ?? -Infinity) < ENTRE_MS / this.#vezes) return;
    this.#retomei.set(conversationId, performance.now());
    void this.#retoma(conversationId);
  }
  async #retoma(escopo: string): Promise<void> {
    if (!this.#sabe(escopo)) return;
    await this.blobs.retoma(escopo, (row) => {
      const m = this.#mensagemDe(escopo, row);
      return m === null ? null : { blobsCoreKey: Buffer.from(row.blobsCoreKeyHex, 'hex'), blobIdHex: row.blobIdHex, declaredSize: m.sizeBytes, hash: m.hash, name: m.name, blobId: m.blobId, communityId: escopo, autor: m.autor } satisfies DownloadOpts;
    }).catch(() => {});
  }

  // ── O que já não serve ────────────────────────────────────────────────────────────────

  #mensagemDe(escopo: string, a: { readonly blobsCoreKeyHex: string; readonly blobIdHex: string }): ReturnType<typeof anexoGuardado> {
    return anexoGuardado(this.#o.view, { escopo, blobsCoreKey: Buffer.from(a.blobsCoreKeyHex, 'hex'), blobIdHex: a.blobIdHex });
  }
  /** Dá para concluir, do que o banco diz deste lugar, que uma mensagem não existe? Só depois de tudo lido. */
  #sabe(escopo: string): boolean {
    return this.#o.manifest.getCommunity(escopo) === null ? this.#o.conversaLida(escopo) : this.#comunidades?.de(escopo)?.ordem.carregado === true;
  }
  #usado({ communityId: escopo, hash }: StagingRow): boolean {
    const chave = escopo === null ? null : this.blobs.localCoreKey(escopo);
    if (escopo === null || hash === null || chave === null || !this.#sabe(escopo)) return true;
    if (this.#mensagemDe(escopo, { blobsCoreKeyHex: chave.toString('hex'), blobIdHex: nomeNoCache(hash) }) !== null) return true;
    // A mensagem pode estar esperando para ser gravada.
    return this.#o.manifest.raw.prepare('SELECT 1 FROM local_queue WHERE community_id = ? AND instr(payload, ?) > 0 LIMIT 1').get(escopo, hash) !== undefined;
  }
  /** O que foi guardado para mandar e não foi mandado. */
  async limpaEnvios(): Promise<void> {
    await this.blobs.limparStagingAbandonado();
    await this.blobs.staging.gcOrphan({
      hasReference: (row) => this.#usado(row),
      clearBlobs: async ({ communityId, blobRanges: f }) => { if (communityId !== null && f !== null) await this.blobs.clearLocalRange(communityId, f.blockOffset, f.blockOffset + f.blockLength - 1); },
    });
  }
  /** O que já não tem mensagem, e, passando do limite, o que foi baixado há mais tempo. O que mandei fica: alguém pode querer. */
  async limpaCopias(): Promise<void> {
    const emEnvio = new Set(this.blobs.staging.list().flatMap((r) => (r.hash === null ? [] : [nomeNoCache(r.hash)])));
    const eu = this.#o.eu();
    const { removed, freedBytes } = await this.blobs.limpa((row: CacheRow) => {
      if (row.escopo === null) return 'pode';
      if (eu === null || emEnvio.has(row.blobIdHex) || !this.#sabe(row.escopo)) return 'guarda';
      const m = this.#mensagemDe(row.escopo, row);
      return m === null ? 'apaga' : m.autor.equals(eu) ? 'guarda' : 'pode';
    });
    if (removed > 0) this.#o.diz?.('info', 'anexos apagados', { count: removed, bytes: freedBytes });
    await this.#registros.arruma();
  }

  async close(): Promise<void> {
    for (const id of [...this.#lugares.keys()]) this.#esqueceLugar(id);
    for (const t of this.#vou.values()) clearTimeout(t);
    this.#vou.clear();
    await this.blobs.close();
    await Promise.allSettled([...this.#filas.values()]);
    await this.#registros.close();
  }
}
