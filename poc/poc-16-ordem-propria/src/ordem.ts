// A peça de ordem da comunidade: muitos escritores, uma ordem só, sem servidor. Ocupa o lugar do Autobase.
//
//   registros   cada pessoa escreve no próprio Hypercore, e cada registro diz o que ela já tinha visto
//   provisória  `ordena` põe em ordem o que ainda não foi confirmado: função pura do que chegou
//   confirmada  a cadeia de cortes: a maioria dos guardiões assina "até aqui", e isso não muda mais
//   estado      `passo` interpreta a ordem, e é dele que saem quem escreve e quem confirma
//
// Uma lista, uma cadeia, uma função. Trocar guardiões é só mais um efeito do estado: não refaz a ordem, não
// muda a identidade de nada e não apaga nada do disco. A parte provisória também não vai para o disco: quem
// fecha no pior momento reabre no último corte e relê os registros, que nunca são apagados.
//
// Quem cuida do próprio registro quando ele se perde é `proprio.ts`; da falta de guardiões, `recomeco.ts`.
import { EventEmitter } from 'node:events';
import Hypercore from 'hypercore';
import crypto from 'hypercore-crypto';
import { ajustaHypercore } from './ajustes.ts';
import { Votacao, ZEROS, certificadoBom, comparaCedula, deBytes, emBytes, hashDoCorte, obrigado, quandoFoi, resumoDe, textoDoAceite, textoDoVoto, type Aceite, type Cedula, type Certificado, type Corte, type Fechado, type Item, type Oferta, type Voto } from './corte.ts';
import { Medidor, type Cota } from './cota.ts';
import { REGRA_PADRAO, type Regra } from './guardioes.ts';
import { codifica, decodifica, ordena, type Entrada, type Ponta } from './ordenacao.ts';
import { TAG, acaoDe, autoridadeDe, confiaveisDe, guardioesDe, horaDaRodada, inicial, leRecomeco, passo, type Estado, type RecomecoLido } from './passo.ts';
import { comeco, leComeco, leProva, monta, paraOHypercore } from './prova.ts';
import { Proprio } from './proprio.ts';
import { MENTIRA, Recomeco, ondeDesmente, type Prazos } from './recomeco.ts';
import { assina, type Par } from './chaves.ts';
import { Vizinho } from './vizinho.ts';

/** Um registro, ou vários que entram juntos. */
type Valor = Uint8Array | null | readonly (Uint8Array | null)[];
export type OpcoesDaOrdem = {
  readonly par: Par;
  /** A comunidade: o registro de quem a criou. Sem ela, este computador cria uma. */
  readonly chave?: Buffer | null;
  readonly agora?: () => number;
  /** O menor intervalo entre dois cortes. */
  readonly ack?: number;
  readonly regra?: Regra;
  readonly rapido?: boolean;
  readonly cota?: Cota;
  /** De quanto em quanto tempo compara o que tem com os vizinhos. */
  readonly aviso?: number;
  /** Sem isto, a comunidade não recomeça sozinha quando os guardiões somem. */
  readonly prazos?: Prazos;
  /** Só nos ensaios: um app modificado, que troca registros e confirma, mas não acusa ninguém nem se conserta. */
  readonly mudo?: boolean;
};

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
export const dorme = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Quantos registros cabem num corte: quem confere não pode travar. */
const LIMITE = 1000;
/** De quantos em quantos cortes o relógio inteiro é anotado, para abrir sem reler a cadeia toda. */
const FOTO = 256;
const RECENTES = 32;
/** Quanto esperar sem que nada chegue antes de trocar a cópia de um registro pela que o corte fixou. */
const DESISTE = 5000;
/** Por quantos registros desconhecidos se espera ao mesmo tempo, por pessoa que os citou. */
const ESTRANHOS = 16;

/** O registro de uma pessoa, visto daqui. */
class Registro {
  readonly w: string;
  core: any;
  /** Até onde já está confirmado: dali para trás não é preciso guardar nada. */
  inicio: number;
  nos: Entrada[] = [];
  /** Até onde tudo o que ele cita também já chegou. */
  pronto: number;
  /** Até onde algum vizinho diz ter. */
  conhecido = 0;
  /** Até onde um corte precisa: isso não paga cota. */
  alvo = 0;
  /** Muda quando o registro é trocado por outra versão: quem estava lendo a antiga para. */
  vez = 0;
  /** Desconhecido, aberto só porque este outro o citou. */
  por = '';
  baixa: { fim: number; faixa: any } | null = null;
  /** O registro inteiro, pedido à parte: a leitura normal começa do que já está confirmado. */
  tudo: { core: any; faixa: any } | null = null;
  pedidoEm = 0;
  /** Quando chegou algo dele pela última vez, enquanto falta. */
  andou = { n: -1, em: 0, religou: 0 };
  /** Há quanto tempo falta algo dele e nada chega. Conta o que chega, e não a espera: internet lenta não é registro parado. */
  get paradoHa(): number { return this.andou.em === 0 ? 0 : performance.now() - this.andou.em; }
  /** A versão que um corte pede e desde quando é esperada. */
  falta = '';
  faltaDesde = 0;
  acertando = false;
  resumo: { n: number; r: string } | null = null;
  #acorda: (() => void) | null = null;
  constructor(w: string, core: any, inicio: number) { this.w = w; this.core = core; this.inicio = inicio; this.pronto = inicio; }
  get lidos(): number { return this.inicio + this.nos.length; }
  acorda(): void { const f = this.#acorda; this.#acorda = null; f?.(); }
  espera(ms: number): Promise<void> {
    return new Promise((r) => {
      const t = ms > 0 ? setTimeout(() => this.acorda(), ms) : null;
      this.#acorda = (): void => { if (t !== null) clearTimeout(t); r(); };
    });
  }
}

/** Um lugar da ordem provisória, com o estado depois dele. */
/** `de`: o estado de onde se partiu para chegar a `e`. Uma conta só pode ser reaproveitada se ele ainda é o de antes dela. */
export type Passada = { readonly x: Entrada | null; readonly w: string; readonly valor: Buffer; readonly de: Estado; readonly e: Estado; readonly rol: Buffer };
/** O que votei numa altura: o que prometi, o que aceitei, e o conteúdo do que aceitei. */
type MeuVoto = { p: Cedula | null; a: Aceite | null; b: string | null };
/** Um corte no disco, com o que é preciso para voltar atrás dele. */
type Linha = {
  b: string; t: string; c: Certificado | null;
  /** Onde cada registro estava antes. */
  de: [string, number][];
  /** Tamanho da ordem confirmada, e o resumo dela toda. */
  n: number; r: string;
  p: Ponta[];
  /** Em que altura a lista de guardiões mudou pela última vez. */
  g: number;
  /** Quando foi aplicado aqui. */
  q: number;
  f?: [string, number][];
};
/**
 * A cadeia daqui foi trocada enquanto alguém a lia. Não é defeito: quem lia começa de novo. Sem isto, pedir uma linha
 * que acabou de ser apagada esperaria para sempre.
 */
class Mudou extends Error { constructor() { super('a cadeia mudou durante a leitura'); } }
type Calculo = { itens: Passada[]; e: Estado; pontas: Map<string, number>; comeco: boolean; motivo: string | null };

export class Ordem extends EventEmitter {
  readonly store: any;
  readonly par: Par;
  readonly id: string;
  readonly agora: () => number;
  readonly ack: number;
  readonly regra: Regra;
  readonly rapido: boolean;
  readonly aviso: number;
  readonly mudo: boolean;
  /** Só nos ensaios: vota em tudo o que vê e anuncia resumos falsos. */
  mente = false;
  /** Só nos ensaios: guardião que não vota. Quem ataca vota por fora, como quiser. */
  cala = false;
  /** Só nos ensaios: cortes inventados, que este computador apresenta como se fossem a cadeia dele. */
  falsos: Fechado[] = [];
  readonly medidor: Medidor | null;
  readonly proprio: Proprio;
  readonly recomeco: Recomeco | null;

  key!: Buffer;
  chave = '';
  vista: any;
  cortes: any;
  /** O registro em que esta pessoa escreve agora. */
  local: any;

  h = 0;
  topo = ZEROS;
  n = 0;
  readonly relogio = new Map<string, number>();
  firme!: Estado;
  prov: Passada[] = [];
  /** Estado depois de `n` registros, para quem lê. */
  readonly estados = new Map<number, Estado>();
  votacao!: Votacao;
  readonly provas = new Map<string, Buffer>();
  readonly vizinhos = new Set<Vizinho>();
  readonly regs = new Map<string, Registro>();
  /** Cortes já confirmados por outros, à espera dos registros. */
  fila: Fechado[] = [];

  /** O que aconteceu, para os ensaios contarem. */
  readonly fatos: Record<string, number> = {};
  readonly erros: string[] = [];
  /** Quantos registros foram interpretados: mede o trabalho repetido. */
  interpretados = 0;
  carregado = false;
  closing = false;
  /** Quantas vezes trocou de cadeia. */
  voltas = 0;
  /** Para o diagnóstico: o que a fila está fazendo agora. */
  onde = '';
  /** Só nos ensaios: alarga o instante entre as duas gravações de um corte. */
  janela: (() => Promise<void>) | null = null;

  #opcoes: OpcoesDaOrdem;
  #rol: Buffer = Buffer.alloc(32);
  #pontasFirmes = new Map<string, number>();
  #pontas = new Map<string, number>();
  #guardasEm = 0;
  #criador = '';
  /** Quem montou o último corte. */
  #autor = '';
  /** Uma proposta que ninguém aceitaria, por corte. */
  readonly #ruins = new Set<string>();
  /** Até que altura este computador se lembra de ter votado. */
  #votouAte = 0;
  /** Acabou de abrir, ou de descobrir que esqueceu o que votou: espera ouvir os outros antes de votar. */
  #ouve: number | null = performance.now();
  readonly #dk = new Map<string, string>();
  readonly #recentes = new Map<number, { e: Estado; n: number }>();
  readonly #pendentes = new Set<Registro>();
  #refazer = false;
  #calculado: { hash: string; c: Calculo } | null = null;
  #sujo = false;
  #agendado = false;
  #cauda: Promise<unknown> = Promise.resolve();
  #abertura: Promise<void>;
  #relogioDaRonda: NodeJS.Timeout | null = null;
  #relogioDoVoto: NodeJS.Timeout | null = null;
  #ultimoCorte = -Infinity;
  #temOQueConfirmar = 0;
  #meusVotos = new Map<string, MeuVoto>();
  /** Quando se soube de cada guardião pela última vez: por um voto, ou por um vizinho que o vê. */
  readonly #ouvi = new Map<string, number>();
  #futuros: { votos: Voto[]; ofertas: Oferta[] } = { votos: [], ofertas: [] };
  readonly #recusados = new Map<string, { ate: number; mentira: boolean }>();
  /** Por corte de onde saiu: o que os guardiões dados por sumidos continuaram confirmando. */
  readonly #vidas = new Map<string, Fechado[]>();
  #talvez: Buffer[] = [];
  readonly #investigando = new Set<string>();
  #seguidos: ReadonlyMap<string, string> | null = null;
  #anunciar = false;
  #confianca: { de: Estado | null; em: number; quem: Set<string> } = { de: null, em: 0, quem: new Set() };

  constructor(store: any, o: OpcoesDaOrdem) {
    super();
    ajustaHypercore();
    this.store = store; this.#opcoes = o;
    this.par = o.par; this.id = hex(o.par.publicKey);
    this.agora = o.agora ?? Date.now;
    this.ack = o.ack ?? 1000;
    this.regra = o.regra ?? REGRA_PADRAO;
    this.rapido = o.rapido === true;
    this.aviso = o.aviso ?? 1000;
    this.mudo = o.mudo === true;
    this.medidor = o.cota === undefined ? null : new Medidor(o.cota);
    this.proprio = new Proprio(this);
    this.recomeco = o.prazos === undefined ? null : new Recomeco(this, o.prazos);
    this.#abertura = this.#abre();
    this.#abertura.catch(() => {});
  }
  ready(): Promise<void> { return this.#abertura; }
  conta(k: string): void { this.fatos[k] = (this.fatos[k] ?? 0) + 1; if (process.env['DIAG']) console.error(new Date().toISOString().slice(17, 23), this.id.slice(0, 4), k); }
  erro(onde: string, err: unknown): void {
    if (this.closing) return;
    if (err instanceof Mudou) { this.conta(err.message); return; }
    this.erros.push(`${onde}: ${(err as Error)?.message ?? err}`);
    if (process.env['DIAG'] || process.env['ERROS']) console.error(`   ERRO ${this.id.slice(0, 4)} ${onde}: ${(err as Error)?.stack}`);
  }

  // ── Abrir ─────────────────────────────────────────────────────────────────────────────

  async #abre(): Promise<void> {
    await this.store.ready();
    this.vista = this.store.get({ name: 'vista', active: false });
    this.cortes = this.store.get({ name: 'cortes', active: false });
    await Promise.all([this.vista.ready(), this.cortes.ready()]);
    this.local = await this.proprio.abre();
    this.key = this.#opcoes.chave ?? (await this.lembra<string>('chave').then((x) => (x === null ? null : Buffer.from(x, 'hex')))) ?? this.local.key;
    this.chave = hex(this.key);
    await this.guarda('chave', this.chave);
    for (const [k, v] of (await this.lembra<[string, MeuVoto][]>('votos')) ?? []) { this.#meusVotos.set(k, v); this.#votouAte = Math.max(this.#votouAte, Number(k.split('/')[0])); }
    for (const b of (await this.lembra<string[]>('provas')) ?? []) { const p = leProva(Buffer.from(b, 'base64')); if (p !== null) this.provas.set(p.writer, Buffer.from(b, 'base64')); }
    await this.recomeco?.abre();
    this.h = this.cortes.length;
    if (this.h > 0) {
      const l = await this.linha(this.h);
      this.#autor = deBytes(Buffer.from(l.b, 'base64'))!.autor;
      this.topo = l.t; this.n = l.n; this.#rol = Buffer.from(l.r, 'hex'); this.#pontasFirmes = new Map(l.p); this.#guardasEm = l.g;
      const andaram: Linha[] = [];
      let k = this.h;
      for (; k > 0; k--) { const x = await this.linha(k); if (x.f !== undefined) { for (const [w, n] of x.f) this.relogio.set(w, n); break; } andaram.push(x); }
      for (const x of andaram.reverse()) for (const [w, n] of deBytes(Buffer.from(x.b, 'base64'))!.relogio) this.relogio.set(w, n);
    }
    // Quem nunca escreveu nem confirmou nada aqui não tem voto de que se esquecer.
    if (this.h === 0 && this.local.length === 0) this.#ouve = null;
    // A ordem é gravada antes do corte. Quem fechou entre as duas gravações tem a mais, e refaz.
    if (this.vista.length > this.n) { await this.vista.truncate(this.n); this.conta('fechou no meio de um corte'); }
    this.#pontas = new Map(this.#pontasFirmes);
    void this.exclusivo(async () => {
      this.firme = await this.interpreta(this.n);
      this.#criador = this.firme.criador ?? '';
      this.#recentes.set(this.h, { e: this.firme, n: this.n });
      this.estados.set(this.n, this.firme);
      this.carregado = true;
      for (const w of this.relogio.keys()) this.#conhece(w);
      this.regDe(this.chave);
      this.#acompanha();
      this.#novaVotacao();
      this.#refazer = true;
    }).then(() => { this.toca(); }, (e) => { this.erro('abrir', e); });
    this.#agendaRonda();
  }
  /** O estado depois dos primeiros `n` registros da ordem, do zero. */
  async interpreta(n: number): Promise<Estado> {
    let e = inicial(this.key, this.rapido);
    for (let i = 0; i < n && !this.closing; i += 256) {
      const bs: Buffer[] = await Promise.all(Array.from({ length: Math.min(256, n - i) }, (_, k) => this.view.get(i + k)));
      for (const b of bs) e = passo(e, b.toString('hex', 0, 32), b.subarray(32), this.regra).estado;
    }
    return e;
  }
  async lembra<T>(k: string): Promise<T | null> { const b = await this.cortes.getUserData(k); return b === null ? null : (JSON.parse(b.toString()) as T); }
  async guarda(k: string, v: unknown): Promise<void> { if (!this.closing) await this.cortes.setUserData(k, Buffer.from(JSON.stringify(v))); }
  async linha(h: number): Promise<Linha> {
    const b: Buffer | null = await this.cortes.get(h - 1, { wait: false });
    if (b === null) throw new Mudou();
    return JSON.parse(b.toString()) as Linha;
  }
  /** Quando o corte `h` foi confirmado. */
  async quandoFoi(h: number): Promise<number> {
    if (h < 1 || h > this.h) return 0;
    const f = await this.#fechadoEm(h);
    return f.cert !== null ? quandoFoi(f.cert) : horaDaRodada(leRecomeco(f.corte.recomeco!)!.rodada);
  }
  async hashEm(h: number): Promise<string | null> { return h === 0 ? ZEROS : h === this.h ? this.topo : h > this.h ? null : (await this.linha(h)).t; }
  async #fechadoEm(h: number): Promise<Fechado> { const l = await this.linha(h); const bytes = Buffer.from(l.b, 'base64'); return { bytes, corte: deBytes(bytes)!, hash: l.t, cert: l.c }; }
  /** Uma lista de guardiões lida no lugar em que tinha de haver uma. */
  #mudaram(v: readonly string[] | null): readonly string[] { if (v === null) throw new Mudou(); return v; }
  /** Quem confirma o corte que vem depois do `h`. */
  async #guardasApos(h: number): Promise<readonly string[]> {
    const g = h === 0 ? 0 : h === this.h ? this.#guardasEm : (await this.linha(h)).g;
    return g === 0 ? (this.#criador === '' ? [] : [this.#criador]) : this.#mudaram((await this.#fechadoEm(g)).corte.guardas);
  }

  // ── Uma coisa de cada vez ─────────────────────────────────────────────────────────────

  /** Tudo o que muda a ordem passa por aqui, em fila. Dentro dela nunca se espera pela rede. */
  exclusivo<T>(f: () => Promise<T> | T): Promise<T> {
    const p = this.#cauda.then(() => { this.onde = f.toString().slice(0, 80); return f(); });
    void p.finally(() => { this.onde = ''; }).catch(() => {});
    this.#cauda = p.catch(() => {});
    return p;
  }
  toca(): void {
    this.#sujo = true;
    if (this.#agendado || this.closing) return;
    this.#agendado = true;
    setImmediate(() => { this.#agendado = false; void this.exclusivo(() => this.#passa()).catch((e) => { this.erro('passar', e); }); });
  }
  async #passa(): Promise<void> {
    if (this.closing || !this.carregado) return;
    const t = performance.now();
    while (this.#sujo && !this.closing) {
      this.#sujo = false;
      let [mudou, segue] = [false, false];
      while (await this.#avanca()) { mudou = true; if (performance.now() - t > 60) { this.#sujo = segue = this.fila.length > 0; break; } }
      // Quem está alcançando os outros não arruma o que falta confirmar a cada passo: só no fim.
      if (!segue && this.#incorpora()) mudou = true;
      if (segue) { this.emit('update'); this.toca(); return; }
      if (mudou) this.emit('update');
      if (await this.#vota()) this.#sujo = true;
      if (this.#sujo && performance.now() - t > 60) { this.toca(); return; }
    }
  }
  /** Põe em dia com o que já chegou. */
  async update(): Promise<void> { await this.#abertura; await this.exclusivo(() => this.#passa()); }

  // ── O que se lê ───────────────────────────────────────────────────────────────────────

  get length(): number { return this.n + this.prov.length; }
  get signedLength(): number { return this.n; }
  /** Com a parte provisória. */
  get ultimo(): Estado { return this.prov.at(-1)?.e ?? this.firme; }
  readonly view = ((o: Ordem) => ({
    get length(): number { return o.length; },
    get signedLength(): number { return o.n; },
    get byteLength(): number { return (o.vista.byteLength as number) + o.prov.reduce((s, x) => s + x.valor.length + 32, 0); },
    async get(i: number): Promise<Buffer> {
      const x = i < o.n ? undefined : o.prov[i - o.n];
      if (x === undefined) { const b: Buffer | null = await o.vista.get(i, { wait: false }); if (b === null) throw new Mudou(); return b; }
      return Buffer.concat([Buffer.from(x.w, 'hex'), x.valor]);
    },
    treeHash: (n: number): Promise<Buffer> => Hypercore.treeHashFromStorage(o.vista, n),
  }))(this);
  /** O resumo da ordem inteira, com a parte provisória. */
  async hash(): Promise<Buffer> { return this.prov.at(-1)?.rol ?? this.#rol; }
  get writer(): string { return hex(this.local.key); }
  get writable(): boolean {
    if (!this.carregado || this.closing) return false;
    const [w, e] = [this.writer, this.ultimo];
    return !this.#fora(w) && (e.escritores.has(w) || (e.seq === 0 && w === this.chave));
  }
  /** Quem confirma agora. */
  get guardas(): readonly string[] { return this.votacao?.guardas ?? []; }

  // ── Escrever ──────────────────────────────────────────────────────────────────────────

  /**
   * Volta depois de gravado no disco. `null`: um registro vazio. Uma função é chamada na hora de gravar, com a
   * vez garantida: o que leva um número em sequência tem de escolhê-lo ali, ou dois teriam o mesmo.
   */
  async append(v: Valor | (() => Valor | Promise<Valor>)): Promise<number> {
    await this.#abertura;
    await this.#alcancaOMeu();
    return this.exclusivo(async () => {
      this.#sujo = true;
      if (!this.carregado || this.closing) throw new Error('Not writable');
      if (this.#incorpora()) this.emit('update');
      if (!this.writable) throw new Error('Not writable');
      const [core, r] = [this.local, this.regDe(this.writer)];
      for (let i = 0; r.lidos < core.length && i < 2000 && !this.closing; i++) await dorme(2);
      const x = typeof v === 'function' ? await v() : v;
      const lista = (Array.isArray(x) ? x : [x]) as (Uint8Array | null)[];
      const i = core.length as number;
      // Um registro que viu todos os outros fica no fim da ordem: escrever não rearruma nada.
      const deps = [...this.#pontas].filter(([w, n]) => w !== r.w && n > 0);
      const ts = this.agora();
      const blocos = lista.map((x, k) => codifica(ts, k === 0 ? deps : [], x ?? Buffer.alloc(0)));
      await core.append(blocos);
      if (r.lidos === i) blocos.forEach((b, k) => { r.nos.push(decodifica(r.w, i + k, b)); });
      this.#pendentes.add(r);
      if (this.#incorpora()) this.emit('update');
      this.#mudou(r);
      this.toca();
      return core.length as number;
    });
  }
  /**
   * O número da próxima ação desta pessoa. A regra só aceita números que crescem, e contar as que já existem
   * não serve: quem voltou de um backup, ou acabou de trocar de registro, não sabe até onde já tinha ido, e a
   * mensagem nova seria recusada como repetida, em silêncio. O relógio sabe.
   */
  #numero = 0;
  numero(): number {
    let maior = Math.max(this.#numero, Math.floor(this.agora()) - 1);
    for (const [k, v] of this.ultimo.ds.lastAuthorSeq) if (v > maior && k.startsWith(this.id)) maior = v;
    return (this.#numero = maior + 1);
  }
  /** Quem voltou de um backup antigo busca nos outros o fim do próprio registro antes de escrever nele. */
  async #alcancaOMeu(): Promise<void> {
    const r = this.regs.get(this.writer);
    if (r === undefined) return;
    let [n, desde] = [r.lidos, Date.now()];
    while (r.conhecido > r.lidos && !this.closing && !this.provas.has(r.w)) {
      if (r.lidos !== n) { n = r.lidos; desde = Date.now(); }
      // Um vizinho pode mentir sobre o tamanho: não dá para esperar por ele para sempre.
      if (Date.now() - desde > 3000) { r.conhecido = r.lidos; return; }
      await dorme(10);
    }
  }

  // ── Ler o registro de cada um ─────────────────────────────────────────────────────────

  /** Parado: dele não entra mais nada além do que já está confirmado. */
  #fora(w: string): boolean { return this.provas.has(w) || this.firme.aposentados.has(w); }
  regDe(w: string): Registro {
    const ja = this.regs.get(w);
    if (ja !== undefined) return ja;
    const r = new Registro(w, w === this.writer ? this.local : this.#abreCore(w), this.relogio.get(w) ?? 0);
    this.regs.set(w, r);
    this.#conhece(w);
    for (const v of this.vizinhos) r.conhecido = Math.max(r.conhecido, v.tem.get(w)?.[0] ?? 0);
    this.#le(r);
    return r;
  }
  /** Os registros que se entregam a quem pedir. */
  #conhece(w: string): void { this.#dk.set(hex(crypto.discoveryKey(Buffer.from(w, 'hex'))), w); }
  #abreCore(w: string): any { return this.store.get({ key: Buffer.from(w, 'hex'), writable: false }); }
  /** Quem escreve muda com o estado: abre o registro de quem entrou. */
  #acompanha(): void {
    const e = this.ultimo;
    if (e.escritorDe === this.#seguidos) return;
    this.#seguidos = e.escritorDe;
    for (const w of e.escritores.keys()) { this.medidor?.conhece(w); this.#busca(this.regDe(w)); }
    for (const w of e.aposentados.keys()) if (!this.regs.has(w)) this.#conhece(w);
  }
  #le(r: Registro): void {
    r.core.on('append', () => { r.acorda(); });
    void this.#leitor(r, ++r.vez);
  }
  async #leitor(r: Registro, vez: number): Promise<void> {
    while (!this.closing && r.vez === vez) {
      try {
        await r.core.ready();
        const [de, tem] = [r.lidos, r.core.length as number];
        let ate = Math.min(tem, de + 128);
        if (this.carregado && this.#fora(r.w)) ate = Math.min(ate, Math.max(r.alvo, r.inicio));
        const paga = this.medidor !== null && !this.proprio.meu(r.w);
        if (paga) ate = this.medidor!.ate(r.w, de, ate, tem > 0 ? r.core.byteLength / tem : 0);
        if (ate <= de) { await r.espera(tem > de ? 500 : 0); continue; }
        if (r.baixa?.fim !== ate) { r.baixa?.faixa.destroy(); r.baixa = { fim: ate, faixa: r.core.download({ start: de, end: ate, linear: true }) }; }
        const pedidos: Promise<Buffer>[] = Array.from({ length: ate - de }, (_, k) => r.core.get(de + k));
        const bs: Buffer[] = [];
        pedidos.forEach((p, k) => { p.then((b) => { bs[k] = b; }, () => {}); });
        // Lê o que for chegando: se a conexão cai no meio, o que falta não segura o que veio antes dele.
        for (let k = 0; k < pedidos.length;) {
          await pedidos[k];
          await new Promise((f) => { setImmediate(f); });
          if (r.vez !== vez || r.lidos !== de + k || this.closing) break;
          let cheio = false;
          for (; bs[k] !== undefined; k++) {
            if (paga && !this.medidor!.paga(r.w, de + k, bs[k]!.length)) { cheio = true; break; }
            const x = decodifica(r.w, de + k, bs[k]!);
            r.nos.push(x);
            if (this.medidor !== null && x.deps.length > 0 && this.#deConfianca(r.w, de + k)) for (const w of this.medidor.cita(x.deps)) this.regs.get(w)?.acorda();
          }
          if (r.lidos >= r.conhecido) r.pedidoEm = 0;
          this.#pendentes.add(r);
          this.#mudou(r);
          this.toca();
          if (cheio) break;
        }
      } catch (e) {
        if (this.closing || r.vez !== vez) return;
        // A conexão caiu no meio, ou o registro está sendo trocado: tenta de novo.
        if (!/closed|cancel|clos/i.test((e as Error).message)) this.erro('ler', e);
        await r.espera(100);
      }
    }
  }
  /** Só o que alguém de confiança cita deixa de pagar cota. */
  #deConfianca(w: string, i: number): boolean {
    if (i < this.medidor!.isento(w) || w === this.chave || this.proprio.meu(w)) return true;
    if (!this.carregado) return false;
    const id = this.ultimo.escritores.get(w)?.identidade;
    return id !== undefined && this.#confia(id);
  }
  #confia(id: string): boolean {
    const e = this.ultimo;
    if (this.#confianca.de !== e && performance.now() - this.#confianca.em > 500) this.#confianca = { de: e, em: performance.now(), quem: confiaveisDe(e) };
    return this.#confianca.quem.has(id);
  }
  /** O resumo dos primeiros `n` registros de `w`, se este computador os tem. */
  async versao(w: string, n: number): Promise<string | null> {
    const r = this.regs.get(w) ?? (this.relogio.has(w) || this.firme?.aposentados.has(w) ? this.regDe(w) : undefined);
    if (r === undefined || n < 1) return null;
    try {
      await r.core.ready();
      if (r.core.length < n) return null;
      if (r.resumo?.n === n) return r.resumo.r;
      const vez = r.vez;
      const x = hex(await Hypercore.treeHashFromStorage(r.core, n));
      if (r.vez !== vez) return null;
      r.resumo = { n, r: x };
      return x;
    } catch { return null; }
  }

  // ── A parte provisória ────────────────────────────────────────────────────────────────

  /** O que um registro cita já está aqui? O fim de um registro parado não se espera. */
  #tem([w, n]: Ponta): boolean {
    if (n <= (this.relogio.get(w) ?? 0) || this.#fora(w)) return true;
    const r = this.regs.get(w);
    return r !== undefined && r.pronto >= n;
  }
  /**
   * Alguém citou um registro que daqui ainda não se conhece: pode ser de quem entrou e saiu enquanto este
   * computador estava longe. É preciso tê-lo para saber a ordem, ainda que nada nele valha.
   */
  #citado([w, n]: Ponta, por: string): void {
    const novo = !this.regs.has(w);
    const estranho = novo && !this.firme.escritores.has(w);
    if (estranho) {
      // Quem cita gente que não existe só segura o próprio registro: espera-se por poucos de cada vez.
      const raiz = this.regs.get(por)?.por || por;
      let esperando = 0;
      for (const x of this.regs.values()) if (x.por === raiz && x.pronto < x.conhecido) esperando++;
      if (esperando >= ESTRANHOS) return;
      this.medidor?.cobraDe(w, por);
      this.regDe(w).por = raiz;
    }
    const r = this.regDe(w);
    if (w !== this.writer && n > r.conhecido) r.conhecido = n;
    if (novo) this.#busca(r);
  }
  /** Os registros que acabaram de ficar completos, na ordem em que ficaram. */
  #completa(): Entrada[] {
    const novos: Entrada[] = [];
    for (let andou = true; andou;) {
      andou = false;
      for (const r of this.#pendentes) {
        if (this.#fora(r.w)) { this.#pendentes.delete(r); continue; }
        while (r.pronto < r.lidos) {
          const x = r.nos[r.pronto - r.inicio]!;
          const falta = x.deps.filter((d) => !this.#tem(d));
          if (falta.length > 0) { for (const d of falta.slice(0, 4 * ESTRANHOS)) this.#citado(d, r.w); break; }
          r.pronto++;
          novos.push(x);
          andou = true;
        }
        if (r.pronto >= r.lidos) this.#pendentes.delete(r);
      }
    }
    return novos;
  }
  /** `true` se a ordem mudou. */
  #incorpora(): boolean {
    let mudou = false;
    // Um registro pode trazer gente nova, e com ela registros que já estavam à espera.
    for (;;) {
      const novos = this.#completa();
      if (novos.length === 0 && !this.#refazer) break;
      let noFim = !this.#refazer;
      if (noFim) for (const x of novos) {
        if (!this.#vale(x.w)) continue;
        if (!this.#viuTudo(x) || !x.deps.every(([w, n]) => n <= (this.relogio.get(w) ?? 0) || this.#fora(w) || this.#vale(w))) { noFim = false; break; }
        this.#poe(x, x.w, x.valor);
        mudou = true;
        if (this.#entraram().some((w) => { this.#extras.add(w); const r = this.#abre1(w); return r.pronto > r.inicio; })) { noFim = false; break; }
      }
      if (!noFim && this.#refaz()) mudou = true;
      this.#acompanha();
    }
    if (this.prov.length === 0) this.#temOQueConfirmar = 0;
    else if (this.#temOQueConfirmar === 0) this.#temOQueConfirmar = performance.now();
    return mudou;
  }
  /**
   * Que registros contam para a ordem provisória: os de quem já está confirmado na comunidade; os que um
   * registro que conta citou; e os de quem um registro que conta fez entrar. Tem de sair só do que se tem, e
   * não da ordem em que chegou: quem abriu o registro de alguém cuja entrada depois deixou de valer não pode
   * ver uma ordem diferente de quem nunca o abriu.
   */
  readonly #extras = new Set<string>();
  #vale(w: string): boolean { return this.firme.escritores.has(w) || this.#extras.has(w) || (w === this.chave && this.firme.seq === 0); }
  /** Quem passou a escrever no último lugar da ordem provisória, e ainda não contava. */
  #entraram(): string[] {
    const [antes, agora] = [this.prov.at(-2)?.e ?? this.firme, this.ultimo];
    return antes.escritorDe === agora.escritorDe ? [] : [...agora.escritores.keys()].filter((w) => !this.#vale(w));
  }
  #abre1(w: string): Registro { this.medidor?.conhece(w); const r = this.regDe(w); this.#busca(r); return r; }
  #viuTudo(x: Entrada): boolean {
    for (const [w, n] of this.#pontas) {
      if (w === x.w || n <= (this.relogio.get(w) ?? 0)) continue;
      if (!x.deps.some((d) => d[0] === w && d[1] >= n)) return false;
    }
    return true;
  }
  #aponta(p: Map<string, number>, x: Entrada): void {
    for (const [w, n] of x.deps) { const y = p.get(w); if (y !== undefined && y <= n) p.delete(w); }
    p.set(x.w, x.i + 1);
  }
  #segue(antes: { e: Estado; rol: Buffer }, x: Entrada | null, w: string, valor: Buffer): Passada {
    this.interpretados++;
    const e = passo(antes.e, w, valor, this.regra).estado;
    return { x, w, valor, de: antes.e, e, rol: resumoDe(antes.rol, Buffer.from(w, 'hex'), valor) };
  }
  #poe(x: Entrada | null, w: string, valor: Buffer): void {
    const y = this.#segue(this.prov.at(-1) ?? { e: this.firme, rol: this.#rol }, x, w, valor);
    this.prov.push(y);
    this.estados.set(this.length, y.e);
    if (x !== null) this.#aponta(this.#pontas, x);
  }
  #comAutoridade(v: readonly Entrada[]): Entrada[] {
    const de = new Map<string, string | null>();
    for (const x of v) {
      if (x.acao === undefined) x.acao = acaoDe(x.valor);
      if (x.acao === null || !x.acao.manda) { x.autoridade = null; continue; }
      if (!de.has(x.acao.autor)) de.set(x.acao.autor, autoridadeDe(this.firme, x.acao.autor));
      x.autoridade = de.get(x.acao.autor)!;
    }
    return ordena(v);
  }
  /** Ordena de novo tudo o que não está confirmado, e só interpreta de novo do primeiro lugar que mudou. */
  #refaz(): boolean {
    this.#refazer = false;
    const antes = this.prov.map((y) => y.x ?? y.valor);
    // Registros com duas versões provadas param já, antes de tudo.
    const provas: { x: null; w: string; valor: Buffer }[] = [];
    for (const w of [...this.provas.keys()].sort()) if (this.firme.escritores.has(w)) provas.push({ x: null, w: ZEROS, valor: Buffer.concat([Buffer.from([TAG.prova]), this.provas.get(w)!]) });
    this.#extras.clear();
    const v: Entrada[] = [];
    let olha = [...this.regs.keys()].filter((w) => this.#vale(w));
    while (true) {
      // Um registro que conta traz os que ele cita.
      for (let w = olha.pop(); w !== undefined; w = olha.pop()) {
        const r = this.regs.get(w);
        if (r === undefined || this.#fora(w)) continue;
        for (let i = r.inicio; i < r.pronto; i++) {
          const x = r.nos[i - r.inicio]!;
          v.push(x);
          for (const [q, n] of x.deps) if (n > (this.relogio.get(q) ?? 0) && !this.#vale(q)) { this.#extras.add(q); olha.push(q); }
        }
      }
      const lista: { x: Entrada | null; w: string; valor: Buffer }[] = [...provas];
      for (const x of this.#comAutoridade(v)) lista.push({ x, w: x.w, valor: x.valor });
      let k = 0;
      while (k < lista.length && k < this.prov.length && (lista[k]!.x === null ? this.prov[k]!.x === null && lista[k]!.valor.equals(this.prov[k]!.valor) : lista[k]!.x === this.prov[k]!.x)) k++;
      for (let i = this.prov.length; i > k; i--) this.estados.delete(this.n + i);
      this.prov.length = k;
      this.#pontas = new Map(this.#pontasFirmes);
      for (const y of this.prov) if (y.x !== null) this.#aponta(this.#pontas, y.x);
      for (const y of lista.slice(k)) this.#poe(y.x, y.w, y.valor);
      // E traz quem ele fez entrar, mesmo que tenha saído logo depois: esses registros também entram na ordem.
      const novos = new Set<string>();
      let de = this.firme;
      for (const y of this.prov) { if (y.e.escritorDe !== de.escritorDe) for (const w of y.e.escritores.keys()) if (!this.#vale(w)) novos.add(w); de = y.e; }
      olha = [];
      for (const w of novos) { this.#extras.add(w); const r = this.#abre1(w); if (r.pronto > r.inicio) olha.push(w); }
      if (olha.length === 0) break;
    }
    return antes.length !== this.prov.length || antes.some((a, k) => { const y = this.prov[k]!; return y.x === null ? !(Buffer.isBuffer(a) && a.equals(y.valor)) : a !== y.x; });
  }
  /** Volta a conferir o que cada registro cita: o que está parado, ou o que está confirmado, mudou. */
  #reconfere(): void {
    for (const r of this.regs.values()) { r.pronto = r.inicio; if (r.nos.length > 0) this.#pendentes.add(r); }
    this.#refazer = true;
  }

  // ── Aplicar um corte ──────────────────────────────────────────────────────────────────

  /** O que um corte confirma, em ordem, e o estado depois. Função só dele e do corte anterior. */
  #calcula(f: { corte: Corte; hash: string }): Calculo {
    if (this.#calculado?.hash === f.hash) {
      const { c } = this.#calculado;
      // A conta vale, mas a ordem provisória pode ter mudado desde então: algo novo se pôs no meio. Tirar dela os
      // primeiros, como se ainda fossem estes, deixaria o resto apoiado num estado que não é o de ninguém.
      return c.comeco && !c.itens.every((y, k) => this.prov[k] === y) ? { ...c, comeco: false } : c;
    }
    const c = f.corte;
    const entradas: Entrada[] = [];
    const ate = new Map<string, number>();
    for (const [w, n] of c.relogio) { const r = this.regDe(w); ate.set(w, n); for (let i = r.inicio; i < n; i++) entradas.push(r.nos[i - r.inicio]!); }
    const total = entradas.length + c.provas.length;
    // Quase sempre é o começo da ordem provisória, que já está interpretado. Mas só se ela está em dia: a
    // ordem depende da autoridade de cada um, e o corte anterior pode tê-la mudado.
    const comeca = !this.#refazer && c.recomeco === null && total <= this.prov.length
      && c.provas.every((b, k) => this.prov[k]!.x === null && this.prov[k]!.valor.subarray(1).equals(b))
      && this.prov.slice(c.provas.length, total).every((y) => y.x !== null && y.x.i < (ate.get(y.w) ?? 0));
    let [itens, motivo]: [Passada[], string | null] = [this.prov.slice(0, total), null];
    if (!comeca) {
      itens = [];
      const poe = (x: Entrada | null, w: string, valor: Buffer): void => { itens.push(this.#segue(itens.at(-1) ?? { e: this.firme, rol: this.#rol }, x, w, valor)); };
      for (const b of c.provas) poe(null, ZEROS, Buffer.concat([Buffer.from([TAG.prova]), b]));
      for (const x of this.#comAutoridade(entradas)) poe(x, x.w, x.valor);
      if (c.recomeco !== null) { motivo = passo(itens.at(-1)?.e ?? this.firme, ZEROS, c.recomeco, this.regra).motivo; poe(null, ZEROS, c.recomeco); }
    }
    const pontas = new Map(this.#pontasFirmes);
    for (const y of itens) if (y.x !== null) this.#aponta(pontas, y.x);
    const r: Calculo = { itens, e: itens.at(-1)?.e ?? this.firme, pontas, comeco: comeca, motivo };
    this.#calculado = { hash: f.hash, c: r };
    return r;
  }

  /** Um corte vai até aqui no registro de `w`. `livre`: o que falta não paga cota. */
  #precisa(w: string, n: number, livre: boolean): Registro {
    const r = this.regDe(w);
    const mais = n > r.alvo;
    if (mais) r.alvo = n;
    if ((livre && this.medidor?.isenta(w, n) === true) || mais) r.acorda();
    return r;
  }
  /** Os registros deste corte estão todos aqui, e na versão dele? `troca`: vale trocar a versão que este computador tem. */
  async #temTudo(c: Corte, troca: boolean, livre: boolean): Promise<boolean> {
    let ok = true;
    for (const [w, n, resumo] of c.relogio) {
      const r = this.#precisa(w, n, livre);
      const tem = r.lidos >= n && (await this.versao(w, n)) === resumo;
      // O tempo de espera é por esta versão, até aqui: ter a que outra proposta pede não diz nada sobre esta.
      if (troca && r.falta !== `${n}/${resumo}`) { r.falta = `${n}/${resumo}`; r.faltaDesde = performance.now(); }
      if (tem) continue;
      ok = false;
      this.#busca(r);
      if (troca && (r.lidos >= n || performance.now() - r.faltaDesde > 500)) void this.#acerta(r, n, resumo);
    }
    return ok;
  }

  /** O próximo corte já confirmado, se tudo dele está aqui. */
  async #avanca(): Promise<boolean> {
    if (this.fila.length > 0 && (this.fila[0]!.corte.h !== this.h + 1 || this.fila[0]!.corte.anterior !== this.topo)) this.fila = [];
    let f = this.fila[0];
    if (f === undefined) {
      const d = this.votacao.decidido();
      const bytes = d === null ? null : this.#corpo(d.hash);
      if (d === null || bytes === null) return false;
      f = { bytes, corte: deBytes(bytes)!, hash: d.hash, cert: d.cert };
    }
    if (f.corte.recomeco !== null) {
      const { motivo } = this.#calcula(f);
      const r = leRecomeco(f.corte.recomeco)!;
      const nao = motivo ?? (this.#desmentido(r, this.topo, await this.quandoFoi(this.h)) ? 'os guardiões não tinham sumido' : (this.recomeco?.recusa(r, this.firme) ?? null));
      if (nao !== null) { this.conta(`não seguiu um recomeço: ${nao}`); this.#recusados.set(f.hash, { ate: Date.now() + 1000, mentira: nao === MENTIRA }); this.fila = []; this.#calculado = null; return false; }
    } else if (!(await this.#temTudo(f.corte, true, true))) return false;
    const x = this.#calcula(f);
    const guardas = guardioesDe(x.e);
    if (f.corte.guardas !== null ? f.corte.guardas.join() !== guardas.join() : this.guardas.join() !== guardas.join()) this.erro('corte', new Error(`a lista de guardiões do corte ${f.corte.h} não é a daqui`));
    await this.#aplica(f, x);
    this.fila.shift();
    return true;
  }

  async #aplica(f: Fechado, x: Calculo): Promise<void> {
    const c = f.corte;
    const de = c.relogio.map(([w]): [string, number] => [w, this.relogio.get(w) ?? 0]);
    // Antes do corte: se o app fechar entre as duas gravações, o mesmo corte passa por aqui de novo.
    await this.proprio.confirmou(x.itens.map((y, k) => ({ w: y.w, valor: y.valor, antes: k === 0 ? this.firme : x.itens[k - 1]!.e })));
    if (x.itens.length > 0) await this.vista.append(x.itens.map((y) => Buffer.concat([Buffer.from(y.w, 'hex'), y.valor])));
    if (this.janela !== null) await this.janela();
    for (const [w, n] of c.relogio) this.relogio.set(w, Math.max(n, this.relogio.get(w) ?? 0));
    if (this.#criador === '') this.#criador = x.e.criador ?? '';
    const rol = x.itens.at(-1)?.rol ?? this.#rol;
    const g = c.guardas === null ? this.#guardasEm : c.h;
    const l: Linha = { b: f.bytes.toString('base64'), t: f.hash, c: f.cert, de, n: this.n + x.itens.length, r: hex(rol), p: [...x.pontas], g, q: Date.now(), ...(c.h % FOTO === 0 ? { f: [...this.relogio] } : {}) };
    await this.cortes.append(Buffer.from(JSON.stringify(l)));
    // Dali em diante, nada pode falhar.
    const parou = x.e.aposentados !== this.firme.aposentados;
    const mandam = x.e.ds.members !== this.firme.ds.members || x.e.ds.roles !== this.firme.ds.roles || x.e.escritorDe !== this.firme.escritorDe || this.#extras.size > 0;
    if (c.h > this.#votouAte && f.cert?.sigs.some((s) => s[0] === this.id) === true) { this.#votouAte = c.h; this.#ouve = performance.now(); this.conta('não se lembrava de ter votado'); }
    this.h = c.h; this.topo = f.hash; this.n = l.n; this.#autor = c.autor; this.#rol = rol; this.#guardasEm = g; this.firme = x.e; this.#pontasFirmes = x.pontas;
    for (const [w, n] of c.relogio) {
      const r = this.regs.get(w)!;
      if (n <= r.inicio) continue;
      r.nos.splice(0, n - r.inicio);
      r.inicio = n; r.pronto = Math.max(r.pronto, n);
    }
    if (x.comeco) this.prov.splice(0, x.itens.length);
    const solta = x.comeco && this.prov[0] !== undefined && this.prov[0].de !== this.firme;
    if (solta) this.erro('corte', new Error('a ordem provisória não partia deste corte'));
    if (!x.comeco || solta) { this.prov = []; this.estados.clear(); }
    this.estados.set(this.n, this.firme);
    if (parou || !x.comeco || solta) this.#reconfere();
    else if (this.prov.length > 0) this.#refazer ||= mandam;
    else this.#pontas = new Map(x.pontas);
    this.#calculado = null;
    this.#recentes.set(this.h, { e: this.firme, n: this.n });
    this.#recentes.delete(this.h - RECENTES);
    if (this.estados.size > 1024) for (const k of this.estados.keys()) if (k < this.n - 8) this.estados.delete(k);
    this.#ultimoCorte = performance.now();
    this.#temOQueConfirmar = this.prov.length > 0 ? performance.now() : 0;
    this.#acompanha();
    this.#novaVotacao();
    if (c.recomeco !== null) this.conta('seguiu um recomeço');
    this.emit('corte');
    if (this.fila.length < 2) this.#dizOndeEstou();
  }

  // ── Votar ─────────────────────────────────────────────────────────────────────────────

  #novaVotacao(): void {
    const guardas = this.h === 0 ? (this.#criador === '' ? [] : [this.#criador]) : guardioesDe(this.firme);
    this.votacao = new Votacao(this.key, this.h + 1, this.topo, guardas, this.#autor);
    this.#ruins.clear();
    this.#rodadaDesde = 0;
    const meu = this.#meusVotos.get(`${this.h + 1}/${this.topo}`);
    this.#rodada = meu?.p?.r ?? 0;
    if (meu !== undefined) {
      if (meu.a !== null && meu.b !== null) this.#guardaCorpo(meu.a.corte, Buffer.from(meu.b, 'base64'));
      this.votacao.recebe(this.#assinaVoto(meu.p, meu.a));
    }
    const f = this.#futuros;
    this.#futuros = { votos: [], ofertas: [] };
    if (f.votos.length > 0 || f.ofertas.length > 0) this.#recebeAcordo(f.votos, f.ofertas, null);
  }
  /** Antes do primeiro corte, quem confirma é quem criou: o autor do primeiro registro da comunidade. */
  #conheceCriador(): void {
    if (this.#criador !== '') return;
    const r = this.regs.get(this.chave);
    const a = r === undefined || r.inicio > 0 || r.nos.length === 0 ? null : acaoDe(r.nos[0]!.valor);
    if (a === null) return;
    this.#criador = a.autor;
    if (this.h === 0) this.#novaVotacao();
  }
  #assinaVoto(p: Cedula | null, a: Aceite | null): Voto {
    const v = { h: this.h + 1, anterior: this.topo, prometido: p, aceito: a, id: this.id };
    return { ...v, sig: hex(assina(textoDoVoto(this.key, v), this.par)) };
  }
  /**
   * O conteúdo de um corte em que alguém votou. Quem aceitou guarda o conteúdo junto com o voto: se todos
   * reabrissem lembrando só do nome dele, ninguém poderia repeti-lo, e a votação não acabaria nunca.
   */
  readonly #corpos = new Map<string, Buffer>();
  #pedindoCorpo = false;
  #corpo(hash: string): Buffer | null {
    const b = this.votacao.corpo(hash)?.bytes ?? this.#corpos.get(hash);
    if (b !== undefined) return b;
    if (this.#pedindoCorpo) return null;
    this.#pedindoCorpo = true;
    void (async () => {
      for (const v of [...this.vizinhos]) {
        const x = Buffer.from((await v.pede<string>('corpo', { x: hash }, 1000)) ?? '', 'base64');
        if (deBytes(x) === null || hashDoCorte(this.key, x) !== hash) continue;
        this.#guardaCorpo(hash, x);
        return;
      }
      await dorme(this.aviso);
    })().catch(() => {}).finally(() => { this.#pedindoCorpo = false; this.toca(); });
    return null;
  }
  #guardaCorpo(hash: string, b: Buffer): void {
    this.#corpos.delete(hash);
    this.#corpos.set(hash, b);
    while (this.#corpos.size > 16) this.#corpos.delete(this.#corpos.keys().next().value!);
  }
  /** Grava antes de dizer: quem esquece o que prometeu pode prometer o contrário. */
  async #publica(p: Cedula | null, a: Aceite | null, o: Oferta | null = null): Promise<void> {
    const v = this.#assinaVoto(p, a);
    this.#meusVotos.delete(`${v.h}/${v.anterior}`);
    const b = a === null ? null : (this.votacao.corpo(a.corte)?.bytes ?? o?.bytes ?? this.#corpos.get(a.corte) ?? null);
    if (a !== null && b !== null) this.#guardaCorpo(a.corte, b);
    this.#meusVotos.set(`${v.h}/${v.anterior}`, { p, a, b: b?.toString('base64') ?? null });
    this.#votouAte = Math.max(this.#votouAte, v.h);
    while (this.#meusVotos.size > 8) this.#meusVotos.delete(this.#meusVotos.keys().next().value!);
    await this.guarda('votos', [...this.#meusVotos]);
    this.votacao.recebe(v);
    if (o !== null) this.votacao.recebeOferta(o);
    this.espalha('acordo', { votos: [v], ofertas: o === null ? [] : [fora(o)] });
  }
  #aceita(o: Oferta, prometido: Cedula | null, minha: boolean): Promise<void> {
    const hora = Math.floor(this.agora());
    const a: Aceite = { c: o.c, corte: o.hash, hora, sig: hex(assina(textoDoAceite(this.key, o.hash, o.c, hora), this.par)) };
    return this.#publica(prometido !== null && comparaCedula(prometido, o.c) > 0 ? prometido : o.c, a, minha ? o : null);
  }
  #oferta(c: Cedula, bytes: Buffer, contaram: readonly Voto[]): Oferta { return { c, bytes, contaram, corte: deBytes(bytes)!, hash: hashDoCorte(this.key, bytes) }; }

  /** O começo da ordem provisória, como corte. */
  async #monta(): Promise<Buffer | null> {
    if (this.prov.length === 0) return null;
    const ate = new Map<string, number>();
    const paradas = new Set<string>();
    let itens = this.prov.slice(0, LIMITE);
    // Uma pessoa pode ter citado um registro que depois se provou ter duas versões, e que ainda nem está
    // confirmado como de alguém: o corte vai até antes disso, e no próximo a prova já cabe.
    const fim = itens.findIndex((y) => {
      if (y.x === null) { paradas.add(leProva(y.valor.subarray(1))!.writer); return false; }
      if (this.#aberto(y.x, ate, paradas) !== null) return true;
      ate.set(y.w, y.x.i + 1);
      return false;
    });
    let provas = itens.filter((y) => y.x === null).map((y) => y.valor.subarray(1));
    if (fim === 0) {
      const p = this.provas.get(this.#aberto(itens[0]!.x!, ate, paradas)!);
      if (p === undefined) return null;
      provas = [p];
    }
    if (fim >= 0) itens = itens.slice(0, fim);
    const relogio: Item[] = [];
    for (const w of [...ate.keys()].sort()) { const r = await this.versao(w, ate.get(w)!); if (r === null) return null; relogio.push([w, ate.get(w)!, r]); }
    const guardas = guardioesDe(itens.at(-1)?.e ?? this.firme);
    return emBytes({ h: this.h + 1, anterior: this.topo, autor: this.id, relogio, provas, guardas: guardas.join() === this.guardas.join() ? null : guardas, recomeco: null });
  }
  /** O primeiro registro que `x` cita e que o corte não traz. */
  #aberto(x: Entrada, ate: ReadonlyMap<string, number>, paradas: ReadonlySet<string>): string | null {
    return x.deps.find(([w, n]) => n > Math.max(ate.get(w) ?? 0, this.relogio.get(w) ?? 0) && !paradas.has(w) && !this.firme.aposentados.has(w))?.[0] ?? null;
  }
  /** Este corte é o que eu também confirmaria? `null`: ainda falta algo para saber. */
  async #confere(o: Oferta): Promise<boolean | null> {
    if (this.mente) return true;
    if (this.#ruins.has(o.hash)) return false;
    const c = o.corte;
    const nao = (porque: string): false => { this.#ruins.add(o.hash); this.conta(`recusou um corte: ${porque}`); return false; };
    if (c.relogio.length + c.provas.length === 0) return nao('vazio');
    const paradas = new Set<string>();
    let antes = '';
    for (const b of c.provas) {
      const p = leProva(b);
      if (p === null || p.writer <= antes || this.firme.aposentados.has(p.writer)) return nao('prova que não serve');
      paradas.add(antes = p.writer);
      void this.recebeProva(b);
    }
    antes = '';
    const ate = new Map<string, number>();
    let total = 0;
    for (const [w, n] of c.relogio) {
      if (w <= antes || n <= (this.relogio.get(w) ?? 0) || this.firme.aposentados.has(w) || paradas.has(w)) return nao('relógio que não serve');
      ate.set(antes = w, n);
      total += n - (this.relogio.get(w) ?? 0);
    }
    if (total > 2 * LIMITE) return nao('grande demais');
    // Quem propõe ainda não provou nada: só não paga cota o que alguém de confiança propõe. Senão bastaria ter a vez
    // de propor para fazer todos baixarem uma enchente.
    if (!(await this.#temTudo(c, this.votacao.obrigada(o), this.#confia(o.c.id)))) return null;
    for (const [w, n] of c.relogio) {
      const r = this.regDe(w);
      for (let i = r.inicio; i < n; i++) if (this.#aberto(r.nos[i - r.inicio]!, ate, paradas) !== null) return nao('falta o que um registro cita');
    }
    const guardas = guardioesDe(this.#calcula(o).e);
    if (c.guardas === null ? guardas.join() !== this.guardas.join() : guardas.join() !== c.guardas.join()) return nao('outra lista de guardiões');
    return true;
  }
  /** Um passo da votação. `true` se fez algo. */
  async #vota(): Promise<boolean> {
    this.#conheceCriador();
    const v = this.votacao;
    // O próximo corte já está confirmado e só falta baixar algo dele: não há mais o que votar nesta altura.
    if (this.cala || this.fila.length > 0 || !v.guardas.includes(this.id) || v.decidido() !== null) return false;
    if (this.#ouve !== null) {
      // Quem voltou de um backup pode ter votado nesta altura e não se lembrar. Os outros lembram.
      const falta = this.#ouve + 2 * this.aviso - performance.now();
      if (falta > 0 && this.vizinhos.size > 0) { this.#acordaEm(falta); return false; }
      this.#ouve = null;
    }
    const meu = v.votos.get(this.id);
    let [prometido, aceito] = [meu?.prometido ?? null, meu?.aceito ?? null];
    // 1. Aceitar a proposta da rodada mais nova, se nada do que prometi impede.
    for (const o of v.emOrdem()) {
      if (aceito !== null && comparaCedula(o.c, aceito.c) <= 0) break;
      if (o.c.r === 0 ? prometido !== null : prometido !== null && comparaCedula(o.c, prometido) < 0) continue;
      if ((await this.#confere(o)) === true) { await this.#aceita(o, prometido, false); return true; }
    }
    // Quem abriu uma rodada pode ter recebido algo que ainda não chegou aqui: a vez dele também conta.
    const pendente = this.#temOQueConfirmar > 0 || v.ofertas.size > 0 || v.aberta(Infinity) !== null;
    const falta = this.#passaRodada(pendente);
    // 2. Prometer a quem abriu a rodada em que estou, ou uma anterior. Nunca a uma que ainda não é hora de abrir.
    const aberta = v.aberta(this.#rodada);
    if (aberta !== null && aberta.id !== this.id && (prometido === null || comparaCedula(aberta, prometido) > 0)) { await this.#publica(aberta, aceito); return true; }
    // 3. A rodada é minha: com a maioria prometida, propor.
    if (prometido !== null && prometido.r > 0 && prometido.id === this.id && (aceito === null || comparaCedula(aceito.c, prometido) < 0)) {
      let contaram = v.prometeram(prometido);
      while (contaram.length >= v.maioria) {
        const f = obrigado(contaram, v.guardas.length);
        let bytes = f === null ? await this.#monta() : this.#corpo(f);
        if (f !== null) {
          // Conferir também busca o que falta, e troca a versão de um registro se for preciso.
          const vale = bytes === null ? null : await this.#confere(this.#oferta(prometido, bytes, contaram));
          if (vale === null && this.#esperaPor(contaram.filter((x) => x.aceito?.corte === f).map((x) => x.id))) { this.#acordaEm(Math.min(falta, 250)); return false; }
          if (vale === true) for (const x of contaram) if (x.aceito?.corte === f) this.#alegou.delete(x.id);
          if (vale !== true) bytes = null;
        }
        if (bytes !== null) { await this.#aceita(this.#oferta(prometido, bytes, contaram), prometido, true); return true; }
        if (f === null) break;
        // O que alguém alega ter aceitado obrigaria a repetir algo que ninguém mostra, ou que não se sustenta: refaz a conta
        // sem ele. Não há risco: o que ganhou de verdade foi aceito pela maioria, e sem ela não sobra outra. Quem aceitou
        // algo que já não podia ganhar continua contando, ou três propostas da mesma pessoa parariam o grupo.
        contaram = contaram.filter((x) => x.aceito?.corte !== f);
      }
    }
    if (!pendente) return false;
    // 4. Quem montou o corte anterior propõe direto.
    if (prometido === null && aceito === null && v.primeiro === this.id) {
      const espera = this.#ultimoCorte + this.ack - performance.now();
      if (espera > 0) { this.#acordaEm(Math.min(espera, falta)); return false; }
      const bytes = await this.#monta();
      if (bytes !== null) { await this.#aceita(this.#oferta({ r: 0, id: this.id }, bytes, []), null, true); return true; }
    }
    // 5. Ninguém confirmou no prazo, e a vez é minha: abrir a rodada.
    if (this.#rodada > (prometido?.r ?? 0) && v.dono(this.#rodada) === this.id) {
      this.conta('abriu outra rodada');
      await this.#publica({ r: this.#rodada, id: this.id }, aceito);
      return true;
    }
    this.#acordaEm(falta);
    return false;
  }
  /**
   * Desde quando se espera pelo que cada guardião diz ter aceitado. É por guardião, e atravessa os cortes: quem
   * alega coisas que nunca aparecem gasta a espera uma vez só, por mais que mude a alegação.
   */
  readonly #alegou = new Map<string, number>();
  #esperaPor(quem: readonly string[]): boolean {
    const agora = performance.now();
    for (const id of quem) if (!this.#alegou.has(id)) this.#alegou.set(id, agora);
    return quem.some((id) => agora - this.#alegou.get(id)! < 2000);
  }
  /** Em que rodada este computador está, e desde quando. */
  #rodada = 0;
  #rodadaDesde = 0;
  /**
   * Cada um passa para a rodada seguinte quando o próprio prazo vence, ou quando a maioria já passou. Devolve
   * quanto falta.
   */
  #passaRodada(pendente: boolean): number {
    const [v, agora] = [this.votacao, performance.now()];
    if (!pendente) { this.#rodadaDesde = 0; return Infinity; }
    if (this.#rodadaDesde === 0) this.#rodadaDesde = agora;
    const maioria = v.rodadaDaMaioria();
    if (maioria > this.#rodada) { this.#rodada = maioria; this.#rodadaDesde = agora; }
    const falta = this.#rodadaDesde + this.#paciencia() - agora;
    if (falta > 0) return falta;
    this.#rodada++;
    this.#rodadaDesde = agora;
    return this.#paciencia();
  }
  /**
   * Quanto esperar pela rodada em que se está. Com a maioria por perto, pouco, e menos ainda se o dono dela não
   * está. Sem a maioria, muito: guardiões que nunca se encontram e abrem rodadas novas a cada visita desfariam
   * a do outro para sempre. A espera cresce a cada volta do rodízio, sem teto: é o que faz quem ficou rodadas
   * atrás alcançar os outros.
   */
  #paciencia(): number {
    const v = this.votacao;
    const perto = this.#aoAlcance();
    if (v.guardas.filter((id) => perto.has(id)).length < v.maioria) return this.recomeco?.prazos.lento ?? 6 * 3_600_000;
    const base = Math.max(4 * this.ack, 400) * (1 + Math.floor(this.#rodada / v.guardas.length));
    return perto.has(v.dono(this.#rodada)) ? base : base / 2;
  }
  /** Que guardiões dá para alcançar agora, direto ou por meio de alguém, e há quanto tempo se soube de cada um. */
  #aoAlcance(): Map<string, number> {
    const agora = performance.now();
    const r = new Map<string, number>();
    for (const id of this.votacao.guardas) { const ha = agora - (this.#ouvi.get(id) ?? -Infinity); if (ha < 60 * this.aviso) r.set(id, Math.ceil(ha)); }
    for (const id of [this.id, ...[...this.vizinhos].map((x) => x.deQuem)]) if (this.votacao.guardas.includes(id)) r.set(id, 0);
    return r;
  }
  #viu(id: string, ha: number): void { if (ha >= 0 && this.votacao.guardas.includes(id)) this.#ouvi.set(id, Math.max(this.#ouvi.get(id) ?? -Infinity, performance.now() - ha)); }
  #acordaEm(ms: number): void {
    if (this.#relogioDoVoto !== null) clearTimeout(this.#relogioDoVoto);
    this.#relogioDoVoto = setTimeout(() => { this.#relogioDoVoto = null; this.toca(); }, Math.min(ms, 2 ** 30) + 1);
  }
  readonly #repassou = new Map<string, { resta: number; em: number }>();
  #podeRepassar(id: string): boolean {
    const agora = performance.now();
    const c = this.#repassou.get(id) ?? { resta: 30, em: agora };
    c.resta = Math.min(30, c.resta + (agora - c.em) / 100) - 1;
    c.em = agora;
    this.#repassou.set(id, c);
    if (c.resta >= 0) return true;
    c.resta = 0;
    return false;
  }
  #recebeAcordo(votos: readonly Voto[], ofertas: readonly Oferta[], de: Vizinho | null): void {
    const [vs, os]: [Voto[], Oferta[]] = [[], []];
    const v = this.votacao;
    for (const x of votos) {
      if (v.recebe(x)) { vs.push(x); this.#viu(x.id, 0); } else if (x?.h > v.h && x.h <= v.h + 2 && this.#futuros.votos.length < 64) this.#futuros.votos.push(x);
    }
    for (const o of ofertas) { if (v.recebeOferta(o)) os.push(o); else if (o.corte.h > v.h && o.corte.h <= v.h + 2 && this.#futuros.ofertas.length < 16) this.#futuros.ofertas.push(o); }
    if (vs.length === 0 && os.length === 0) return;
    // Uma proposta viaja sempre com o aceite de quem propôs: sem ele, ninguém a aceitaria.
    for (const o of os) { const a = v.votos.get(o.c.id); if (a !== undefined && !vs.includes(a)) vs.push(a); }
    // Um guardião que muda de voto sem parar não faz o grupo inteiro repassar tudo: o resto vai na próxima ronda.
    const repassa = vs.filter((x) => os.some((o) => o.c.id === x.id) || this.#podeRepassar(x.id));
    if (repassa.length + os.length > 0) this.espalha('acordo', { votos: repassa, ofertas: os.map(fora) }, de);
    this.toca();
  }

  // ── Duas versões do mesmo registro ────────────────────────────────────────────────────

  /** O vizinho tem `n` registros de `w`, com outro resumo: procura onde começou a diferença. */
  async #investiga(w: string, n: number, v: Vizinho): Promise<void> {
    const pausa = v.pausas.get(w);
    if (this.mudo || this.provas.has(w) || this.#investigando.has(w) || (pausa !== undefined && Date.now() < pausa.ate)) return;
    this.#investigando.add(w);
    try {
      let [igual, diferente] = [0, n];
      while (diferente - igual > 1) {
        const m = (igual + diferente) >> 1;
        const [a, b] = await Promise.all([this.versao(w, m), v.pede<string>('hash', { w, n: m })]);
        if (a === null || b === null) return;
        if (a === b) igual = m; else diferente = m;
      }
      const dele = await v.pede<string>('comeco', { w, n: diferente });
      if (dele === null) return;
      const p = monta(Buffer.from(w, 'hex'), await comeco(this.regDe(w).core, diferente), Buffer.from(dele, 'base64'));
      // Um vizinho que inventa diferença não consegue assinar por outro: não sai prova nenhuma.
      if (await this.recebeProva(p)) { this.conta('achou a diferença'); return; }
      const k = (pausa?.n ?? 0) + 1;
      v.pausas.set(w, { n: k, ate: Date.now() + Math.min(30_000, 100 * 2 ** k) });
    } catch { /* o vizinho saiu, ou o registro está sendo trocado */ } finally { this.#investigando.delete(w); }
  }
  /** `true` se é nova. Dali em diante o registro para, já na ordem provisória; o próximo corte confirma. */
  async recebeProva(bytes: Buffer): Promise<boolean> {
    if (this.mudo || !this.carregado) return false;
    const p = leProva(bytes);
    if (p === null) { this.conta('prova falsa recusada'); return false; }
    if (this.provas.has(p.writer) || this.firme.aposentados.has(p.writer)) return false;
    // Qualquer um fabrica provas verdadeiras contra registros que ele mesmo inventou. Só interessa a de um
    // registro daqui; pode ser que a entrada da pessoa ainda não tenha chegado, e aí tenta-se de novo.
    if (!this.regs.has(p.writer)) {
      if (!this.#talvez.some((x) => x.equals(bytes))) this.#talvez = [...this.#talvez.slice(-15), bytes];
      return false;
    }
    this.provas.set(p.writer, bytes);
    this.conta('parou um registro com duas versões');
    void this.exclusivo(async () => { await this.guarda('provas', [...this.provas.values()].map((b) => b.toString('base64'))); this.#reconfere(); }).then(() => { this.toca(); }, () => {});
    this.espalha('acordo', { votos: [], ofertas: [], provas: [bytes.toString('base64')] });
    return true;
  }
  /** Um corte fixou outra versão deste registro, ou uma mais longa que a daqui não alcança: busca a dele. */
  async #acerta(r: Registro, n: number, resumo: string): Promise<void> {
    if (r.acertando || this.closing) return;
    r.acertando = true;
    try {
      for (const v of [...this.vizinhos].sort(() => Math.random() - 0.5)) {
        const b = await v.pede<string>('comeco', { w: r.w, n });
        if (b === null) continue;
        const dele = Buffer.from(b, 'base64');
        const lido = leComeco(Buffer.from(r.w, 'hex'), dele);
        if (lido?.length !== n || lido.resumo.toString('hex') !== resumo) continue;
        const meus = r.core.length as number;
        let m = Math.min(meus, n);
        // Aqui ainda não há nada dele: é só baixar.
        if (m === 0 && r.paradoHa < DESISTE) { this.#liga(r, v); return; }
        if (m > 0) {
          let [a, x] = [await this.versao(r.w, m), m === n ? resumo : await v.pede<string>('hash', { w: r.w, n: m })];
          if (x === null) continue;
          // Igual até ali, mas a daqui pode ter crescido com o fim de uma terceira versão: aí ninguém honesto
          // consegue mais trocar nada deste registro com este computador.
          if (a === x && meus > n) {
            const [b2, x2] = [await this.versao(r.w, meus), await v.pede<string>('hash', { w: r.w, n: meus })];
            if (b2 !== null && x2 !== null && b2 !== x2) { [m, a, x] = [meus, b2, x2]; }
          }
          // A daqui é a mesma, só mais curta: falta baixar. Sem todos os blocos, nem sempre dá para calcular o
          // resumo; se continuar assim, é que quem duplicou nunca vai entregar o meio.
          // E se só a daqui sabe de um fim que ninguém mostra, os outros, mais curtos, não conseguem completá-la.
          if ((a === x && (meus <= n || r.lidos >= n || r.paradoHa < DESISTE)) || (a === null && r.paradoHa < DESISTE)) { this.#liga(r, v); return; }
          // Duas versões assinadas, e a daqui vai ser jogada fora: é agora ou nunca que se prova. Sem a prova,
          // o que alguém escreveu citando a versão que some esperaria por ela para sempre.
          if (a !== null && a !== x) {
            const meu = await comeco(r.core, m);
            const outro = m === n ? dele : Buffer.from((await v.pede<string>('comeco', { w: r.w, n: m })) ?? '', 'base64');
            await this.recebeProva(monta(Buffer.from(r.w, 'hex'), meu, outro));
          }
        }
        if (process.env['DIAG']) console.error(`   troca ${r.w.slice(0, 4)} n=${n} m=${m} lidos=${r.lidos} core=${r.core.length} contíguo=${r.core.contiguousLength} falta há ${Math.round(performance.now() - r.faltaDesde)}`);
        await this.exclusivo(() => this.#trocaVersao(r, dele));
        return;
      }
    } catch (e) { this.erro('acertar a versão', e); } finally { r.acertando = false; }
  }
  /** Joga fora a versão daqui e fixa a outra pela prova assinada. Só este registro: o resto da cópia fica. */
  async #trocaVersao(r: Registro, dele: Buffer): Promise<void> {
    if (this.closing) return;
    if (this.proprio.meu(r.w)) await this.proprio.resgata(r.w);
    this.conta('trocou a versão de um registro');
    r.vez++;
    r.baixa?.faixa.destroy(); r.baixa = null;
    r.acorda();
    await this.store.purge(Buffer.from(r.w, 'hex'), { force: true });
    r.core = this.#abreCore(r.w);
    await r.core.ready();
    await r.core.applyProof(paraOHypercore(dele));
    r.nos = []; r.resumo = null; r.pronto = r.inicio; r.falta = ''; r.faltaDesde = 0; r.pedidoEm = 0; r.andou = { n: -1, em: 0, religou: 0 };
    for (const v of this.vizinhos) v.pedi.delete(r.w);
    this.#le(r);
    this.#reconfere();
    this.#busca(r);
    this.toca();
    // O começo do registro foi junto. Ninguém aqui precisa dele para seguir, mas quem chegar pode pedir.
    void this.inteiro(r.w, this.relogio.get(r.w) ?? 0).catch(() => {});
  }

  // ── Acertar as cadeias ────────────────────────────────────────────────────────────────

  /** Confere uma sequência de cortes que chegou de fora, só pelas assinaturas. `null`: não presta. */
  #leCadeia(v: unknown, h: number, anterior: string, guardas: readonly string[]): Fechado[] | null {
    if (!Array.isArray(v)) return null;
    const r: Fechado[] = [];
    for (const x of v as { b: string; c: Certificado | null }[]) {
      const bytes = Buffer.from(String(x?.b), 'base64');
      const corte = deBytes(bytes);
      if (corte === null || corte.h !== ++h || corte.anterior !== anterior) return null;
      const hash = hashDoCorte(this.key, bytes);
      if (corte.recomeco === null ? !certificadoBom(this.key, hash, x.c, guardas) : !recomecoBom(corte)) return null;
      r.push({ bytes, corte, hash, cert: corte.recomeco === null ? x.c : null });
      anterior = hash;
      guardas = corte.guardas ?? guardas;
    }
    return r;
  }
  async #guardasDaFila(): Promise<readonly string[]> { return this.fila.findLast((f) => f.corte.guardas !== null)?.corte.guardas ?? this.#guardasApos(this.h); }
  /** O vizinho está à frente: busca os cortes que faltam. Se não encaixam nos daqui, compara as duas cadeias. */
  async #sincroniza(v: Vizinho): Promise<void> {
    if (v.ocupado || !this.carregado || this.closing) return;
    v.ocupado = true;
    try {
      while (v.vivo && !this.closing) {
        this.#conheceCriador();
        const [h, topo] = [this.fila.at(-1)?.corte.h ?? this.h, this.fila.at(-1)?.hash ?? this.topo];
        if (v.h <= h || this.fila.length > 4096) return;
        // Quem chega precisa primeiro saber quem criou a comunidade.
        if (this.#criador === '') { this.#busca(this.regDe(this.chave)); await dorme(20); if (this.closing) return; continue; }
        const r = await v.pede<{ b: string }[]>('cortes', { de: h + 1, n: 128 }, 10_000);
        if (r === null || r.length === 0) return;
        if ((this.fila.at(-1)?.hash ?? this.topo) !== topo) continue;
        const primeiro = deBytes(Buffer.from(String(r[0]?.b), 'base64'));
        if (primeiro !== null && primeiro.anterior !== topo) { await this.#compara(v); return; }
        const guardas = await this.#guardasDaFila();
        // A cadeia daqui pode ter sido trocada durante a leitura, e estes seriam os guardiões de outra.
        if ((this.fila.at(-1)?.hash ?? this.topo) !== topo) continue;
        const lidos = this.#leCadeia(r, h, topo, guardas);
        if (lidos === null) { this.conta('cadeia que não presta'); return; }
        const nao = this.#recusados.get(lidos[0]?.hash ?? '');
        if (nao?.mentira === true) v.mentira = this.topo;
        if ((nao?.ate ?? 0) > Date.now() || (this.fila.at(-1)?.hash ?? this.topo) !== topo) return;
        this.fila.push(...lidos);
        this.#prepara(lidos);
        this.toca();
      }
    } finally { v.ocupado = false; }
  }
  /** Já pede tudo de que estes cortes vão precisar. */
  #prepara(v: readonly Fechado[]): void {
    const ate = new Map<string, number>();
    for (const f of v) for (const [w, n] of f.corte.relogio) ate.set(w, n);
    for (const [w, n] of ate) this.#busca(this.#precisa(w, n, true));
  }
  /** As duas cadeias se separam em algum ponto: acha onde, e decide pela mesma regra que o vizinho qual das duas fica. */
  async #compara(v: Vizinho): Promise<void> {
    const par = `${this.topo}/${this.fila[0]?.hash ?? ''}/${v.topo}`;
    if (v.julgado.par === par && Date.now() < v.julgado.ate) return;
    let [comum, fim] = [0, Math.min(this.h, v.h)];
    if ((await v.pede<string>('hashDe', { h: fim })) === await this.hashEm(fim)) comum = fim;
    while (fim - comum > 1) {
      const m = (comum + fim) >> 1;
      const x = await v.pede<string>('hashDe', { h: m });
      if (x === null) return;
      if (x === await this.hashEm(m)) comum = m; else fim = m;
    }
    const base = await this.hashEm(comum);
    if (base === null) return;
    const dele: Fechado[] = [];
    const deInicio = await this.#guardasApos(comum);
    let guardas = deInicio;
    while (comum + dele.length < v.h && dele.length < 50_000) {
      const r = await v.pede<unknown>('cortes', { de: comum + dele.length + 1, n: 128 }, 10_000);
      const x = this.#leCadeia(r, comum + dele.length, dele.at(-1)?.hash ?? base, guardas);
      if (x === null || x.length === 0) return;
      dele.push(...x);
      guardas = x.findLast((f) => f.corte.guardas !== null)?.corte.guardas ?? guardas;
    }
    if (dele.length === 0) return;
    await this.exclusivo(async () => {
      if (this.closing || (await this.hashEm(comum)) !== base || (await this.#guardasApos(comum)).join() !== deInicio.join()) return;
      if (!(await this.#ganha(comum, base, dele, v))) { if (process.env['DIAG']) console.error(`   ${this.id.slice(0, 4)} ficou na própria cadeia: comum=${comum} daqui=${this.h} dele=${dele.length} recomeço=${dele[0]!.corte.recomeco !== null}`); v.julgado = { par, ate: Date.now() + 20 * this.aviso }; return; }
      if (this.h > comum) await this.#volta(comum);
      this.fila = dele;
      this.#prepara(dele);
    });
    this.toca();
  }
  /**
   * Qual das duas cadeias fica, a daqui ou a do vizinho? Olha o primeiro corte em que diferem.
   *   recomeço × corte comum: vale o recomeço, a não ser que os guardiões dados por sumidos não tivessem sumido;
   *   dois recomeços: o que mais gente entre as primeiras a entrar assinou;
   *   dois cortes comuns: só existem se um guardião assinou os dois; qualquer regra igual para todos serve.
   */
  async #ganha(comum: number, base: string, dele: readonly Fechado[], v: Vizinho): Promise<boolean> {
    const deles = dele[0]!;
    const meu = this.h > comum ? await this.#fechadoEm(comum + 1) : this.fila.find((f) => f.corte.h === comum + 1);
    if (meu?.hash === deles.hash) return false;
    const [meuR, deleR] = [meu, deles].map((f) => (f === undefined || f.corte.recomeco === null ? null : leRecomeco(f.corte.recomeco)));
    const tb = await this.quandoFoi(comum);
    if (meuR && !deleR) this.#lembraVida(base, tb, meuR, dele);
    if (deleR && !meuR && meu !== undefined) {
      const minha: Fechado[] = [];
      for (let k = comum + 1; k <= this.h; k++) minha.push(await this.#fechadoEm(k));
      this.#lembraVida(base, tb, deleR, [...minha, ...this.fila]);
    }
    if (deleR) {
      const e = await this.#estadoNaAltura(comum);
      if (this.#desmentido(deleR, base, tb)) { v.manda('vida', { h: comum, v: (this.#vidas.get(base) ?? []).map(emTexto) }); return false; }
      if (passo(e, ZEROS, deles.corte.recomeco!, this.regra).motivo !== null || (this.recomeco?.recusa(deleR, e) ?? null) !== null) return false;
      if (!meuR || this.#desmentido(meuR, base, tb)) return true;
      const d = Recomeco.compara(deleR, meuR, e);
      return d !== 0 ? d < 0 : deles.hash < meu!.hash;
    }
    if (meuR) return this.#desmentido(meuR, base, tb);
    if (meu === undefined) return true;
    // Uma maioria antiga que se junta depois não reescreve o que já está assentado há dias.
    if (this.h > comum && Date.now() - (await this.linha(comum + 1)).q > this.regra.sumidoMs) { this.conta('duas ordens confirmadas, e a outra chegou tarde demais'); return false; }
    return deles.hash < meu.hash;
  }
  async #estadoNaAltura(h: number): Promise<Estado> { return h === this.h ? this.firme : (this.#recentes.get(h)?.e ?? this.interpreta(h === 0 ? 0 : (await this.linha(h)).n)); }
  /** Guarda o trecho em que os guardiões dados por sumidos confirmaram algo, para mostrar a quem não viu. */
  #lembraVida(base: string, tb: number, r: RecomecoLido, v: readonly Fechado[]): void {
    const normais = v.slice(0, v.findIndex((f) => f.cert === null) >>> 0);
    const k = ondeDesmente(r, [tb, ...normais.map((f) => quandoFoi(f.cert!))], this.regra.sumidoMs);
    if (k > (this.#vidas.get(base)?.length ?? 0) && k <= 4096) this.#vidas.set(base, normais.slice(0, k));
  }
  #desmentido(r: RecomecoLido, base: string, tb: number): boolean { return ondeDesmente(r, [tb, ...(this.#vidas.get(base) ?? []).map((f) => quandoFoi(f.cert!))], this.regra.sumidoMs) >= 0; }
  /** Um vizinho mostra que os guardiões não tinham sumido. Quem seguia o recomeço volta para a cadeia deles. */
  async #recebeVida(v: Vizinho, h: number, texto: unknown): Promise<void> {
    const base = await this.hashEm(h);
    const x = base === null ? null : this.#leCadeia(texto, h, base, await this.#guardasApos(h));
    if (x === null || x.length === 0 || x.some((f) => f.cert === null) || x.length <= (this.#vidas.get(base!)?.length ?? 0)) return;
    this.#vidas.set(base!, x);
    v.julgado = { par: '', ate: 0 };
    await this.exclusivo(async () => {
      if (this.closing || h >= this.h || (await this.hashEm(h)) !== base) return;
      const { corte } = await this.#fechadoEm(h + 1);
      if (corte.recomeco === null || !this.#desmentido(leRecomeco(corte.recomeco)!, base!, await this.quandoFoi(h))) return;
      await this.#volta(h);
      this.fila = [...x];
      this.#prepara(x);
    });
    this.toca();
  }
  /** Desfaz os cortes depois de `h`. Nada se perde: os registros de cada pessoa continuam aqui, e voltam a esperar confirmação. */
  async #volta(h: number): Promise<void> {
    this.conta('voltou atrás para outra cadeia');
    for (let k = this.h; k > h; k--) for (const [w, n] of (await this.linha(k)).de) if (n === 0) this.relogio.delete(w); else this.relogio.set(w, n);
    const l = h === 0 ? null : await this.linha(h);
    const e = await this.#estadoNaAltura(h);
    await this.cortes.truncate(h);
    await this.vista.truncate(l?.n ?? 0);
    for (const k of this.#recentes.keys()) if (k > h) this.#recentes.delete(k);
    this.h = h; this.topo = l?.t ?? ZEROS; this.n = l?.n ?? 0; this.#rol = Buffer.from(l?.r ?? ZEROS, 'hex'); this.#guardasEm = l?.g ?? 0; this.#pontasFirmes = new Map(l?.p ?? []);
    this.firme = e;
    this.prov = []; this.estados.clear(); this.estados.set(this.n, e); this.#calculado = null;
    for (const r of this.regs.values()) {
      const de = this.relogio.get(r.w) ?? 0;
      if (de === r.inicio) continue;
      r.inicio = de; r.nos = []; r.pronto = de;
      void this.#leitor(r, ++r.vez);
      r.acorda();
    }
    this.#autor = l === null ? '' : deBytes(Buffer.from(l.b, 'base64'))!.autor;
    this.voltas++;
    this.#seguidos = null;
    this.#reconfere();
    this.#acompanha();
    this.#novaVotacao();
  }

  // ── Vizinhos ──────────────────────────────────────────────────────────────────────────

  /** `true`/`false`: uma conexão nova, de quem chama ou de quem atende. Ou uma conexão que já existe. */
  replicate(como: any): any {
    const fio = Hypercore.createProtocolStream(como, { ondiscoverykey: (dk: Buffer) => this.#serve(dk, fio.noiseStream.userData) });
    this.vizinho(fio);
    return fio;
  }
  vizinho(fio: any): Vizinho {
    const v = new Vizinho(fio, (x, m) => this.#trata(x, m), (x) => { this.#saiu(x); });
    this.vizinhos.add(v);
    fio.on('close', () => { this.#saiu(v); });
    void this.#abertura.then(async () => {
      await this.exclusivo(() => {});
      const tem: [string, number, string][] = [];
      for (const r of this.regs.values()) { const n = r.lidos; const x = n > 0 ? await this.versao(r.w, n) : null; if (x !== null) tem.push([r.w, n, x]); }
      v.manda('oi', { id: this.id, h: this.h, topo: this.topo, tem });
      // Só agora: um aviso que chegasse antes da apresentação seria desfeito por ela, que é mais velha. O que
      // andou enquanto ela era montada ficou anotado, e vai a seguir.
      v.apresentei = true;
      void this.#anuncia(false).catch(() => {});
      this.#tudo(v);
    }).catch(() => {});
    return v;
  }
  /** O que estava pedido a quem saiu pode ser pedido já ao próximo. */
  #saiu(v: Vizinho): void {
    if (!this.vizinhos.delete(v)) return;
    for (const w of v.pedi.keys()) { const r = this.regs.get(w); if (r !== undefined) r.pedidoEm = 0; }
  }
  espalha(t: string, x: object, menos: Vizinho | null = null): void { for (const v of this.vizinhos) if (v !== menos) v.manda(t, x); }
  #tudo(v: Vizinho): void {
    v.ultimoTudo = Date.now();
    v.manda('acordo', { votos: [...(this.votacao?.votos.values() ?? [])], ofertas: [...(this.votacao?.ofertas.values() ?? [])].map(fora), provas: [...this.provas.values()].map((b) => b.toString('base64')) });
  }
  /** Está no mesmo corte e sabe outra coisa da votação: conta tudo, mas não sem parar. */
  #tudoJa(v: Vizinho): void {
    const falta = v.ultimoTudo + Math.min(250, 2 * this.aviso) - Date.now();
    if (falta <= 0) { this.#tudo(v); return; }
    if (v.contaDepois) return;
    v.contaDepois = true;
    setTimeout(() => { v.contaDepois = false; if (v.vivo && !this.closing) this.#tudo(v); }, falta);
  }
  #sabe(): string { return resumoDe(this.votacao.sabe(), ...[...this.provas.keys()].sort()).toString('hex', 0, 8); }
  #dizOndeEstou(): void { if (this.carregado) this.espalha('sei', { h: this.falsos.at(-1)?.corte.h ?? this.h, topo: this.falsos.at(-1)?.hash ?? this.topo, s: this.#sabe(), g: [...this.#aoAlcance()] }); }

  /** Alguém pediu um registro. Só se entregam os da comunidade. */
  async #serve(dk: Buffer, mux: any): Promise<void> {
    const w = this.#dk.get(hex(dk));
    if (w === undefined || this.closing || !this.carregado) return;
    const r = this.regDe(w);
    await r.core.ready();
    const p = r.core.core.replicator;
    if (!p.attached(mux)) p.attachTo(mux);
  }
  #ligado(r: Registro, v: Vizinho): boolean { return r.core.opened === true && r.core.core.replicator.peers.some((p: any) => p.protomux === v.mux); }
  #liga(r: Registro, v: Vizinho): void {
    v.pedi.set(r.w, performance.now());
    if (r.core.opened && !this.#ligado(r, v)) { const p = r.core.core.replicator; p.detachFrom(v.mux); p.attachTo(v.mux); } else if (!r.core.opened) void r.core.ready().then(() => { if (!this.#ligado(r, v)) r.core.core.replicator.attachTo(v.mux); }, () => {});
  }
  /** Tem o conteúdo dos primeiros `n` registros de `w`? Se não, pede a mais um vizinho; quem chama tenta de novo depois. */
  async inteiro(w: string, n: number): Promise<boolean> {
    const r = this.regDe(w);
    await r.core.ready();
    if (n === 0 || (await r.core.has(0, n)) === true) return true;
    if (r.tudo?.core !== r.core) r.tudo = { core: r.core, faixa: r.core.download({ start: 0, end: n }) };
    const v = sorteia([...this.vizinhos].filter((x) => x.trocando && !this.#ligado(r, x)));
    if (v !== undefined) this.#liga(r, v);
    return false;
  }
  /**
   * Está ligado a quem diz ter mais deste registro e há um bom tempo não chega nada: solta e deixa pedir de novo.
   * Não se conhece caso em que isto seja preciso; é a rede embaixo do trapézio.
   */
  #religa(r: Registro, agora: number): void {
    if (!r.core.opened) return;
    const n = Math.max(r.lidos, r.core.contiguousLength as number);
    if (r.andou.n !== n || r.andou.em === 0) { r.andou = { n, em: agora, religou: agora }; return; }
    if (agora - r.andou.religou < (r.paradoHa > DESISTE ? 2 : 6) * this.aviso) return;
    r.andou.religou = agora;
    // Quem gravou demais está parado de propósito.
    if (this.medidor !== null && this.medidor.ate(r.w, r.lidos, r.lidos + 1, 0) <= r.lidos) return;
    // Daqui já se sabe de um tamanho maior, mas o conteúdo não veio: a conexão com quem o tinha caiu no meio. Quem só
    // tem um pedaço menor não consegue completar um maior. Fica-se com a cópia dele, e o resto vem depois.
    if (r.paradoHa > DESISTE && !this.#fora(r.w) && !this.proprio.meu(r.w)) {
      const menor = sorteia([...this.vizinhos].map((v) => v.tem.get(r.w)).filter((t) => t !== undefined && t[0] > r.lidos && t[0] < (r.core.length as number)));
      if (menor !== undefined) { this.conta('ficou com uma cópia mais curta'); void this.#acerta(r, menor[0], menor[1]); return; }
    }
    for (const v of this.vizinhos) if ((v.tem.get(r.w)?.[0] ?? 0) > r.lidos && this.#ligado(r, v)) { this.conta('religou um registro parado'); r.core.core.replicator.detachFrom(v.mux); v.pedi.delete(r.w); r.pedidoEm = 0; }
  }
  /** Falta algo deste registro: pede a um vizinho que diz ter; se não vier logo, a mais um. */
  #busca(r: Registro): void {
    const quero = Math.max(r.alvo, this.#fora(r.w) ? 0 : Math.max(r.conhecido, r.core.length as number));
    if (r.lidos >= quero) { r.pedidoEm = 0; r.andou.em = 0; return; }
    const agora = performance.now();
    this.#religa(r, agora);
    if (r.pedidoEm > 0 && agora - r.pedidoEm < 500) return;
    const podem = [...this.vizinhos].filter((v) => v.trocando && !this.#ligado(r, v) && agora - (v.pedi.get(r.w) ?? -Infinity) > 500);
    const dizem = podem.filter((v) => (v.tem.get(r.w)?.[0] ?? 0) > r.lidos);
    // Do registro de quem já saiu ninguém fala, mas quem está à frente na cadeia tem de tê-lo.
    const v = sorteia(dizem) ?? (r.alvo > r.lidos ? sorteia(podem.filter((x) => x.h > this.h)) : undefined);
    if (v === undefined) return;
    r.pedidoEm = agora;
    this.#liga(r, v);
  }
  #mudou(r: Registro): void {
    for (const v of this.vizinhos) v.mudou.add(r.w);
    if (this.#anunciar) return;
    this.#anunciar = true;
    setImmediate(() => { this.#anunciar = false; void this.#anuncia(false).catch(() => {}); });
  }
  /**
   * Conta aos vizinhos até onde vai cada registro que andou. Na hora, só a quem não recebe o registro por
   * outro caminho; aos demais, de tempos em tempos, porque é comparando que se acham duas versões.
   */
  async #anuncia(todos: boolean): Promise<void> {
    for (const v of [...this.vizinhos]) {
      if (!v.trocando || !v.apresentei) continue;
      const itens: [string, number, string][] = [];
      for (const w of [...v.mudou]) {
        const r = this.regs.get(w);
        if (r === undefined || r.lidos === 0) { v.mudou.delete(w); continue; }
        const dele = v.tem.get(w);
        if (!todos && ((dele?.[0] ?? 0) >= r.lidos || this.#ligado(r, v))) continue;
        // Tira da lista antes de esperar: o que andar enquanto isso entra nela de novo.
        v.mudou.delete(w);
        const [n, x] = [r.lidos, await this.versao(w, r.lidos)];
        if (x === null) { v.mudou.add(w); continue; }
        if (dele?.[0] === n && dele[1] === x) continue;
        itens.push([w, n, this.mente && Math.random() < 0.3 ? hex(crypto.randomBytes(32)) : x]);
      }
      if (itens.length > 0) v.manda('tem', { v: itens });
    }
  }
  async #soube(v: Vizinho, itens: unknown): Promise<void> {
    if (!Array.isArray(itens)) return;
    const bons = (itens as [string, number, string][]).filter((i) => Array.isArray(i) && typeof i[0] === 'string' && Number.isInteger(i[1]) && typeof i[2] === 'string' && (v.tem.size <= 50_000 || v.tem.has(i[0])));
    // Primeiro anota tudo, de uma vez. Conferir demora, e um aviso mais novo que chegasse no meio seria desfeito
    // pelo resto desta lista.
    for (const [w, n, x] of bons) v.tem.set(w, [n, x]);
    for (const [w, n, x] of bons) {
      const r = this.regs.get(w);
      if (r === undefined) continue;
      if (n > r.lidos) {
        if (this.#fora(w)) continue;
        // Do próprio registro, só com a assinatura: quem escreve espera alcançar o que os outros já têm.
        if (w === this.writer) { void this.#confereOMeu(v, r, n); continue; }
        r.conhecido = Math.max(r.conhecido, n);
        this.#busca(r);
        continue;
      }
      const meu = await this.versao(w, n);
      if (meu !== null && meu !== x) void this.#investiga(w, n, v);
    }
  }

  async #confereOMeu(v: Vizinho, r: Registro, n: number): Promise<void> {
    const b = await v.pede<string>('comeco', { w: r.w, n });
    if (b === null || leComeco(Buffer.from(r.w, 'hex'), Buffer.from(b, 'base64'))?.length !== n) return;
    r.conhecido = Math.max(r.conhecido, n);
    this.#busca(r);
  }

  async #trata(v: Vizinho, m: { t: string } & Record<string, any>): Promise<unknown> {
    await this.#abertura;
    if (!this.carregado) await this.exclusivo(() => {});
    if (this.closing) return null;
    switch (m.t) {
      case 'oi':
        v.deQuem = String(m['id']); v.livre = v.deQuem === this.id; v.h = Number(m['h']) || 0; v.topo = String(m['topo']);
        // O que andou aqui antes de ele se apresentar ainda não lhe foi contado.
        void this.#anuncia(false).catch(() => {});
        await this.#soube(v, m['tem']);
        void this.#sincroniza(v).catch((e) => { this.erro('sincronizar', e); });
        this.toca();
        return null;
      case 'tem': await this.#soube(v, m['v']); return null;
      case 'sei':
        v.h = Number(m['h']) || 0; v.topo = String(m['topo']);
        for (const g of Array.isArray(m['g']) ? m['g'].slice(0, 16) : []) if (Array.isArray(g)) this.#viu(String(g[0]), Number(g[1]));
        if (v.h > (this.fila.at(-1)?.corte.h ?? this.h)) void this.#sincroniza(v).catch((e) => { this.erro('sincronizar', e); });
        else if (v.topo === this.topo) { if (m['s'] !== this.#sabe()) this.#tudoJa(v); }
        else if (v.h > 0 && !v.ocupado && (await this.hashEm(v.h)) !== v.topo) { v.ocupado = true; void this.#compara(v).catch((e) => { this.erro('comparar', e); }).finally(() => { v.ocupado = false; }); }
        return null;
      case 'acordo': {
        for (const b of (m['provas'] as string[] | undefined) ?? []) await this.recebeProva(Buffer.from(b, 'base64'));
        const ofertas: Oferta[] = [];
        for (const o of (m['ofertas'] as { c: Cedula; b: string; v: Voto[] }[]).slice(0, 16)) { const bytes = Buffer.from(String(o.b), 'base64'); if (deBytes(bytes) !== null && Array.isArray(o.v)) ofertas.push(this.#oferta(o.c, bytes, o.v)); }
        this.#conheceCriador();
        this.#recebeAcordo((m['votos'] as Voto[]).slice(0, 64), ofertas, v);
        return null;
      }
      case 'cortes': {
        const r: { b: string; c: Certificado | null }[] = [];
        let bytes = 0;
        for (let h = Math.max(1, Number(m['de'])); h <= (this.falsos.at(-1)?.corte.h ?? this.h) && r.length < Math.min(128, Number(m['n'])) && bytes < 1_000_000; h++) {
          const falso = this.falsos.find((f) => f.corte.h === h);
          const x = falso === undefined ? emTexto(await this.#fechadoEm(h)) : emTexto(falso);
          r.push(x);
          bytes += x.b.length;
        }
        return r;
      }
      case 'hashDe': return this.falsos.find((f) => f.corte.h === Number(m['h']))?.hash ?? this.hashEm(Number(m['h']));
      case 'vida': void this.#recebeVida(v, Number(m['h']), m['v']).catch((e) => { this.erro('desmentir', e); }); return null;
      case 'corpo': return (this.votacao.corpo(String(m['x']))?.bytes ?? this.#corpos.get(String(m['x'])))?.toString('base64') ?? null;
      case 'hash': return this.versao(String(m['w']), Number(m['n']));
      case 'comeco': return (await this.versao(String(m['w']), Number(m['n']))) === null ? null : (await comeco(this.regDe(String(m['w'])).core, Number(m['n']))).toString('base64');
      case 'troca': case 'herda': return this.proprio.trata(v, m);
      default: return this.recomeco?.trata(v, m) ?? null;
    }
  }

  // ── Rotina ────────────────────────────────────────────────────────────────────────────

  #agendaRonda(): void {
    this.#relogioDaRonda = setTimeout(() => {
      void this.#ronda().catch((e) => { this.erro('ronda', e); }).finally(() => { if (!this.closing) this.#agendaRonda(); });
    }, this.aviso * (0.75 + Math.random() / 2));
  }
  async #ronda(): Promise<void> {
    if (this.closing || !this.carregado) return;
    this.#dizOndeEstou();
    await this.#anuncia(true);
    for (const r of this.regs.values()) this.#busca(r);
    for (const b of this.#talvez.splice(0)) await this.recebeProva(b);
    if (this.mudo) return;
    await this.#insiste();
    await this.proprio.cuida();
    await this.recomeco?.cuida();
    // Algo pode estar esperando só o tempo passar.
    if (this.fila.length > 0 || this.votacao.ofertas.size > 0) this.toca();
  }
  /**
   * Uma prova entra no corte pela mão de quem o monta. Se quem confirma não a inclui, ela vai por outro
   * caminho: num registro comum, que não dá para confirmar o resto sem confirmar também.
   */
  readonly #esperando = new Map<string, number>();
  async #insiste(): Promise<void> {
    for (const [w, bytes] of this.provas) {
      if (!this.firme.escritores.has(w)) { this.#esperando.delete(w); continue; }
      const desde = this.#esperando.get(w);
      if (desde === undefined) { this.#esperando.set(w, performance.now() + Math.random() * 10 * this.aviso); continue; }
      if (performance.now() - desde < 10 * this.aviso + 4 * this.ack || !this.writable) continue;
      this.#esperando.set(w, performance.now() + 600_000);
      this.conta('gravou a prova na ordem');
      await this.append(Buffer.concat([Buffer.from([TAG.prova]), bytes]));
    }
  }
  /** Um recomeço que este computador ajudou a assinar: entra como o próximo corte. */
  async recomecou(valor: Buffer, anterior: string): Promise<boolean> {
    const r = leRecomeco(valor)!;
    const bytes = emBytes({ h: this.h + 1, anterior, autor: this.id, relogio: [], provas: [], guardas: r.lista.map(hex), recomeco: valor });
    const pos = await this.exclusivo(() => {
      if (this.topo !== anterior || this.fila.length > 0) return false;
      this.fila = [{ bytes, corte: deBytes(bytes)!, hash: hashDoCorte(this.key, bytes), cert: null }];
      return true;
    });
    if (pos) this.toca();
    return pos;
  }
  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    await this.#abertura.catch(() => {});
    for (const t of [this.#relogioDaRonda, this.#relogioDoVoto]) if (t !== null) clearTimeout(t);
    for (const v of [...this.vizinhos]) v.fecha();
    for (const r of this.regs.values()) { r.vez++; r.baixa?.faixa.destroy(); r.acorda(); }
    await this.#cauda;
    await Promise.all([...[...this.regs.values()].map((r) => r.core), this.local, this.vista, this.cortes].map((x) => x?.close().catch(() => {})));
  }
}

const emTexto = (f: Fechado): { b: string; c: Certificado | null } => ({ b: f.bytes.toString('base64'), c: f.cert });
const fora = (o: Oferta): object => ({ c: o.c, b: o.bytes.toString('base64'), v: o.contaram });
/** O recomeço é deste lugar da cadeia, e o corte diz o mesmo que ele. O resto quem confere é o `passo`. */
function recomecoBom(c: Corte): boolean {
  const r = leRecomeco(c.recomeco!);
  return r !== null && c.relogio.length + c.provas.length === 0 && hex(r.sistema) === c.anterior && r.ate === c.h && c.autor === hex(r.rodada.subarray(8)) && c.guardas?.join() === r.lista.map(hex).join();
}
const sorteia = <T>(v: readonly T[]): T | undefined => v[Math.floor(Math.random() * v.length)];
