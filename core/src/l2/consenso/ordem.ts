// A ordem da comunidade: muitos escritores, uma ordem só, sem servidor.
//
//   registros   cada pessoa escreve no próprio Hypercore, e cada registro diz o que ela já tinha visto
//   provisória  `ordena` põe em ordem o que ainda não foi confirmado: função pura do que chegou
//   confirmada  a cadeia de cortes: a maioria dos guardiões assina "até aqui", e isso não muda mais
//   estado      `passo` interpreta a ordem, e é dele que saem quem escreve e quem confirma
//
// Uma lista, uma cadeia, uma função. Trocar guardiões é só mais um efeito do estado: não refaz a ordem, não
// muda a identidade de nada e não apaga nada do disco. A parte provisória não vai para a cadeia: quem fecha no
// pior momento reabre no último corte e relê os registros, que nunca são apagados.
//
// Quem cuida do próprio registro quando ele se perde é `proprio.ts`; da falta de guardiões, `recomeco.ts`; e de
// guardar o resultado para o app ler, o `Banco`.
import { EventEmitter } from 'node:events';
import type Corestore from 'corestore';
import Hypercore from 'hypercore';
import crypto from 'hypercore-crypto';
import type Protomux from 'protomux';
import { Cadeia, type LinhaDaCadeia } from '../../l0/cadeia/index.ts';
import { authorSequenceKey, type FoldResult } from '../../l1/fold/index.ts';
import type { SequenceScope } from '../../l1/opCodec/index.ts';
import {
  DIA, REGRA_PADRAO, TAG, VERSAO_DAS_REGRAS, Votacao, ZEROS, acaoDe, autoridadeDe, certDeBytes, certEmBytes, certificadoBom, codifica, comeco,
  comparaCedula, comparaRecomecos, confiaveisDe, deBytes, decodifica, emBytes, guardioesDe, hashDoCorte, horaDaRodada, horaDe, inicial, leComeco,
  leProva, leRecomeco, monta, obrigado, ondeDesmente, ordena, paraOHypercore, passo, pontasDeBytes, pontasEmBytes, porChegada, quandoFoi,
  resumoDe, textoDoAceite, textoDoVoto,
  type Aceite, type Banco, type Cedula, type Certificado, type Corte, type Desfecho, type Entrada, type Estado, type Fechado, type Item, type Oferta, type Par,
  type Ponta, type Ponto, type RecomecoLido, type Regra, type Voto,
} from '../../l1/ordem/index.ts';
import { abreRegistro } from './ajustes.ts';
import { COTA, Medidor, type Cota } from './cota.ts';
import { Proprio } from './proprio.ts';
import { MENTIRA, PRAZOS, Recomeco, type Prazos } from './recomeco.ts';
import { Registro } from './registro.ts';
import { PROTOCOLO_DA_ORDEM, Vizinho, nomeDoCanal, type Recado } from './vizinho.ts';

/** Um registro, ou vários que entram juntos. */
type Valor = Uint8Array | readonly Uint8Array[];
/** Só nos ensaios: um computador com o app modificado, ou um que falha na pior hora. */
export type Ensaio = {
  /** Vota em tudo o que vê e anuncia resumos falsos. */
  mente?: boolean;
  /** Guardião que não vota. Quem ataca vota por fora, como quiser. */
  cala?: boolean;
  /** Troca registros e confirma, mas não acusa ninguém nem se conserta. */
  mudo?: boolean;
  /** Cortes inventados, que este computador apresenta como se fossem a cadeia dele. */
  falsos?: Fechado[];
  /** Alarga o instante entre as gravações de um corte. */
  janela?: () => Promise<void>;
};
export type OpcoesDaOrdem = {
  readonly par: Par;
  /** A comunidade: o registro de quem a criou. Sem ela, este computador cria uma. */
  readonly chave?: Buffer | null;
  /** O arquivo da cadeia de cortes. */
  readonly cadeia: string;
  /** Onde está a pasta. Quando muda, ela é uma cópia, e pode ter parado antes do que já se escreveu aqui (`proprio.ts`). */
  readonly lugar?: string;
  /** Quem guarda o resultado para o app ler. Só se sabe de que comunidade é depois de abrir. */
  readonly banco?: ((chave: Buffer) => Banco) | null;
  /** O relógio deste computador. */
  readonly relogio?: () => number;
  /** O menor intervalo entre dois cortes. */
  readonly ack?: number;
  /** Quanto se espera por mais mensagens antes de confirmar as que já há. Ações sobre os outros não esperam. */
  readonly calma?: number;
  readonly regra?: Regra;
  /** `null`: sem limite. */
  readonly cota?: Cota | null;
  /** De quanto em quanto tempo compara o que tem com os vizinhos. */
  readonly aviso?: number;
  /** `null`: a comunidade não recomeça sozinha quando os guardiões somem. */
  readonly prazos?: Prazos | null;
  /** Para o diagnóstico. */
  readonly diz?: (texto: string) => void;
  readonly aoErrar?: (onde: string, erro: Error) => void;
  readonly ensaio?: Ensaio;
};

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const curto = (id: string): string => id.slice(0, 6);
export const dorme = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Com tudo parado, a cada quantas rondas se repete aos vizinhos onde se está. */
const CALADO = 15;
/** Quantos registros cabem num corte: quem confere não pode travar. */
const LIMITE = 1000;
/** Quem está alcançando os outros refaz a cada passo até tantos registros por confirmar. */
const POUCO = 200;
/** O que está no disco se lê em milissegundos. Um registro que não se deixa ler não segura a comunidade inteira. */
const LE_MS = 1_500;
/** Quantos cortes vão de uma vez a quem está atrás. */
const LOTE = 128;
/** De quantos em quantos cortes as assinaturas ficam guardadas mesmo que um corte seguinte as cubra. */
const MARCO = 64;
const RECENTES = 32;
/** Quanto esperar sem que nada chegue antes de trocar a cópia de um registro pela que o corte fixou. */
const DESISTE = 5000;
/** Por quantos registros desconhecidos se espera ao mesmo tempo, por pessoa que os citou. */
const ESTRANHOS = 16;
/** Quanto o relógio de quem escreve pode estar adiantado sem que a hora declarada seja cortada. */
const ADIANTADO_MS = 2 * 60_000;
/** Quanto a hora de um corte pode passar do relógio de quem confere. */
const CORTE_ADIANTADO_MS = 5 * 60_000;
/** E quanto, no máximo, quando recusá-la pararia o grupo; quantas vezes por dia isso se aceita. */
const FOLGA_MS = 60 * DIA;
const FOLGAS = 3;
/** Mensagens que esperam por outras antes de virar corte. */
const CHEIO = 100;
/** O maior pedido de entrada que se lê, já em texto. */
const PEDIDO_MAX = 8 * 1024;
/** Quantos dos primeiros a entrar avisam que estão por aqui: são os que podem vir a confirmar. */
const AVISAM = 12;

/**
 * Um lugar da ordem, com o estado depois dele. `de`: o estado de onde se partiu para chegar a `e`. Uma conta só
 * pode ser reaproveitada se ele ainda é o de antes dela. `cortado`: a hora declarada passava do limite, e a que
 * valeu depende do relógio daqui.
 */
export type Passada = {
  readonly x: Entrada | null; readonly w: string; readonly valor: Buffer; readonly t: number; readonly cortado: boolean;
  readonly de: Estado; readonly e: Estado; readonly rol: Buffer; readonly res: FoldResult | null; readonly motivo: string | null;
};
/** O que votei numa altura: o que prometi, o que aceitei, e o conteúdo do que aceitei. */
type MeuVoto = { p: Cedula | null; a: Aceite | null; b: string | null };
type Base = { readonly e: Estado; readonly rol: Buffer };
type Calculo = { itens: Passada[]; e: Estado; pontas: Map<string, number>; comeco: boolean; motivo: string | null };

export class Ordem extends EventEmitter {
  readonly store: Corestore;
  readonly par: Par;
  readonly id: string;
  readonly ack: number;
  readonly calma: number;
  readonly regra: Regra;
  readonly aviso: number;
  readonly ensaio: Ensaio;
  readonly medidor: Medidor | null;
  readonly proprio: Proprio;
  readonly recomeco: Recomeco | null;

  key!: Buffer;
  chave = '';
  /** O registro em que esta pessoa escreve agora. */
  local!: Hypercore;

  h = 0;
  topo = ZEROS;
  n = 0;
  readonly relogio = new Map<string, number>();
  firme!: Estado;
  prov: Passada[] = [];
  votacao!: Votacao;
  readonly provas = new Map<string, Buffer>();
  readonly vizinhos = new Set<Vizinho>();
  readonly regs = new Map<string, Registro>();
  /** Cortes já confirmados por outros, à espera dos registros. */
  fila: Fechado[] = [];

  /** O que aconteceu, para o diagnóstico e para os ensaios contarem. */
  readonly fatos: Record<string, number> = {};
  readonly erros: string[] = [];
  /** Quantos registros foram interpretados: mede o trabalho repetido. */
  interpretados = 0;
  /** Dá para mostrar: além do confirmado, já se leu o que estava no disco à espera de confirmação. */
  carregado = false;
  closing = false;
  /** Quantas vezes trocou de cadeia. */
  voltas = 0;
  /** Quanto o relógio daqui difere do das pessoas de confiança. Já descontado em `agora()`. */
  desvio = 0;

  readonly #opcoes: OpcoesDaOrdem;
  #cadeia!: Cadeia;
  #banco: Banco | null = null;
  /** A última gravação no banco falhou: a ronda tenta outra vez. */
  #bancoAtrasado = false;
  /** Até onde o banco sabe que está confirmado, e o que se confirmou desde então. */
  #noBanco = 0;
  #confirmados: Passada[] = [];
  #rol: Buffer = Buffer.alloc(32);
  /** A hora do último corte. */
  #hora = 0;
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
  readonly #recentes = new Map<number, Estado>();
  readonly #pendentes = new Set<Registro>();
  #refazer = false;
  /** O que está confirmado já foi interpretado. */
  #temEstado = false;
  /**
   * O estado de antes de a parte provisória ser desmontada, até ela estar de pé outra vez. Quem olha de fora nunca vê o
   * meio do caminho: por um instante faltariam o canal criado há pouco, a pessoa que acabou de entrar.
   */
  #deAntes: Estado | null = null;
  /** Até quando se espera pela leitura do que já está no disco. */
  #lendoAte = 0;
  #calculado: { hash: string; c: Calculo } | null = null;
  #sujo = false;
  #agendado = false;
  #cauda: Promise<unknown> = Promise.resolve();
  #abertura: Promise<void>;
  #relogioDaRonda: NodeJS.Timeout | null = null;
  #relogioDoVoto: NodeJS.Timeout | null = null;
  #ultimoCorte = -Infinity;
  /** Desde quando há o que confirmar, e desde quando isso não pode esperar. */
  #temOQueConfirmar = 0;
  #temPressa = false;
  readonly #meusVotos = new Map<string, MeuVoto>();
  /** Quando se soube de cada guardião pela última vez: por um voto, ou por um vizinho que o vê. */
  readonly #ouvi = new Map<string, number>();
  #futuros: { votos: Voto[]; ofertas: Oferta[] } = { votos: [], ofertas: [] };
  readonly #recusados = new Map<string, { ate: number; mentira: boolean }>();
  /** Por corte de onde saiu: o que os guardiões dados por sumidos continuaram confirmando. */
  readonly #vidas = new Map<string, Fechado[]>();
  #talvez: Buffer[] = [];
  readonly #investigando = new Set<string>();
  #seguidos: ReadonlyMap<string, string> | null = null;
  #membros: unknown = null;
  #anunciar = false;
  #confianca: { de: Estado | null; em: number; quem: Set<string> } = { de: null, em: 0, quem: new Set() };
  /** Até onde o registro daqui já está no computador de mais alguém. */
  #entregue = 0;

  constructor(store: Corestore, o: OpcoesDaOrdem) {
    super();
    // Várias partes do app acompanham a mesma comunidade.
    this.setMaxListeners(50);
    this.store = store; this.#opcoes = o;
    this.par = o.par; this.id = hex(o.par.publicKey);
    this.ack = o.ack ?? 1000;
    this.calma = o.calma ?? 8 * this.ack;
    this.regra = o.regra ?? REGRA_PADRAO;
    this.aviso = o.aviso ?? 1000;
    this.#base = this.#relogioBruto() - performance.now();
    this.ensaio = o.ensaio ?? {};
    this.medidor = o.cota === null ? null : new Medidor(o.cota ?? COTA);
    this.proprio = new Proprio(this);
    this.recomeco = o.prazos === null ? null : new Recomeco(this, o.prazos ?? PRAZOS);
    this.#abertura = this.#abre();
    this.#abertura.catch(() => {});
  }
  /** Já dá para ler e ligar vizinhos. O estado pode ainda estar sendo refeito: ver `carregado`. */
  ready(): Promise<void> { return this.#abertura; }
  get lugar(): string | null { return this.#opcoes.lugar ?? null; }
  agora(): number { return this.#relogioBruto() + this.desvio; }
  #relogioBruto(): number { return (this.#opcoes.relogio ?? Date.now)(); }
  diz(texto: string): void { this.#opcoes.diz?.(texto); }
  conta(k: string): void { this.fatos[k] = (this.fatos[k] ?? 0) + 1; this.diz(k); }
  erro(onde: string, err: unknown): void {
    if (this.closing) return;
    const e = err instanceof Error ? err : new Error(String(err));
    this.erros.push(`${onde}: ${e.message}`);
    if (this.erros.length > 200) this.erros.splice(0, 100);
    this.#opcoes.aoErrar?.(onde, e);
    this.diz(`ERRO ${onde}: ${e.stack}`);
  }

  // ── Abrir ─────────────────────────────────────────────────────────────────────────────

  async #abre(): Promise<void> {
    await this.store.ready();
    this.#cadeia = new Cadeia(this.#opcoes.cadeia);
    this.local = await this.proprio.abre();
    const lembrada = this.lembra<string>('chave');
    this.key = this.#opcoes.chave ?? (lembrada === null ? null : Buffer.from(lembrada, 'hex')) ?? this.local.key!;
    this.chave = hex(this.key);
    if (lembrada !== this.chave) this.guarda('chave', this.chave);
    this.#banco = this.#opcoes.banco?.(this.key) ?? null;
    this.firme = inicial(this.key);
    for (const [k, v] of this.lembra<[string, MeuVoto][]>('votos') ?? []) { this.#meusVotos.set(k, v); this.#votouAte = Math.max(this.#votouAte, Number(k.split('/')[0])); }
    for (const b of this.lembra<string[]>('provas') ?? []) { const p = leProva(Buffer.from(b, 'base64')); if (p !== null) this.provas.set(p.writer, Buffer.from(b, 'base64')); }
    this.#entregue = this.lembra<{ w: string; n: number }>('entregue')?.w === this.writer ? this.lembra<{ n: number }>('entregue')!.n : 0;
    this.recomeco?.abre();
    this.h = this.#cadeia.altura;
    if (this.h > 0) this.#adotaLinha(this.#linha(this.h));
    for (const { w, n } of this.#cadeia.relogio()) this.relogio.set(hex(w), n);
    // Quem nunca escreveu nem confirmou nada aqui não tem voto de que se esquecer.
    if (this.h === 0 && this.local.length === 0) this.#ouve = null;
    void this.exclusivo(() => this.#carrega()).then(() => { this.toca(); }, (e: unknown) => { this.erro('abrir', e); });
    this.#agendaRonda();
  }
  /** O que se sabe do topo da cadeia sem interpretar nada. */
  #adotaLinha(l: LinhaDaCadeia | null): void {
    const c = l === null ? null : deBytes(l.bytes)!;
    this.#autor = c?.autor ?? '';
    this.#hora = c?.hora ?? 0;
    this.topo = l === null ? ZEROS : hex(l.hash);
    this.n = l?.n ?? 0;
    this.#rol = l?.rol ?? Buffer.alloc(32);
    this.#pontasFirmes = new Map(l === null ? [] : pontasDeBytes(l.pontas));
    this.#guardasEm = l?.guardas ?? 0;
  }
  /**
   * Interpreta o que está confirmado, a partir do ponto salvo no banco ou do começo, e põe o banco em dia. Falta
   * algum bloco: fica para quando ele chegar.
   */
  async #carrega(): Promise<void> {
    this.carregado = this.#temEstado = false;
    this.#deAntes = null;
    this.#confirmados = [];
    let p = this.#banco?.abre() ?? null;
    if (p !== null && (p.h > this.h || this.hashEm(p.h) !== p.topo)) p = null;
    if (p === null) {
      this.#banco?.zera(this.n);
      p = { h: 0, topo: ZEROS, n: 0, rol: Buffer.alloc(32), e: inicial(this.key) };
    }
    const e = await this.#refazAte(this.h, p, true);
    if (e === null) return;
    this.firme = e;
    this.#criador = e.criador ?? '';
    this.#noBanco = this.n;
    this.#recentes.clear();
    this.#recentes.set(this.h, e);
    this.prov = [];
    this.#temEstado = true;
    for (const w of this.relogio.keys()) this.#conhece(w);
    this.regDe(this.chave);
    this.#seguidos = null;
    this.#acompanha();
    this.#novaVotacao();
    this.#reconfere();
    void this.#leODisco();
  }
  /** O que falta confirmar é lido registro por registro. Só com tudo o que já está aqui a comunidade se mostra. */
  async #leODisco(): Promise<void> {
    this.#lendoAte = performance.now() + LE_MS;
    while (!this.closing && this.#lendoAte > 0) { if (!this.#faltaLer()) this.toca(); await dorme(4); }
  }
  #faltaLer(): boolean {
    if (performance.now() >= this.#lendoAte) return false;
    for (const r of this.regs.values()) if (this.#vale(r.w) && !this.#fora(r.w) && (!r.core.opened || r.lidos < r.core.contiguousLength)) return true;
    return false;
  }
  /** Um bloco confirmado que não está aqui: pede a quem tiver, e a ronda tenta outra vez. */
  #faltou: { w: string; n: number } | null = null;
  /** Quando tentar carregar de novo depois de uma falha, como a do disco cheio. */
  #recarrega = 0;
  /** O estado depois do corte `h`, a partir de `de`. `null`: falta algum bloco, ou o app está fechando. */
  async #refazAte(h: number, de: Ponto, paraOBanco: boolean): Promise<Estado | null> {
    let p = de;
    while (p.h < h) {
      const itens: Passada[] = [];
      const inicio = p;
      const t = performance.now();
      // Um trecho por vez, para não travar o resto do app.
      while (p.h < h && itens.length < 256 && performance.now() - t < 40) {
        const l = this.#linha(p.h + 1);
        const c = deBytes(l.bytes)!;
        const entradas: Entrada[] = [];
        for (const [k, [w, n]] of c.relogio.entries()) {
          const inicio = l.de.readUInt32BE(4 * k);
          const { core } = this.regDe(w);
          await core.ready();
          const bs = await Promise.all(Array.from({ length: n - inicio }, (_, i) => core.get(inicio + i, { wait: false })));
          if (this.closing) return null;
          for (const [i, b] of bs.entries()) { if (b === null) { this.#faltou = { w, n }; return null; } entradas.push(decodifica(w, inicio + i, b)); }
        }
        const porConferir = new Set<number>();
        if (l.semAssinatura !== null) for (let i = 0; i < l.semAssinatura.length; i += 4) porConferir.add(l.semAssinatura.readUInt32BE(i));
        const r = this.#passos(p, c, entradas, porConferir).itens;
        itens.push(...r);
        p = { h: c.h, topo: hex(l.hash), n: l.n, rol: r.at(-1)?.rol ?? p.rol, e: r.at(-1)?.e ?? p.e };
        if (!p.rol.equals(l.rol)) throw new Error(`o corte ${c.h} não dá a mesma ordem que deu antes`);
      }
      if (paraOBanco) this.#banco?.sincroniza({ desde: inicio.n, itens, firmes: itens.length, ponto: p });
      await new Promise((f) => { setImmediate(f); });
      if (this.closing) return null;
    }
    this.#faltou = null;
    return p.e;
  }
  lembra<T>(k: string): T | null { return this.#cadeia.lembra<T>(k); }
  /** `jaNoDisco`: nem se faltar luz pode se perder. */
  guarda(k: string, v: unknown, jaNoDisco = false): void { if (!this.closing) this.#cadeia.guarda(k, v, jaNoDisco); }
  #linha(h: number): LinhaDaCadeia {
    const l = this.#cadeia.linha(h);
    if (l === null) throw new Error(`não há o corte ${h}`);
    return l;
  }
  /** Quando o corte `h` foi confirmado. */
  quandoFoi(h: number): number { return h < 1 || h > this.h ? 0 : quandoFoi(this.fechadoEm(h)); }
  hashEm(h: number): string | null { return h === 0 ? ZEROS : h === this.h ? this.topo : h > this.h || !Number.isInteger(h) || h < 0 ? null : hex(this.#cadeia.hash(h)!); }
  /** O corte `h`, já confirmado. */
  fechadoEm(h: number): Fechado { const l = this.#linha(h); return { bytes: l.bytes, corte: deBytes(l.bytes)!, hash: hex(l.hash), cert: l.cert === null ? null : certDeBytes(l.cert) }; }
  /** Quem confirma o corte que vem depois do `h`. */
  #guardasApos(h: number): readonly string[] {
    const g = h === 0 ? 0 : h === this.h ? this.#guardasEm : this.#linha(h).guardas;
    return g === 0 ? (this.#criador === '' ? [] : [this.#criador]) : this.fechadoEm(g).corte.guardas!;
  }

  // ── Uma coisa de cada vez ─────────────────────────────────────────────────────────────

  /** Tudo o que muda a ordem passa por aqui, em fila. Dentro dela nunca se espera pela rede. */
  exclusivo<T>(f: () => Promise<T> | T): Promise<T> {
    const p = this.#cauda.then(f);
    this.#cauda = p.catch(() => {});
    return p;
  }
  toca(): void {
    this.#sujo = true;
    if (this.#agendado || this.closing) return;
    this.#agendado = true;
    setImmediate(() => { this.#agendado = false; void this.exclusivo(() => this.#passa()).catch((e: unknown) => { this.erro('passar', e); }); });
  }
  async #passa(): Promise<void> {
    if (this.closing || !this.#temEstado) return;
    const t = performance.now();
    while (this.#sujo && !this.closing) {
      this.#sujo = false;
      let [mudou, segue] = [false, false];
      while (await this.#avanca()) { mudou = true; if (performance.now() - t > 60) { this.#sujo = segue = this.fila.length > 0; break; } }
      if (!this.#temEstado) return;
      // Quem está alcançando os outros só arruma o que falta confirmar a cada passo se for pouco. Senão, no fim.
      if (!segue || this.#poucoPorConfirmar()) { if (this.#incorpora()) mudou = true; }
      else if (this.#deAntes !== null) { this.#deAntes = null; this.#acompanha(); }
      const abriu = !this.carregado && !this.#faltaLer();
      if (abriu) { await this.proprio.chegou(); this.carregado = true; this.#lendoAte = 0; }
      if (mudou || abriu) this.#atualizou();
      if (abriu) this.emit('carregou');
      if (segue) { this.toca(); return; }
      if (await this.#vota()) this.#sujo = true;
      if (this.#sujo && performance.now() - t > 60) { this.toca(); return; }
    }
  }
  #poucoPorConfirmar(): boolean {
    let n = 0;
    for (const r of this.regs.values()) if ((n += r.lidos - r.inicio) > POUCO) return false;
    return true;
  }
  /** Leva ao banco o que mudou, e só então avisa quem lê. */
  #atualizou(): void {
    if (!this.carregado || this.#deAntes !== null) return;
    if (this.#banco !== null) {
      const ponto = { h: this.h, topo: this.topo, n: this.n, rol: this.#rol, e: this.firme };
      try {
        this.#banco.sincroniza({ desde: this.#noBanco, itens: [...this.#confirmados, ...this.prov], firmes: this.#confirmados.length, ponto });
      } catch (e) { this.#bancoAtrasado = true; this.erro('banco', e); return; }
    }
    this.#bancoAtrasado = false;
    this.#noBanco = this.n;
    this.#confirmados = [];
    this.emit('update');
  }
  /** Põe em dia com o que já chegou, e com o que estava no disco. */
  async update(): Promise<void> {
    await this.#abertura;
    await this.exclusivo(() => this.#passa());
    while (this.#temEstado && !this.carregado && !this.closing) { await dorme(2); await this.exclusivo(() => this.#passa()); }
  }

  // ── O que se lê ───────────────────────────────────────────────────────────────────────

  get length(): number { return this.n + this.prov.length; }
  /** Com a parte provisória. */
  get ultimo(): Estado { return this.#deAntes ?? this.#daqui; }
  get #daqui(): Estado { return this.prov.at(-1)?.e ?? this.firme; }
  /** O resumo da ordem inteira, com a parte provisória: igual em dois computadores quer dizer a mesma ordem. */
  get resumo(): Buffer { return this.prov.at(-1)?.rol ?? this.#rol; }
  get resumoFirme(): Buffer { return this.#rol; }
  get writer(): string { return hex(this.local.key!); }
  get writable(): boolean {
    if (!this.#temEstado || this.closing || this.proprio.duvida) return false;
    const [w, e] = [this.writer, this.ultimo];
    return !this.#fora(w) && (e.escritores.has(w) || (e.seq === 0 && w === this.chave));
  }
  /** Quem confirma agora. */
  get guardas(): readonly string[] { return this.votacao?.guardas ?? []; }
  /** Todos os que falam com este computador agora. */
  get conectados(): string[] { return [...new Set([...this.vizinhos].filter((v) => v.trocando).map((v) => v.deQuem))]; }
  /** Quantos dos registros daqui já estão no computador de mais alguém. */
  get entregue(): number { return this.#entregue; }
  /** Ainda está alcançando o que os outros já confirmaram. */
  get alcancando(): boolean { return !this.#temEstado || this.fila.length > 0 || [...this.vizinhos].some((v) => v.trocando && v.h > this.h); }
  /** Quanto da cadeia dos outros já está aqui. */
  get progresso(): { feito: number; total: number } { return { feito: this.h, total: Math.max(this.h, this.fila.at(-1)?.corte.h ?? 0, ...[...this.vizinhos].map((v) => (v.trocando ? v.h : 0))) }; }

  // ── Escrever ──────────────────────────────────────────────────────────────────────────

  /**
   * Volta depois de gravado no disco, com o lugar de cada um na ordem. Uma função é chamada na hora de gravar, com a
   * vez garantida: o que leva um número em sequência tem de escolhê-lo ali, ou dois teriam o mesmo.
   */
  append(v: Valor | (() => Valor)): Promise<Passada[]> { return this.#grava(v, false).then((r) => r.passadas); }
  /** Como `append`, mas o que a regra recusaria nem é gravado: volta só o motivo. */
  async escreve(v: Valor | (() => Valor)): Promise<{ readonly recusa: Desfecho } | { readonly passadas: Passada[] }> {
    const r = await this.#grava(v, true);
    return r.recusa === null ? { passadas: r.passadas } : { recusa: r.recusa };
  }
  async #grava(v: Valor | (() => Valor), soSeValer: boolean): Promise<{ passadas: Passada[]; recusa: Desfecho | null }> {
    await this.#abertura;
    await this.#alcancaOMeu();
    return this.exclusivo(async () => {
      this.#sujo = true;
      if (!this.#temEstado || this.closing) throw new NaoEscreve();
      if (this.#incorpora()) this.#atualizou();
      if (!this.writable) throw new NaoEscreve();
      const [core, r] = [this.local, this.regDe(this.writer)];
      for (let i = 0; r.lidos < core.length && i < 2000 && !this.closing; i++) await dorme(2);
      const x = typeof v === 'function' ? v() : v;
      const lista = Array.isArray(x) ? (x as readonly Uint8Array[]) : [x as Uint8Array];
      const ts = Math.floor(this.agora());
      if (soSeValer) {
        let e = this.ultimo;
        for (const y of lista) {
          const d = passo(e, r.w, Buffer.from(y), horaDe(e, ts, ts + ADIANTADO_MS), this.regra);
          if (d.motivo !== null) return { passadas: [], recusa: d };
          e = d.estado;
        }
      }
      const i = core.length;
      // Um registro que viu todos os outros fica no fim da ordem: escrever não rearruma nada.
      const deps = [...this.#pontas].filter(([w, n]) => w !== r.w && n > 0);
      const blocos = lista.map((y, k) => codifica(ts, k === 0 ? deps : [], y));
      await core.append(blocos);
      if (r.lidos === i) blocos.forEach((b, k) => { r.nos.push(decodifica(r.w, i + k, b)); });
      this.#pendentes.add(r);
      if (this.#incorpora()) this.#atualizou();
      this.#mudou(r);
      this.toca();
      return { passadas: this.prov.slice(-blocos.length).filter((y) => y.w === r.w && y.x !== null && y.x.i >= i), recusa: null };
    });
  }
  /**
   * O número da próxima ação desta pessoa num escopo. A regra só aceita números que crescem, e contar as que já
   * existem não serve: quem voltou de um backup, ou acabou de trocar de registro, não sabe até onde já tinha ido, e
   * a mensagem nova seria recusada como repetida, em silêncio. O relógio sabe.
   */
  #numero = 0;
  numero(escopo: SequenceScope = { kind: 'community' }): number {
    return (this.#numero = Math.max(this.#numero, Math.floor(this.agora()) - 1, this.ultimo.ds.lastAuthorSeq.get(authorSequenceKey(this.id, escopo)) ?? 0) + 1);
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
  #abreCore(w: string): Hypercore { return this.store.get({ key: Buffer.from(w, 'hex'), writable: false }); }
  /** Quem escreve e quem é membro mudam com o estado: abre o registro de quem entrou, larga quem saiu. */
  #acompanha(): void {
    const e = this.#daqui;
    if (e.escritorDe !== this.#seguidos) {
      this.#seguidos = e.escritorDe;
      for (const w of e.escritores.keys()) { this.medidor?.conhece(w); this.#busca(this.regDe(w)); }
      for (const w of e.aposentados.keys()) if (!this.regs.has(w)) this.#conhece(w);
    }
    const { members } = this.ultimo.ds;
    if (members !== this.#membros) {
      this.#membros = members;
      this.#acolhe();
      this.emit('membros');
    }
  }
  #le(r: Registro): void {
    const { core } = r;
    core.on('append', () => { r.acorda(); });
    void this.#leitor(r, ++r.vez);
  }
  async #leitor(r: Registro, vez: number): Promise<void> {
    while (!this.closing && r.vez === vez) {
      try {
        await abreRegistro(r.core);
        const [de, tem] = [r.lidos, r.core.length];
        let ate = Math.min(tem, de + 128);
        if (this.#temEstado && this.#fora(r.w)) ate = Math.min(ate, Math.max(r.alvo, r.inicio));
        const paga = this.medidor !== null && !this.proprio.meu(r.w);
        if (paga) ate = this.medidor!.ate(r.w, de, ate, tem > 0 ? r.core.byteLength / tem : 0);
        if (ate <= de) { await r.espera(tem > de ? 500 : 0); continue; }
        if (r.baixa?.fim !== ate) { r.baixa?.faixa.destroy(); r.baixa = { fim: ate, faixa: r.core.download({ start: de, end: ate, linear: true }) }; }
        const { core } = r;
        const pedidos = Array.from({ length: ate - de }, (_, k) => core.get(de + k));
        const bs: Buffer[] = [];
        pedidos.forEach((p, k) => { p.then((b) => { bs[k] = b!; }, () => {}); });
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
    if (!this.#temEstado) return false;
    const id = this.ultimo.escritores.get(w)?.identidade;
    return id !== undefined && this.confia(id);
  }
  /** Quem criou, quem modera ou quem entrou entre os primeiros. */
  confia(id: string): boolean {
    const e = this.ultimo;
    if (this.#confianca.de !== e && performance.now() - this.#confianca.em > 500) this.#confianca = { de: e, em: performance.now(), quem: confiaveisDe(e) };
    return this.#confianca.quem.has(id);
  }
  /** O resumo dos primeiros `n` registros de `w`, se este computador os tem. */
  async versao(w: string, n: number): Promise<string | null> {
    const r = this.regs.get(w) ?? (this.relogio.has(w) || this.firme.aposentados.has(w) ? this.regDe(w) : undefined);
    if (r === undefined || !(n >= 1)) return null;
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
    this.#marcaEspera();
    if (this.#deAntes !== null && !this.#faltaLer()) { this.#deAntes = null; if (this.carregado) this.#lendoAte = 0; this.#acompanha(); return true; }
    return mudou;
  }
  /** Desde quando há o que confirmar, e se algo ali não pode esperar por mais mensagens. */
  #marcaEspera(): void {
    if (this.prov.length === 0) { this.#temOQueConfirmar = 0; this.#temPressa = false; return; }
    if (this.#temOQueConfirmar === 0) this.#temOQueConfirmar = performance.now();
    this.#temPressa = this.h === 0 || this.prov.length >= CHEIO || this.prov.some((y) => y.x === null || y.valor[0] !== TAG.op || y.x.autoridade !== null || y.e.escritorDe !== y.de.escritorDe || y.e.ds.members !== y.de.ds.members);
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
    const [antes, agora] = [this.prov.at(-2)?.e ?? this.firme, this.#daqui];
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
  /** Interpreta um registro depois de `antes`. `limite`: até onde vai a hora; num corte é a dele, e no provisório a daqui. */
  #segue(antes: Base, x: Entrada | null, w: string, valor: Buffer, limite: number, provisorio: boolean): Passada {
    this.interpretados++;
    const ts = x?.ts ?? 0;
    const cortado = provisorio && ts > limite;
    const t = cortado ? Math.max(antes.e.hora, limite - ADIANTADO_MS) : horaDe(antes.e, ts, limite);
    const d = passo(antes.e, w, valor, t, this.regra, x?.assinada === true);
    if (x !== null && d.res?.assinada === true) x.assinada = true;
    const h = Buffer.alloc(8);
    h.writeBigUInt64BE(BigInt(t));
    return { x, w, valor, t, cortado, de: antes.e, e: d.estado, rol: resumoDe(antes.rol, Buffer.from(w, 'hex'), h, valor), res: d.res, motivo: d.motivo };
  }
  #poe(x: Entrada | null, w: string, valor: Buffer): void {
    if (x !== null && x.acao === undefined) this.#comAutoridade([x], this.firme);
    this.prov.push(this.#segue(this.prov.at(-1) ?? { e: this.firme, rol: this.#rol }, x, w, valor, Math.floor(this.agora()) + ADIANTADO_MS, true));
    if (x !== null) this.#aponta(this.#pontas, x);
  }
  /** Marca a autoridade de quem age sobre os outros, pelo estado `e`, e põe em ordem. */
  #comAutoridade(v: readonly Entrada[], e: Estado): Entrada[] {
    const de = new Map<string, string | null>();
    for (const x of v) {
      if (x.acao === undefined) x.acao = acaoDe(x.valor);
      if (x.acao === null || !x.acao.manda) { x.autoridade = null; continue; }
      if (!de.has(x.acao.autor)) de.set(x.acao.autor, autoridadeDe(e, x.acao.autor));
      x.autoridade = de.get(x.acao.autor)!;
    }
    return ordena(v);
  }
  /** Ordena de novo tudo o que não está confirmado, e só interpreta de novo do primeiro lugar que mudou. */
  #refaz(): boolean {
    this.#refazer = false;
    const antes = this.prov;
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
      for (const x of this.#comAutoridade(v, this.firme)) lista.push({ x, w: x.w, valor: x.valor });
      const { prov } = this;
      let k = 0;
      while (k < lista.length && k < prov.length && (k > 0 || prov[0]!.de === this.firme) && (lista[k]!.x === null ? prov[k]!.x === null && lista[k]!.valor.equals(prov[k]!.valor) : lista[k]!.x === prov[k]!.x)) k++;
      this.prov = prov.slice(0, k);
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
    return antes.length !== this.prov.length || antes.some((y, k) => y !== this.prov[k]);
  }
  /** Volta a conferir o que cada registro cita: o que está parado, ou o que está confirmado, mudou. */
  #reconfere(): void {
    for (const r of this.regs.values()) { r.pronto = r.inicio; if (r.nos.length > 0) this.#pendentes.add(r); }
    this.#refazer = true;
  }

  // ── Aplicar um corte ──────────────────────────────────────────────────────────────────

  /**
   * O que um corte confirma, em ordem, a partir do anterior: função só dos dois. `porConferir`: os lugares cuja
   * assinatura ainda não foi conferida neste computador; `null`, qualquer um pode ser.
   */
  #passos(de: Base, c: Corte, entradas: readonly Entrada[], porConferir: ReadonlySet<number> | null): { itens: Passada[]; motivo: string | null } {
    const itens: Passada[] = [];
    const poe = (x: Entrada | null, w: string, valor: Buffer): void => {
      if (x !== null && porConferir !== null && !porConferir.has(itens.length)) x.assinada = true;
      itens.push(this.#segue(itens.at(-1) ?? de, x, w, valor, c.hora, false));
    };
    for (const b of c.provas) poe(null, ZEROS, Buffer.concat([Buffer.from([TAG.prova]), b]));
    for (const x of this.#comAutoridade(entradas, de.e)) poe(x, x.w, x.valor);
    if (c.recomeco !== null) poe(null, ZEROS, c.recomeco);
    return { itens, motivo: c.recomeco === null ? null : itens.at(-1)!.motivo };
  }
  /** O mesmo, com os registros que já estão aqui, reaproveitando a parte provisória quando dá no mesmo. */
  #calcula(f: { corte: Corte; hash: string | null }): Calculo {
    if (f.hash !== null && this.#calculado?.hash === f.hash) {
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
    // ordem depende da autoridade de cada um, e o corte anterior pode tê-la mudado. E só se a hora do corte não
    // muda a de nenhum deles.
    const comeca = !this.#refazer && c.recomeco === null && total <= this.prov.length
      && c.provas.every((b, k) => this.prov[k]!.x === null && this.prov[k]!.valor.subarray(1).equals(b))
      && this.prov.slice(c.provas.length, total).every((y) => y.x !== null && y.x.i < (ate.get(y.w) ?? 0) && !y.cortado && y.t <= c.hora);
    const { itens, motivo } = comeca ? { itens: this.prov.slice(0, total), motivo: null } : this.#passos({ e: this.firme, rol: this.#rol }, c, entradas, null);
    const pontas = new Map(this.#pontasFirmes);
    for (const y of itens) if (y.x !== null) this.#aponta(pontas, y.x);
    const r: Calculo = { itens, e: itens.at(-1)?.e ?? this.firme, pontas, comeco: comeca, motivo };
    if (f.hash !== null) this.#calculado = { hash: f.hash, c: r };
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
      const nao = motivo ?? (this.#desmentido(r, this.topo, this.quandoFoi(this.h)) ? 'os guardiões não tinham sumido' : (this.recomeco?.recusa(r, this.firme) ?? null));
      if (nao !== null) { this.conta(`não seguiu um recomeço: ${nao}`); this.#recusados.set(f.hash, { ate: Date.now() + 1000, mentira: nao === MENTIRA }); this.fila = []; this.#calculado = null; return false; }
    } else if (!(await this.#temTudo(f.corte, true, true))) return false;
    const x = this.#calcula(f);
    const guardas = guardioesDe(x.e);
    // Antes do primeiro corte confirma quem criou, e quem acaba de entrar só fica sabendo quem é ao interpretá-lo.
    const lista = f.corte.guardas ?? (this.h === 0 ? [x.e.criador ?? ''] : this.guardas);
    if (lista.join() !== guardas.join()) this.erro('corte', new Error(`a lista de guardiões do corte ${f.corte.h} não é a daqui: ${lista.map(curto).join()}; daqui ${guardas.map(curto).join()}`));
    await this.#aplica(f, x);
    this.fila.shift();
    return true;
  }

  async #aplica(f: Fechado, x: Calculo): Promise<void> {
    const c = f.corte;
    // Antes do corte: se o app fechar entre as duas gravações, o mesmo corte passa por aqui de novo.
    this.proprio.confirmou(x.itens.map((y, k) => ({ w: y.w, valor: y.valor, antes: k === 0 ? this.firme : x.itens[k - 1]!.e })));
    if (this.ensaio.janela !== undefined) await this.ensaio.janela();
    const de = Buffer.alloc(4 * c.relogio.length);
    c.relogio.forEach(([w], k) => { de.writeUInt32BE(this.relogio.get(w) ?? 0, 4 * k); });
    const semAssinatura = x.itens.flatMap((y, k) => (y.x !== null && y.x.assinada !== true ? [k] : []));
    const g = c.guardas === null ? this.#guardasEm : c.h;
    const l: LinhaDaCadeia = {
      hash: Buffer.from(f.hash, 'hex'), bytes: f.bytes, cert: f.cert === null ? null : certEmBytes(f.cert), de, n: this.n + x.itens.length,
      rol: x.itens.at(-1)?.rol ?? this.#rol, pontas: pontasEmBytes(x.pontas), guardas: g, quando: Date.now(),
      semAssinatura: semAssinatura.length === 0 ? null : Buffer.concat(semAssinatura.map((k) => { const b = Buffer.alloc(4); b.writeUInt32BE(k); return b; })),
    };
    // Quem assina este corte assina também o anterior, se os guardiões são os mesmos: as assinaturas daquele já não são
    // precisas. De tanto em tanto ficam, para quem chega poder conferir a cadeia aos pedaços.
    const coberto = f.cert !== null && this.#guardasEm !== this.h && this.h % MARCO !== 0 ? this.h : null;
    this.#cadeia.poe(l, c.relogio.map(([w, n]) => [Buffer.from(w, 'hex'), Math.max(n, this.relogio.get(w) ?? 0)] as const), coberto);
    // Dali em diante, nada pode falhar.
    const deAntes = this.ultimo;
    for (const [w, n] of c.relogio) this.relogio.set(w, Math.max(n, this.relogio.get(w) ?? 0));
    if (this.#criador === '') this.#criador = x.e.criador ?? '';
    const parou = x.e.aposentados !== this.firme.aposentados;
    const mandam = x.e.ds.members !== this.firme.ds.members || x.e.ds.roles !== this.firme.ds.roles || x.e.escritorDe !== this.firme.escritorDe || this.#extras.size > 0;
    if (c.h > this.#votouAte && f.cert?.sigs.some((s) => s[0] === this.id) === true) { this.#votouAte = c.h; this.#ouve = performance.now(); this.conta('não se lembrava de ter votado'); }
    this.h = c.h; this.topo = f.hash; this.n = l.n; this.#autor = c.autor; this.#hora = c.hora; this.#rol = l.rol; this.#guardasEm = g; this.firme = x.e; this.#pontasFirmes = x.pontas;
    if (this.#banco !== null) this.#confirmados.push(...x.itens);
    for (const [w, n] of c.relogio) {
      const r = this.regs.get(w)!;
      if (n <= r.inicio) continue;
      r.nos.splice(0, n - r.inicio);
      r.inicio = n; r.pronto = Math.max(r.pronto, n);
    }
    if (x.comeco) this.prov = this.prov.slice(x.itens.length);
    const solta = x.comeco && this.prov[0] !== undefined && this.prov[0].de !== this.firme;
    if (solta) this.erro('corte', new Error('a ordem provisória não partia deste corte'));
    if (!x.comeco || solta) { if (this.prov.length > 0) this.#deAntes = deAntes; this.prov = []; }
    if (parou || !x.comeco || solta) this.#reconfere();
    else if (this.prov.length > 0) this.#refazer ||= mandam;
    else this.#pontas = new Map(x.pontas);
    this.#calculado = null;
    this.#recentes.set(this.h, this.firme);
    this.#recentes.delete(this.h - RECENTES);
    this.#ultimoCorte = performance.now();
    this.#temOQueConfirmar = 0;
    this.#marcaEspera();
    this.#acompanha();
    this.#novaVotacao();
    if (c.recomeco !== null) this.conta('seguiu um recomeço');
    this.emit('corte', x.itens);
    if (this.fila.length < 2) this.#dizOndeEstou();
  }

  // ── Votar ─────────────────────────────────────────────────────────────────────────────

  #novaVotacao(): void {
    const guardas = this.h === 0 ? (this.#criador === '' ? [] : [this.#criador]) : guardioesDe(this.firme);
    this.votacao = new Votacao(this.key, this.h + 1, this.topo, guardas, this.#autor);
    this.#ruins.clear();
    this.#semRelogios = 0;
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
    return { ...v, sig: hex(this.par.assina(textoDoVoto(this.key, v))) };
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
  #publica(p: Cedula | null, a: Aceite | null, o: Oferta | null = null): void {
    const v = this.#assinaVoto(p, a);
    this.#meusVotos.delete(`${v.h}/${v.anterior}`);
    const b = a === null ? null : (this.votacao.corpo(a.corte)?.bytes ?? o?.bytes ?? this.#corpos.get(a.corte) ?? null);
    if (a !== null && b !== null) this.#guardaCorpo(a.corte, b);
    this.#meusVotos.set(`${v.h}/${v.anterior}`, { p, a, b: b?.toString('base64') ?? null });
    this.#votouAte = Math.max(this.#votouAte, v.h);
    while (this.#meusVotos.size > 8) this.#meusVotos.delete(this.#meusVotos.keys().next().value!);
    // Quem confirma sozinho não tem a quem desmentir: não precisa esperar pelo disco.
    this.guarda('votos', [...this.#meusVotos], this.votacao.guardas.length > 1);
    this.votacao.recebe(v);
    if (o !== null) this.votacao.recebeOferta(o);
    this.espalha('acordo', { votos: [v], ofertas: o === null ? [] : [fora(o)] });
  }
  #aceita(o: Oferta, prometido: Cedula | null, minha: boolean): void {
    const hora = Math.floor(this.agora());
    const a: Aceite = { c: o.c, corte: o.hash, hora, sig: hex(this.par.assina(textoDoAceite(this.key, o.hash, o.c, hora))) };
    this.#publica(prometido !== null && comparaCedula(prometido, o.c) > 0 ? prometido : o.c, a, minha ? o : null);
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
    // A hora daqui, ou a de quem escreveu com o relógio um pouco adiante: assim nenhum deles muda de hora ao ser confirmado.
    // Mas nenhuma que a maioria não aceite: com relógios que não concordam, a hora fica parada, e nada mais para.
    const agora = Math.floor(this.agora());
    const quis = Math.max(agora, ...itens.map((y) => (y.x !== null && y.x.ts <= agora + ADIANTADO_MS ? y.x.ts : 0)));
    const aceitam = this.#horaQueAceitam();
    if (aceitam === null && this.#esperaRelogios()) return null;
    const hora = Math.max(this.#hora, this.firme.hora, Math.min(quis, aceitam ?? 0));
    const c: Corte = { h: this.h + 1, anterior: this.topo, autor: this.id, hora, relogio, provas, guardas: null, recomeco: null };
    const guardas = guardioesDe(this.#calcula({ corte: c, hash: null }).e);
    return emBytes(guardas.join() === this.guardas.join() ? c : { ...c, guardas });
  }
  /** O primeiro registro que `x` cita e que o corte não traz. */
  #aberto(x: Entrada, ate: ReadonlyMap<string, number>, paradas: ReadonlySet<string>): string | null {
    return x.deps.find(([w, n]) => n > Math.max(ate.get(w) ?? 0, this.relogio.get(w) ?? 0) && !paradas.has(w) && !this.firme.aposentados.has(w))?.[0] ?? null;
  }
  /** Este corte é o que eu também confirmaria? `null`: ainda falta algo para saber. */
  async #confere(o: Oferta): Promise<boolean | null> {
    if (this.ensaio.mente === true) return true;
    if (this.#ruins.has(o.hash)) return false;
    const c = o.corte;
    const nao = (porque: string): false => { this.#ruins.add(o.hash); this.conta(`recusou um corte: ${porque}`); return false; };
    if (c.relogio.length + c.provas.length === 0) return nao('vazio');
    if (c.hora < Math.max(this.#hora, this.firme.hora)) return nao('a hora volta');
    if (!this.#aceitaAHora(o)) { this.diz(`a hora do corte ${c.h} está ${Math.round((c.hora - this.agora()) / 60_000)} min adiante`); return null; }
    const paradas = new Set<string>();
    let antes = '';
    for (const b of c.provas) {
      const p = leProva(b);
      if (p === null || p.writer <= antes || this.firme.aposentados.has(p.writer)) return nao('prova que não serve');
      paradas.add(antes = p.writer);
      this.recebeProva(b);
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
    if (!(await this.#temTudo(c, this.votacao.obrigada(o), this.confia(o.c.id)))) return null;
    for (const [w, n] of c.relogio) {
      const r = this.regDe(w);
      for (let i = r.inicio; i < n; i++) if (this.#aberto(r.nos[i - r.inicio]!, ate, paradas) !== null) return nao('falta o que um registro cita');
    }
    const guardas = guardioesDe(this.#calcula(o).e);
    if (c.guardas === null ? guardas.join() !== this.guardas.join() : guardas.join() !== c.guardas.join()) return nao('outra lista de guardiões');
    return true;
  }
  /**
   * Quem propõe não adianta a hora de todos: a recusa vale até o relógio daqui chegar lá. Se ela já estava adiantada,
   * fica parada: o que não pode é tudo parar com ela.
   *
   * Um corte que alguém já aceitou é diferente. Ele pode ter sido confirmado, e ninguém pode propor outro no lugar: se
   * quem concordava com aquela hora saiu, ou acertou o relógio, recusá-lo pararia o grupo até ela chegar. Tem um dia de
   * folga, e, se mesmo assim nada anda, bem mais. Quem vota por mal pode adiantar a hora assim, mas pouco e devagar.
   */
  #aceitaAHora(o: Oferta): boolean {
    const { h, hora } = o.corte;
    const [parada, daqui, obrigada] = [Math.max(this.#hora, this.firme.hora), this.agora(), this.votacao.obrigada(o)];
    if (hora <= Math.max(parada, daqui + (obrigada ? DIA : CORTE_ADIANTADO_MS))) return true;
    if (!obrigada || hora > Math.max(parada, daqui) + FOLGA_MS) return false;
    const agora = performance.now();
    if (this.#travou.h !== h) this.#travou = { h, desde: agora };
    if (agora - this.#travou.desde < 5 * this.aviso) return false;
    for (const [x, t] of this.#folgas) if (agora - t > DIA) this.#folgas.delete(x);
    if (!this.#folgas.has(o.hash)) {
      if (this.#folgas.size >= FOLGAS) return false;
      this.#folgas.set(o.hash, agora);
      this.conta('aceitou uma hora adiantada para não parar');
    }
    return true;
  }
  #travou = { h: 0, desde: 0 };
  readonly #folgas = new Map<string, number>();
  /** Um passo da votação. `true` se fez algo. */
  async #vota(): Promise<boolean> {
    this.#conheceCriador();
    const v = this.votacao;
    // O próximo corte já está confirmado e só falta baixar algo dele: não há mais o que votar nesta altura.
    if (this.ensaio.cala === true || this.fila.length > 0 || !v.guardas.includes(this.id) || v.decidido() !== null) return false;
    if (this.#ouve !== null) {
      // Quem voltou de um backup pode ter votado nesta altura e não se lembrar. Os outros lembram.
      const falta = this.#ouve + 2 * this.aviso - performance.now();
      if (falta > 0 && this.vizinhos.size > 0) { this.#acordaEm(falta); return false; }
      this.#ouve = null;
    }
    const meu = v.votos.get(this.id);
    const [prometido, aceito] = [meu?.prometido ?? null, meu?.aceito ?? null];
    // 1. Aceitar a proposta da rodada mais nova, se nada do que prometi impede.
    for (const o of v.emOrdem()) {
      if (aceito !== null && comparaCedula(o.c, aceito.c) <= 0) break;
      if (o.c.r === 0 ? prometido !== null : prometido !== null && comparaCedula(o.c, prometido) < 0) continue;
      if ((await this.#confere(o)) === true) { this.#aceita(o, prometido, false); return true; }
    }
    // Mensagens esperam um pouco por outras: um corte para muitas ocupa o mesmo que um corte para uma.
    const calma = this.#temOQueConfirmar === 0 || this.#temPressa ? 0 : this.#temOQueConfirmar + this.calma - performance.now();
    // Quem abriu uma rodada pode ter recebido algo que ainda não chegou aqui: a vez dele também conta.
    const pendente = (this.#temOQueConfirmar > 0 && calma <= 0) || v.ofertas.size > 0 || v.aberta(Infinity) !== null;
    const falta = this.#passaRodada(pendente);
    // 2. Prometer a quem abriu a rodada em que estou, ou uma anterior. Nunca a uma que ainda não é hora de abrir.
    const aberta = v.aberta(this.#rodada);
    if (aberta !== null && aberta.id !== this.id && (prometido === null || comparaCedula(aberta, prometido) > 0)) { this.#publica(aberta, aceito); return true; }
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
        if (bytes !== null) { this.#aceita(this.#oferta(prometido, bytes, contaram), prometido, true); return true; }
        if (f === null) break;
        // O que alguém alega ter aceitado obrigaria a repetir algo que ninguém mostra, ou que não se sustenta: refaz a conta
        // sem ele. Não há risco: o que ganhou de verdade foi aceito pela maioria, e sem ela não sobra outra. Quem aceitou
        // algo que já não podia ganhar continua contando, ou três propostas da mesma pessoa parariam o grupo.
        contaram = contaram.filter((x) => x.aceito?.corte !== f);
      }
    }
    if (!pendente) { if (this.#temOQueConfirmar > 0) this.#acordaEm(calma); return false; }
    // 4. Quem montou o corte anterior propõe direto, se há com quem confirmar.
    if (prometido === null && aceito === null && v.primeiro === this.id && this.#aoAlcance().size >= v.maioria) {
      const espera = Math.max(this.#ultimoCorte + this.ack - performance.now(), calma);
      if (espera > 0) { this.#acordaEm(Math.min(espera, falta)); return false; }
      const bytes = await this.#monta();
      if (bytes !== null) { this.#aceita(this.#oferta({ r: 0, id: this.id }, bytes, []), null, true); return true; }
    }
    // 5. Ninguém confirmou no prazo, e a vez é minha: abrir a rodada.
    if (this.#rodada > (prometido?.r ?? 0) && v.dono(this.#rodada) === this.id) {
      this.conta('abriu outra rodada');
      this.#publica({ r: this.#rodada, id: this.id }, aceito);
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
    if (v.guardas.filter((id) => perto.has(id)).length < v.maioria) return this.recomeco?.prazos.lento ?? PRAZOS.lento;
    const base = Math.max(4 * this.ack, 400) * (1 + Math.floor(this.#rodada / v.guardas.length));
    return perto.has(v.dono(this.#rodada)) ? base : base / 2;
  }
  /** Que guardiões dá para alcançar agora, direto ou por meio de alguém, e há quanto tempo se soube de cada um. */
  #aoAlcance(): Map<string, number> {
    const agora = performance.now();
    const r = new Map<string, number>();
    for (const id of this.votacao.guardas) { const ha = agora - (this.#ouvi.get(id) ?? -Infinity); if (ha < 60 * this.aviso) r.set(id, Math.ceil(ha)); }
    for (const id of [this.id, ...[...this.vizinhos].filter((x) => x.trocando).map((x) => x.deQuem)]) if (this.votacao.guardas.includes(id)) r.set(id, 0);
    return r;
  }
  /** Quanto o relógio de cada guardião está adiante do daqui: o que ele mesmo disse, ou o que diz quem o vê. */
  readonly #relogioDe = new Map<string, { d: number; ele: boolean }>();
  #ouveRelogios(v: Vizinho, m: Recado): void {
    if (!Number.isSafeInteger(m['r'])) return;
    v.adiantado = (m['r'] as number) - this.#relogioBruto();
    const anota = (id: string, d: unknown, ele: boolean): void => {
      const ja = this.#relogioDe.get(id);
      if (!Number.isFinite(d) || !this.guardas.includes(id) || (ja?.ele === true && !ele)) return;
      this.#relogioDe.set(id, { d: v.adiantado! + (d as number), ele });
      if (ja === undefined && this.#semRelogios > 0) this.toca();
    };
    anota(v.deQuem, m['d'], true);
    for (const g of Array.isArray(m['g']) ? m['g'].slice(0, 16) : []) if (Array.isArray(g)) anota(String(g[0]), g[2], false);
  }
  /** A hora mais adiantada que a maioria dos guardiões aceitaria agora. `null`: ainda não se sabe a de bastantes. */
  #horaQueAceitam(): number | null {
    const [bruto, daqui] = [this.#relogioBruto(), Math.floor(this.agora())];
    const perto = this.#aoAlcance();
    const horas = this.votacao.guardas.filter((id) => perto.has(id)).map((id) => (id === this.id ? daqui : bruto + (this.#relogioDe.get(id)?.d ?? NaN))).filter((x) => !Number.isNaN(x)).sort((a, b) => b - a);
    const h = horas[this.votacao.maioria - 1];
    return h === undefined ? null : Math.floor(h) + ADIANTADO_MS;
  }
  /**
   * Quem acaba de se ligar diz que horas são logo depois. Propor antes, com a hora daqui, seria arriscar uma que ninguém
   * mais aceita. Se ninguém diz, a hora fica parada neste corte.
   */
  #semRelogios = 0;
  #esperaRelogios(): boolean {
    const agora = performance.now();
    if (this.#semRelogios === 0) this.#semRelogios = agora;
    return agora - this.#semRelogios < 3 * this.aviso;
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
    if (this.ensaio.mudo === true || this.provas.has(w) || this.#investigando.has(w) || (pausa !== undefined && Date.now() < pausa.ate)) return;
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
      if (this.recebeProva(p)) { this.conta('achou a diferença'); return; }
      const k = (pausa?.n ?? 0) + 1;
      v.pausas.set(w, { n: k, ate: Date.now() + Math.min(30_000, 100 * 2 ** k) });
    } catch { /* o vizinho saiu, ou o registro está sendo trocado */ } finally { this.#investigando.delete(w); }
  }
  /** `true` se é nova. Dali em diante o registro para, já na ordem provisória; o próximo corte confirma. */
  recebeProva(bytes: Buffer): boolean {
    if (this.ensaio.mudo === true || !this.#temEstado) return false;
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
    void this.exclusivo(() => { this.guarda('provas', [...this.provas.values()].map((b) => b.toString('base64'))); this.#reconfere(); }).then(() => { this.toca(); }, () => {});
    this.espalha('acordo', { votos: [], ofertas: [], provas: [bytes.toString('base64')] });
    return true;
  }
  /** Um corte fixou outra versão deste registro, ou uma mais longa que a daqui não alcança: busca a dele. */
  async #acerta(r: Registro, n: number, resumo: string): Promise<void> {
    if (r.acertando || this.closing) return;
    r.acertando = true;
    try {
      for (const v of [...this.vizinhos].filter((x) => x.trocando).sort(() => Math.random() - 0.5)) {
        const b = await v.pede<string>('comeco', { w: r.w, n });
        if (b === null) continue;
        const dele = Buffer.from(b, 'base64');
        const lido = leComeco(Buffer.from(r.w, 'hex'), dele);
        if (lido?.length !== n || lido.resumo.toString('hex') !== resumo) continue;
        const meus = r.core.length;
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
            this.recebeProva(monta(Buffer.from(r.w, 'hex'), meu, outro));
          }
        }
        this.diz(`troca ${r.w.slice(0, 4)} n=${n} m=${m} lidos=${r.lidos} core=${r.core.length} contíguo=${r.core.contiguousLength} falta há ${Math.round(performance.now() - r.faltaDesde)}`);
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
    const core = this.#abreCore(r.w);
    await abreRegistro(core);
    await core.applyProof(paraOHypercore(dele));
    r.recomeca(core);
    for (const v of this.vizinhos) v.pedi.delete(r.w);
    this.#le(r);
    this.#reconfere();
    this.#busca(r);
    this.toca();
    // O começo do registro foi junto. Ninguém aqui precisa dele para seguir, mas quem chegar pode pedir.
    void this.inteiro(r.w, this.relogio.get(r.w) ?? 0).catch(() => {});
  }

  // ── Acertar as cadeias ────────────────────────────────────────────────────────────────

  /**
   * Confere uma sequência de cortes que chegou de fora, só pelas assinaturas. Um corte sem elas vale se um dos
   * seguintes, com os mesmos guardiões, as tem: cada um traz o resumo do anterior. `null`: não presta.
   */
  #leCadeia(v: unknown, h: number, anterior: string, guardas: readonly string[]): Fechado[] | null {
    if (!Array.isArray(v)) return null;
    const r: Fechado[] = [];
    let descobertos = 0;
    for (const x of v.slice(0, 2 * LOTE) as { b: string; c: string | null }[]) {
      const bytes = Buffer.from(String(x?.b), 'base64');
      const corte = deBytes(bytes);
      if (corte === null || corte.h !== ++h || corte.anterior !== anterior) return null;
      const hash = hashDoCorte(this.key, bytes);
      let cert: Certificado | null = null;
      if (corte.recomeco !== null) { if (descobertos > 0 || !recomecoBom(corte)) return null; }
      else if (typeof x.c === 'string') {
        cert = certDeBytes(Buffer.from(x.c, 'base64'));
        if (!certificadoBom(this.key, hash, cert, guardas)) return null;
        descobertos = 0;
      } else { if (corte.guardas !== null) return null; descobertos++; }
      r.push({ bytes, corte, hash, cert });
      anterior = hash;
      guardas = corte.guardas ?? guardas;
    }
    // O fim que ninguém cobriu fica de fora: vem no próximo pedido, já com quem o cubra.
    return r.slice(0, r.length - descobertos);
  }
  #guardasDaFila(): readonly string[] { return this.fila.findLast((f) => f.corte.guardas !== null)?.corte.guardas ?? this.#guardasApos(this.h); }
  /** Os cortes a partir de `de`, até um que tenha as assinaturas. */
  #paraFora(de: number, quantos: number): { b: string; c: string | null }[] {
    const { falsos } = this.ensaio;
    const r: { b: string; c: string | null }[] = [];
    const ultimo = falsos?.at(-1)?.corte.h ?? this.h;
    let bytes = 0;
    let coberto = true;
    for (let h = Math.max(1, de); h <= ultimo && (!coberto || (r.length < Math.min(LOTE, quantos) && bytes < 1_000_000)); h++) {
      const f = falsos?.find((x) => x.corte.h === h) ?? this.fechadoEm(h);
      coberto = f.cert !== null || f.corte.recomeco !== null;
      r.push(emTexto(f));
      bytes += f.bytes.length;
    }
    return r;
  }
  /** O vizinho está à frente: busca os cortes que faltam. Se não encaixam nos daqui, compara as duas cadeias. */
  async #sincroniza(v: Vizinho): Promise<void> {
    if (v.ocupado || !this.#temEstado || this.closing) return;
    v.ocupado = true;
    try {
      while (v.vivo && !this.closing && this.#temEstado) {
        this.#conheceCriador();
        const [h, topo] = [this.fila.at(-1)?.corte.h ?? this.h, this.fila.at(-1)?.hash ?? this.topo];
        if (v.h <= h || this.fila.length > 4096) return;
        // Quem chega precisa primeiro saber quem criou a comunidade.
        if (this.#criador === '') { this.#busca(this.regDe(this.chave)); await dorme(20); if (this.closing) return; continue; }
        const r = await v.pede<{ b: string }[]>('cortes', { de: h + 1, n: LOTE }, 10_000);
        if (r === null || r.length === 0) return;
        if ((this.fila.at(-1)?.hash ?? this.topo) !== topo) continue;
        const primeiro = deBytes(Buffer.from(String(r[0]?.b), 'base64'));
        if (primeiro !== null && primeiro.anterior !== topo) { await this.#compara(v); return; }
        const lidos = this.#leCadeia(r, h, topo, this.#guardasDaFila());
        if (lidos === null) { this.conta('cadeia que não presta'); return; }
        if (lidos.length === 0) return;
        const nao = this.#recusados.get(lidos[0]!.hash);
        if (nao?.mentira === true) v.mentira = this.topo;
        if ((nao?.ate ?? 0) > Date.now()) return;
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
    if ((await v.pede<string>('hashDe', { h: fim })) === this.hashEm(fim)) comum = fim;
    while (fim - comum > 1) {
      const m = (comum + fim) >> 1;
      const x = await v.pede<string>('hashDe', { h: m });
      if (x === null) return;
      if (x === this.hashEm(m)) comum = m; else fim = m;
    }
    const base = this.hashEm(comum);
    if (base === null || !this.#temEstado) return;
    const dele: Fechado[] = [];
    const deInicio = this.#guardasApos(comum);
    let guardas = deInicio;
    while (comum + dele.length < v.h && dele.length < 50_000) {
      const r = await v.pede<unknown>('cortes', { de: comum + dele.length + 1, n: LOTE }, 10_000);
      const x = this.#leCadeia(r, comum + dele.length, dele.at(-1)?.hash ?? base, guardas);
      if (x === null || x.length === 0) return;
      dele.push(...x);
      guardas = x.findLast((f) => f.corte.guardas !== null)?.corte.guardas ?? guardas;
    }
    if (dele.length === 0) return;
    await this.exclusivo(async () => {
      if (this.closing || !this.#temEstado || this.hashEm(comum) !== base || this.#guardasApos(comum).join() !== deInicio.join()) return;
      if (!(await this.#ganha(comum, base, dele, v))) { this.diz(`ficou na própria cadeia: comum=${comum} daqui=${this.h} dele=${dele.length} recomeço=${dele[0]!.corte.recomeco !== null}`); v.julgado = { par, ate: Date.now() + 20 * this.aviso }; return; }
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
    const meu = this.h > comum ? this.fechadoEm(comum + 1) : this.fila.find((f) => f.corte.h === comum + 1);
    if (meu?.hash === deles.hash) return false;
    const [meuR, deleR] = [meu, deles].map((f) => (f === undefined || f.corte.recomeco === null ? null : leRecomeco(f.corte.recomeco)));
    const tb = this.quandoFoi(comum);
    if (meuR && !deleR) this.#lembraVida(base, tb, meuR, dele);
    if (deleR && !meuR && meu !== undefined) {
      const minha: Fechado[] = [];
      for (let k = comum + 1; k <= this.h; k++) minha.push(this.fechadoEm(k));
      this.#lembraVida(base, tb, deleR, [...minha, ...this.fila]);
    }
    if (deleR) {
      const e = await this.#estadoNaAltura(comum);
      if (e === null) return false;
      if (this.#desmentido(deleR, base, tb)) { v.manda('vida', { h: comum, v: (this.#vidas.get(base) ?? []).map(emTexto) }); return false; }
      if (passo(e, ZEROS, deles.corte.recomeco!, deles.corte.hora, this.regra).motivo !== null || (this.recomeco?.recusa(deleR, e) ?? null) !== null) return false;
      if (!meuR || this.#desmentido(meuR, base, tb)) return true;
      const d = comparaRecomecos(deleR, meuR, e);
      return d !== 0 ? d < 0 : deles.hash < meu!.hash;
    }
    if (meuR) return this.#desmentido(meuR, base, tb);
    if (meu === undefined) return true;
    // Uma maioria antiga que se junta depois não reescreve o que já está assentado há dias.
    if (this.h > comum && Date.now() - this.#linha(comum + 1).quando > this.regra.sumidoMs) { this.conta('duas ordens confirmadas, e a outra chegou tarde demais'); return false; }
    return deles.hash < meu.hash;
  }
  /** `null`: falta algum bloco para refazer a conta. */
  async #estadoNaAltura(h: number): Promise<Estado | null> { return h === this.h ? this.firme : (this.#recentes.get(h) ?? this.reinterpreta(h)); }
  /** O estado depois do corte `h`, refeito dos registros desde o começo. Tem de dar no mesmo que veio aos poucos. */
  reinterpreta(h = this.h): Promise<Estado | null> { return this.#refazAte(h, { h: 0, topo: ZEROS, n: 0, rol: Buffer.alloc(32), e: inicial(this.key) }, false); }
  /** Guarda o trecho em que os guardiões dados por sumidos confirmaram algo, para mostrar a quem não viu. */
  #lembraVida(base: string, tb: number, r: RecomecoLido, v: readonly Fechado[]): void {
    const fim = v.findIndex((f) => f.corte.recomeco !== null);
    const normais = fim < 0 ? v : v.slice(0, fim);
    let k = ondeDesmente(r, [tb, ...normais.map(quandoFoi)], this.regra.sumidoMs);
    // O trecho tem de se sustentar sozinho: vai até um corte com as assinaturas.
    while (k > 0 && k < normais.length && normais[k - 1]!.cert === null) k++;
    if (k > (this.#vidas.get(base)?.length ?? 0) && k <= 4096 && normais[k - 1]!.cert !== null) this.#vidas.set(base, normais.slice(0, k));
  }
  #desmentido(r: RecomecoLido, base: string, tb: number): boolean { return ondeDesmente(r, [tb, ...(this.#vidas.get(base) ?? []).map(quandoFoi)], this.regra.sumidoMs) >= 0; }
  /** Um vizinho mostra que os guardiões não tinham sumido. Quem seguia o recomeço volta para a cadeia deles. */
  async #recebeVida(v: Vizinho, h: number, texto: unknown): Promise<void> {
    if (!this.#temEstado || !Array.isArray(texto)) return;
    const base = this.hashEm(h);
    if (base === null) return;
    let [x, guardas]: [Fechado[], readonly string[]] = [[], this.#guardasApos(h)];
    for (let i = 0; i < Math.min(texto.length, 4096 + LOTE);) {
      const y = this.#leCadeia(texto.slice(i, i + 2 * LOTE), h + x.length, x.at(-1)?.hash ?? base, guardas);
      if (y === null || y.length === 0) return;
      x = [...x, ...y];
      i += y.length;
      guardas = y.findLast((f) => f.corte.guardas !== null)?.corte.guardas ?? guardas;
    }
    if (x.length === 0 || x.some((f) => f.corte.recomeco !== null) || x.length <= (this.#vidas.get(base)?.length ?? 0)) return;
    this.#vidas.set(base, x);
    v.julgado = { par: '', ate: 0 };
    await this.exclusivo(async () => {
      if (this.closing || !this.#temEstado || h >= this.h || this.hashEm(h) !== base) return;
      const { corte } = this.fechadoEm(h + 1);
      if (corte.recomeco === null || !this.#desmentido(leRecomeco(corte.recomeco)!, base, this.quandoFoi(h))) return;
      await this.#volta(h);
      this.fila = [...x];
      this.#prepara(x);
    });
    this.toca();
  }
  /** Desfaz os cortes depois de `h`. Nada se perde: os registros de cada pessoa continuam aqui, e voltam a esperar confirmação. */
  async #volta(h: number): Promise<void> {
    this.conta('voltou atrás para outra cadeia');
    const deAntes = this.ultimo;
    const eram = new Map<string, number>();
    for (let k = this.h; k > h; k--) { const l = this.#linha(k); deBytes(l.bytes)!.relogio.forEach(([w], i) => { eram.set(w, l.de.readUInt32BE(4 * i)); }); }
    const perto = this.#recentes.get(h);
    this.#cadeia.corta(h, [...eram].map(([w, n]) => [Buffer.from(w, 'hex'), n] as const));
    for (const [w, n] of eram) if (n === 0) this.relogio.delete(w); else this.relogio.set(w, n);
    for (const k of this.#recentes.keys()) if (k > h) this.#recentes.delete(k);
    this.h = h;
    this.#adotaLinha(h === 0 ? null : this.#linha(h));
    this.#calculado = null;
    this.prov = [];
    this.fila = [];
    for (const r of this.regs.values()) {
      const de = this.relogio.get(r.w) ?? 0;
      if (de === r.inicio) continue;
      r.inicio = de; r.nos = []; r.pronto = de;
      void this.#leitor(r, ++r.vez);
      r.acorda();
    }
    this.voltas++;
    // O caminho curto: o estado ainda está na memória, e o banco consegue desfazer até ali.
    if (perto === undefined || (this.#banco !== null && !this.#banco.volta(Math.min(this.n, this.#noBanco)))) { await this.#carrega(); return; }
    this.firme = perto;
    this.#confirmados = [];
    this.#noBanco = Math.min(this.n, this.#noBanco);
    this.#seguidos = null;
    this.#deAntes = deAntes;
    this.#reconfere();
    this.#acompanha();
    this.#novaVotacao();
    void this.#leODisco();
  }

  // ── Vizinhos ──────────────────────────────────────────────────────────────────────────

  /** Com quem este computador troca registros: os membros. Quem ainda não sabe quem são aceita quem o trouxe. */
  aceita(id: string): boolean { const e = this.ultimo; return e.seq === 0 || e.ds.members.get(id)?.state === 'active' || this.#precisaDele(id); }
  /**
   * Um guardião de saída, sem o qual a própria saída dele não se confirma: fala-se com ele até lá. Com outros
   * bastantes por perto, não.
   */
  #precisaDele(id: string): boolean {
    if (!this.guardas.includes(id) || this.firme.ds.members.get(id)?.state !== 'active') return false;
    const [perto, { members }] = [this.#aoAlcance(), this.ultimo.ds];
    const ligados = new Set([...this.vizinhos].filter((v) => v.trocando).map((v) => v.deQuem));
    // Outro que também está de saída só conta se já está ligado: senão, de dois que saem juntos, nenhum seria aceito.
    return this.guardas.filter((g) => g !== id && (ligados.has(g) || (perto.has(g) && members.get(g)?.state === 'active'))).length < this.votacao.maioria;
  }
  /** As conexões por onde se pode falar desta comunidade, e com quem é cada uma. */
  readonly #conexoes = new Map<Protomux, string>();
  /** Quem disse que esta pessoa não é mais membro, e o que disse. */
  readonly #disseram = new Map<string, { readonly estado: string; readonly certo: boolean }>();
  /** Quem está ligado e não trata esta pessoa como membro, e até quando não se bate à porta dele de novo. */
  readonly #naoAbrem = new Map<string, number>();
  /** O pedido com que esta pessoa entrou, enquanto a entrada não está confirmada: ela o mostra a quem ainda não a conhece. */
  pedido: Buffer | null = null;
  /** Quem confere e grava o pedido de quem ainda não se conhece. */
  recebe: ((deQuem: string, pedido: Buffer) => Promise<boolean>) | null = null;
  /**
   * Uma conexão autenticada com alguém. A conversa abre dos dois lados. Se daqui essa pessoa não é membro, só se
   * ouve: ou ela mostra que a comunidade andou e a aceitou, ou fica sabendo que está fora. Com `abre` falso, nem se
   * começa a conversa com quem não é membro: pode ser alguém que não sabe desta comunidade.
   */
  conexao(mux: Protomux, deQuem: string, abre = true): void {
    void this.#abertura.then(async () => {
      await this.exclusivo(() => {});
      if (this.closing || mux.stream.destroyed) return;
      if (!this.#conexoes.has(mux)) {
        this.#conexoes.set(mux, deQuem);
        mux.pair({ protocol: PROTOCOLO_DA_ORDEM, id: nomeDoCanal(this.key) }, () => { this.#conversa(mux, deQuem); });
      }
      if (abre || this.aceita(deQuem)) this.#conversa(mux, deQuem);
    }).catch(() => {});
  }
  /** A conexão acabou, ou não serve mais a esta comunidade. */
  desconexao(mux: Protomux): void {
    const id = this.#conexoes.get(mux);
    if (id === undefined) return;
    this.#conexoes.delete(mux);
    this.#naoAbrem.delete(id);
    mux.unpair({ protocol: PROTOCOLO_DA_ORDEM, id: nomeDoCanal(this.key) });
    for (const v of [...this.vizinhos]) if (v.mux === mux) { this.#solta(v); v.fecha(); }
  }
  #conversa(mux: Protomux, deQuem: string): void {
    if (this.closing || !this.#conexoes.has(mux) || [...this.vizinhos].some((v) => v.mux === mux)) return;
    const v = new Vizinho(mux, this.key, deQuem, this.id, !this.aceita(deQuem), (x, m) => this.#trata(x, m), (x) => { this.#saiu(x); });
    if (!v.vivo) return;
    this.vizinhos.add(v);
    void this.#apresenta(v).catch(() => {});
  }
  async #apresenta(v: Vizinho): Promise<void> {
    const entrada = this.pedido === null ? {} : { entrada: this.pedido.toString('base64') };
    if (v.reservado) { v.manda('oi', { v: VERSAO_DAS_REGRAS, h: this.h, topo: this.topo, tem: [], fora: true, ...entrada }); return; }
    const tem: [string, number, string][] = [];
    for (const r of [...this.regs.values()]) { const n = r.lidos; const x = n > 0 ? await this.versao(r.w, n) : null; if (x !== null) tem.push([r.w, n, x]); }
    v.manda('oi', { v: VERSAO_DAS_REGRAS, h: this.h, topo: this.topo, tem, r: Math.floor(this.#relogioBruto()), d: this.desvio, ...entrada });
    // Só agora: um aviso que chegasse antes da apresentação seria desfeito por ela, que é mais velha. O que
    // andou enquanto ela era montada ficou anotado, e vai a seguir.
    v.apresentei = true;
    if (!v.conta) return;
    void this.#anuncia(false).catch(() => {});
    this.#tudo(v);
  }
  /** Quem era desconhecido e agora se sabe que é membro passa a ser tratado como tal. */
  #acolhe(): void {
    for (const v of [...this.vizinhos]) if (!v.reservado && !this.aceita(v.deQuem)) this.#despede(v);
    for (const v of this.vizinhos) if (v.reservado && this.aceita(v.deQuem)) {
      v.reservado = false;
      void this.#apresenta(v).catch(() => {});
      const disse = v.guardado;
      v.guardado = null;
      if (disse !== null) void this.#trata(v, disse).catch(() => {});
    }
    for (const [mux, id] of this.#conexoes) if (this.aceita(id) && performance.now() >= (this.#naoAbrem.get(id) ?? 0)) this.#conversa(mux, id);
  }
  /**
   * Quem daqui não se conhece mostrou o pedido com que entrou. A notícia da entrada costuma já estar a caminho: só se ela
   * não chegar é que o pedido é gravado aqui também. Cada um espera um tempo, para não gravarem todos ao mesmo tempo.
   */
  #ouvePedido(v: Vizinho, m: Recado): boolean {
    // Ele já aceitou esta pessoa e se apresentou de novo, agora com tudo o que tem: vale o que disse por último.
    if (v.guardado !== null) { v.guardado = m; return true; }
    const pedido = m['entrada'];
    if (typeof pedido !== 'string' || pedido.length > PEDIDO_MAX || this.recebe === null) return false;
    v.guardado = m;
    setTimeout(() => {
      if (!v.vivo || !v.reservado || this.closing) return;
      void this.recebe!(v.deQuem, Buffer.from(pedido, 'base64')).catch(() => false).then(() => {
        this.#acolhe();
        if (v.vivo && v.reservado) this.#despede(v);
      });
    }, this.aviso * (1 + 1.5 * Math.random())).unref();
    return true;
  }
  /** Quem está por perto e trata esta pessoa como membro. */
  #aceitam(): string[] { return [...this.vizinhos].filter((v) => v.trocando && !v.livre && !v.meEstranha).map((v) => v.deQuem); }
  /**
   * O que dizem os que não tratam mais esta pessoa como membro, se bastam para acreditar. Contra eles vale quem a aceita;
   * mas só alguém de confiança vale contra alguém de confiança: dois que foram tirados juntos se aceitam para sempre.
   * `certo`: para alguém de confiança a saída já está confirmada, e não há mais como ela ser desfeita.
   */
  get dizemQueSaiu(): { readonly estado: string; readonly certo: boolean } | null {
    const quem = [...this.#disseram].filter(([id]) => this.aceita(id));
    if (quem.length === 0) return null;
    const [deConfianca, aceitam] = [quem.filter(([id]) => this.confia(id)), this.#aceitam()];
    if (aceitam.length > 0 && (deConfianca.length === 0 || aceitam.some((id) => this.confia(id)))) return null;
    if (deConfianca.length === 0 && quem.length < 2) return null;
    return { estado: (deConfianca[0] ?? quem[0]!)[1].estado, certo: deConfianca.some(([, x]) => x.certo) };
  }
  /** Alguém que com certeza é de lá sabe que esta pessoa também é. Dois recém-chegados podem só saber um do outro. */
  get conhecido(): boolean { return this.#aceitam().some((id) => this.firme.ds.members.get(id)?.state === 'active'); }
  /** Onde está o meu pedido de entrada, se alguém já o gravou e a ordem ainda não passou por ele, e por que não vale. */
  get meuPedido(): { readonly onde: readonly [w: string, i: number]; readonly recusa: string | null } | null {
    const { pedido } = this;
    const p = pedido === null ? undefined : this.prov.find((y) => y.x !== null && y.valor.equals(pedido));
    return p === undefined ? null : { onde: [p.x!.w, p.x!.i], recusa: p.res?.reason ?? null };
  }
  /** O que está neste lugar ainda pode vir a valer? Não, se a ordem já passou por ele, ou se o registro parou antes. */
  aindaPodeValer(w: string, i: number): boolean { return !this.firme.aposentados.has(w) && (this.relogio.get(w) ?? 0) <= i; }
  /** Alguém que está ligado não sabe que esta pessoa é membro. */
  get estranho(): boolean { return this.#naoAbrem.size > 0; }
  /** O que estava pedido a quem saiu pode ser pedido já ao próximo. */
  #saiu(v: Vizinho): void {
    if (!this.vizinhos.delete(v)) return;
    for (const w of v.pedi.keys()) { const r = this.regs.get(w); if (r !== undefined) r.pedidoEm = 0; }
    this.emit('vizinhos');
  }
  #solta(v: Vizinho): void { for (const r of this.regs.values()) if (r.core.opened) r.core.core.replicator.detachFrom(v.mux); }
  /**
   * Não é membro: para-se de trocar qualquer coisa com ele. Se já foi, fica sabendo que está fora. De quem nunca se
   * ouviu falar não se diz nada: pode ter acabado de entrar.
   */
  #despede(v: Vizinho): void {
    this.#solta(v);
    const m = this.ultimo.ds.members.get(v.deQuem);
    const firme = this.firme.ds.members.get(v.deQuem);
    if (m !== undefined) v.manda('fora', { e: m.state, f: firme !== undefined && firme.state !== 'active' });
    v.fecha();
    this.emit('despediu', v.deQuem);
  }
  espalha(t: string, x: Parameters<Vizinho['manda']>[1], menos: Vizinho | null = null): void { for (const v of this.vizinhos) if (v !== menos && v.conta) v.manda(t, x); }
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
  /**
   * Onde este computador está. Quando muda, na ronda seguinte; com tudo parado, só de tempos em tempos: são muitos
   * vizinhos e muitas comunidades, o dia inteiro.
   */
  #dizOndeEstou(pergunta = false): void {
    if (!this.#temEstado) return;
    const falso = this.ensaio.falsos?.at(-1);
    const x = { h: falso?.corte.h ?? this.h, topo: falso?.hash ?? this.topo, s: this.#sabe() };
    const g = [...this.#aoAlcance()].map(([id, ha]) => [id, ha, this.#relogioDe.get(id)?.d ?? null] as const);
    const onde = [x.h, x.topo, x.s, ...g.map(([id, , d]) => (d === null ? `?${id}` : id)).sort()].join();
    const [t, agora] = [this.#tenho(), performance.now()];
    const assentou = agora - this.#tido.desde > 2 * this.aviso;
    for (const v of this.vizinhos) {
      if (!v.conta || !v.apresentei) continue;
      const novidade = pergunta || v.disse.onde !== onde || (assentou && v.disse.t !== t);
      if (!novidade && agora - v.disse.em < CALADO * this.aviso) continue;
      v.disse = { onde, t, em: agora };
      v.manda('sei', { ...x, k: t, g, r: Math.floor(this.#relogioBruto()), d: this.desvio, ...(pergunta ? { p: 1 } : {}) });
    }
  }
  /**
   * O que fazer com o que este vizinho disse por último. Também a cada ronda: o que não deu certo se tenta de novo sem
   * esperar que ele repita.
   */
  #olha(v: Vizinho): void {
    if (v.reservado && v.h <= this.h) this.#despede(v);
    else if (v.h > (this.fila.at(-1)?.corte.h ?? this.h)) void this.#sincroniza(v).catch((e: unknown) => { this.erro('sincronizar', e); });
    else if (v.h > 0 && !v.ocupado && this.#temEstado && v.topo !== this.topo && this.hashEm(v.h) !== v.topo) { v.ocupado = true; void this.#compara(v).catch((e: unknown) => { this.erro('comparar', e); }).finally(() => { v.ocupado = false; }); }
  }
  /** Em resumo, até onde vai aqui o registro de cada um, em dezesseis pedaços: só se conta de novo o pedaço que difere. */
  #tido: { de: unknown; sujo: boolean; t: string; desde: number } = { de: null, sujo: true, t: '', desde: 0 };
  #tenho(): string {
    const { escritores } = this.#daqui;
    if (this.#tido.de === escritores && !this.#tido.sujo) return this.#tido.t;
    const partes = Array.from({ length: 16 }, (): string[] => []);
    for (const w of escritores.keys()) { const n = this.regs.get(w)?.lidos ?? 0; if (n > 0) partes[parseInt(w[0]!, 16)]!.push(`${w}${n}`); }
    const t = partes.map((p) => (p.length === 0 ? '00000000' : resumoDe(p.sort().join()).toString('hex', 0, 4))).join('');
    this.#tido = { de: escritores, sujo: false, t, desde: t === this.#tido.t ? this.#tido.desde : performance.now() };
    return t;
  }
  /**
   * Um aviso pode se perder: chegou cedo demais, ou passou do que se lê de cada um. Se os dois estão parados e não têm
   * o mesmo, conta-se de novo tudo o que há no pedaço que difere. Senão uma mensagem ficaria por chegar até alguém
   * escrever outra. Pode diferir de propósito, por alguém ter escrito demais: por isso cada vez se espera mais.
   */
  async #conta(v: Vizinho): Promise<void> {
    const [t, agora] = [this.#tenho(), performance.now()];
    if (!v.trocando || !v.conta || !v.apresentei || v.sabe.t.length !== t.length || v.sabe.t === t) return;
    if (agora - Math.max(this.#tido.desde, v.sabe.em) < 3 * this.aviso) return;
    const pedacos = new Set<number>();
    for (let k = 0; k < 16; k++) {
      const [daqui, dele] = [t.slice(8 * k, 8 * k + 8), v.sabe.t.slice(8 * k, 8 * k + 8)];
      if (daqui === dele) { v.contei.delete(k); continue; }
      const [par, ja] = [daqui + dele, v.contei.get(k)];
      if (ja?.par === par && agora < ja.ate) continue;
      const espera = ja?.par === par ? Math.min(2 * ja.espera, 600 * this.aviso) : 10 * this.aviso;
      v.contei.set(k, { par, espera, ate: agora + espera });
      pedacos.add(k);
    }
    const itens: [string, number, string][] = [];
    for (const w of this.#daqui.escritores.keys()) {
      const n = this.regs.get(w)?.lidos ?? 0;
      if (n === 0 || !pedacos.has(parseInt(w[0]!, 16))) continue;
      const x = await this.versao(w, n);
      if (x !== null) itens.push([w, n, x]);
    }
    if (itens.length === 0) return;
    this.conta('contou de novo o que tem');
    v.manda('tem', { v: itens });
  }

  /**
   * Alguém pediu um registro. Só se entregam os da comunidade, e a quem conversa com este computador sobre ela.
   * `null`: não é daqui. A promessa acaba quando o registro já está ligado: quem recebeu o pedido espera por ela.
   */
  serve(dk: Buffer, mux: Protomux): Promise<void> | null {
    const w = this.#dk.get(hex(dk));
    const pode = (): boolean => !this.closing && this.#temEstado && [...this.vizinhos].some((v) => v.mux === mux && v.conta);
    if (w === undefined || !pode()) return null;
    const r = this.regDe(w);
    return abreRegistro(r.core).then(() => { const p = r.core.core.replicator; if (!p.attached(mux) && pode()) p.attachTo(mux); }).catch(() => {});
  }
  #ligado(r: Registro, v: Vizinho): boolean { return r.core.opened && r.core.core.replicator.peers.some((p) => p.protomux === v.mux); }
  #liga(r: Registro, v: Vizinho): void {
    v.pedi.set(r.w, performance.now());
    if (r.core.opened) { if (!this.#ligado(r, v)) { const p = r.core.core.replicator; p.detachFrom(v.mux); p.attachTo(v.mux); } return; }
    void abreRegistro(r.core).then(() => { if (v.vivo && !this.#ligado(r, v)) r.core.core.replicator.attachTo(v.mux); }, () => {});
  }
  /** Tem o conteúdo dos primeiros `n` registros de `w`? Se não, pede a mais um vizinho; quem chama tenta de novo depois. */
  async inteiro(w: string, n: number): Promise<boolean> {
    const r = this.regDe(w);
    await r.core.ready();
    if (n === 0 || (await r.core.has(0, n)) === true) return true;
    if (r.tudo === null || r.tudo.core !== r.core || r.tudo.ate < n) {
      if (r.tudo?.core === r.core) r.tudo.faixa.destroy();
      r.tudo = { core: r.core, ate: n, faixa: r.core.download({ start: 0, end: n }) };
    }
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
    const n = Math.max(r.lidos, r.core.contiguousLength);
    if (r.andou.n !== n || r.andou.em === 0) { r.andou = { n, em: agora, religou: agora }; return; }
    if (agora - r.andou.religou < (r.paradoHa > DESISTE ? 2 : 6) * this.aviso) return;
    r.andou.religou = agora;
    // Quem gravou demais está parado de propósito.
    if (this.medidor !== null && this.medidor.ate(r.w, r.lidos, r.lidos + 1, 0) <= r.lidos) return;
    // Daqui já se sabe de um tamanho maior, mas o conteúdo não veio: a conexão com quem o tinha caiu no meio. Quem só
    // tem um pedaço menor não consegue completar um maior. Fica-se com a cópia dele, e o resto vem depois.
    if (r.paradoHa > DESISTE && !this.#fora(r.w) && !this.proprio.meu(r.w)) {
      const menor = sorteia([...this.vizinhos].map((v) => v.tem.get(r.w)).filter((t) => t !== undefined && t[0] > r.lidos && t[0] < r.core.length));
      if (menor !== undefined) { this.conta('ficou com uma cópia mais curta'); void this.#acerta(r, menor[0], menor[1]); return; }
    }
    for (const v of this.vizinhos) if ((v.tem.get(r.w)?.[0] ?? 0) > r.lidos && this.#ligado(r, v)) { this.conta('religou um registro parado'); r.core.core.replicator.detachFrom(v.mux); v.pedi.delete(r.w); r.pedidoEm = 0; }
  }
  /** Falta algo deste registro: pede a um vizinho que diz ter; se não vier logo, a mais um. */
  #busca(r: Registro): void {
    const quero = Math.max(r.alvo, this.#fora(r.w) ? 0 : Math.max(r.conhecido, r.core.length));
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
    this.#tido.sujo = true;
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
      if (!v.trocando || !v.apresentei || !v.conta) continue;
      const itens: [string, number, string][] = [];
      for (const w of [...v.mudou]) {
        const r = this.regs.get(w);
        if (r === undefined || r.lidos === 0) { v.mudou.delete(w); continue; }
        const dele = v.tem.get(w);
        // Quem o escreveu quer saber que já não é o único a tê-lo: a ele se conta, mesmo sem novidade nenhuma no que há.
        const escreveu = this.ultimo.escritores.get(w)?.identidade === v.deQuem;
        if (!todos && (escreveu || (dele?.[0] ?? 0) >= r.lidos || this.#ligado(r, v))) continue;
        // Tira da lista antes de esperar: o que andar enquanto isso entra nela de novo.
        v.mudou.delete(w);
        const [n, x] = [r.lidos, await this.versao(w, r.lidos)];
        if (x === null) { v.mudou.add(w); continue; }
        if (dele?.[0] === n && dele[1] === x && !escreveu) continue;
        itens.push([w, n, this.ensaio.mente === true && Math.random() < 0.3 ? hex(crypto.randomBytes(32)) : x]);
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
      else if (meu !== null && w === this.writer) this.#entregou(w, n);
    }
  }
  /** Mais alguém tem os meus primeiros `n` registros: o que escrevi já não depende só deste computador. */
  #entregou(w: string, n: number): void {
    if (w !== this.writer || n <= this.#entregue) return;
    this.#entregue = n;
    this.guarda('entregue', { w, n });
    this.emit('entregue');
  }

  /** Pergunta já quem tem o que escrevi, em vez de esperar que contem: o app está fechando. */
  async perguntaEntrega(): Promise<void> {
    await Promise.all([...this.vizinhos].filter((v) => v.trocando && v.conta).slice(0, 8).map(async (v) => {
      const x = await v.pede<unknown>('ate', { w: this.writer }, 1_000);
      if (x !== null) await this.#soube(v, [x]);
    }));
  }

  async #confereOMeu(v: Vizinho, r: Registro, n: number): Promise<void> {
    const b = await v.pede<string>('comeco', { w: r.w, n });
    if (b === null || leComeco(Buffer.from(r.w, 'hex'), Buffer.from(b, 'base64'))?.length !== n) return;
    r.conhecido = Math.max(r.conhecido, n);
    this.#busca(r);
  }

  async #trata(v: Vizinho, m: Recado): Promise<unknown> {
    await this.#abertura;
    if (!this.#temEstado) await this.exclusivo(() => {});
    if (this.closing) return null;
    if (m.t === 'fora') {
      this.#disseram.set(v.deQuem, { estado: String(m['e']), certo: m['f'] === true });
      this.#naoAbrem.set(v.deQuem, performance.now() + 10 * this.aviso);
      v.fecha();
      this.emit('fora', v.deQuem);
      return null;
    }
    if (m.t === 'oi') {
      if (Number(m['v']) !== VERSAO_DAS_REGRAS) { v.outraVersao = Number(m['v']) || 0; this.emit('versao', v.outraVersao); return null; }
      v.h = Number(m['h']) || 0; v.topo = String(m['topo']);
      // Não é membro, e não tem nada mais novo para mostrar.
      if (v.reservado && v.h <= this.h) { if (!this.#ouvePedido(v, m)) this.#despede(v); return null; }
      v.apresentado = true;
      v.meEstranha = m['fora'] === true;
      if (v.meEstranha) { if (!v.reservado) this.#naoAbrem.set(v.deQuem, performance.now() + 10 * this.aviso); }
      else { this.#naoAbrem.delete(v.deQuem); if (this.confia(v.deQuem) || ![...this.#disseram.keys()].some((id) => this.confia(id))) this.#disseram.clear(); }
      this.#ouveRelogios(v, m);
      // O que andou aqui antes de ele se apresentar ainda não lhe foi contado.
      void this.#anuncia(false).catch(() => {});
      this.emit('vizinhos');
      await this.#soube(v, m['tem']);
      void this.#sincroniza(v).catch((e: unknown) => { this.erro('sincronizar', e); });
      void this.proprio.entregaMalas(v).catch(() => {});
      this.toca();
      return null;
    }
    // Sem se apresentar com as mesmas regras, nada do que diz tem sentido aqui.
    if (!v.apresentado) {
      // O que andou do lado dele enquanto se espera para saber se é membro vale junto com a apresentação.
      const ja = v.guardado?.['tem'] as unknown;
      if (m.t === 'tem' && Array.isArray(ja) && Array.isArray(m['v']) && ja.length < 5_000) ja.push(...(m['v'] as unknown[]));
      return null;
    }
    if (v.reservado && m.t !== 'sei' && m.t !== 'tem') return null;
    switch (m.t) {
      case 'tem': await this.#soube(v, m['v']); return null;
      case 'sei': {
        v.h = Number(m['h']) || 0; v.topo = String(m['topo']);
        const [s, t] = [String(m['s']), String(m['k'])];
        if (s !== v.sabe.s || t !== v.sabe.t) v.sabe = { s, t, em: performance.now() };
        this.#ouveRelogios(v, m);
        for (const g of Array.isArray(m['g']) ? m['g'].slice(0, 16) : []) if (Array.isArray(g)) this.#viu(String(g[0]), Number(g[1]));
        if (m['p'] === 1) v.disse.em = -Infinity;
        if (v.topo === this.topo && s !== this.#sabe() && !v.reservado) this.#tudoJa(v);
        this.#olha(v);
        return null;
      }
      case 'acordo': {
        for (const b of ((m['provas'] as string[] | undefined) ?? []).slice(0, 64)) this.recebeProva(Buffer.from(b, 'base64'));
        const ofertas: Oferta[] = [];
        for (const o of (m['ofertas'] as { c: Cedula; b: string; v: Voto[] }[]).slice(0, 16)) { const bytes = Buffer.from(String(o.b), 'base64'); if (deBytes(bytes) !== null && Array.isArray(o.v)) ofertas.push(this.#oferta(o.c, bytes, o.v)); }
        this.#conheceCriador();
        this.#recebeAcordo((m['votos'] as Voto[]).slice(0, 64), ofertas, v);
        return null;
      }
      case 'cortes': return this.#paraFora(Number(m['de']), Number(m['n']));
      case 'hashDe': return this.ensaio.falsos?.find((f) => f.corte.h === Number(m['h']))?.hash ?? this.hashEm(Number(m['h']));
      case 'vida': void this.#recebeVida(v, Number(m['h']), m['v']).catch((e: unknown) => { this.erro('desmentir', e); }); return null;
      case 'corpo': return (this.votacao.corpo(String(m['x']))?.bytes ?? this.#corpos.get(String(m['x'])))?.toString('base64') ?? null;
      case 'hash': return this.versao(String(m['w']), Number(m['n']));
      case 'ate': { const w = String(m['w']); const n = this.regs.get(w)?.lidos ?? 0; const x = await this.versao(w, n); return x === null ? null : [w, n, x]; }
      case 'comeco': return (await this.versao(String(m['w']), Number(m['n']))) === null ? null : (await comeco(this.regDe(String(m['w'])).core, Number(m['n']))).toString('base64');
      case 'troca': case 'entrada': case 'herda': case 'mala': return this.proprio.trata(v, m);
      default: return this.recomeco?.trata(v, m) ?? null;
    }
  }

  // ── Rotina ────────────────────────────────────────────────────────────────────────────

  #agendaRonda(): void {
    this.#relogioDaRonda = setTimeout(() => {
      void this.#ronda().catch((e: unknown) => { this.erro('ronda', e); }).finally(() => { if (!this.closing) this.#agendaRonda(); });
    }, this.aviso * (0.75 + Math.random() / 2));
  }
  async #ronda(): Promise<void> {
    if (this.closing) return;
    if (!this.#temEstado) {
      // Abriu sem um bloco que já estava confirmado: busca nos outros e tenta de novo.
      const f = this.#faltou;
      if (f === null ? performance.now() < this.#recarrega : !(await this.inteiro(f.w, Math.max(f.n, this.relogio.get(f.w) ?? 0)))) return;
      this.#recarrega = performance.now() + 10 * this.aviso;
      await this.exclusivo(() => (this.#temEstado || this.closing ? undefined : this.#carrega()));
      this.toca();
      return;
    }
    if (this.#bancoAtrasado) await this.exclusivo(() => { this.#atualizou(); });
    const pulou = this.#relogioPulou();
    if (!pulou) this.#acertaRelogio();
    this.#dizOndeEstou(pulou);
    this.#acolhe();
    for (const v of [...this.vizinhos]) if (v.trocando) this.#insisteCom(v);
    await this.#anuncia(true);
    for (const v of [...this.vizinhos]) await this.#conta(v);
    for (const r of [...this.regs.values()]) this.#busca(r);
    for (const b of this.#talvez.splice(0)) this.recebeProva(b);
    if (this.ensaio.mudo === true) return;
    try {
      await this.#insiste();
      await this.proprio.cuida();
      await this.recomeco?.cuida();
      await this.#avisaQueEstou();
    } catch (e) {
      // Uma saída ou remoção pode ser incorporada entre a consulta a writable
      // e a vez de gravar. A próxima ronda revê o que ainda cabe a esta conta.
      if (!(e instanceof NaoEscreve)) throw e;
    }
    // Algo pode estar esperando só o tempo passar.
    if (this.fila.length > 0 || this.votacao.ofertas.size > 0 || this.#semRelogios > 0) this.toca();
  }
  /** Quem não está no mesmo ponto que este computador, e já devia: tenta-se de novo. */
  #insisteCom(v: Vizinho): void {
    const s = this.#sabe();
    if (s !== this.#soubeDesde.s) this.#soubeDesde = { s, em: performance.now() };
    // O que ele disse envelhece: só vale comparar quando dos dois lados nada anda há um tempo.
    if (v.topo === this.topo && !v.reservado && v.sabe.s !== '' && v.sabe.s !== s && performance.now() - Math.max(v.sabe.em, this.#soubeDesde.em) > 3 * this.aviso) this.#tudoJa(v);
    this.#olha(v);
  }
  #soubeDesde = { s: '', em: 0 };
  /**
   * O relógio do computador foi mexido, ou ele acabou de acordar: o quanto cada um estava adiantado já não vale. Pergunta
   * de novo a todos, e não acerta nada até ouvir.
   */
  #relogioPulou(): boolean {
    const base = this.#relogioBruto() - performance.now();
    const pulou = Math.abs(base - this.#base) > 2_000;
    this.#base = base;
    if (!pulou) return false;
    this.#relogioDe.clear();
    for (const v of this.vizinhos) v.adiantado = null;
    return true;
  }
  #base: number;
  /**
   * O relógio deste computador pode estar errado. Se duas pessoas de confiança ou mais concordam entre si e
   * discordam dele, vale o delas: senão um guardião com o relógio atrasado recusaria todos os cortes.
   */
  #acertaRelogio(): void {
    const v = [...this.vizinhos].filter((x) => x.trocando && x.adiantado !== null && !x.livre && this.confia(x.deQuem)).map((x) => x.adiantado!).sort((a, b) => a - b);
    const m = v[(v.length - 1) >> 1] ?? 0;
    const desvio = v.filter((x) => Math.abs(x - m) < 60_000).length >= 2 && Math.abs(m) > ADIANTADO_MS ? m : 0;
    // Pequenas variações da rede não mexem na hora.
    if ((desvio === 0) === (this.desvio === 0) && Math.abs(desvio - this.desvio) < 10_000) return;
    this.desvio = desvio;
    this.conta('acertou o relógio pelo dos outros');
    this.emit('relogio', desvio);
  }
  /**
   * Quem confirma, ou pode vir a confirmar, precisa ser visto: senão seria trocado por quem fala mais. No máximo uma
   * vez por dia, e só quando a comunidade andou sem esta pessoa. Quem acabou de ser escolhido avisa que assumiu.
   */
  async #avisaQueEstou(): Promise<void> {
    if (!this.writable || this.fila.length > 0 || this.prov.some((y) => y.w === this.writer)) return;
    const e = this.ultimo;
    const p = e.escritores.get(this.writer);
    if (p === undefined || e.seq < 6 || e.ds.community.endedAt !== undefined) return;
    const novo = p.guardiaoDesde !== null && !p.assumiu;
    if (!novo && e.hora - p.visto < 0.8 * this.regra.recenteMs) return;
    if (!novo && p.guardiaoDesde === null && !confiaveisDe(e).has(this.id) && [...e.escritorDe.keys()].sort(porChegada(e)).indexOf(this.id) >= AVISAM) return;
    await this.append(Buffer.from([TAG.presenca]));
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
      await this.append(Buffer.concat([Buffer.from([TAG.prova]), bytes]));
      this.#esperando.set(w, performance.now() + 600_000);
      this.conta('gravou a prova na ordem');
    }
  }
  /** Um recomeço que este computador ajudou a assinar: entra como o próximo corte. */
  async recomecou(valor: Buffer, anterior: string): Promise<boolean> {
    const r = leRecomeco(valor)!;
    const bytes = emBytes({ h: this.h + 1, anterior, autor: this.id, hora: horaDaRodada(r.rodada), relogio: [], provas: [], guardas: r.lista.map(hex), recomeco: valor });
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
    for (const mux of [...this.#conexoes.keys()]) this.desconexao(mux);
    for (const r of this.regs.values()) { r.vez++; r.baixa?.faixa.destroy(); r.tudo?.faixa.destroy(); r.acorda(); }
    await this.#cauda;
    await Promise.all([...[...this.regs.values()].map((r) => r.core), this.local].map((x) => x?.close().catch(() => {})));
    this.#cadeia?.fecha();
  }
}

/** Este computador não pode escrever agora: está abrindo, entrando, trocando de registro ou já saiu. */
export class NaoEscreve extends Error { constructor() { super('ainda não dá para escrever nesta comunidade'); } }

const emTexto = (f: Fechado): { b: string; c: string | null } => ({ b: f.bytes.toString('base64'), c: f.cert === null ? null : certEmBytes(f.cert).toString('base64') });
const fora = (o: Oferta): object => ({ c: o.c, b: o.bytes.toString('base64'), v: o.contaram });
/** O recomeço é deste lugar da cadeia, e o corte diz o mesmo que ele. O resto quem confere é o `passo`. */
function recomecoBom(c: Corte): boolean {
  const r = leRecomeco(c.recomeco!);
  return r !== null && c.relogio.length + c.provas.length === 0 && hex(r.sistema) === c.anterior && r.ate === c.h && c.hora === horaDaRodada(r.rodada) && c.autor === hex(r.rodada.subarray(8)) && c.guardas?.join() === r.lista.map(hex).join();
}
const sorteia = <T>(v: readonly T[]): T | undefined => v[Math.floor(Math.random() * v.length)];
