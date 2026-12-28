// Um computador da comunidade que se defende sozinho de quem grava duas versões do próprio registro.
//
//   detectar  vizinhos comparam o resumo de cada registro; se diferem, acham o ponto e montam a prova
//   isolar    a prova vai para todos e entra na ordem comum: o registro sai, a pessoa continua membro
//   escolher  vale a versão com mais guardiões; no empate, a confirmada, e depois a de quem criou
//   refazer   quem está na outra refaz a cópia, volta com registro novo e regrava o que era seu
//   recomeçar se a maioria dos guardiões se perdeu nisso (ou sumiu), os que restam assinam outra lista
//   desfazer  se a maioria dos guardiões antigos assina que não tinha sumido, o recomeço perde o efeito
//
// Tudo por mensagens entre vizinhos. A escolha é uma conta só sobre os votos, e um voto nunca muda: quem
// tem os mesmos votos chega ao mesmo resultado, e os votos circulam até todos terem todos. Quem escolheu
// cedo, com votos faltando, refaz a conta e muda de lado se preciso.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Corestore from 'corestore';
import Hypercore from 'hypercore';
import Protomux from 'protomux';
import c from 'compact-encoding';
import sodium from 'sodium-native';
import { DIA, PRIMEIROS, REGRA_PADRAO, listaNova, maioria, type Candidato } from './guardioes.ts';
import { FOLGA_MS, No, assina, type Opcoes, type Par, type RecomecoLido } from './no.ts';
import { RODADA, TAG, apoiam, assinaram, corpoDoRecomeco, donosDe, horaDaRodada, leRecomeco, pedidoDeRecomeco, pedidoDeTroca, restantes, type Estado } from './passo.ts';
import { comeco, leProva, metade, monta } from './prova.ts';
import { decodeEnvelope, decodeOp, encodeEnvelope, encodeOp, opSigningHash, sequenceScopeKey } from './regras.ts';

/** `h` vazio: não tinha nenhuma das versões. `dono`: de quem é o registro. `epocas`: as últimas listas de guardiões. */
export type Voto = { w: string; l: number; h: string; firme: boolean; dono: string; epocas: [string, number, string[]][]; id: string; sig?: string };
/** Um ponto em que alguém gravou versões diferentes, com as provas de cada uma. */
type Prova = { writer: string; length: number; versoes: Set<string>; bytes: Buffer[]; vista: number };
/** Mais versões que isto do mesmo ponto não mudam nada: o registro já está isolado. */
const MAX_VERSOES = 8;
const chaveDe = (p: { writer: string; length: number }): string => `${p.writer}/${p.length}`;
/** O que este computador prometeu sobre recomeçar a partir de uma ordem. As rodadas são comparadas como texto. */
type Jura = { rodada: string; aceito: { rodada: string; corpo: string } | null };
export type Prazos = {
  /** De quanto em quanto tempo compara o que tem com os vizinhos. */
  readonly aviso: number;
  /** Quanto espera os votos que faltam antes de escolher um lado. */
  readonly votos: number;
  /** Quanto tempo sem confirmar, com guardiões perdidos, até propor o recomeço. */
  readonly travado: number;
  /** Ausência a partir da qual um guardião conta como sumido (7 dias no app). */
  readonly sumido: number;
  /** Quanto quem refez a cópia espera pelas mensagens dos outros que vinham antes das suas. */
  readonly dependencia: number;
  /** Por quanto tempo quem prometeu ficar não larga a cópia. */
  readonly fica: number;
  /** Há quanto tempo todos os vizinhos de confiança estão juntos em outra ordem, até refazer a cópia. */
  readonly sozinho: number;
  /** Quanto uma mensagem espera por um registro em que dê para escrever. */
  readonly escrever: number;
};
export const PRAZOS: Prazos = { aviso: 150, votos: 1500, travado: 1500, sumido: 7 * DIA, dependencia: 2500, fica: 6000, sozinho: 10 * 60_000, escrever: 30_000 };

/** Inteiro ou nada: o app pode ser fechado no meio. */
const grava = (arquivo: string, texto: string): void => { writeFileSync(`${arquivo}.novo`, texto); renameSync(`${arquivo}.novo`, arquivo); };
const dorme = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const semSig = (v: Voto): Buffer => { const { sig: _, ...x } = v; return Buffer.from(`voto/1${JSON.stringify([x.w, x.l, x.h, x.firme, x.dono, x.epocas, x.id])}`); };

/**
 * "Não sumi": um guardião diz que viu a ordem `s` avançar entre `desde` e `ativo`, sem parar por mais que
 * o prazo, ou que ela passou a outra por uma troca normal. Só pesa se a maioria deles disser.
 */
export type Presenca = { s: string; desde: number; ativo: number; passou: boolean; id: string; sig: string };
export const textoDaPresenca = (x: Omit<Presenca, 'sig'>): Buffer => Buffer.from(`presenca/1${JSON.stringify([x.s, x.desde, x.ativo, x.passou, x.id])}`);

/** Dois recomeços que levam à mesma ordem: mesmo ponto e mesma lista. */
const mesmaOrdem = (a: RecomecoLido, b: RecomecoLido): boolean => a.ate === b.ate && a.sistema.equals(b.sistema) && a.lista.map(hex).sort().join() === b.lista.map(hex).sort().join();
const emBytes = (r: RecomecoLido): Buffer => Buffer.concat([Buffer.from([TAG.recomeco, 0]), r.corpo, r.rodada, ...r.apoios.flatMap((a) => [a.identidade, a.sig])]);
/** Uma ordem avançou entre `desde` e `ativo` sem parar por mais que o prazo. */
type Avanco = { desde: number; ativo: number; passou: boolean };
type Promessa = { id: string; aceito: Jura['aceito'] };

export class Computador {
  no!: No;
  readonly nome: string;
  readonly pasta: string;
  readonly prazos: Prazos;
  readonly opcoes: Opcoes;
  /** Por registro e ponto. */
  readonly provas = new Map<string, Prova>();
  /** Um por pessoa e ponto. Dois diferentes da mesma pessoa anulam o voto dela: ficam os dois, para provar. */
  readonly votos = new Map<string, Voto[]>();
  readonly escolhida = new Map<string, string>();
  /** Por ordem (chave do sistema). Gravado: uma promessa vale mesmo depois de reabrir. */
  readonly juras = new Map<string, Jura>();
  readonly lados = new Set<Lado>();
  /** Os registros que este computador já usou. */
  readonly meus = new Set<string>();
  /** Por que parou de escrever, se parou: a tela precisa dizer. */
  parado: string | null = null;
  fechado = false;
  refazendo: Promise<void> | null = null;
  /** O que aconteceu, para o ensaio contar. */
  readonly fatos: Record<string, number> = {};
  #volta = 0;
  /** A última pasta usada. Voltar para uma cópia antiga não pode fazer a próxima cair numa pasta já usada. */
  #ultimaVolta = 0;
  #relogio: NodeJS.Timeout | null = null;
  #ocupado = false;
  #investigando = new Set<string>();
  #firmeEm = { ate: -1, desde: 0 };

  constructor(pasta: string, o: Opcoes, prazos: Partial<Prazos> = {}, mudo = false) {
    this.mudo = mudo; this.pasta = pasta; this.nome = o.nome; this.prazos = { ...PRAZOS, ...prazos };
    this.opcoes = { ...o, regra: { ...(o.regra ?? REGRA_PADRAO), sumidoMs: this.prazos.sumido }, recusa: (r, e) => this.#recusa(r, e) };
  }

  /** Pasta diferente do nome: o mesmo registro em dois computadores. */
  dir = '';
  static async abre(pasta: string, o: Opcoes, prazos: Partial<Prazos> = {}, mudo = false, dir?: string): Promise<Computador> {
    const p = new Computador(pasta, o, prazos, mudo);
    p.dir = dir ?? o.nome;
    let seguidos: string[] = [];
    if (existsSync(p.#arquivo)) {
      const g = JSON.parse(readFileSync(p.#arquivo, 'utf8')) as { volta: number; ultimaVolta?: number; seguidos?: string[]; conferir?: [string, string][]; provas: string[]; meus: string[]; votos: Voto[]; juras: [string, Jura][]; presencas: Presenca[]; ordens: [string, Avanco][]; gente: [string, Avanco][]; vence: string[] };
      p.#volta = g.volta;
      p.#ultimaVolta = g.ultimaVolta ?? g.volta;
      seguidos = g.seguidos ?? [];
      p.#aConferir = (g.conferir ?? []).map(([w, v]) => ({ w, v: Buffer.from(v, 'base64') }));
      for (const m of g.meus) p.meus.add(m);
      for (const [k, j] of g.juras) p.juras.set(k, j);
      for (const [k, v] of g.ordens) p.#ordens.set(k, v);
      for (const x of g.presencas) p.recebePresenca(x, true);
      for (const [k, v] of g.gente) p.#gente.set(k, v);
      for (const x of g.vence) { const r = leRecomeco(Buffer.from(x, 'base64')); if (r !== null) p.#vence.set(hex(r.sistema), r); }
      for (const b of g.provas) p.#guarda(Buffer.from(b, 'base64'));
      for (const v of g.votos) p.recebeVoto(v, true);
    }
    await p.#abreNo();
    for (const x of seguidos) p.no.seguidos.add(x);
    // Fechou no meio de refazer a cópia: continua de onde parou.
    if (existsSync(p.#arquivoResgate)) {
      const g = JSON.parse(readFileSync(p.#arquivoResgate, 'utf8'));
      p.#antiga = g.antiga;
      p.#resgate = (g.ordem as [string, string][]).map(([w, v]) => ({ w, v: Buffer.from(v, 'base64') }));
      p.#refaz('continuou depois de fechar');
    }
    p.#agenda();
    return p;
  }

  get #arquivo(): string { return join(this.pasta, `${this.dir}-defesa.json`); }
  #salva(): void {
    grava(this.#arquivo, JSON.stringify({ volta: this.#volta, ultimaVolta: this.#ultimaVolta, seguidos: this.no === undefined ? [] : [...this.no.seguidos], conferir: this.#aConferir.map((x) => [x.w, x.v.toString('base64')]), meus: [...this.meus], provas: this.todasProvas(), votos: this.todosVotos(), juras: [...this.juras].slice(-8), presencas: this.presencas(), ordens: [...this.#ordens].slice(-16), gente: [...this.#gente], vence: [...this.#vence.values()].slice(-8).map((r) => emBytes(r).toString('base64')) }));
  }
  todosVotos(): Voto[] { return [...this.votos.values()].flat(); }
  get #arquivoResgate(): string { return join(this.pasta, `${this.dir}-resgate.json`); }
  conta(k: string): void { this.fatos[k] = (this.fatos[k] ?? 0) + 1; if (process.env['DIAG']) console.error(new Date().toISOString().slice(17, 23), this.nome, k); }

  #pastaDe(volta: number): string { return join(this.pasta, volta === 0 ? this.dir : `${this.dir}-${volta}`); }
  async #abreNo(chave: Buffer | null = this.opcoes.chave ?? null): Promise<void> {
    const dir = this.#pastaDe(this.#volta);
    this.no = await No.abre(new Corestore(dir, { allowBackup: true }), { ...this.opcoes, chave });
    this.meus.add(this.no.writer);
  }

  // ── O que este computador tem de cada registro ─────────────────────────────────────────

  #abertos = new Map<string, any>();
  #abertosDe: No | null = null;
  registro(w: string): any {
    if (this.#abertosDe !== this.no) { this.#abertos.clear(); this.#abertosDe = this.no; }
    let k = this.#abertos.get(w);
    if (k === undefined) { k = w === this.no.writer ? this.no.base.local : this.no.base.store.get({ key: Buffer.from(w, 'hex'), compat: false, writable: false, active: false }); this.#abertos.set(w, k); }
    return k;
  }
  /** O resumo dos primeiros `l` registros de `w`, se este computador os tem. */
  async versao(w: string, l: number): Promise<string | null> {
    try {
      const k = this.registro(w);
      await k.ready();
      if (l < 1 || k.length < l) return null;
      return hex(await Promise.race([Hypercore.treeHashFromStorage(k, l), dorme(1000).then(() => { throw new Error('demorou'); })]) as Buffer);
    } catch { return null; }
  }
  async #firmeAte(w: string): Promise<number> {
    const e = this.no.base.activeWriters.get(Buffer.from(w, 'hex'));
    return e ? e.indexed : ((await this.no.base.system?.get(Buffer.from(w, 'hex')))?.length ?? 0);
  }
  async #firme(w: string, l: number): Promise<boolean> { return (await this.#firmeAte(w)) >= l; }

  // ── Detectar e provar ─────────────────────────────────────────────────────────────────

  /** O vizinho tem `l` registros de `w`, com outro resumo: procura onde começou a diferença. */
  async investiga(w: string, l: number, lado: Lado): Promise<void> {
    // Uma diferença já provada continua aparecendo até alguém refazer a cópia: cada vez espera mais.
    const pausa = lado.pausas.get(w);
    if (this.mudo || this.#investigando.has(w) || (pausa !== undefined && Date.now() < pausa.ate)) return;
    this.#investigando.add(w);
    try {
      let [igual, diferente] = [0, l];
      while (diferente - igual > 1) {
        const m = (igual + diferente) >> 1;
        const [a, b] = await Promise.all([this.versao(w, m), lado.pede<string>('hash', { k: w, l: m })]);
        if (a === null || b === null) return;
        if (a === b) igual = m; else diferente = m;
      }
      const dele = await lado.pede<string>('comeco', { k: w, l: diferente });
      if (dele === null) return;
      const p = monta(Buffer.from(w, 'hex'), await comeco(this.registro(w), diferente), Buffer.from(dele, 'base64'));
      // Um vizinho que inventa diferença não consegue assinar por outro: não sai prova nenhuma.
      if (leProva(p) === null) { this.conta('diferença sem prova'); return; }
      this.conta('achou a diferença');
      if (await this.recebeProva(p)) lado.pausas.delete(w);
      else { const n = (pausa?.n ?? 0) + 1; lado.pausas.set(w, { n, ate: Date.now() + Math.min(30_000, 100 * 2 ** n) }); }
    } catch { /* o vizinho saiu, ou este computador está refazendo a cópia */ } finally { this.#investigando.delete(w); }
  }

  /** `false` se não diz nada de novo. */
  #guarda(bytes: Buffer): boolean {
    const p = leProva(bytes);
    if (p === null) return false;
    const antes = this.provas.get(chaveDe(p));
    if (antes === undefined) { this.provas.set(chaveDe(p), { writer: p.writer, length: p.length, versoes: new Set(p.versoes), bytes: [bytes], vista: Date.now() }); return true; }
    if (p.versoes.every((h) => antes.versoes.has(h)) || antes.versoes.size >= MAX_VERSOES) return false;
    for (const h of p.versoes) antes.versoes.add(h);
    antes.bytes.push(bytes);
    antes.vista = Date.now();
    this.escolhida.delete(chaveDe(p));
    return true;
  }
  todasProvas(): string[] { return [...this.provas.values()].flatMap((p) => p.bytes.map((b) => b.toString('base64'))); }
  /** Do ponto mais antigo ao mais novo: quem tem a versão errada num ponto refaz tudo dali em diante. */
  #emOrdem(): Prova[] { return [...this.provas.values()].sort((a, b) => a.length - b.length); }
  isolado(w: string): boolean { return [...this.provas.values()].some((p) => p.writer === w); }

  /**
   * Qualquer um fabrica provas verdadeiras contra registros que ele mesmo inventou, sem limite. Só
   * interessa a de um registro da comunidade; quem ainda não conhece a comunidade aceita algumas.
   */
  async #daqui(w: string): Promise<boolean> {
    const e = await this.no.estado();
    if (e.escritores.has(w) || e.aposentados.has(w)) return true;
    return e.seq === 0 && this.provas.size < 64;
  }
  #talvez: Buffer[] = [];
  /** `true` se trouxe algo novo. */
  async recebeProva(bytes: Buffer): Promise<boolean> {
    if (this.mudo) return false;
    const p = leProva(bytes);
    if (p === null) { this.conta('prova falsa recusada'); return false; }
    const sei = this.provas.get(chaveDe(p))?.versoes;
    if (sei !== undefined && p.versoes.every((h) => sei.has(h))) return false;
    if (!(await this.#daqui(p.writer))) {
      // Pode ser só que a entrada da pessoa ainda não chegou aqui: tenta de novo nas próximas rondas.
      if (!this.#talvez.some((x) => x.equals(bytes))) this.#talvez = [...this.#talvez.slice(-15), bytes];
      return false;
    }
    if (!this.#guarda(bytes)) return false;
    this.#salva();
    for (const l of this.lados) l.manda('prova', { v: bytes.toString('base64') });
    await this.#vota();
    for (const l of this.lados) await l.dizVersoes();
    return true;
  }

  // ── Escolher ──────────────────────────────────────────────────────────────────────────

  #membros: Set<string> | null = null;
  #membro(id: string): boolean { return this.#membros === null ? this.votos.size < 512 : this.#membros.has(id); }
  /** O que este computador sabe das provas e dos votos, num número: se o vizinho sabe outra coisa, trocam tudo. */
  sabe(): string {
    const h = Buffer.alloc(16);
    sodium.crypto_generichash(h, Buffer.from([...[...this.provas].map(([k, p]) => `${k}=${[...p.versoes].sort().join()}`), ...this.todosVotos().map((v) => v.sig!), ...this.presencas().map((x) => x.sig)].sort().join('|')));
    return hex(h);
  }

  /**
   * Um voto por ponto, para sempre: o que este computador tinha quando soube da prova. Vale também no
   * meio de refazer a cópia, com o que a antiga tinha: se quem refaz não votasse, os votos que faltam
   * dariam a vitória ao outro lado, e os dois lados largariam as cópias.
   */
  async #vota(): Promise<void> {
    // Quem voltou para a cópia antiga vota com ela, que já está aberta.
    const largou = (): boolean => this.refazendo !== null && !(this.#antiga?.voltou === true && this.#antiga.volta === this.#volta);
    for (const p of this.provas.values()) {
      if (largou()) { await this.#votaPelaAntiga(p); continue; }
      if (this.votos.has(`${chaveDe(p)}/${this.no.id}`)) continue;
      const h = await this.versao(p.writer, p.length);
      if (h !== null && !this.mente) await this.#completa(p, h, this.registro(p.writer));
      const [e, f] = [await this.no.estado(), await this.no.estadoFirme()];
      const epocas = f.epocas.slice(-16).map((x): [string, number, string[]] => [x.id, x.n, [...x.lista]]);
      if (this.mente) { this.#mentiras(p, epocas); continue; }
      const dono = (e.escritores.get(p.writer) ?? e.aposentados.get(p.writer))?.identidade ?? '';
      const v: Voto = { w: p.writer, l: p.length, h: h ?? '', firme: h !== null && await this.#firme(p.writer, p.length), dono, epocas, id: this.no.id };
      if (largou() || this.votos.has(`${chaveDe(p)}/${this.no.id}`)) return;
      v.sig = hex(assina(semSig(v), this.no.par));
      this.recebeVoto(v);
    }
  }
  /**
   * A versão deste computador pode ser uma terceira, que a prova recebida não mostra. Voto em versão sem
   * prova não conta: o grupo escolheria entre as outras, quem tem a terceira largaria a cópia, e ela podia
   * ser a da maioria. Por isso a prova da terceira vai antes do voto.
   */
  async #completa(p: Prova, h: string, registro: any): Promise<void> {
    if (p.versoes.has(h) || p.versoes.size >= MAX_VERSOES) return;
    const b = p.bytes[0]!;
    const n = b.readUInt32BE(32);
    const nova = monta(Buffer.from(p.writer, 'hex'), await comeco(registro, p.length), b.subarray(36, 36 + n));
    if (!this.#guarda(nova)) return;
    this.conta('provou a própria versão');
    this.#salva();
    for (const l of this.lados) l.manda('prova', { v: nova.toString('base64') });
  }
  async #votaPelaAntiga(p: Prova): Promise<void> {
    const a = this.#antiga;
    if (a === null || a.volta === this.#volta || this.mente || this.votos.has(`${chaveDe(p)}/${this.no.id}`)) return;
    const loja = new Corestore(a.dir, { allowBackup: true, readOnly: true });
    try {
      const k = loja.get({ key: Buffer.from(p.writer, 'hex'), writable: false, active: false });
      await k.ready();
      const h = k.length >= p.length ? hex(await Hypercore.treeHashFromStorage(k, p.length)) : '';
      if (h !== '') await this.#completa(p, h, k);
      const v: Voto = { w: p.writer, l: p.length, h, firme: h !== '' && (a.firmes[p.writer] ?? 0) >= p.length, dono: a.donos[p.writer] ?? '', epocas: a.epocas, id: this.no.id };
      if (this.votos.has(`${chaveDe(p)}/${this.no.id}`)) return;
      v.sig = hex(assina(semSig(v), this.no.par));
      this.recebeVoto(v);
      this.conta('votou pela cópia antiga');
    } finally { await loja.close(); }
  }
  recebeVoto(v: Voto, doDisco = false): void {
    const k = `${v.w}/${v.l}/${v.id}`;
    const antes = this.votos.get(k) ?? [];
    if (antes.length >= 2 || antes.some((x) => semSig(x).equals(semSig(v)))) return;
    // Voto sobre um ponto sem prova, ou de quem não é membro, não ocupa espaço.
    if (!doDisco && (!this.provas.has(`${v.w}/${v.l}`) || !this.#membro(v.id) || v.epocas.length > 16)) return;
    try { if (!sodium.crypto_sign_verify_detached(Buffer.from(v.sig ?? '', 'hex'), semSig(v), Buffer.from(v.id, 'hex'))) return; } catch { return; }
    this.votos.set(k, [...antes, v]);
    if (antes.length > 0) this.conta('anulou voto duplo');
    if (doDisco) return;
    this.#salva();
    for (const l of this.lados) l.manda('voto', { v });
  }

  /**
   * A versão que vale neste ponto. `null`: ainda convém esperar votos. `undefined`: o ponto não importa,
   * porque as versões dele nascem de uma que já perdeu num ponto anterior (`antes`).
   */
  #escolhe(p: Prova, antes: { l: number; h: string } | undefined): string | null | undefined {
    const doPonto = [...this.votos.values()].filter((v) => v[0]!.w === p.writer && v[0]!.l === p.length);
    const validos = doPonto.filter((v) => v.length === 1).map((v) => v[0]!);
    const donos = validos.map((v) => v.dono).filter((d) => d !== '').sort();
    const dono = donos.sort((a, b) => donos.filter((x) => x === b).length - donos.filter((x) => x === a).length || (a < b ? -1 : 1))[0];
    const versoes = new Map<string, Voto[]>();
    for (const v of validos) if (v.id !== dono && p.versoes.has(v.h)) versoes.set(v.h, [...(versoes.get(v.h) ?? []), v]);
    if (antes !== undefined) {
      for (const [h, vs] of versoes) {
        const la = vs.map((v) => this.votos.get(`${p.writer}/${antes.l}/${v.id}`)).filter((v) => v?.length === 1).map((v) => v![0]!.h);
        if (la.filter((x) => x === antes.h).length * 2 <= la.length) versoes.delete(h);
      }
      if (versoes.size === 0) return undefined;
    }
    const esperou = Date.now() - p.vista >= this.prazos.votos;
    // Ninguém além do dono tinha nenhuma: tanto faz, desde que todos fiquem com a mesma.
    if (versoes.size === 0) return esperou ? [...p.versoes].sort()[0]! : null;
    // Os guardiões que contam são os da última lista que os dois lados têm em comum. Para uma lista
    // inventada passar, seria preciso metade de quem votou em cada versão.
    const listas = new Map<string, { n: number; lista: string[]; em: Map<string, number> }>();
    for (const [h, vs] of versoes) for (const v of vs) for (const x of v.epocas) {
      const k = JSON.stringify(x);
      const l = listas.get(k) ?? { n: x[1], lista: x[2], em: new Map<string, number>() };
      l.em.set(h, (l.em.get(h) ?? 0) + 1);
      listas.set(k, l);
    }
    const comum = [...listas].filter(([, l]) => [...versoes].every(([h, vs]) => (l.em.get(h) ?? 0) * 2 >= vs.length)).sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1))[0]?.[1];
    const contam = (comum?.lista ?? [...versoes.values()].flat().map((v) => v.id).sort()).filter((id) => id !== dono);
    const placar = [...versoes].map(([h, vs]) => {
      const ids = new Set(vs.map((v) => v.id));
      const lugar = contam.findIndex((id) => ids.has(id));
      return { h, votos: contam.filter((id) => ids.has(id)).length, firme: vs.some((v) => v.firme && contam.includes(v.id)), lugar: lugar < 0 ? Infinity : lugar };
    }).sort((a, b) => b.votos - a.votos || Number(b.firme) - Number(a.firme) || a.lugar - b.lugar || (a.h < b.h ? -1 : 1));
    const [um, dois] = placar;
    const votaram = new Set(doPonto.map((v) => v[0]!.id));
    const faltam = contam.filter((id) => !votaram.has(id)).length;
    if (esperou || um!.votos > (dois?.votos ?? 0) + faltam || (faltam === 0 && um!.votos > 0)) return um!.h;
    return null;
  }
  /** Refaz a conta de todos os pontos com os votos que tem agora. */
  #decide(): void {
    const ultimo = new Map<string, { l: number; h: string } | null>();
    let mudou = false;
    for (const p of this.#emOrdem()) {
      const antes = ultimo.get(p.writer);
      const h = antes === null ? null : this.#escolhe(p, antes);
      if (h !== undefined) ultimo.set(p.writer, h === null ? null : { l: p.length, h });
      if ((this.escolhida.get(chaveDe(p)) ?? null) === (h ?? null)) continue;
      mudou = true;
      if (h) this.escolhida.set(chaveDe(p), h); else this.escolhida.delete(chaveDe(p));
    }
    if (mudou) for (const l of this.lados) l.reve();
  }
  /** Desde quando a versão daqui, num ponto decidido, não pode ser calculada. */
  readonly #semConta = new Map<string, number>();
  /** Este computador tem, em algum ponto já decidido, uma versão que perdeu? */
  async #errada(): Promise<boolean> {
    for (const p of this.#emOrdem()) {
      const h = this.escolhida.get(chaveDe(p));
      if (h === undefined) continue;
      const minha = await this.versao(p.writer, p.length);
      if (minha !== null && minha !== h && this.escolhida.get(chaveDe(p)) === h) return true;
      // Quem duplicou pode anunciar um tamanho maior de outra versão, sem entregar o meio. Então não dá para
      // calcular qual é a daqui, os outros não têm o que mandar, e a ordem espera para sempre por esse trecho.
      const k = `${chaveDe(p)}/${this.#volta}`;
      if (minha !== null || this.registro(p.writer).length < p.length) { this.#semConta.delete(k); continue; }
      const desde = this.#semConta.get(k) ?? Date.now();
      this.#semConta.set(k, desde);
      if (Date.now() - desde > this.prazos.fica) { this.conta('versão que não dá para conferir'); return true; }
    }
    return false;
  }

  /**
   * Antes de largar a cópia, um vizinho com as versões escolhidas tem de prometer que não larga a dele.
   * Sem isso, dois lados com contas diferentes poderiam trocar de lugar e ninguém ficaria com a comunidade.
   */
  /** `recomeco`: um que o vizinho precisa ter aceitado. */
  async #temQuemFique(recomeco: string | null = null): Promise<boolean> {
    const e = [...this.escolhida];
    const r = await Promise.all([...this.lados].filter((l) => l.deQuem !== '').map((l) => l.pede<boolean>('fica', { e, r: recomeco })));
    if (r.includes(true)) return true;
    this.conta('esperou: ninguém com a versão certa');
    return false;
  }
  #ficaAte = 0;
  async fica(e: [string, string][], r: string | null): Promise<boolean> {
    if (this.refazendo !== null || this.mudo || this.parado !== null) return false;
    const estado = await this.no.estado();
    for (const [k, x] of this.no.recomecos) if (this.#segue(k, x) && this.#desfeito(x.r, estado)) return false;
    const pedido = r === null ? undefined : this.no.recomecos.get(r);
    if (r !== null && (pedido === undefined || !this.#segue(r, pedido))) return false;
    this.#decide();
    for (const [k, h] of e) {
      const p = this.provas.get(k);
      if (p === undefined || this.escolhida.get(k) !== h) return false;
      const minha = await this.versao(p.writer, p.length);
      if (minha !== null && minha !== h) return false;
    }
    if (e.some(([k]) => this.provas.get(k)?.writer === this.no.writer) || this.no.base.view.length === 0) return false;
    this.#ficaAte = Date.now() + this.prazos.fica;
    return true;
  }

  async #age(): Promise<void> {
    if (this.provas.size === 0) return;
    this.#decide();
    if (this.refazendo !== null) return;
    const decididos = this.#emOrdem().filter((p) => this.escolhida.has(chaveDe(p)));
    if (decididos.some((p) => p.writer === this.no.writer)) { if (await this.#temQuemFique()) this.#refaz('registro próprio isolado'); return; }
    if (await this.#errada()) { if (await this.#temQuemFique()) this.#refaz('estava na outra versão'); return; }
    for (const p of decididos) {
      await this.#fixa(p.writer);
      if ((await this.no.estado()).escritores.has(p.writer) && this.no.base.writable) {
        // Basta uma vez: cada um espera um tempo sorteado e confere se alguém já gravou.
        await dorme(Math.random() * this.prazos.aviso * 2);
        if ((await this.no.estado()).escritores.has(p.writer)) { await this.no.base.append(Buffer.concat([Buffer.from([TAG.prova]), p.bytes[0]!])); this.conta('isolou'); }
      }
    }
  }

  /**
   * Fixa a versão escolhida num registro que ainda está vazio aqui. A prova já traz a árvore assinada
   * dela: depois disto, quem duplicou não consegue mais entregar a outra a este computador.
   */
  async #fixa(w: string): Promise<void> {
    const k = this.registro(w);
    await k.ready();
    if (k.length > 0) return;
    // O ponto mais novo já decidido: ele contém os anteriores.
    for (const p of this.#emOrdem().reverse()) {
      const h = p.writer === w ? this.escolhida.get(chaveDe(p)) : undefined;
      if (h === undefined) continue;
      const m = p.bytes.map((b) => metade(b, h)).find((x) => x !== null);
      if (m !== undefined) { await k.applyProof(m).catch((err: Error) => { this.conta(`não fixou: ${err.message}`); }); return; }
    }
  }

  /** Dois vizinhos em versões diferentes de um registro provado não trocam mais nada além de provas e votos. */
  async versoes(): Promise<Record<string, string>> {
    const r: Record<string, string> = {};
    for (const p of this.provas.values()) { const h = (await this.versao(p.writer, p.length)) ?? this.escolhida.get(chaveDe(p)); if (h !== undefined) r[chaveDe(p)] = h; }
    return r;
  }

  // ── Refazer a cópia ───────────────────────────────────────────────────────────────────

  #refaz(motivo: string): void {
    if (this.refazendo !== null || this.parado !== null || Date.now() < this.#ficaAte) return;
    this.conta(`refez a cópia: ${motivo}`);
    this.refazendo = this.#refazJa().catch((err: Error) => { this.conta(`refazer falhou: ${err.message}`); }).finally(() => { this.refazendo = null; });
  }

  /**
   * A ordem antiga, enquanto refaz: o que era meu e, antes disso, de que mensagens dos outros ele
   * depende. Fica em disco até tudo estar regravado.
   */
  #resgate: { w: string; v: Buffer }[] | null = null;
  /** A cópia que tinha antes de começar a refazer: é por ela que este computador vota. */
  #antiga: { dir: string; volta: number; seguidos?: string[]; voltou?: boolean; epocas: Voto['epocas']; donos: Record<string, string>; firmes: Record<string, number> } | null = null;
  #salvaResgate(): void { grava(this.#arquivoResgate, JSON.stringify({ antiga: this.#antiga, ordem: this.#resgate!.map((x) => [x.w, x.v.toString('base64')]) })); }
  /** Mensagens que estão sendo gravadas agora. */
  #gravando = 0;

  async #refazJa(): Promise<void> {
    // `continua`: fechou no meio, e a cópia nova já está aberta.
    let continua = this.#resgate !== null;
    for (;;) {
      if (!continua) await this.#copiaNova(await this.#antigaServe());
      continua = false;
      const r = await this.#voltaAEscrever();
      if (r === 'mudou') { this.conta('refez a cópia: a escolha mudou'); continue; }
      if (r === 'pronto') {
        this.#aConferir = this.#resgate!.filter((x) => this.meus.has(x.w) && x.w !== this.no.writer && [TAG.op, TAG.entrada].includes(x.v[0] as never));
        this.#salva();
        this.#resgate = null; this.#antiga = null; rmSync(this.#arquivoResgate, { force: true });
      }
      return;
    }
  }
  /**
   * A escolha mudou, e a versão que vale agora é a da cópia que este computador largou? Ela ainda está em
   * disco, com um registro que já escreve. Voltar a ela é o que tira do lugar um grupo em que todos
   * largaram a cópia: sem ninguém escrevendo, ninguém põe os registros novos de ninguém na ordem.
   */
  async #antigaServe(): Promise<boolean> {
    const a = this.#antiga;
    if (a === null || a.voltou === true || a.volta === this.#volta) return false;
    const loja = new Corestore(a.dir, { allowBackup: true, readOnly: true });
    try {
      for (const p of this.#emOrdem()) {
        const h = this.escolhida.get(chaveDe(p));
        if (h === undefined) continue;
        if (this.meus.has(p.writer)) return false;
        const k = loja.get({ key: Buffer.from(p.writer, 'hex'), writable: false, active: false });
        await k.ready();
        if (k.length >= p.length && hex(await Hypercore.treeHashFromStorage(k, p.length)) !== h) return false;
      }
      return true;
    } catch { return false; } finally { await loja.close(); }
  }
  async #copiaNova(volta = false): Promise<void> {
    const velho = this.no;
    for (let i = 0; this.#gravando > 0 && i < 100; i++) await dorme(50);
    await velho.base.update();
    const antes = this.#resgate ?? [];
    const tem = new Set(antes.map((x) => hex(x.v)));
    this.#resgate = [...antes];
    for (let i = 0; i < velho.base.view.length; i++) {
      const b: Buffer = await velho.base.view.get(i);
      if (!tem.has(hex(b.subarray(32)))) this.#resgate.push({ w: hex(b.subarray(0, 32)), v: Buffer.from(b.subarray(32)) });
    }
    // O que ainda estava por conferir e a ordem largou.
    const agora = new Set(this.#resgate.map((x) => hex(x.v)));
    for (const x of this.#aConferir) if (!agora.has(hex(x.v))) this.#resgate.push(x);
    if (this.#antiga === null) {
      const [e, f] = [await velho.estado(), await velho.estadoFirme()];
      const donos: Record<string, string> = {};
      const firmes: Record<string, number> = {};
      for (const [w, p] of [...e.escritores, ...e.aposentados]) { donos[w] = p.identidade; firmes[w] = await this.#firmeAte(w); }
      this.#antiga = { dir: this.#pastaDe(this.#volta), volta: this.#volta, seguidos: [...velho.seguidos], epocas: f.epocas.slice(-16).map((x) => [x.id, x.n, [...x.lista]]), donos, firmes };
    }
    this.#salvaResgate();
    const chave = velho.chave;
    const loja = velho.base.store;
    for (const l of [...this.lados]) l.enlace.derruba();
    await Promise.race([velho.fecha().catch(() => {}).then(() => loja.close()).catch(() => {}), dorme(5000)]);
    this.#volta = volta ? this.#antiga!.volta : ++this.#ultimaVolta;
    await this.#abreNo(chave);
    if (volta) { for (const x of this.#antiga!.seguidos ?? []) this.no.seguidos.add(x); this.#antiga!.voltou = true; this.#salvaResgate(); this.conta('voltou para a cópia que tinha largado'); }
    this.#salva();
  }
  async #voltaAEscrever(): Promise<'pronto' | 'parou' | 'mudou'> {
    const isolados = new Set([...this.provas.values()].map((p) => p.writer));
    for (const w of isolados) await this.#fixa(w);
    for (const l of this.#enlaces) l.renova();
    const chave = this.no.chave;
    const ordem = this.#resgate!;

    // Voltar a escrever, com o registro novo.
    const de = Date.now();
    let tentativa = 0;
    for (;;) {
      if (this.fechado) return 'parou';
      this.#decide();
      if (await this.#errada()) return 'mudou';
      const e = await this.no.estado();
      const eu = e.escritorDe.get(this.no.id);
      if (this.no.base.writable && eu === this.no.writer) break;
      // Voltou para a cópia antiga, mas a ordem já tinha trocado o registro dela por um mais novo.
      if (this.#antiga?.voltou === true && this.#volta === this.#antiga.volta && e.aposentados.has(this.no.writer)) return 'mudou';
      if (eu !== undefined && !this.meus.has(eu)) { this.#sobras = ordem.filter((x) => this.meus.has(x.w) && x.v[0] === TAG.op).map((x) => x.v); this.#para(); return 'parou'; }
      // O registro a substituir: o atual ou, se ele foi isolado, o último meu que a ordem conhece.
      const antigo = eu ?? [...this.meus].reverse().find((w) => e.aposentados.get(w)?.motivo === 'isolado');
      if (antigo !== undefined && eu !== this.no.writer && e.ds.members.get(this.no.id)?.state === 'active') {
        const [novo, sai] = [Buffer.from(this.no.writer, 'hex'), Buffer.from(antigo, 'hex')];
        const v = Buffer.concat([Buffer.from([TAG.troca]), novo, sai, this.no.par.publicKey, assina(pedidoDeTroca(chave, novo, sai), this.no.par)]);
        // Um vizinho por vez: o primeiro pode também estar refazendo a cópia, e não conseguir gravar.
        const vivos = [...this.lados].filter((l) => l.trocando);
        vivos[tentativa++ % Math.max(1, vivos.length)]?.manda('troca', { v: v.toString('base64') });
      }
      if (Date.now() - de > 8000 && process.env['DIAG']) {
        console.error(`   espera: ${this.situacao()} eu=${eu?.slice(0, 4)} antigo=${antigo?.slice(0, 4)}`);
        await dorme(4000);
      }
      await dorme(this.prazos.aviso * 2);
    }

    // Regravar o que era meu e a ordem que vale não tem, depois daquilo de que dependia.
    const vale = (v: Buffer): boolean => v[0] === TAG.op || v[0] === TAG.entrada;
    let la = await this.#naOrdem();
    const limite = Date.now() + this.prazos.dependencia;
    for (let i = 0; i < ordem.length; i++) {
      const x = ordem[i]!;
      if (!this.meus.has(x.w) || !vale(x.v) || la.has(hex(x.v))) continue;
      const antes = ordem.slice(0, i).filter((y) => vale(y.v) && !this.meus.has(y.w) && !isolados.has(y.w));
      while (!antes.every((y) => la.has(hex(y.v))) && Date.now() < limite && !this.fechado) { await dorme(this.prazos.aviso); la = await this.#naOrdem(); }
      if (this.fechado) return 'parou';
      this.#decide();
      if (await this.#errada()) return 'mudou';
      const v = await this.#renumera(x.v);
      // Anotado antes de gravar: se fechar entre um e outro, a volta reconhece a mesma ação.
      if (v !== x.v) { ordem[i] = { w: this.no.writer, v }; this.#salvaResgate(); }
      await this.no.grava(v);
      this.conta('regravou');
      la = await this.#naOrdem();
    }
    return 'pronto';
  }

  /**
   * O que era meu, escrito num registro que foi trocado. Ver a mensagem na ordem não basta: enquanto a
   * troca não está confirmada, a ordem ainda pode se rearrumar com a troca antes da mensagem, e o Autobase
   * larga o que um registro aposentado escreveu depois. Confirmada a troca, o que falta é regravado.
   */
  #aConferir: { w: string; v: Buffer }[] = [];
  async #confere(): Promise<void> {
    if (this.#aConferir.length === 0 || !this.no.base.writable) return;
    const no = this.no;
    const f = await no.estadoFirme();
    const prontas = this.#aConferir.filter((x) => f.aposentados.has(x.w));
    if (prontas.length === 0) return;
    const la = await this.#naOrdem();
    for (const x of prontas) {
      if (this.refazendo !== null || no !== this.no || this.fechado) return;
      if (!la.has(hex(x.v))) {
        const v = await this.#renumera(x.v);
        await no.grava(v);
        this.conta('regravou depois de confirmar a troca');
      }
      this.#aConferir = this.#aConferir.filter((y) => y !== x);
    }
    this.#salva();
  }

  async #naOrdem(): Promise<Set<string>> {
    const s = new Set<string>();
    await this.no.base.update();
    for (let i = 0; i < this.no.base.view.length; i++) s.add(hex(((await this.no.base.view.get(i)) as Buffer).subarray(32)));
    return s;
  }

  /** A mesma ação, com a mesma assinatura se o número ainda serve; senão, assinada de novo. */
  async #renumera(v: Buffer): Promise<Buffer> {
    if (v[0] !== TAG.op) return v;
    const env = decodeEnvelope(v.subarray(1));
    const op = env === null ? null : decodeOp(env.op);
    if (op === null || hex(op.author) !== this.no.id) return v;
    const e = await this.no.estado();
    const escopo = sequenceScopeKey(op.sequenceScope);
    const ultimo = Math.max(0, ...[...e.ds.lastAuthorSeq].filter(([k]) => k.startsWith(this.no.id) && k.endsWith(escopo)).map(([, n]) => n));
    if (op.authorSeq > ultimo) return v;
    this.conta('renumerou');
    const todos = Math.max(this.no.base.local.length, ...[...e.ds.lastAuthorSeq].filter(([k]) => k.startsWith(this.no.id)).map(([, n]) => n));
    const nova = encodeOp({ ...op, authorSeq: todos + 1 });
    return Buffer.concat([Buffer.from([TAG.op]), encodeEnvelope({ op: nova, sig: assina(opSigningHash(nova), this.no.par) })]);
  }

  /**
   * A mesma conta em dois computadores: só um continua escrevendo. O que parou entrega ao outro o que
   * tinha escrito; as ações já vêm assinadas pela mesma pessoa.
   */
  #sobras: Buffer[] = [];
  readonly #herdados = new Set<string>();
  #para(): void { if (this.parado !== null) return; this.parado = 'esta conta entrou em outro computador'; this.conta('parou: outro computador'); }
  get temSobras(): boolean { return this.#sobras.length > 0; }
  async #entregaSobras(): Promise<void> {
    if (this.#sobras.length === 0) return;
    for (const l of this.lados) if (l.deQuem === this.no.id && await l.pede<boolean>('herda', { v: this.#sobras.map((x) => x.toString('base64')) }) === true) { this.#sobras = []; return; }
  }
  async herda(lista: readonly Buffer[]): Promise<boolean> {
    if (this.refazendo !== null || this.parado !== null || !this.no.base.writable) return false;
    const la = await this.#naOrdem();
    for (const v of lista) {
      const env = v[0] === TAG.op ? decodeEnvelope(v.subarray(1)) : null;
      const op = env === null ? null : decodeOp(env.op);
      if (op === null || hex(op.author) !== this.no.id || !sodium.crypto_sign_verify_detached(Buffer.from(env!.sig), opSigningHash(env!.op), this.no.par.publicKey)) continue;
      if (la.has(hex(v)) || this.#herdados.has(hex(v))) continue;
      this.#herdados.add(hex(v));
      await this.no.grava(await this.#renumera(v));
      this.conta('herdou');
    }
    return true;
  }

  // ── Recomeçar ─────────────────────────────────────────────────────────────────────────

  readonly visto = new Map<string, { n: number; em: number }>();
  /** Há mais que o prazo sem notícia desta pessoa: pela hora que ela declarou ou, se isso não diz nada, pelo registro parado. */
  #sumiu(w: string, e: Estado): boolean {
    const n = this.registro(w).length as number;
    const v = this.visto.get(w);
    if (v === undefined || v.n !== n) this.visto.set(w, { n, em: Date.now() });
    const p = e.escritores.get(w);
    const agora = this.no.agora();
    // Uma conexão que cai por um instante não faz sumir quem estava aqui até agora.
    const g = p === undefined ? undefined : this.#gente.get(p.identidade);
    if (p !== undefined && (this.#aqui().has(p.identidade) || (g !== undefined && agora - g.ativo < this.prazos.sumido))) return false;
    if (p !== undefined && p.disse > 0 && p.disse <= agora && agora - p.disse >= this.prazos.sumido) return true;
    return v !== undefined && v.n === n && Date.now() - v.em > this.prazos.sumido;
  }
  #aqui(): Set<string> { return new Set([this.no.id, ...[...this.lados].filter((l) => l.trocando).map((l) => l.deQuem)]); }
  /** Quando cada pessoa esteve conectada a este computador, e quando ele mesmo esteve aberto. */
  readonly #gente = new Map<string, Avanco>();
  #genteSalva = 0;
  #ve(): void {
    const agora = this.no.agora();
    for (const id of this.#aqui()) {
      const g = this.#gente.get(id);
      if (g === undefined || agora - g.ativo >= this.prazos.sumido) this.#gente.set(id, { desde: agora, ativo: agora, passou: false });
      else g.ativo = Math.max(g.ativo, agora);
    }
    if (agora - this.#genteSalva > FOLGA_MS) { this.#genteSalva = agora; this.#salva(); }
  }
  /** Os guardiões que não vão mais assinar, do ponto de vista deste computador. */
  async #perdidos(guardas: readonly string[], e: Estado): Promise<string[]> {
    const r: string[] = [];
    for (const w of guardas) {
      const sumiu = this.#sumiu(w, e);
      const fora = e.aposentados.get(w)?.motivo;
      if (sumiu || fora === 'isolado' || fora === 'trocado') r.push(w);
    }
    return r;
  }
  /** Guardiões e pessoas de confiança que sumiram. O recomeço diz quem são, e cada um que assina confere. */
  #fora(guardas: readonly string[], e: Estado): string[] {
    const sumiu = (id: string | undefined): id is string => id !== undefined && this.#sumiuPessoa(id, e);
    const fora = new Set(donosDe(e, guardas).filter(sumiu));
    // No lugar de quem sumiu vale a próxima pessoa a ter entrado, que também pode ter sumido.
    for (;;) {
      const mais = restantes(e, fora).filter(sumiu);
      // A lista viaja com o tamanho em um byte.
      if (mais.length === 0 || fora.size > 250) return [...fora].sort();
      for (const x of mais) fora.add(x);
    }
  }
  /** Conectados que já seguem outro recomeço desta mesma ordem: nela, não assinam mais. */
  #noutra = new Set<string>();
  #sumiuPessoa(id: string, e: Estado): boolean {
    if (this.#noutra.has(id)) return true;
    const w = e.escritorDe.get(id);
    return w !== undefined && this.#sumiu(w, e);
  }
  async #travado(e: Estado): Promise<string[] | null> {
    const b = this.no.base;
    const guardas = this.no.guardas();
    // O registro de quem vota é olhado sempre, para saber desde quando sumiu.
    const perdidos = await this.#perdidos(guardas, e);
    if (b.view.signedLength !== this.#firmeEm.ate || b.view.signedLength === b.view.length) this.#firmeEm = { ate: b.view.signedLength, desde: Date.now() };
    if (guardas.length - perdidos.length >= maioria(guardas.length) || Date.now() - this.#firmeEm.desde < this.prazos.travado) return null;
    return guardas;
  }

  /**
   * A lista quando todas as pessoas de confiança presentes refizeram a cópia. O registro novo delas só
   * entra na parte confirmada depois do recomeço, e o recomeço só aceita quem já estava nela: sem uma
   * ponte, o grupo inteiro presente ficaria parado para sempre. Valem todos os guardiões que continuam
   * inteiros, que já tinham esse papel; sem nenhum, os membros presentes. Confirmada a ordem, a revisão
   * normal devolve o lugar às pessoas de confiança.
   */
  #ponte(guardas: readonly string[], e: Estado, firme: Estado, bons: ReadonlySet<string>, aqui: ReadonlySet<string>): string[] {
    const pode = [...e.escritores].filter(([w, p]) => aqui.has(p.identidade) && firme.escritores.get(w)?.escreveu === true);
    if (pode.some(([, p]) => bons.has(p.identidade))) return [];
    const inteiros = pode.map(([w]) => w).filter((w) => guardas.includes(w)).sort();
    if (inteiros.length > 0) return inteiros;
    return listaNova(pode.map(([w, p]) => ({ writer: w, visto: p.visto, dias: p.dias.length, criador: false, escreveu: true, guardiao: false, assumiu: false, confiavel: true })), e.escritores.size, this.no.regra);
  }

  async #recomeca(): Promise<void> {
    if (this.refazendo !== null || !this.no.base.writable || this.parado !== null) return;
    const e = await this.no.estado();
    const guardas = await this.#travado(e);
    if (guardas === null) return;
    const firme = await this.no.estadoFirme();
    const vizinhos = [...this.lados].filter((l) => l.trocando);
    const respostas = await Promise.all(vizinhos.map(async (l) => ({ id: l.deQuem, p: await l.pede<{ ate: number; sistema: string }>('ponto', {}) })));
    const daqui = hex(this.no.base.core.key);
    const recusado = [...this.no.recomecos.values()].some((x) => !x.vale && hex(x.r.sistema) === daqui && this.#mentira(x.r, e));
    this.#noutra = new Set(recusado ? respostas.filter((x) => x.p !== null && x.p.sistema !== daqui).map((x) => x.id) : []);
    const aqui = new Set([...this.#aqui()].filter((id) => !this.#noutra.has(id)));
    // Se a maioria dos guardiões está aqui, só com registro novo, ela mesma assina: ninguém precisa ser dado por sumido.
    const deles = guardas.filter((w) => e.aposentados.get(w)?.motivo !== 'isolado').map((w) => (e.escritores.get(w) ?? e.aposentados.get(w))?.identidade ?? '');
    const fora = new Set(new Set(deles.filter((id) => aqui.has(id))).size >= maioria(guardas.length) ? [] : this.#fora(guardas, e));
    const bons = new Set(restantes(e, fora));
    // Só entra na lista quem já escrevia no ponto confirmado: o Autobase refaz a ordem a partir dele.
    const cands: Candidato[] = [];
    for (const [w, p] of e.escritores) if (aqui.has(p.identidade) && firme.escritores.get(w)?.escreveu === true) cands.push({ writer: w, visto: p.visto, dias: p.dias.length, criador: p.identidade === e.criador, escreveu: true, guardiao: false, assumiu: false, confiavel: bons.has(p.identidade) });
    const daRegra = listaNova(cands, e.escritores.size, this.no.regra);
    const lista = daRegra.length > 0 || fora.size > 0 ? daRegra : this.#ponte(guardas, e, firme, bons, aqui);
    if (lista.length === 0) return;
    const b = this.no.base;
    // Parte do ponto que todos os presentes já confirmaram. Quem refez a cópia pode ter confirmado menos:
    // os registros antigos de quem estava no outro lado citam a versão que foi descartada.
    const pontos = respostas.map((x) => x.p).filter((x) => x !== null && x.sistema === hex(b.core.key));
    const ate = Math.min(b.signedLength, ...pontos.map((x) => x!.ate));
    const meu = corpoDoRecomeco({ sistema: b.core.key, ate, guardas: guardas.map((w) => Buffer.from(w, 'hex')), lista: lista.map((w) => Buffer.from(w, 'hex')), fora: [...fora].map((x) => Buffer.from(x, 'hex')) });
    const desiste = async (motivo: string): Promise<void> => { this.conta(motivo); await dorme(this.prazos.aviso * (2 + Math.random() * 6)); };

    // Duas pessoas podem propor ao mesmo tempo, com pontos ou listas diferentes. Se as duas propostas
    // passassem, cada parte do grupo seguiria uma. Por isso são duas etapas: a maioria promete não
    // aceitar rodadas mais antigas e conta o que já aceitou; o que já foi aceito tem de ser repetido.
    const sistema = hex(b.core.key);
    const hora = Buffer.alloc(8);
    hora.writeBigUInt64BE(BigInt(Math.max(Math.floor(this.no.agora()), Number.parseInt(this.juras.get(sistema)?.rodada.slice(0, 16) ?? '0', 16) + 1)));
    const rodada = hex(Buffer.concat([hora, Buffer.from(this.no.id, 'hex')]));
    const prometeram = (await Promise.all([this.jura(sistema, rodada), ...vizinhos.map((l) => l.pede<Promessa>('jura', { s: sistema, n: rodada }))])).filter((x) => x !== null);
    if (!apoiam(e, guardas, fora, new Set(prometeram.map((x) => x.id)))) { await desiste('recomeço sem apoio'); return; }
    // Uma proposta aceita pode ter ficado impossível: alguém da lista trocou de registro, quem ela diz que
    // sumiu voltou, ou alguém que ela não dava por sumido, e que teria de assinar, sumiu ou foi para outra
    // ordem. Repeti-la travaria o grupo para sempre. Se alguém chegou a publicá-la, os dois
    // recomeços se encontram e `#melhor` escolhe.
    const possivel = (x: { corpo: string }): boolean => {
      const r = leRecomeco(Buffer.concat([Buffer.from([TAG.recomeco, 0]), Buffer.from(x.corpo, 'base64'), Buffer.alloc(RODADA + 96)]));
      return r !== null && r.ate <= b.signedLength && r.lista.every((w) => e.escritores.get(hex(w))?.escreveu === true) && r.fora.every((x) => this.#sumiuPessoa(hex(x), e))
        && r.guardas.map(hex).sort().join() === guardas.slice().sort().join()
        && apoiam(e, guardas, new Set(r.fora.map(hex)), new Set([...e.ds.members.keys()].filter((id) => !this.#sumiuPessoa(id, e))));
    };
    const aceito = prometeram.map((x) => x.aceito).filter((x) => x !== null).filter((x) => possivel(x) || (this.conta('largou proposta impossível'), false)).sort((x, y) => (x.rodada < y.rodada ? 1 : -1))[0];
    if (aceito !== undefined) this.conta('repetiu a proposta aceita');
    const corpo = aceito === undefined ? meu : Buffer.from(aceito.corpo, 'base64');
    const apoios = new Map<string, Buffer>();
    for (const r of await Promise.all([this.apoia(corpo, rodada), ...vizinhos.map((l) => l.pede<{ id: string; sig: string }>('apoia', { corpo: corpo.toString('base64'), n: rodada }))])) if (r !== null) apoios.set(r.id, Buffer.from(r.sig, 'hex'));
    if (!apoiam(e, guardas, new Set(leRecomeco(Buffer.concat([Buffer.from([TAG.recomeco, 0]), corpo, Buffer.alloc(RODADA + 96)]))?.fora.map(hex) ?? []), new Set(apoios.keys()))) { await desiste('recomeço sem apoio'); return; }
    if ((await this.#travado(await this.no.estado())) === null || b !== this.no.base || hex(b.core.key) !== sistema) return;
    this.conta('recomeçou');
    this.#firmeEm = { ate: -1, desde: Date.now() };
    await b.append(Buffer.concat([Buffer.from([TAG.recomeco, 0]), corpo, Buffer.from(rodada, 'hex'), ...[...apoios].flatMap(([id, sig]) => [Buffer.from(id, 'hex'), sig])]));
  }
  /** Promete não aceitar rodadas mais antigas que esta, e conta o que já aceitou. */
  async jura(sistema: string, rodada: string): Promise<Promessa | null> {
    // Uma rodada com a hora adiantada travaria todas as seguintes.
    if (this.refazendo !== null || rodada.length !== RODADA * 2 || sistema !== hex(this.no.base.core.key) || !this.#horaBoa(horaDaRodada(Buffer.from(rodada, 'hex')))) return null;
    if ((await this.#travado(await this.no.estado())) === null) return null;
    const j = this.juras.get(sistema);
    if (j !== undefined && j.rodada >= rodada) return null;
    this.juras.set(sistema, { rodada, aceito: j?.aceito ?? null });
    this.#salva();
    return { id: this.no.id, aceito: j?.aceito ?? null };
  }
  /** Só assina o que ele mesmo vê: a mesma lista, o mesmo ponto, e a maioria perdida. */
  async apoia(corpo: Buffer, rodada: string): Promise<{ id: string; sig: string } | null> {
    const r = leRecomeco(Buffer.concat([Buffer.from([TAG.recomeco, 0]), corpo, Buffer.from(rodada, 'hex'), Buffer.alloc(96)]));
    if (r === null || this.refazendo !== null || !this.#horaBoa(horaDaRodada(r.rodada)) ) return null;
    const e = await this.no.estado();
    if (this.#desfeito(r, e)) return null;
    const guardas = await this.#travado(e);
    if (guardas === null) return null;
    const mesmos = guardas.slice().sort().join() === r.guardas.map(hex).sort().join();
    if (!mesmos || !r.sistema.equals(this.no.base.core.key) || r.ate > this.no.base.signedLength) return null;
    if (r.fora.some((x) => !this.#sumiuPessoa(hex(x), e))) return null;
    const bons = new Set(restantes(e, new Set(r.fora.map(hex))));
    const lista = r.lista.map((w) => e.escritores.get(hex(w)));
    if (lista.some((p) => p === undefined)) return null;
    if (lista.filter((p) => !bons.has(p!.identidade)).length > this.no.regra.novatos(lista.length)) {
      // Fora da regra só passa a ponte, e só se este computador chega à mesma lista.
      if (r.fora.length > 0 || this.#ponte(guardas, e, await this.no.estadoFirme(), bons, this.#aqui()).sort().join() !== r.lista.map(hex).sort().join()) return null;
      this.conta('apoiou a ponte');
    }
    const sistema = hex(r.sistema);
    if ((this.juras.get(sistema)?.rodada ?? '') > rodada) return null;
    this.juras.set(sistema, { rodada, aceito: { rodada, corpo: corpo.toString('base64') } });
    this.#salva();
    return { id: this.no.id, sig: hex(assina(pedidoDeRecomeco(this.no.chave, corpo, Buffer.from(rodada, 'hex')), this.no.par)) };
  }

  // ── Desfazer um recomeço ──────────────────────────────────────────────────────────────

  /** Por ordem e pessoa: a declaração mais nova. */
  readonly #presencas = new Map<string, Presenca>();
  presencas(): Presenca[] { return [...this.#presencas.values()]; }
  /** O que este computador viu de cada ordem por que passou. */
  readonly #ordens = new Map<string, Avanco>();
  #ordem = { s: '', ate: -1 };
  #horaBoa(ts: number): boolean { return ts <= (this.opcoes.agora ?? Date.now)() + FOLGA_MS; }

  /** A maioria dos guardiões antigos diz que não tinha sumido? */
  #desfeito(r: RecomecoLido, e: Estado): boolean {
    if (r.fora.length === 0) return false;
    const [s, quando] = [hex(r.sistema), horaDaRodada(r.rodada)];
    const donos = new Set(donosDe(e, r.guardas.map(hex)));
    let n = 0;
    for (const id of donos) {
      const x = id === undefined ? undefined : this.#presencas.get(`${s}/${id}`);
      if (x !== undefined && (x.passou || (x.desde <= quando && x.ativo > quando - this.prazos.sumido))) n++;
    }
    return n >= maioria(r.guardas.length);
  }
  /** Quantos dos primeiros da comunidade assinaram, e a posição de todos os que assinaram, por ordem de chegada. */
  #forca(r: RecomecoLido, e: Estado): { primeiros: number; ordem: number[] } {
    const fila = [...e.chegada].sort((a, b) => Number(b[0] === e.criador) - Number(a[0] === e.criador) || a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
    const isolados = new Set([...e.aposentados.values()].filter((p) => p.motivo === 'isolado').map((p) => p.identidade));
    const ordem = [...assinaram(e, r)].filter((id) => !isolados.has(id)).map((id) => fila.indexOf(id)).filter((i) => i >= 0).sort((a, b) => a - b);
    return { primeiros: ordem.filter((i) => i <= PRIMEIROS).length, ordem };
  }
  /**
   * Dois recomeços da mesma ordem: qual vale? Acontece se quem ficou não se encontrou por mais que o
   * prazo, ou se contas falsas dizem que todos sumiram. Vence o que mais gente entre as primeiras a
   * entrar assinou; depois, o de quem entrou antes. Conta falsa chega sempre por último.
   */
  #melhor(a: RecomecoLido, b: RecomecoLido, e: Estado): boolean {
    const [x, y] = [this.#forca(a, e), this.#forca(b, e)];
    if (x.primeiros !== y.primeiros) return x.primeiros > y.primeiros;
    for (let i = 0; i < Math.max(x.ordem.length, y.ordem.length); i++) if (x.ordem[i] !== y.ordem[i]) return (x.ordem[i] ?? Infinity) < (y.ordem[i] ?? Infinity);
    const c = Buffer.compare(a.rodada, b.rodada) || Buffer.compare(a.corpo, b.corpo);
    return c < 0;
  }
  /**
   * Diz que sumiu alguém dos primeiros que estava aqui, e nenhum dos primeiros assinou. Vale enquanto essa
   * pessoa continua por perto: se ela também some, quem ficou segue o recomeço que existe.
   */
  #mentira(r: RecomecoLido, e: Estado): boolean {
    const quando = horaDaRodada(r.rodada);
    const agora = this.no.agora();
    const estava = r.fora.map(hex).filter((id) => { const g = this.#gente.get(id); return g !== undefined && g.desde <= quando && g.ativo > Math.max(quando, agora) - this.prazos.sumido; });
    if (estava.length === 0 || this.#forca(r, e).primeiros > 0) return false;
    const primeiros = new Set([e.criador, ...[...e.chegada].sort((a, b) => a[1] - b[1]).filter(([id]) => id !== e.criador).slice(0, PRIMEIROS).map(([id]) => id)]);
    return estava.some((id) => primeiros.has(id));
  }
  /** Por ordem, o melhor recomeço conhecido. Fica em disco: ao refazer a cópia, os dois são lidos de novo. */
  readonly #vence = new Map<string, RecomecoLido>();
  #guardaVence(r: RecomecoLido): void {
    this.#vence.set(hex(r.sistema), leRecomeco(Buffer.from(emBytes(r)))!);
    this.#salva();
  }
  #perde(r: RecomecoLido, e: Estado): boolean {
    const v = this.#vence.get(hex(r.sistema));
    return v !== undefined && !mesmaOrdem(v, r) && !this.#desfeito(v, e) && !this.#mentira(v, e) && this.#melhor(v, r, e);
  }
  #recusa(r: RecomecoLido, e: Estado): boolean {
    if (this.#desfeito(r, e) || this.#perde(r, e)) return true;
    if (this.#mentira(r, e)) { this.conta('não seguiu: diz que sumiu quem estava aqui'); return true; }
    if (r.fora.length > 0 && !this.#horaBoa(horaDaRodada(r.rodada))) { this.conta('não seguiu: recomeço adiantado'); return true; }
    return false;
  }
  recebePresenca(x: Presenca, doDisco = false): void {
    const k = `${x.s}/${x.id}`;
    const antes = this.#presencas.get(k);
    if (antes !== undefined && (antes.passou || (!x.passou && antes.ativo >= x.ativo))) return;
    if (!doDisco && !this.#membro(x.id)) return;
    try { if (!sodium.crypto_sign_verify_detached(Buffer.from(x.sig, 'hex'), textoDaPresenca(x), Buffer.from(x.id, 'hex'))) return; } catch { return; }
    this.#presencas.set(k, x);
    // Cada pessoa só ocupa o próprio espaço.
    const dela = [...this.#presencas].filter(([, y]) => y.id === x.id);
    if (dela.length > 8) this.#presencas.delete(dela[0]![0]);
    if (doDisco) return;
    this.#salva();
    for (const l of this.lados) l.manda('presenca', { v: x });
  }
  /** Anota até quando esta ordem avançou. Só conta o que a maioria dos guardiões confirmou. */
  #acompanha(): void {
    const b = this.no.base;
    const [s, ate, agora] = [hex(b.core.key), b.signedLength as number, this.no.agora()];
    if (this.#ordem.s !== s) {
      // Mudou de ordem sem recomeço: a anterior terminou bem, e nenhum recomeço dela vale mais.
      const velha = this.#ordens.get(this.#ordem.s);
      if (velha !== undefined && ![...this.no.recomecos].some(([k, x]) => this.#segue(k, x) && hex(x.r.sistema) === this.#ordem.s)) velha.passou = true;
      this.#ordem = { s, ate: -1 };
    }
    if (ate <= this.#ordem.ate) return;
    this.#ordem.ate = ate;
    const o = this.#ordens.get(s);
    if (o === undefined || agora - o.ativo >= this.prazos.sumido) this.#ordens.set(s, { desde: agora, ativo: agora, passou: false });
    else o.ativo = Math.max(o.ativo, agora);
  }
  /** Esta cópia está na ordem deste recomeço, ainda que ele já tenha sido desmentido? */
  #segue(id: string, x: { vale: boolean }): boolean { return x.vale || this.no.seguidos.has(id); }
  #seguidosSalvos = 0;
  async #contesta(): Promise<void> {
    if (this.no.seguidos.size !== this.#seguidosSalvos) { this.#seguidosSalvos = this.no.seguidos.size; this.#salva(); }
    this.#acompanha();
    const e = await this.no.estado();
    for (const [id, x] of this.no.recomecos) {
      const { r, adiado } = x;
      const vale = this.#segue(id, x);
      const meu = vale ? undefined : [...this.no.recomecos].find(([k, y]) => this.#segue(k, y) && y.r.sistema.equals(r.sistema))?.[1];
      if (meu !== undefined && !mesmaOrdem(r, meu.r) && !this.#desfeito(r, e) && !this.#mentira(r, e) && apoiam(e, r.guardas.map(hex), new Set(r.fora.map(hex)), assinaram(e, r)) && this.#melhor(r, meu.r, e)) {
        if (await this.#temQuemFique(id)) { this.#guardaVence(r); this.#refaz('outro recomeço venceu'); return; }
        continue;
      }
      if (r.fora.length === 0) continue;
      if (this.#desfeito(r, e)) {
        if (vale && await this.#temQuemFique()) { this.#refaz('recomeço sem efeito'); return; }
        continue;
      }
      if (vale) continue;
      const s = hex(r.sistema);
      // Recusou só por estar com o relógio atrasado: chegou a hora, e ninguém provou nada contra.
      if (adiado && apoiam(e, r.guardas.map(hex), new Set(r.fora.map(hex)), assinaram(e, r)) && !this.#mentira(r, e) && !this.#perde(r, e) && this.#horaBoa(horaDaRodada(r.rodada)) && s === this.#ordem.s && (await this.#travado(e)) !== null) { if (await this.#temQuemFique(id)) this.#refaz('o recomeço valia'); return; }
      const o = this.#ordens.get(s);
      if (o === undefined || !donosDe(e, r.guardas.map(hex)).includes(this.no.id)) continue;
      const antes = this.#presencas.get(`${s}/${this.no.id}`);
      if (antes !== undefined && (antes.passou || (!o.passou && o.ativo - antes.ativo < FOLGA_MS))) continue;
      const eu = { s, ...o, id: this.no.id };
      this.conta('disse que não sumiu');
      this.recebePresenca({ ...eu, sig: hex(assina(textoDaPresenca(eu), this.no.par)) });
    }
  }

  /**
   * Rede de segurança. Uma queda no pior momento pode deixar a ordem deste computador com outra
   * identidade, e nada dentro dela mostra o erro. Se todos os guardiões e pessoas de confiança conectados
   * estão juntos em outra, e nenhum recomeço explica, a errada é a daqui.
   */
  #outra = { minha: '', deles: '', desde: 0, vezes: 0 };
  async #sozinho(e: Estado): Promise<void> {
    const minha = hex(this.no.base.core.key);
    const ouve = new Set([...donosDe(e, this.no.guardas()), ...restantes(e, new Set())]);
    const deles = new Set([...this.lados].filter((l) => l.trocando && l.sistema !== '' && ouve.has(l.deQuem)).map((l) => l.sistema));
    const [s] = deles;
    // Recusar por não conseguir seguir não explica nada: é justamente quem precisa refazer a cópia.
    const explica = [...this.no.recomecos.values()].some((x) => !x.vale && !x.incapaz && hex(x.r.sistema) === minha);
    if (deles.size !== 1 || s === minha || explica) { this.#outra.deles = ''; return; }
    if (this.#outra.minha !== minha || this.#outra.deles !== s) { this.#outra = { ...this.#outra, minha, deles: s!, desde: Date.now() }; return; }
    // A cada vez espera o dobro: se refazer não resolve, repetir também não.
    if (Date.now() - this.#outra.desde < this.prazos.sozinho * 2 ** this.#outra.vezes || !(await this.#temQuemFique())) return;
    this.#outra.vezes++;
    this.#outra.deles = '';
    this.#refaz('sozinho em outra ordem');
  }

  // ── Rotina ────────────────────────────────────────────────────────────────────────────

  /** Só no ensaio: um app modificado, que troca registros mas não participa da defesa. */
  readonly mudo: boolean;
  /** Só no ensaio: espalha votos falsos em nome próprio. */
  mente = false;
  #mentiras(p: Prova, epocas: Voto['epocas']): void {
    const outras = [...p.versoes, hex(Buffer.alloc(32, 9))];
    for (let i = 0; i < 1 + Math.floor(Math.random() * 3); i++) {
      const v: Voto = { w: p.writer, l: p.length, h: outras[Math.floor(Math.random() * outras.length)]!, firme: true, dono: Math.random() < 0.5 ? this.no.id : '', epocas: [...epocas, [hex(Buffer.alloc(32, 8)), 999, [this.no.id]]], id: this.no.id };
      v.sig = hex(assina(semSig(v), this.no.par));
      this.conta('mentiu');
      this.recebeVoto(v);
    }
  }
  readonly #enlaces = new Set<Enlace>();
  liga(e: Enlace): void { this.#enlaces.add(e); }
  desliga(e: Enlace): void { this.#enlaces.delete(e); }

  #agenda(): void {
    this.#relogio = setTimeout(() => {
      void this.#ronda().catch(() => {}).finally(() => { if (!this.fechado) this.#agenda(); });
    }, this.prazos.aviso * (0.75 + Math.random() / 2));
  }
  async #ronda(): Promise<void> {
    if (this.#ocupado || this.fechado) return;
    this.#ocupado = true;
    try {
      const tenho: [string, number, string][] = [];
      for (const w of this.no.conhecidos.keys()) {
        const n = this.registro(w).length as number;
        const h = await this.versao(w, n);
        if (h !== null) tenho.push([w, n, h]);
      }
      for (const l of this.lados) { l.manda('sei', { v: this.sabe(), s: hex(this.no.base.core.key) }); if (l.trocando) l.manda('tenho', { v: tenho }); }
      if (this.mudo) return;
      if (this.refazendo !== null) { await this.#vota(); this.#decide(); return; }
      const e = await this.no.estado();
      this.#membros = e.seq === 0 ? null : new Set([...e.ds.members].filter(([, m]) => m.state === 'active').map(([id]) => id));
      for (const b of this.#talvez.splice(0)) await this.recebeProva(b);
      if (e.aposentados.get(this.no.writer)?.motivo === 'trocado') this.#para();
      if (this.parado !== null) { await this.#entregaSobras(); return; }
      this.#ve();
      await this.#vota();
      await this.#age();
      await this.#confere();
      await this.#contesta();
      await this.#sozinho(await this.no.estado());
      await this.#recomeca();
    } finally { this.#ocupado = false; }
  }

  /** Para o diagnóstico: que versão escolheu em cada ponto, e o que cada conexão está esperando. */
  escolhas(): string {
    const e = [...this.provas.values()].map((p) => `${p.writer.slice(0, 4)}/${p.length}[${[...p.versoes].map((h) => h.slice(0, 4)).join()}]→${this.escolhida.get(chaveDe(p))?.slice(0, 4) ?? '?'} votos ${this.todosVotos().filter((v) => v.w === p.writer && v.l === p.length).map((v) => `${v.id.slice(0, 4)}:${v.h.slice(0, 4)}${v.firme ? '!' : ''}`).join()}`);
    return `id=${this.no.id.slice(0, 4)} ${this.refazendo !== null ? 'refazendo ' : ''}escolhas=${e.join(' ; ')} fios=${[...this.lados].map((l) => `${l.enlace.a === this ? l.enlace.b.nome : l.enlace.a.nome}:${l.estado()}`).join()}`;
  }
  situacao(): string {
    const b = this.no.base;
    return `${this.nome} ordem ${b.view.length}/${b.view.signedLength} novo=${this.no.writer.slice(0, 4)} vizinhos=${[...this.lados].map((l) => `${l.enlace.a === this ? l.enlace.b.nome : l.enlace.a.nome}${l.trocando ? '+' : '-'}`).join()} escritores=${[...b.activeWriters].map((w: any) => `${hex(w.core.key).slice(0, 4)}:${w.length}/${w.available}/${w.core.length}(${w.core.contiguousLength})s${w.seenLength}`).join(' ')}`;
  }
  /** Grava uma ação que talvez já tenha entrado. É a mesma se só o número mudou. */
  async #repete(v: Buffer): Promise<string> {
    const le = (x: Buffer) => { const env = x[0] === TAG.op ? decodeEnvelope(x.subarray(1)) : null; return env === null ? null : decodeOp(env.op); };
    const semNumero = (o: NonNullable<ReturnType<typeof le>>): string => hex(encodeOp({ ...o, authorSeq: 0 }));
    const op = le(v)!;
    const quero = semNumero(op);
    await this.no.base.update();
    const vista = this.no.base.view;
    for (let i = vista.length - 1; i >= 0; i--) {
      const o = le(((await vista.get(i)) as Buffer).subarray(32));
      if (o !== null && hex(o.author) === this.no.id && semNumero(o) === quero) { this.conta('já tinha entrado'); return this.no.idDe('message', o.authorSeq, o.sequenceScope); }
    }
    const novo = await this.#renumera(v);
    await this.no.grava(novo);
    return this.no.idDe('message', le(novo)!.authorSeq, op.sequenceScope);
  }
  async manda(texto: string): Promise<string> {
    let feita: Buffer | null = null;
    const limite = Date.now() + this.prazos.escrever;
    for (;;) {
      while (this.refazendo !== null) await this.refazendo;
      if (this.parado !== null) throw new Error(this.parado);
      const no = this.no;
      this.#gravando++;
      try { return feita === null ? await no.manda(texto) : await this.#repete(feita); } catch (err) {
        feita = (err as { acao?: Buffer }).acao ?? feita;
        // Começou a refazer a cópia no meio: se a mensagem entrou no registro antigo, ela é regravada.
        if (this.refazendo !== null || no !== this.no) continue;
        // O registro acabou de ser isolado, e a cópia ainda não começou a ser refeita: a mensagem espera.
        if ((err as Error).message !== 'Not writable' || Date.now() > limite) throw err;
        await dorme(this.prazos.aviso);
      } finally { this.#gravando--; }
    }
  }
  async fecha(): Promise<void> {
    this.fechado = true;
    if (this.#relogio !== null) clearTimeout(this.#relogio);
    for (const l of [...this.#enlaces]) l.corta();
    const loja = this.no.base.store;
    // Um "visto" lendo a ordem no instante em que ela muda faz o fechamento dela falhar: a pasta tem de
    // ser solta mesmo assim.
    await Promise.race([this.no.fecha().catch(() => {}).then(() => loja.close()).catch(() => {}), dorme(5000)]);
  }
}

/** A ponta de uma conexão: o canal da defesa sobe primeiro; a troca de registros, só entre versões iguais. */
export class Lado {
  readonly dono: Computador;
  readonly enlace: Enlace;
  readonly #fio: any;
  readonly #canal: any;
  readonly #msg: any;
  readonly #espera = new Map<number, (v: unknown) => void>();
  #n = 0;
  #dele: Record<string, string> | null = null;
  #pronto = false;
  #elePronto = false;
  #contouTudo = 0;
  trocando = false;
  deQuem = '';
  /** Por registro: quantas vezes a diferença já provada reapareceu, e até quando não olhar de novo. */
  readonly pausas = new Map<string, { n: number; ate: number }>();
  /** A ordem em que ele diz estar. */
  sistema = '';

  constructor(dono: Computador, enlace: Enlace, fio: any) {
    this.dono = dono; this.enlace = enlace; this.#fio = fio;
    const mux = Protomux.from(fio.noiseStream);
    this.#canal = mux.createChannel({ protocol: 'g15/defesa', onclose: () => { this.fim(); } });
    this.#msg = this.#canal.addMessage({ encoding: c.json, onmessage: (m: any) => { void this.#recebe(m).catch(() => {}); } });
    this.#canal.open();
    dono.lados.add(this);
    this.manda('oi', { id: dono.no.id, provas: dono.todasProvas(), votos: dono.todosVotos(), presencas: dono.presencas() });
  }
  manda(t: string, x: object): void { try { this.#msg.send({ t, ...x }); } catch { /* conexão caiu */ } }
  pede<T>(t: string, x: object): Promise<T | null> {
    const q = ++this.#n;
    return new Promise((r) => {
      const prazo = setTimeout(() => { this.#espera.delete(q); r(null); }, 3000);
      this.#espera.set(q, (v) => { clearTimeout(prazo); this.#espera.delete(q); r(v as T | null); });
      this.manda(t, { q, ...x });
    });
  }
  async dizVersoes(): Promise<void> { this.manda('versoes', { v: await this.dono.versoes() }); }

  #opostos(minhas: Record<string, string>): boolean {
    return this.#dele !== null && Object.entries(minhas).some(([k, h]) => this.#dele![k] !== undefined && this.#dele![k] !== h);
  }
  async #confere(): Promise<void> {
    if (this.#dele === null) return;
    const opostos = this.#opostos(await this.dono.versoes());
    if (opostos) { if (this.trocando) this.enlace.renova(); return; }
    if (!this.#pronto) { this.#pronto = true; this.manda('pronto', {}); }
    this.#comeca();
  }
  #comeca(): void {
    if (!this.#pronto || !this.#elePronto || this.trocando || this.dono.fechado) return;
    this.trocando = true;
    this.dono.no.base.replicate(this.#fio);
  }
  estado(): string { return `${this.#pronto ? 'p' : '-'}${this.#elePronto ? 'P' : '-'}${this.#dele === null ? '-' : 'v'}${this.trocando ? 't' : '-'}`; }
  reve(): void { void this.dizVersoes().then(() => this.#confere()).catch(() => {}); }

  async #recebe(m: any): Promise<void> {
    const d = this.dono;
    switch (m.t) {
      case 'oi':
        this.deQuem = m.id;
        for (const p of m.provas) await d.recebeProva(Buffer.from(p, 'base64'));
        for (const v of m.votos) d.recebeVoto(v);
        for (const x of m.presencas) d.recebePresenca(x);
        await this.dizVersoes();
        return;
      case 'versoes': this.#dele = m.v; await this.#confere(); return;
      case 'pronto': this.#elePronto = true; this.#comeca(); return;
      case 'sei':
        this.sistema = typeof m.s === 'string' ? m.s : '';
        if (m.v === d.sabe() || d.mudo || Date.now() - this.#contouTudo < 1000) return;
        this.#contouTudo = Date.now();
        this.manda('tudo', { provas: d.todasProvas(), votos: d.todosVotos(), presencas: d.presencas() });
        return;
      case 'tudo':
        for (const p of m.provas) await d.recebeProva(Buffer.from(p, 'base64'));
        for (const v of m.votos) d.recebeVoto(v);
        for (const x of m.presencas) d.recebePresenca(x);
        return;
      case 'presenca': d.recebePresenca(m.v); return;
      case 'prova': await d.recebeProva(Buffer.from(m.v, 'base64')); return;
      case 'voto': d.recebeVoto(m.v); return;
      case 'tenho': {
        const dicas: { key: Buffer; length: number }[] = [];
        for (const [w, n, h] of m.v as [string, number, string][]) {
          const meu = d.registro(w).length as number;
          if (meu >= n) {
            const x = await d.versao(w, n);
            if (x !== null && x !== h) void d.investiga(w, n, this);
          } else {
            dicas.push({ key: Buffer.from(w, 'hex'), length: n });
            // Do registro isolado ninguém mais escreve em cima, e o Autobase não busca o final dele.
            // É ali que podem estar as assinaturas que confirmam a ordem.
            if (d.isolado(w)) void d.registro(w).get(n - 1, { timeout: 5000 }).catch(() => {});
          }
        }
        if (dicas.length > 0) d.no.base.hintWakeup(dicas);
        return;
      }
      case 'hash': this.manda('r', { q: m.q, v: await d.versao(m.k, m.l) }); return;
      case 'comeco': this.manda('r', { q: m.q, v: await comeco(d.registro(m.k), m.l).then((b) => b.toString('base64'), () => null) }); return;
      case 'ponto': this.manda('r', { q: m.q, v: { ate: d.no.base.signedLength, sistema: hex(d.no.base.core.key) } }); return;
      case 'apoia': this.manda('r', { q: m.q, v: await d.apoia(Buffer.from(m.corpo, 'base64'), m.n).catch(() => null) }); return;
      case 'fica': this.manda('r', { q: m.q, v: await d.fica(m.e, m.r).catch(() => false) }); return;
      case 'jura': this.manda('r', { q: m.q, v: await d.jura(m.s, m.n).catch(() => null) }); return;
      case 'herda': this.manda('r', { q: m.q, v: m.v.length < 5000 && this.deQuem === d.no.id && await d.herda(m.v.map((x: string) => Buffer.from(x, 'base64'))).catch(() => false) }); return;
      case 'troca': if (d.no.base.writable && d.refazendo === null) await d.no.recebe(Buffer.from(m.v, 'base64')); return;
      case 'r': this.#espera.get(m.q)?.(m.v); return;
    }
  }
  fim(): void { this.dono.lados.delete(this); for (const r of [...this.#espera.values()]) r(null); }
}

/** Uma conexão entre dois computadores. Cai, volta e recomeça quando um deles refaz a cópia. */
export class Enlace {
  readonly a: Computador;
  readonly b: Computador;
  vivo = true;
  #fios: any[] = [];
  #sobe: NodeJS.Timeout | null = null;
  constructor(a: Computador, b: Computador) { this.a = a; this.b = b; a.liga(this); b.liga(this); this.renova(0); }
  derruba(): void { const f = this.#fios; this.#fios = []; for (const x of f) if (!x.destroyed) x.destroy(); }
  renova(ms = 40): void {
    if (!this.vivo || this.#sobe !== null) return;
    this.derruba();
    this.#sobe = setTimeout(() => {
      this.#sobe = null;
      if (!this.vivo) return;
      if (this.a.no.base.closing || this.b.no.base.closing) { this.renova(100); return; }
      const [x, y] = [Hypercore.createProtocolStream(true), Hypercore.createProtocolStream(false)];
      this.#fios = [x, y];
      for (const s of [x, y]) { s.on('error', () => {}); s.on('close', () => { if (this.#fios.includes(s)) this.renova(100); }); }
      x.pipe(y).pipe(x);
      const [p, q] = [new Lado(this.a, this, x), new Lado(this.b, this, y)];
      x.on('close', () => p.fim()); y.on('close', () => q.fim());
    }, ms);
  }
  corta(): void { this.vivo = false; if (this.#sobe !== null) clearTimeout(this.#sobe); this.a.desliga(this); this.b.desliga(this); this.derruba(); }
}
export type { Par };
