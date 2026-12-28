// `dmProjector` — lê os dois lados de uma conversa direta na ordem de §31.6 e leva para o `view.db`. Só ele escreve as
// tabelas `dm_*` (§21.1).
//
// Não decide nada: a regra é o `dmFold`, e a ordem sai do cabeçalho em claro, pelas funções dele.
//
// O que chega quase sempre entra no fim. Quando as duas pessoas escrevem ao mesmo tempo, entra um pouco antes: o fim é
// desfeito pelo diário (`l0/view/diario.ts`) e refeito com o novo no lugar, numa transação só. Ninguém vê a conversa pela
// metade, e `state` nunca anda para trás: quem escreve conta como lido tudo o que já estava na tela (§31.6, `ack`).
//
// O diário alcança só o fim da conversa. Algo que entre antes disso (dias de mensagens escritas sem internet, dos dois
// lados) pede a conversa inteira outra vez: lida à parte, e trocada de uma vez.
//
// Os avisos saem depois de gravado (§10.7), e só do que é novo: o que foi refeito já tinha sido avisado.

import type { CoreHandle } from '../../l0/corestore/index.ts';
import type { ViewDb } from '../../l0/view/index.ts';
import {
  acksOf,
  clampAck,
  compareOrdKey,
  dmFoldRecord,
  emptyDmState,
  ordSumOf,
  DM_ORIGINS,
  type DmContext,
  type DmFoldResult,
  type DmOrdRef,
  type DmOrigin,
  type DmRawRecord,
  type DmState,
} from '../dmFold/index.ts';

import { applyDmEffect } from './apply.ts';
import { DM_BURACO_MS, DM_CALMA_MS, DM_DE_AGORA, DM_DE_UMA_VEZ, DM_DIARIO, DM_FUNDO, DM_LOTE, DM_REJECTED_LOG_MAX } from './constants.ts';
import type { DmFotos } from './corte.ts';
import { DmMessagesEmObra, DmMessagesNoBanco } from './mensagens.ts';
import { lePonto, salvaPonto, type Papel } from './ponto.ts';

/** Evento de §31.16.2 — `conversationId` sempre presente, garantido pelo projetor. */
export type DmProjectedEvent = {
  readonly topic: string;
  readonly data: Readonly<Record<string, unknown>>;
};

/**
 * §31.16.2 — o evento é do **lote projetado**, não do registro, pela mesma razão de §15.5: um
 * lote de 256 registros da mesma conversa não pode virar 256 eventos. A chave de agregação é
 * o alvo que o próprio payload nomeia; agregar não perde estado, porque evento é sinal para
 * reconsultar (§15.1 regra 5).
 *
 * `dm.appended` é o caso que §31.16.2 declara agregado por construção: o payload é
 * `{fromOrdSum, toOrdSum, hasIncoming}`, uma **faixa**, e nenhum `dmFold` que vê um registro
 * por vez pode produzi-la.
 */
const DM_MERGE_KEY: Readonly<Record<string, readonly string[]>> = {
  'dm.appended': [],
  'dm.messageUpdated': ['messageId'],
  'dm.conversationChanged': [],
  'dm.partialInterpretation': [],
};

function bucketOf(ev: DmProjectedEvent): string | null {
  const keys = DM_MERGE_KEY[ev.topic];
  if (keys === undefined) return null;
  return [ev.topic, ...keys.map((k) => String(ev.data[k] ?? ''))].join(' ');
}

function mergeData(
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const prev = out[k];
    if (k === 'fromOrdSum' && typeof prev === 'number' && typeof v === 'number') out[k] = Math.min(prev, v);
    else if (k === 'toOrdSum' && typeof prev === 'number' && typeof v === 'number') out[k] = Math.max(prev, v);
    else if (typeof prev === 'boolean' && typeof v === 'boolean') out[k] = prev || v;
    else if (Array.isArray(prev) && Array.isArray(v)) out[k] = [...new Set([...prev, ...v])];
    else out[k] = v;
  }
  return out;
}

/** Agrega os `notify` de um lote, preservando a ordem de estreia de cada alvo. */
export function coalesceDmBatch(events: readonly DmProjectedEvent[]): DmProjectedEvent[] {
  const slots: Array<{ topic: string; data: Record<string, unknown> }> = [];
  const byBucket = new Map<string, (typeof slots)[number]>();
  for (const ev of events) {
    const bucket = bucketOf(ev);
    const slot = bucket === null ? undefined : byBucket.get(bucket);
    if (slot === undefined) {
      const novo = { topic: ev.topic, data: { ...ev.data } };
      slots.push(novo);
      if (bucket !== null) byBucket.set(bucket, novo);
      continue;
    }
    slot.data = mergeData(slot.data, ev.data);
  }
  return slots;
}

export type DmProjectorOptions = {
  /** §10.6 — hash do código que interpreta: um ponto salvo por outro não serve. */
  readonly foldBuildId: string;
  /**
   * §31.16.2 — qual dos dois lados é o desta instalação. É fato **local**: o `dmFold` não o conhece de propósito (§31.1),
   * e sem ele não há como dizer se um lote trouxe mensagem de **outra pessoa**.
   */
  readonly meuLado?: DmOrigin;
  /** O `dmFold` de §31.7. Injetável para o ensaio da rede de segurança de §31.7.1. */
  readonly fold?: typeof dmFoldRecord;
  /** §31.16.2 — os eventos do lote, **depois** do commit. */
  readonly onEvent?: (events: readonly DmProjectedEvent[]) => void;
  /** §31.7.1 — o `dmFold` lançou: defeito nosso, nunca fluxo de controle. */
  readonly onPanic?: (ordSum: number, kind: number | null, erro: string) => void;
  /** Uma leitura que ninguém esperava falhou (disco cheio). Nada se perde: a seguinte tenta outra vez. */
  readonly onFailure?: (err: unknown) => void;
  /**
   * §31.19 (B78) — o estado de onde a leitura parte quando a conversa foi esquecida e retomada: o ponto de corte
   * (`corte.ts`). Ausente, é o estado vazio de sempre.
   */
  readonly base?: () => DmState;
  /** As fotos que o corte guardou. */
  readonly fotos?: DmFotos;
  readonly lote?: number;
  readonly diario?: number;
  readonly buracoMs?: number;
  readonly rejectedLogMax?: number;
  readonly now?: () => number;
};

/** Os dois cores da conversa. `null` enquanto aquele lado não existir (§31.9, `pending-in`). */
export type DmCores = Readonly<Record<DmOrigin, CoreHandle | null>>;

/** Um registro no lugar dele, e o estado logo depois. */
type Posto = { readonly ref: DmOrdRef; readonly depois: DmState };
/** O estado depois de `n` registros. */
type Lugar = { readonly n: number; readonly estado: DmState };
type Achado = { readonly ref: DmOrdRef; readonly rec: DmRawRecord };
/** O que se leu de um lado, a partir do índice `de`. `falta`: por que parou antes do fim do que ele tem. */
type LidoDeUmLado = { readonly de: number; readonly recs: readonly DmRawRecord[]; readonly falta: 'lote' | 'buraco' | null };
type Lidos = Readonly<Record<DmOrigin, LidoDeUmLado>>;
type Alcance = Record<DmOrigin, number>;

/** As mensagens novas da outra pessoa que ficaram antes de alguma que já estava na tela: quem lê no fim não as veria. */
class Atrasadas {
  readonly ids: string[] = [];
  #novas: string[] = [];
  passa(messageId: string | null, nova: boolean, minha: boolean): void {
    if (messageId === null) return;
    if (!nova) this.ids.push(...this.#novas.splice(0));
    else if (!minha) this.#novas.push(messageId);
  }
}

const JUNTOS = 64;
/** Depois de reler uma conversa inteira para algo entrar lá atrás, a próxima vez espera tantas vezes o que esta levou. */
const FOLGA = 4;

/** Deixa o resto do núcleo andar: uma conversa grande não pode segurar uma chamada que passa por aqui. */
const cede = (): Promise<void> => new Promise((f) => { setImmediate(f); });

export class DmProjector {
  readonly #view: ViewDb;
  readonly #cores: DmCores;
  readonly #ctx: DmContext;
  readonly #id: string;
  readonly #o: Required<Omit<DmProjectorOptions, 'base'>>;
  readonly #mensagens: DmMessagesNoBanco;
  readonly #inicio: () => DmState;
  /** §31.19 — o comprimento de cada lado no corte: nada abaixo dele foi lido aqui, e nada pode entrar ali. */
  readonly #piso: Readonly<Alcance>;
  /** De que lados o corte não diz quem é a pessoa: a conversa foi esquecida antes de a apresentação dela chegar. */
  #porConhecer: readonly DmOrigin[];
  readonly #conhecidos: Partial<Record<DmOrigin, Pick<DmState['sides'][DmOrigin], 'coreKey' | 'displayName' | 'avatarColor'>>> = {};

  /** O que as tabelas mostram. Muda junto com elas, e nunca anda para trás. */
  #topo: Lugar;
  /** Até onde o diário deixa voltar. */
  #volta: number;
  /** O fim da conversa na memória: `#postos` vêm logo depois de `#de`. Depois de reabrir, `#de` é a ponta. */
  #de: Lugar;
  #postos: Posto[] = [];

  /** O código que interpretou o que está nas tabelas. Se não é o deste programa, a conversa é relida ao abrir (§10.6). */
  #codigo: string;
  #relerTudo: boolean;
  #emCurso: Promise<void> | null = null;
  #deNovo = false;
  #parado = false;
  #off: Array<() => void> = [];
  #folgaAte = Number.NEGATIVE_INFINITY;
  #despertador: ReturnType<typeof setTimeout> | null = null;
  /** Quem espera a próxima gravação (`meuEmDia`). */
  #aoAndar: Array<() => void> = [];
  #entrouNoMeioEm = Number.NEGATIVE_INFINITY;
  /** O registro que falta de cada lado e que já se esperou demais. */
  readonly #desisti: Record<DmOrigin, number> = { lo: -1, hi: -1 };
  #espera: { readonly lado: DmOrigin; readonly index: number; readonly relogio: ReturnType<typeof setTimeout> } | null = null;

  /** O estado já nasce sendo o que está no banco: quem escrever antes da primeira leitura não conta como não lido o que leu. */
  constructor(view: ViewDb, cores: DmCores, ctx: DmContext, opts: DmProjectorOptions) {
    this.#view = view;
    this.#cores = cores;
    this.#ctx = ctx;
    this.#id = ctx.conversationId;
    this.#mensagens = new DmMessagesNoBanco(view, ctx.conversationId, ctx.loKey);
    const base = opts.base ?? (() => this.#vazio());
    this.#inicio = () => {
      const { sides, ...resto } = base();
      const lado = (o: DmOrigin) => ({ ...sides[o], ...this.#conhecidos[o] });
      return { ...resto, sides: { lo: lado('lo'), hi: lado('hi') }, messages: this.#mensagens };
    };
    this.#o = {
      foldBuildId: opts.foldBuildId,
      meuLado: opts.meuLado ?? 'lo',
      fold: opts.fold ?? dmFoldRecord,
      onEvent: opts.onEvent ?? (() => {}),
      onPanic: opts.onPanic ?? (() => {}),
      onFailure: opts.onFailure ?? (() => {}),
      lote: opts.lote ?? DM_LOTE,
      diario: opts.diario ?? DM_DIARIO,
      buracoMs: opts.buracoMs ?? DM_BURACO_MS,
      rejectedLogMax: opts.rejectedLogMax ?? DM_REJECTED_LOG_MAX,
      fotos: opts.fotos ?? {},
      now: opts.now ?? Date.now,
    };
    const inicio = this.#inicio();
    this.#piso = { lo: inicio.sides.lo.length, hi: inicio.sides.hi.length };
    this.#porConhecer = DM_ORIGINS.filter((o) => this.#piso[o] > 0 && inicio.sides[o].coreKey === undefined);
    const topo = lePonto(view, this.#id, 'topo', this.#mensagens);
    this.#codigo = topo?.codigo ?? opts.foldBuildId;
    this.#relerTudo = this.#codigo !== opts.foldBuildId;
    this.#topo = this.#de = topo ?? { n: 0, estado: inicio };
    this.#volta = this.#base().n;
    // Sem ponto salvo, o que houver nas tabelas é resto.
    if (topo === null) view.transaction(() => { this.#limpa(); });
  }

  get state(): DmState { return this.#topo.estado; }

  #vazio(): DmState { return emptyDmState(this.#ctx.conversationKey, this.#ctx.loKey, this.#ctx.hiKey, this.#id); }

  /** Um registro meu, se fosse gravado agora: o que a regra diria. `null` se ainda falta ler algo meu. */
  ensaia(rec: Uint8Array, lado: DmOrigin, index: number): DmFoldResult | null {
    if (this.state.sides[lado].length !== index) return null;
    const res = this.#o.fold(this.state, rec, lado, index, this.#ctx);
    this.#mensagens.confere();
    return res;
  }

  /** §19.2 — a primeira leitura. Daí em diante, `start`. */
  async boot(): Promise<void> { await this.catchUp(); }

  /** §10.5 passo 6 — passa a reagir ao que chega dos **dois** lados. */
  start(): void {
    if (this.#off.length > 0 || this.#parado) return;
    for (const o of DM_ORIGINS) {
      const off = this.#cores[o]?.onAppend(() => { void this.#sozinho(); });
      if (off !== undefined) this.#off.push(off);
    }
  }

  /** Nada mais se grava depois disto, nem o que já estava sendo lido: outro leitor pode assumir a conversa. */
  stop(): void {
    this.#parado = true;
    for (const off of this.#off) off();
    this.#off = [];
    this.#largaEspera();
    if (this.#despertador !== null) clearTimeout(this.#despertador);
  }

  /** Lê até onde há o que ler. Durante uma leitura, espera por ela: o que chegou no meio entra na mesma. */
  catchUp(): Promise<void> {
    this.#deNovo = true;
    return (this.#emCurso ??= this.#corre());
  }

  /**
   * Espera o que já escrevi estar lido: sem isso não há como ensaiar o próximo registro. Só isso: do outro lado pode estar
   * chegando muita coisa, e do meu pode faltar um bloco que só volta com alguém ligado.
   */
  async meuEmDia(): Promise<void> {
    const meu = this.#o.meuLado;
    const falta = (): boolean => !this.#parado && this.state.sides[meu].length < (this.#cores[meu]?.length ?? 0);
    if (!falta()) return;
    let lendo = true;
    const fim = this.#sozinho().then(() => { lendo = false; });
    while (lendo && falta()) await Promise.race([fim, new Promise<void>((andou) => { this.#aoAndar.push(andou); })]);
  }
  async #corre(): Promise<void> {
    await null; // `#emCurso` já aponta para cá quando esta leitura acabar
    try {
      while (this.#deNovo && !this.#parado) {
        this.#deNovo = false;
        if (this.#porConhecer.length > 0) await this.#conhece();
        if (this.#relerTudo) { this.#relerTudo = false; await this.#refaz(null); }
        while (!this.#parado && (await this.#passo())) await cede();
      }
    } catch (e) {
      if (!this.#parado) throw e; // fechar no meio de uma leitura não é defeito
    } finally { this.#emCurso = null; }
  }
  /** Quem a pessoa é está no primeiro registro dela, que não se esquece. Quando ele chega, a conversa é relida com ele. */
  async #conhece(): Promise<void> {
    for (const o of this.#porConhecer) {
      const rec = await this.#cores[o]?.get(0);
      if (rec == null) continue;
      this.#porConhecer = this.#porConhecer.filter((x) => x !== o);
      const { coreKey, displayName, avatarColor } = this.#o.fold(this.#vazio(), rec, o, 0, this.#ctx).next.sides[o];
      if (coreKey === undefined) continue;
      this.#conhecidos[o] = { coreKey, displayName, avatarColor };
      if (this.state.sides[o].coreKey === undefined) this.#relerTudo = true;
    }
  }
  #sozinho(): Promise<void> { return this.catchUp().catch((e: unknown) => { this.#o.onFailure(e); }); }

  // ── A ordem de §31.6 ─────────────────────────────────────────────────────────────────

  #ref(origin: DmOrigin, index: number, ack: number | null, estado: DmState): DmOrdRef {
    return { origin, index, ordSum: ordSumOf(index, clampAck(ack, estado.sides[origin].lastAck)) };
  }
  /** O último registro que o estado contém, na ordem. */
  #ultimo(estado: DmState): DmOrdRef | null {
    const refs = DM_ORIGINS.filter((o) => estado.sides[o].length > this.#piso[o]).map((o) => this.#ref(o, estado.sides[o].length - 1, null, estado));
    return refs.reduce<DmOrdRef | null>((a, b) => (a === null || compareOrdKey(b, a) > 0 ? b : a), null);
  }
  /** O próximo de um lado, se já está aqui. */
  #cabeca(o: DmOrigin, estado: DmState, lidos: Lidos): Achado | null {
    const index = estado.sides[o].length;
    const rec = lidos[o].recs[index - lidos[o].de];
    return rec === undefined ? null : { ref: this.#ref(o, index, acksOf([rec])[0] ?? null, estado), rec };
  }

  /**
   * O próximo registro na ordem: o de menor `ordKey` entre as duas cabeças. É o merge de dois ponteiros de §31.6, e não
   * uma ordenação, porque `ordSum` é estritamente crescente dentro de cada lado (RD-4).
   *
   * Quando falta um registro de um lado, RD-4 dá o piso do lugar dele sem lê-lo. O que viria depois espera, para não ter
   * de abrir espaço em seguida. Não esperam: o que já está na tela, que sairia dela; o que acabei de escrever; e o que já
   * esperou demais (`#desisti`). `aParte`: quem relê do começo não tem como abrir espaço depois, e lê tudo em ordem.
   */
  #proximo(estado: DmState, lidos: Lidos, aParte = false): Achado | null {
    let menor: Achado | null = null;
    for (const o of DM_ORIGINS) {
      const c = this.#cabeca(o, estado, lidos);
      if (c !== null && (menor === null || compareOrdKey(c.ref, menor.ref) < 0)) menor = c;
    }
    if (menor === null) return null;
    const { origin, index: qual } = menor.ref;
    const naTela = qual < this.state.sides[origin].length;
    const semEsperar = naTela || (origin === this.#o.meuLado && this.#soDeAgora(lidos[origin]));
    for (const o of DM_ORIGINS) {
      const { de, recs, falta } = lidos[o];
      const index = estado.sides[o].length;
      if (falta === null || index < de + recs.length) continue;
      if (falta === 'lote' ? naTela && !aParte : semEsperar || this.#desisti[o] === index) continue;
      if (compareOrdKey(menor.ref, this.#ref(o, index, null, estado)) >= 0) {
        if (falta === 'buraco') this.#esperaPor(o, index);
        return null;
      }
    }
    return menor;
  }
  /** Do meu lado só falta ler o que acabei de escrever. Voltando de uma cópia ele chega aos montes, e entra em ordem. */
  #soDeAgora(meu: LidoDeUmLado): boolean {
    return meu.falta === null && meu.de + meu.recs.length - this.state.sides[this.#o.meuLado].length <= DM_DE_AGORA;
  }

  #esperaPor(lado: DmOrigin, index: number): void {
    if (this.#espera?.lado === lado && this.#espera.index === index) return;
    this.#largaEspera();
    const relogio = setTimeout(() => {
      this.#espera = null;
      this.#desisti[lado] = index;
      void this.#sozinho();
    }, this.#o.buracoMs);
    relogio.unref();
    this.#espera = { lado, index, relogio };
  }
  #largaEspera(): void {
    if (this.#espera !== null) clearTimeout(this.#espera.relogio);
    this.#espera = null;
  }
  #acordaEm(ms: number): void {
    if (this.#despertador !== null) return;
    this.#despertador = setTimeout(() => { this.#despertador = null; void this.#sozinho(); }, Math.ceil(ms));
    this.#despertador.unref();
  }

  // ── Ler ──────────────────────────────────────────────────────────────────────────────

  /** Quantos registros cada lado diz ter agora. */
  #tem(): Alcance { return { lo: this.#cores.lo?.length ?? 0, hi: this.#cores.hi?.length ?? 0 }; }

  /**
   * O que há dos dois lados depois de `estado`: até `lote` registros de cada um, e nada do índice `fim` em diante, como se não
   * tivesse chegado. Quem lê em mais de uma vez fixa o `fim` antes: o que chegasse no meio podia ter lugar atrás do que já leu.
   */
  async #le(estado: DmState, lote: number, fim: Alcance): Promise<Lidos> {
    const lado = async (o: DmOrigin): Promise<LidoDeUmLado> => {
      const core = this.#cores[o];
      const de = estado.sides[o].length;
      const recs: DmRawRecord[] = [];
      if (core === null) return { de, recs, falta: null };
      const ate = Math.min(fim[o], de + lote);
      while (de + recs.length < ate) {
        const i = de + recs.length;
        const blocos = await Promise.all(Array.from({ length: Math.min(JUNTOS, ate - i) }, (_, k) => core.get(i + k)));
        const buraco = blocos.indexOf(null);
        recs.push(...(blocos.slice(0, buraco < 0 ? undefined : buraco) as DmRawRecord[]));
        if (buraco >= 0) return { de, recs, falta: 'buraco' };
      }
      return { de, recs, falta: ate < fim[o] ? 'lote' : null };
    };
    const [lo, hi] = await Promise.all([lado('lo'), lado('hi')]);
    return { lo, hi };
  }
  /** `estado` tem tudo o que `state` tem? Sem isso, trocar um pelo outro tiraria da tela o que a pessoa já viu. */
  #cobre(comprimento: (o: DmOrigin) => number): boolean {
    return DM_ORIGINS.every((o) => comprimento(o) >= this.state.sides[o].length);
  }

  /** Lê um pedaço e grava. Falso: por ora não há mais nada. */
  async #passo(): Promise<boolean> {
    const topo = this.#topo;
    const fim = this.#tem();
    const novos = await this.#le(topo.estado, this.#o.lote, fim);
    if (this.#parado) return false;
    let entra = this.#proximo(topo.estado, novos)?.ref;
    if (entra !== undefined && this.#ficaParaDepois(entra, novos[entra.origin])) {
      // Só o lado dela espera: o que o outro tiver entra já.
      fim[entra.origin] = topo.estado.sides[entra.origin].length;
      entra = this.#proximo(topo.estado, this.#ate(novos, fim))?.ref;
    }
    if (entra === undefined) return false;

    const antes = this.#lugarAntesDe(entra);
    if (antes?.n === topo.n) { this.#grava(topo, this.#ate(novos, fim)); return true; }

    const porLer = DM_ORIGINS.reduce((n, o) => n + Math.max(0, fim[o] - topo.estado.sides[o].length), 0);
    if (antes === null || topo.n - antes.n + porLer > DM_DE_UMA_VEZ) {
      const comecou = performance.now();
      const andou = await this.#refaz(entra, fim);
      this.#folgaAte = performance.now() + FOLGA * (performance.now() - comecou);
      return andou;
    }
    const lidos = await this.#le(antes.estado, Infinity, fim);
    // Falta algum dos que já estavam na tela: não dá para refazer o fim sem ele.
    if (this.#parado || !this.#cobre((o) => lidos[o].de + lidos[o].recs.length)) return false;
    this.#grava(antes, lidos);
    return this.#topo.n > topo.n;
  }
  /** O mesmo, sem o que vem do índice `fim` em diante. */
  #ate(lidos: Lidos, fim: Alcance): Lidos {
    const lado = (o: DmOrigin): LidoDeUmLado => (lidos[o].de + lidos[o].recs.length < fim[o] ? lidos[o] : { de: lidos[o].de, recs: lidos[o].recs.slice(0, fim[o] - lidos[o].de), falta: null });
    return { lo: lado('lo'), hi: lado('hi') };
  }

  /** Abrir espaço muito para trás custa caro: espera-se a outra pessoa acabar de mandar, e não se faz isso sem parar. */
  #ficaParaDepois(entra: DmOrdRef, { de, recs, falta }: LidoDeUmLado): boolean {
    const antes = this.#lugarAntesDe(entra);
    const fundo = antes === null ? Infinity : this.#topo.n - antes.n;
    if (fundo <= DM_FUNDO) return false;
    if (falta === 'buraco' && this.#desisti[entra.origin] !== de + recs.length) {
      this.#esperaPor(entra.origin, de + recs.length);
      return true;
    }
    const folga = this.#folgaAte - performance.now();
    if (fundo <= DM_DE_UMA_VEZ || folga <= 0) return false;
    this.#acordaEm(folga);
    return true;
  }

  /** O lugar logo antes de `r`, ou a base, se ele vem antes do que a memória guarda. `null`: nem a base alcança. */
  #lugarAntesDe(r: DmOrdRef): Lugar | null {
    let i = this.#postos.length;
    while (i > 0 && compareOrdKey(r, this.#postos[i - 1]!.ref) < 0) i--;
    if (i > 0) return { n: this.#de.n + i, estado: this.#postos[i - 1]!.depois };
    for (const lugar of [this.#de, this.#base()]) {
      const ultimo = this.#ultimo(lugar.estado);
      if (ultimo === null || compareOrdKey(r, ultimo) > 0) return lugar;
    }
    return null;
  }
  #base(): Lugar { return lePonto(this.#view, this.#id, 'base', this.#mensagens) ?? { n: 0, estado: this.#inicio() }; }

  // ── Gravar ───────────────────────────────────────────────────────────────────────────

  /** Do lugar `de` em diante, o que se leu. Uma transação: ou muda tudo, ou nada. */
  #grava(de: Lugar, lidos: Lidos): void {
    const antes = this.#topo;
    const noMeio = de.n < antes.n;
    if (noMeio) this.#entrouNoMeioEm = this.#o.now();
    const postos = de.n < this.#de.n ? [] : this.#postos.slice(0, de.n - this.#de.n);
    const primeiro = de.n < this.#de.n ? de : this.#de;
    const eventos: DmProjectedEvent[] = [];
    const atrasadas = new Atrasadas();
    let entrouEm: number | null = null;
    let topo = antes;
    let base: Lugar | null = null;

    this.#view.transaction(() => {
      const { diario } = this.#view;
      if (noMeio) diario.desfaz(this.#id, de.n, 'dm_messages');
      let estado = de.estado;
      try {
        for (let x = this.#proximo(estado, lidos); x !== null; x = this.#proximo(estado, lidos)) {
          diario.anota(primeiro.n + postos.length + 1);
          const res = this.#o.fold(estado, x.rec, x.ref.origin, x.ref.index, this.#ctx);
          this.#mensagens.confere();
          const novo = x.ref.index >= antes.estado.sides[x.ref.origin].length;
          atrasadas.passa(this.#aplica(x.ref, res, novo ? eventos : null), novo, x.ref.origin === this.#o.meuLado);
          if (novo) entrouEm ??= x.ref.ordSum;
          estado = res.next;
          postos.push({ ref: x.ref, depois: estado });
        }
      } finally { diario.anota(null); }
      if (!this.#cobre((o) => estado.sides[o].length)) throw new Error('a conversa direta andaria para trás');

      topo = { n: primeiro.n + postos.length, estado };
      base = this.#novaBase(topo.n, primeiro.n, postos);
      if (base !== null) this.#podaAte(base);
      this.#gravaLados(estado);
      this.#salva('topo', topo);
    });

    // Só depois de gravado: se a gravação falhou, a memória segue igual ao disco.
    this.#fica(topo, primeiro, postos, base);
    this.#avisa(eventos, antes.estado, noMeio ? entrouEm : null, atrasadas);
  }

  /**
   * A conversa inteira, à parte: quem olha continua vendo a de antes até a troca, que é uma só. É o caso de o código que
   * interpreta ter mudado, ou de algo (`entra`) ter de entrar antes de onde o diário alcança.
   */
  async #refaz(entra: DmOrdRef | null, fim = this.#tem()): Promise<boolean> {
    const antes = this.#topo;
    const feitos: { readonly ref: DmOrdRef; readonly res: DmFoldResult }[] = [];
    let estado: DmState = { ...this.#inicio(), messages: new DmMessagesEmObra() };
    for (let andou = true; andou; ) {
      const [lidos] = await Promise.all([this.#le(estado, this.#o.lote, fim), cede()]);
      if (this.#parado) return false;
      // O bloco que falta agora pode chegar até a volta seguinte: daqui ele já não passa.
      for (const o of DM_ORIGINS) if (lidos[o].falta === 'buraco') fim[o] = lidos[o].de + lidos[o].recs.length;
      andou = false;
      for (let x = this.#proximo(estado, lidos, true); x !== null; x = this.#proximo(estado, lidos, true)) {
        const res = this.#o.fold(estado, x.rec, x.ref.origin, x.ref.index, this.#ctx);
        feitos.push({ ref: x.ref, res });
        estado = res.next;
        andou = true;
      }
    }
    // Falta algum dos que já estavam na tela: fica a de antes, até ele chegar.
    if (!this.#cobre((o) => estado.sides[o].length)) return false;

    const inicio: Lugar = { n: 0, estado: this.#inicio() };
    const postos = feitos.map(({ ref, res }): Posto => ({ ref, depois: { ...res.next, messages: this.#mensagens } }));
    const topo: Lugar = { n: postos.length, estado: postos.at(-1)?.depois ?? inicio.estado };
    // A base fica antes do que acabou de entrar: costuma vir mais, e para o mesmo lugar.
    const meio = entra === null ? postos.length : postos.findIndex((p) => p.ref.origin === entra.origin && p.ref.index === entra.index);
    const nBase = Math.max(0, Math.min(meio, postos.length - this.#o.diario));
    const base: Lugar = nBase === 0 ? inicio : { n: nBase, estado: postos[nBase - 1]!.depois };
    const eventos: DmProjectedEvent[] = [];
    const atrasadas = new Atrasadas();
    const codigo = this.#o.foldBuildId;
    this.#view.transaction(() => {
      this.#limpa();
      try {
        feitos.forEach(({ ref, res }, i) => {
          this.#view.diario.anota(i < nBase ? null : i + 1);
          const novo = ref.index >= antes.estado.sides[ref.origin].length;
          atrasadas.passa(this.#aplica(ref, res, novo ? eventos : null), novo, ref.origin === this.#o.meuLado);
        });
      } finally { this.#view.diario.anota(null); }
      this.#gravaLados(topo.estado);
      this.#salva('topo', topo, codigo);
      this.#podaAte(base, codigo);
    });
    this.#codigo = codigo;
    this.#entrouNoMeioEm = entra === null ? this.#entrouNoMeioEm : this.#o.now();
    this.#fica(topo, inicio, postos, base);
    // Outro código pode ler diferente qualquer parte da conversa, e quem as pessoas são.
    if (entra === null) eventos.push({ topic: 'dm.conversationChanged', data: { conversationId: this.#id, fields: ['peer'] } });
    this.#avisa(eventos, antes.estado, entra?.ordSum ?? 0, atrasadas);
    return topo.n > antes.n;
  }

  /** As tabelas como estavam antes do primeiro registro. Vazias, menos numa conversa retomada: do corte já se sabe quem são os dois. */
  #limpa(): void {
    this.#view.purgeConversationData(this.#id);
    const { sides } = this.#inicio();
    this.#gravaLados({ sides });
    for (const o of DM_ORIGINS) {
      const foto = this.#o.fotos[o];
      if (foto === undefined) continue;
      this.#view.prepare('UPDATE dm_participants SET avatar_image_id = ?, avatar_image = ? WHERE conversation_id = ? AND identity_key = ?')
        .run(sides[o].avatarImageId ?? null, foto, this.#id, sides[o].identityKey);
    }
  }

  /** Os efeitos de um registro nas tabelas. `eventos`: onde pôr os avisos, quando ele é novo. Devolve a mensagem que ele trouxe. */
  #aplica(ref: DmOrdRef, res: DmFoldResult, eventos: DmProjectedEvent[] | null): string | null {
    let mensagem: string | null = null;
    for (const eff of res.effects) {
      if (eff.t !== 'notify') {
        applyDmEffect(this.#view, this.#id, eff);
        if (eff.t === 'upsert' && eff.table === 'dm_messages') mensagem = String(eff.key[0]);
        continue;
      }
      // `hasIncoming` é do lote, e o `dmFold` não sabe qual lado é o próprio: o que a agregação faz com ele é um OU.
      const extra = eff.topic === 'dm.appended' ? { hasIncoming: ref.origin !== this.#o.meuLado } : {};
      eventos?.push({ topic: eff.topic, data: { conversationId: this.#id, ...eff.data, ...extra } });
    }
    /*
     * §31.12 — `dm_rejected_records`, só para diagnóstico. Entram `REJECTED` e `IGNORED`: o envelope que não decodifica é
     * `IGNORED` no estágio 1 (§31.7.3), e uma tabela só de recusas seria cega para o bloco ilegível vindo do par. O
     * `kind` vem do `DmFoldResult`: o projetor não decodifica registro (§4).
     */
    if (res.decision !== 'APPLIED') {
      this.#view.prepare('INSERT OR REPLACE INTO dm_rejected_records(conversation_id, origin, idx, kind, reason) VALUES (?, ?, ?, ?, ?)')
        .run(this.#id, ref.origin, ref.index, res.kind ?? null, res.reason ?? 'E_MALFORMED');
    }
    if (res.panico !== undefined && eventos !== null) this.#o.onPanic(res.ordSum, res.kind ?? null, res.panico);
    return mensagem;
  }

  /**
   * `length` e `invalid` são do LADO (§31.7.2), e nenhum `DmEffect` os carrega: vêm do estado, no fim de cada gravação.
   * Lado sem registro nenhum não tem linha: numa conversa `pending-in` só aparece quem escreveu.
   */
  #gravaLados({ sides }: Pick<DmState, 'sides'>): void {
    for (const s of DM_ORIGINS.map((o) => sides[o]).filter((l) => l.length > 0)) {
      this.#view.prepare('INSERT INTO dm_participants(conversation_id, identity_key, display_name, avatar_color, avatar_rgb, core_key, length, invalid) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(conversation_id, identity_key) DO UPDATE SET length = excluded.length, invalid = excluded.invalid')
        .run(this.#id, s.identityKey, s.displayName, s.avatarColor, s.avatarRgb ?? null, s.coreKey ?? null, s.length, s.invalid ? 1 : 0);
    }
  }

  #salva(papel: Papel, { n, estado }: Lugar, codigo = this.#codigo): void { salvaPonto(this.#view, this.#id, papel, { n, estado, codigo }); }

  /** O diário dobrou de tamanho: a base anda, se faz tempo que nada entra no meio e a memória tem o estado de lá. */
  #novaBase(n: number, de: number, postos: readonly Posto[]): Lugar | null {
    if (n - this.#volta <= 2 * this.#o.diario || this.#o.now() - this.#entrouNoMeioEm < DM_CALMA_MS) return null;
    const alvo = n - this.#o.diario;
    return alvo > de ? { n: alvo, estado: postos[alvo - de - 1]!.depois } : null;
  }
  #podaAte(base: Lugar, codigo = this.#codigo): void {
    this.#view.diario.esquece(this.#id, base.n);
    this.#salva('base', base, codigo);
    // Só se poda o que não se desfaz mais.
    this.#view.prepare('DELETE FROM dm_rejected_records WHERE conversation_id = ? AND rowid IN (SELECT rowid FROM dm_rejected_records WHERE conversation_id = ? AND idx < CASE origin WHEN \'lo\' THEN ? ELSE ? END ORDER BY idx DESC LIMIT -1 OFFSET ?)')
      .run(this.#id, this.#id, base.estado.sides.lo.length, base.estado.sides.hi.length, this.#o.rejectedLogMax);
  }

  #fica(topo: Lugar, de: Lugar, postos: Posto[], base: Lugar | null): void {
    this.#topo = topo;
    if (base !== null) this.#volta = base.n;
    const sobra = base === null ? 0 : Math.max(0, base.n - de.n);
    this.#de = sobra > 0 ? { n: de.n + sobra, estado: postos[sobra - 1]!.depois } : de;
    this.#postos = sobra > 0 ? postos.slice(sobra) : postos;
    if (this.#espera !== null && topo.estado.sides[this.#espera.lado].length > this.#espera.index) this.#largaEspera();
    for (const andou of this.#aoAndar.splice(0)) andou();
  }

  /** `mudouDesde`: a partir de onde o que já estava na tela mudou de lugar ou de conteúdo, por algo ter entrado antes. */
  #avisa(eventos: DmProjectedEvent[], antes: DmState, mudouDesde: number | null, atrasadas: Atrasadas): void {
    if (mudouDesde !== null) eventos.push({ topic: 'dm.reordered', data: { conversationId: this.#id, fromOrdSum: mudouDesde } });
    if (atrasadas.ids.length > 0) eventos.push({ topic: 'dm.late', data: { conversationId: this.#id, messageIds: atrasadas.ids } });
    // §31.16.2 — por lote: muitos registros do mesmo tipo desconhecido são uma degradação só.
    const { unknownKinds, unknownVersions } = this.state;
    if (unknownKinds.length > antes.unknownKinds.length || unknownVersions.length > antes.unknownVersions.length) {
      eventos.push({ topic: 'dm.partialInterpretation', data: { conversationId: this.#id, unknownKinds: [...unknownKinds], unknownVersions: [...unknownVersions] } });
    }
    if (eventos.length > 0) this.#o.onEvent(coalesceDmBatch(eventos));
  }
}

export {
  corteDoEstado,
  estadoDoCorte,
  fotosDoCorte,
  lerCorte,
  serializarCorte,
  DM_CORTE_VERSAO,
  type DmCorte,
  type DmFotos,
  type DmIdentidadeDaConversa,
} from './corte.ts';
export * from './constants.ts';
export { applyDmEffect, DM_SQL_EFFECT_FORMS } from './apply.ts';
export { lePonto, salvaPonto, type Papel, type Ponto } from './ponto.ts';
