// `escrita` — L2. O que esta pessoa faz numa comunidade: assina, grava no registro dela e acompanha até chegar.
//
//   1. o que a pessoa fez não some em silêncio: está no registro, está na fila, ou ela soube da recusa;
//   2. nada sai duas vezes, nem se o app fechar no meio;
//   3. o que valeu aqui e a ordem de todos depois recusou é dito.
//
// Quem decide se algo vale é a regra (`passo`), a mesma que os outros rodam: aqui só se pergunta a ela antes de
// gravar. A fila só existe para quando ainda não dá para gravar: a pessoa está entrando, a comunidade está
// abrindo, ou o disco encheu.
import crypto from 'node:crypto';
import type { JaPosta, ManifestDb } from '../../l0/manifest/index.ts';
import { CHANNEL_SCOPED_KINDS } from '../../l1/fold/index.ts';
import { entityId, opId } from '../../l1/idgen/index.ts';
import {
  KINDS, OP_VERSION, decodeEnvelope, decodeOp, decodePayload, encodeEnvelope, encodeOp, encodePayload, kindName, opSigningHash, sequenceScopeKey,
  type KindName, type Op, type PayloadOf, type SequenceScope,
} from '../../l1/opCodec/index.ts';
import { TAG, decodifica, type Desfecho, type Par } from '../../l1/ordem/index.ts';
import { NaoEscreve, type Ordem, type Passada } from '../consenso/index.ts';

export type Recusado = { readonly ok: false; readonly code: string; readonly field?: string };
export type Feito = {
  readonly ok: true;
  /** O lugar que a ação tomou. Enquanto não se confirma, ainda pode mudar. */
  readonly seq: number;
  /** O número dela nesta pessoa e neste escopo: é dele que sai o nome do que ela cria (§7.3). */
  readonly authorSeq: number;
  readonly opId: string;
};
export type Posto = { readonly ok: true; readonly opId: string; readonly state: 'accepted' | 'queued' };

/** O que a pessoa escreveu numa mensagem que deixou de valer. Só o registro dela ainda o tem: a linha já saiu do banco. */
export type Escrito = {
  readonly content: string;
  readonly mentions: readonly string[];
  readonly replyToId?: string;
  readonly threadId?: string;
  readonly hasAttachment: boolean;
};

/** Em que uma ação mexe, para a tela achar a linha dela. */
export type Alvo = { readonly kind: KindName; readonly messageId: string | null; readonly channelId: string | null };

export type EventoDaEscrita =
  | { readonly topic: 'message.accepted'; readonly data: { readonly opId: string; readonly clientRef: string | null; readonly messageId: string; readonly seq: number; readonly channelId: string | null } }
  | { readonly topic: 'message.failed'; readonly data: { readonly opId: string; readonly clientRef: string | null; readonly code: string; readonly terminal: true } }
  | { readonly topic: 'outbox.changed'; readonly data: { readonly communityId: string; readonly queued: number; readonly failed: number } }
  /** O que escrevi há mais que um instante e só existe neste computador. */
  | { readonly topic: 'community.delivery'; readonly data: { readonly communityId: string; readonly pending: readonly string[] } }
  /** Uma ação minha valeu aqui, e a ordem de todos a recusou. */
  | { readonly topic: 'op.undone'; readonly data: { readonly communityId: string; readonly kind: KindName; readonly messageId: string | null; readonly channelId: string | null; readonly code: string; readonly written?: Escrito } };

export type OpcoesDaEscrita = {
  readonly ordem: Ordem;
  readonly communityId: string;
  readonly par: Par;
  readonly manifest: ManifestDb;
  readonly aoMudar: (ev: EventoDaEscrita) => void;
  /** Uma gravação falhou: quem compõe sabe dizer se foi o disco cheio. */
  readonly aoFalhar?: (erro: unknown) => Promise<string | null>;
  readonly prazos?: { readonly chegou?: number; readonly desfeita?: number; readonly repete?: number; readonly le?: number };
};

/** Quantas ações esperam, no máximo, por comunidade. */
export const FILA_MAX = 500;
/** Quantas das últimas ações sem entrega se acompanham. */
const ACOMPANHA = 500;
/** Uma entrega demora um instante: só depois disto vale a pena avisar. */
const CHEGOU_MS = 2_000;
/** A ordem provisória às vezes muda e volta: só se avisa que algo foi recusado depois disto. */
const DESFEITA_MS = 4_000;
const REPETE_MS = 5_000;
const REPETE_MAX_MS = 60_000;
/** Quanto se espera que uma comunidade que está abrindo acabe de ser lida. */
const LE_MS = 8_000;

type Preparada = { readonly kind: KindName; readonly payload: Readonly<Record<string, unknown>>; readonly corpo: Buffer; readonly escopo: SequenceScope };
type Valeu = { readonly alvo: Alvo; recusadaEm: number; motivo: string };

const recusado = (code: string, field?: string): Recusado => ({ ok: false, code, ...(field === undefined ? {} : { field }) });
const daRegra = (d: Desfecho): Recusado => recusado(d.res?.reason ?? 'E_INTERNAL', d.res?.field);
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');

/** A op que um registro leva, se for de uma. */
export function opDe(valor: Buffer): Op | null {
  const env = valor[0] === TAG.op ? decodeEnvelope(valor.subarray(1)) : null;
  return env === null ? null : decodeOp(env.op);
}

/** A mensagem e o canal em que uma ação mexe. */
export function alvoDe(communityId: Buffer, author: Buffer, kind: KindName, payload: Readonly<Record<string, unknown>>, escopo: SequenceScope, authorSeq: number): Alvo {
  const channelId = escopo.kind === 'channel' ? escopo.channelId : null;
  if (kind === 'message.send') return { kind, channelId, messageId: entityId('message', communityId, author, authorSeq, sequenceScopeKey(escopo)) };
  const id = CHANNEL_SCOPED_KINDS.has(kind) ? (payload['messageId'] ?? payload['rootMessageId']) : null;
  return { kind, channelId, messageId: typeof id === 'string' ? id : null };
}

export class Escrita {
  readonly ordem: Ordem;
  readonly #o: OpcoesDaEscrita;
  readonly #chegouMs: number;
  readonly #desfeitaMs: number;
  #vez: Promise<unknown> = Promise.resolve();
  #temFila: boolean;
  #esvaziando = false;
  #paraDeEsperar: (() => void) | null = null;
  #tenta: NodeJS.Timeout | null = null;
  #espera: number;
  #fechada = false;
  /** O registro a que o resto se refere: ele pode ser trocado por outro. */
  #w = '';
  /** O que escrevi e ninguém mais tem. */
  #soAqui: { readonly i: number; readonly messageId: string; readonly em: number }[] = [];
  #dito = '';
  #olha: NodeJS.Timeout | null = null;
  /** O que escrevi e valeu, enquanto a ordem ainda pode mudar. */
  readonly #valeram = new Map<number, Valeu>();
  readonly #ouve: readonly (readonly [string, (...a: never[]) => void])[];

  constructor(o: OpcoesDaEscrita) {
    this.#o = o;
    this.ordem = o.ordem;
    this.#chegouMs = o.prazos?.chegou ?? CHEGOU_MS;
    this.#desfeitaMs = o.prazos?.desfeita ?? DESFEITA_MS;
    this.#espera = o.prazos?.repete ?? REPETE_MS;
    this.#temFila = o.manifest.contaDaFila(o.communityId) > 0;
    this.#ouve = [
      ['carregou', () => { void this.#comeca(); }],
      ['update', () => { this.#confere(); if (this.#temFila) this.esvazia(); }],
      ['corte', (itens: readonly Passada[]) => { this.#confirmou(itens); }],
      ['entregue', () => { this.#dizEntrega(); }],
    ];
    for (const [ev, f] of this.#ouve) this.ordem.on(ev, f as (...a: unknown[]) => void);
    if (this.ordem.carregado) void this.#comeca();
  }

  // ── Fazer ─────────────────────────────────────────────────────────────────────────────

  /** Uma coisa de cada vez, na ordem em que a pessoa fez. */
  #naVez<T>(f: () => Promise<T>): Promise<T> {
    const p = this.#vez.then(f);
    this.#vez = p.catch(() => {});
    return p;
  }

  #prepara(kind: string, payload: Readonly<Record<string, unknown>>): Preparada | Recusado {
    if (!Object.hasOwn(KINDS, kind)) return recusado('E_UNKNOWN_KIND');
    const k = kind as KindName;
    let corpo: Buffer;
    try { corpo = encodePayload(k, payload as PayloadOf<KindName>); } catch { return recusado('E_VALIDATION', 'payload'); }
    if (!CHANNEL_SCOPED_KINDS.has(k)) return { kind: k, payload, corpo, escopo: { kind: 'community' } };
    const id = payload['messageId'] ?? payload['rootMessageId'];
    const canal = payload['channelId'] ?? (typeof id === 'string' ? this.ordem.ultimo.ds.messages.get(id)?.channelId : undefined);
    if (typeof canal !== 'string' || canal === '') return recusado(this.ordem.carregado ? 'E_NOT_FOUND' : 'E_NOT_READY');
    return { kind: k, payload, corpo, escopo: { kind: 'channel', channelId: canal } };
  }
  /** Só com a comunidade lida se sabe de que canal é a mensagem em que se mexe. */
  async #lida(payload: Readonly<Record<string, unknown>>): Promise<void> {
    if (this.ordem.carregado || this.#fechada || payload['channelId'] !== undefined) return;
    await new Promise<void>((ok) => {
      const fim = (): void => { clearTimeout(prazo); this.ordem.off('carregou', fim); this.#paraDeEsperar = null; ok(); };
      const prazo = setTimeout(fim, this.#o.prazos?.le ?? LE_MS);
      this.#paraDeEsperar = fim;
      this.ordem.on('carregou', fim);
    });
  }

  /** Assina e grava, ou diz por que a regra recusaria. `antes`: na vez garantida, com o número já escolhido. */
  async #grava(x: Preparada, ts: number, antes?: (authorSeq: number) => void): Promise<(Feito & { readonly alvo: Alvo }) | Recusado> {
    const { ordem } = this;
    let authorSeq = 0;
    let envelope: Buffer = Buffer.alloc(0);
    const r = await ordem.escreve(() => {
      authorSeq = ordem.numero(x.escopo);
      const op = encodeOp({ v: OP_VERSION, communityId: ordem.key, kind: KINDS[x.kind], author: ordem.par.publicKey, sequenceScope: x.escopo, authorSeq, ts, payload: x.corpo });
      envelope = encodeEnvelope({ op, sig: ordem.par.assina(opSigningHash(op)) });
      antes?.(authorSeq);
      return Buffer.concat([Buffer.from([TAG.op]), envelope]);
    });
    if ('recusa' in r) return daRegra(r.recusa);
    const alvo = this.#alvo(x, authorSeq);
    const p = r.passadas.at(-1);
    if (p?.x != null) this.#escrevi(p.x.i, alvo);
    return { ok: true, seq: (p?.e.seq ?? ordem.ultimo.seq) - 1, authorSeq, opId: opId(envelope), alvo };
  }
  #alvo(x: Preparada, authorSeq: number): Alvo { return alvoDe(this.ordem.key, this.ordem.par.publicKey, x.kind, x.payload, x.escopo, authorSeq); }
  async #falhou(e: unknown): Promise<Recusado> { return recusado((await this.#o.aoFalhar?.(e).catch(() => null)) ?? 'E_INTERNAL'); }

  /** Faz agora, ou diz por que não dá. É o caminho de quem precisa da resposta: canais, cargos, moderação. */
  faz(kind: string, payload: Readonly<Record<string, unknown>>): Promise<Feito | Recusado> {
    return this.#naVez(async () => {
      if (this.#fechada) return recusado('E_NOT_FOUND');
      const x = this.#prepara(kind, payload);
      if ('ok' in x) return x;
      try {
        return await this.#grava(x, Math.floor(this.ordem.agora()));
      } catch (e) { return e instanceof NaoEscreve ? recusado('E_NOT_READY') : this.#falhou(e); }
    });
  }

  /**
   * Faz agora se der; se não der, guarda e faz assim que der. É o caminho das mensagens. A linha entra na fila antes
   * de a ação ser gravada, e com o número dela: se o app fechar entre uma coisa e outra, é assim que se descobre, ao
   * abrir, se chegou a ser gravada. A tela repete, com o mesmo nome, o pedido que ficou sem resposta: o que já entrou
   * não entra de novo.
   */
  poe(kind: string, payload: Readonly<Record<string, unknown>>, clientRef: string | null = null): Promise<Posto | Recusado> {
    return this.#naVez(async () => {
      const { manifest, communityId } = this.#o;
      const ja = clientRef === null || this.#fechada ? null : manifest.jaPosta(communityId, clientRef);
      if (ja !== null) return this.#repetida(ja, clientRef);
      await this.#lida(payload);
      if (this.#fechada) return recusado('E_NOT_FOUND');
      const x = this.#prepara(kind, payload);
      if ('ok' in x) return x;
      const ts = Math.floor(this.ordem.agora());
      const linha = { opId: hex(crypto.randomBytes(16)), communityId, channelId: x.escopo.kind === 'channel' ? x.escopo.channelId : null, kind: x.kind, payload: x.corpo, clientRef, createdAt: ts };
      if (this.ordem.writable && !this.#temFila) {
        let guardada = false;
        try {
          const r = await this.#grava(x, ts, (numero) => { manifest.enfileira({ ...linha, numero }); guardada = true; });
          if (!r.ok) { if (guardada) manifest.tiraDaFila(linha.opId); return r; }
          this.#aceita({ op_id: linha.opId, client_ref: clientRef }, r.alvo, r.seq);
          return { ok: true, opId: linha.opId, state: 'accepted' };
        } catch (e) {
          if (!guardada && !(e instanceof NaoEscreve)) return this.#falhou(e);
          if (guardada) { void this.#o.aoFalhar?.(e).catch(() => {}); return this.#ficou(linha.opId); }
        }
      }
      if (manifest.contaDaFila(communityId) >= FILA_MAX) return recusado('E_OUTBOX_FULL');
      try { manifest.enfileira(linha); } catch (e) { return this.#falhou(e); }
      return this.#ficou(linha.opId);
    });
  }
  #repetida(ja: JaPosta, clientRef: string | null): Posto {
    if (ja.aceita === null) { this.#dizFila(); return { ok: true, opId: ja.opId, state: 'queued' }; }
    this.#dizAceita({ op_id: ja.opId, client_ref: clientRef }, ja.aceita, this.ordem.ultimo.seq - 1);
    return { ok: true, opId: ja.opId, state: 'accepted' };
  }
  #ficou(opId: string): Posto {
    this.#temFila = true;
    this.#dizFila();
    this.#tentaDepois();
    return { ok: true, opId, state: 'queued' };
  }
  #aceita(row: { readonly op_id: string; readonly client_ref: string | null }, alvo: Alvo, seq: number): void {
    this.#o.manifest.aceitaDaFila({ op_id: row.op_id, client_ref: row.client_ref, community_id: this.#o.communityId }, alvo, Date.now());
    this.#dizAceita(row, alvo, seq);
  }
  #dizAceita(row: { readonly op_id: string; readonly client_ref: string | null }, alvo: Pick<Alvo, 'messageId' | 'channelId'>, seq: number): void {
    if (alvo.messageId !== null) this.#o.aoMudar({ topic: 'message.accepted', data: { opId: row.op_id, clientRef: row.client_ref, messageId: alvo.messageId, seq, channelId: alvo.channelId } });
  }

  // ── A fila ────────────────────────────────────────────────────────────────────────────

  /** Grava o que estava à espera, se já der. */
  esvazia(): void {
    if (this.#esvaziando || this.#fechada || !this.ordem.writable) return;
    this.#esvaziando = true;
    void this.#naVez(() => this.#esvazia()).catch(async (e: unknown) => {
      if (!(e instanceof NaoEscreve)) await this.#o.aoFalhar?.(e).catch(() => {});
    }).finally(() => {
      this.#esvaziando = false;
      if (this.#temFila) this.#tentaDepois();
    });
  }
  async #esvazia(): Promise<void> {
    const { manifest, communityId, aoMudar } = this.#o;
    let mudou = false;
    try {
      for (const row of manifest.fila(communityId)) {
        if (row.state !== 'queued') continue;
        if (this.#fechada || !this.ordem.writable) return;
        const p = Object.hasOwn(KINDS, row.kind) ? decodePayload(row.kind as KindName, row.payload) : null;
        const x = p === null ? recusado('E_VERSION_UNSUPPORTED') : this.#prepara(row.kind, p as Record<string, unknown>);
        let r: (Feito & { readonly alvo: Alvo }) | Recusado;
        if ('ok' in x) r = x;
        else if (row.numero !== null && (await this.#jaGravei(x.escopo, row.numero))) {
          mudou = true;
          this.#aceita(row, this.#alvo(x, row.numero), this.ordem.ultimo.seq - 1);
          continue;
        } else r = await this.#grava(x, row.created_at, (numero) => { manifest.numeraDaFila(row.op_id, numero); });
        mudou = true;
        if (r.ok) { this.#aceita(row, r.alvo, r.seq); continue; }
        manifest.falhouNaFila(row.op_id, r.code);
        aoMudar({ topic: 'message.failed', data: { opId: row.op_id, clientRef: row.client_ref, code: r.code, terminal: true } });
      }
      this.#espera = this.#o.prazos?.repete ?? REPETE_MS;
    } finally {
      this.#temFila = manifest.contaDaFila(communityId) > 0;
      if (mudou) this.#dizFila();
    }
  }
  /** Procura no fim do meu registro uma ação com este número. */
  async #jaGravei(escopo: SequenceScope, numero: number): Promise<boolean> {
    const { local, writer } = this.ordem;
    for (let i = local.length - 1; i >= Math.max(0, local.length - 256); i--) {
      const b: Buffer | null = await local.get(i, { wait: false });
      const op = b === null ? null : opDe(decodifica(writer, i, b).valor);
      if (op !== null && op.authorSeq === numero && sequenceScopeKey(op.sequenceScope) === sequenceScopeKey(escopo)) return true;
    }
    return false;
  }
  /** O disco cheio não avisa quando esvazia: tenta de tempos em tempos, cada vez mais espaçado. */
  #tentaDepois(): void {
    if (this.#tenta !== null || this.#fechada) return;
    this.#tenta = setTimeout(() => { this.#tenta = null; this.esvazia(); if (this.#temFila && !this.#esvaziando) this.#tentaDepois(); }, this.#espera);
    this.#tenta.unref();
    this.#espera = Math.min(REPETE_MAX_MS, 2 * this.#espera);
  }
  #dizFila(): void { this.#o.aoMudar({ topic: 'outbox.changed', data: { communityId: this.#o.communityId, ...this.fila() } }); }
  fila(): { readonly queued: number; readonly failed: number } {
    const v = this.#o.manifest.fila(this.#o.communityId);
    const failed = v.filter((x) => x.state === 'failed').length;
    return { queued: v.length - failed, failed };
  }
  /** Tenta de novo o que foi recusado. */
  repete(opId: string): boolean {
    if (this.#fechada || !this.#o.manifest.repeteDaFila(opId, Math.floor(this.ordem.agora()))) return false;
    this.#temFila = true;
    this.#dizFila();
    this.esvazia();
    return true;
  }
  /** Desiste do que não chegou a ser gravado. */
  async desiste(opId: string): Promise<boolean> {
    return this.#naVez(async () => {
      const tirou = this.#o.manifest.tiraDaFila(opId);
      this.#temFila = this.#o.manifest.contaDaFila(this.#o.communityId) > 0;
      if (tirou) this.#dizFila();
      return tirou;
    });
  }

  // ── O que escrevi e ainda não é de todos ──────────────────────────────────────────────

  /** Relê do meu registro o que ninguém mais tem, e da ordem o que ainda não se confirmou. */
  async #comeca(): Promise<void> {
    const { ordem } = this;
    const w = (this.#w = ordem.writer);
    this.#soAqui = [];
    this.#valeram.clear();
    this.#confere();
    const v: { i: number; messageId: string; em: number }[] = [];
    try {
      for (let i = Math.max(ordem.entregue, ordem.local.length - ACOMPANHA); i < ordem.local.length; i++) {
        const b: Buffer | null = await ordem.local.get(i, { wait: false });
        const op = b === null ? null : opDe(decodifica(w, i, b).valor);
        if (op === null || kindName(op.kind) !== 'message.send') continue;
        v.push({ i, em: -Infinity, messageId: entityId('message', ordem.key, op.author, op.authorSeq, sequenceScopeKey(op.sequenceScope)) });
      }
    } catch { /* o registro está sendo trocado: o próximo recomeça */ }
    if (this.#fechada || this.#w !== w) return;
    const novas = new Set(this.#soAqui.map((x) => x.i));
    this.#soAqui = [...v.filter((x) => !novas.has(x.i)), ...this.#soAqui].sort((a, b) => a.i - b.i);
    this.#dizEntrega();
    if (this.#temFila) this.esvazia();
  }
  #escrevi(i: number, alvo: Alvo): void {
    if (this.ordem.writer !== this.#w) return;
    this.#valeram.set(i, { alvo, recusadaEm: 0, motivo: '' });
    if (alvo.kind !== 'message.send') return;
    this.#soAqui.push({ i, messageId: alvo.messageId!, em: performance.now() });
    if (this.#soAqui.length > ACOMPANHA) this.#soAqui.shift();
    this.#agendaOlhada(this.#chegouMs);
  }
  /** As mensagens minhas que só existem neste computador. */
  soAqui(): string[] {
    if (this.ordem.ultimo.escritores.size < 2) return [];
    const agora = performance.now();
    return this.#soAqui.filter((x) => x.i >= this.ordem.entregue && agora - x.em >= this.#chegouMs).map((x) => x.messageId);
  }
  #dizEntrega(): void {
    const { entregue } = this.ordem;
    if (this.#soAqui.length > 0 && this.#soAqui[0]!.i < entregue) this.#soAqui = this.#soAqui.filter((x) => x.i >= entregue);
    const pending = this.soAqui();
    const texto = pending.join();
    if (texto !== this.#dito) { this.#dito = texto; this.#o.aoMudar({ topic: 'community.delivery', data: { communityId: this.#o.communityId, pending } }); }
    if (this.#soAqui.length > pending.length && this.ordem.ultimo.escritores.size > 1) this.#agendaOlhada(this.#chegouMs);
  }
  #agendaOlhada(ms: number): void {
    if (this.#olha !== null || this.#fechada) return;
    this.#olha = setTimeout(() => { this.#olha = null; this.#dizEntrega(); this.#confere(); }, ms + 50);
    this.#olha.unref();
  }

  /** A parte provisória mudou: algo que tinha valido deixou de valer? */
  #confere(): void {
    const { ordem } = this;
    if (ordem.writer !== this.#w) { if (this.#w !== '' && ordem.carregado) void this.#comeca(); return; }
    const agora = performance.now();
    for (const y of ordem.prov) {
      if (y.x === null || y.w !== this.#w) continue;
      const v = this.#valeram.get(y.x.i);
      if (y.motivo === null) {
        if (v !== undefined) v.recusadaEm = 0;
        else { const alvo = this.#alvoDoRegistro(y.valor); if (alvo !== null) this.#valeram.set(y.x.i, { alvo, recusadaEm: 0, motivo: '' }); }
      } else if (v !== undefined) {
        if (v.recusadaEm === 0) { v.recusadaEm = agora; v.motivo = y.res?.reason ?? 'E_INTERNAL'; this.#agendaOlhada(this.#desfeitaMs); }
        else if (agora - v.recusadaEm >= this.#desfeitaMs) void this.#desfeita(y.x.i, v);
      }
    }
  }
  /** Um corte foi confirmado: o que nele é meu não muda mais. */
  #confirmou(itens: readonly Passada[]): void {
    for (const y of itens) {
      if (y.x === null || y.w !== this.#w) continue;
      const v = this.#valeram.get(y.x.i);
      if (v === undefined) continue;
      if (y.motivo !== null) { v.motivo = y.res?.reason ?? 'E_INTERNAL'; void this.#desfeita(y.x.i, v); }
      this.#valeram.delete(y.x.i);
    }
  }
  async #desfeita(i: number, v: Valeu): Promise<void> {
    this.#valeram.delete(i);
    const { kind, messageId, channelId } = v.alvo;
    const written = kind === 'message.send' ? await this.#escrito(i) : null;
    if (this.#fechada) return;
    if (messageId !== null) this.#o.manifest.esqueceAceita(this.#o.communityId, messageId);
    this.#o.aoMudar({ topic: 'op.undone', data: { communityId: this.#o.communityId, kind, messageId, channelId, code: v.motivo, ...(written === null ? {} : { written }) } });
  }
  async #escrito(i: number): Promise<Escrito | null> {
    const { local, writer } = this.ordem;
    try {
      const b: Buffer | null = await local.get(i, { wait: false });
      const op = b === null ? null : opDe(decodifica(writer, i, b).valor);
      const p = op === null || kindName(op.kind) !== 'message.send' ? null : decodePayload('message.send', op.payload);
      if (p === null) return null;
      const { content, mentions, replyToId, threadId, attachment } = p;
      return { content, mentions, ...(replyToId == null ? {} : { replyToId }), ...(threadId == null ? {} : { threadId }), hasAttachment: attachment != null };
    } catch { return null; }
  }
  #alvoDoRegistro(valor: Buffer): Alvo | null {
    const op = opDe(valor);
    const kind = op === null ? null : kindName(op.kind);
    if (op === null || kind === null) return null;
    const p = decodePayload(kind, op.payload);
    return p === null ? null : alvoDe(this.ordem.key, op.author, kind, p as Record<string, unknown>, op.sequenceScope, op.authorSeq);
  }

  /** Nada mais sai daqui. O que estava sendo gravado termina. */
  async fecha(): Promise<void> {
    if (this.#fechada) return;
    this.#fechada = true;
    for (const [ev, f] of this.#ouve) this.ordem.off(ev, f as (...a: unknown[]) => void);
    if (this.#tenta !== null) clearTimeout(this.#tenta);
    if (this.#olha !== null) clearTimeout(this.#olha);
    this.#paraDeEsperar?.();
    await this.#vez;
  }
}
