// O corte: "até aqui está confirmado". E a votação que o confirma. Só funções puras.
//
// Os cortes formam uma cadeia: cada um diz qual era o anterior, até onde vai o registro de cada pessoa e, pelo
// resumo, em qual versão. Quem confirma são os guardiões, a maioria deles, cada um com a própria assinatura.
// O guardião é a pessoa, e não o registro dela: trocar de computador ou de registro não muda a votação.
//
// Dois cortes diferentes na mesma altura dividiriam o grupo. Para isso não acontecer, a votação é o Paxos de
// sempre, um por altura: quem propõe depois de outro pergunta antes o que já foi aceito, e repete o que pode já
// ter ganho. Os votos são repassados por qualquer membro, então os guardiões não precisam estar juntos.
import sodium from 'sodium-native';
import { maioria } from './guardioes.ts';
import type { Ponta } from './ordenacao.ts';

export type Item = readonly [w: string, n: number, resumo: string];
export type Corte = {
  readonly h: number;
  readonly anterior: string;
  /** Quem montou. É também quem propõe o próximo sem precisar perguntar antes. */
  readonly autor: string;
  /** A hora oficial até este corte: nada que ele confirma fica depois dela. Nunca anda para trás. */
  readonly hora: number;
  /** Só os registros que andaram desde o anterior. */
  readonly relogio: readonly Item[];
  /** Registros com duas versões, provadas. Param no ponto em que estavam no corte anterior. */
  readonly provas: readonly Buffer[];
  /** Os guardiões depois deste corte, se mudaram. Com isto a cadeia se confere sem ler as mensagens. */
  readonly guardas: readonly string[] | null;
  /** Um recomeço: os que restam trocam a lista de guardiões que sumiu. Não leva mais nada, e as assinaturas vão dentro. */
  readonly recomeco: Buffer | null;
};
export type Cedula = { readonly r: number; readonly id: string };
export type Assinatura = readonly [id: string, hora: number, sig: string];
export type Certificado = { readonly c: Cedula; readonly sigs: readonly Assinatura[] };
/**
 * Um corte com quem o confirmou. `cert` é `null` no recomeço, que leva as assinaturas dentro, e no corte que
 * um seguinte cobre: cada um traz o resumo do anterior, então quem assina o último assina todos até ele.
 */
export type Fechado = { readonly bytes: Buffer; readonly corte: Corte; readonly hash: string; readonly cert: Certificado | null };

export type Aceite = { readonly c: Cedula; readonly corte: string; readonly hora: number; readonly sig: string };
/** O que um guardião já prometeu e já aceitou nesta altura. Só anda para a frente, e o mais novo substitui o anterior. */
export type Voto = { readonly h: number; readonly anterior: string; readonly prometido: Cedula | null; readonly aceito: Aceite | null; readonly id: string; readonly sig: string };

export const ZEROS = '0'.repeat(64);

export const resumoDe = (...v: (string | Uint8Array)[]): Buffer => {
  const d = Buffer.alloc(32);
  sodium.crypto_generichash_batch(d, v.map((x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x))));
  return d;
};
export function confereAssinatura(sig: string, msg: Uint8Array, id: string): boolean {
  if (sig.length !== 128 || id.length !== 64) return false;
  try { return sodium.crypto_sign_verify_detached(Buffer.from(sig, 'hex'), Buffer.from(msg), Buffer.from(id, 'hex')); } catch { return false; }
}
export const comparaCedula = (a: Cedula, b: Cedula): number => a.r - b.r || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// ── Em bytes ────────────────────────────────────────────────────────────────────────────

const u32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const u64 = (n: number): Buffer => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const chave = (s: string): Buffer => Buffer.from(s, 'hex');
const com = (b: Uint8Array): Buffer => Buffer.concat([u32(b.length), b]);

export function emBytes(c: Corte): Buffer {
  return Buffer.concat([
    Buffer.from([1, c.guardas === null ? 0 : 1, c.recomeco === null ? 0 : 1]), u32(c.h), chave(c.anterior), chave(c.autor), u64(c.hora),
    u32(c.relogio.length), ...c.relogio.flatMap(([w, n, r]) => [chave(w), u32(n), chave(r)]),
    u32(c.provas.length), ...c.provas.map(com),
    ...(c.guardas === null ? [] : [u32(c.guardas.length), ...c.guardas.map(chave)]),
    ...(c.recomeco === null ? [] : [com(c.recomeco)]),
  ]);
}

export function deBytes(b: Buffer): Corte | null {
  try {
    let o = 3;
    const n = (): number => { const x = b.readUInt32BE(o); o += 4; return x; };
    const corta = (t: number): Buffer => { if (o + t > b.length) throw new Error('curto'); const x = b.subarray(o, o + t); o += t; return x; };
    const k = (): string => corta(32).toString('hex');
    if (b[0] !== 1) return null;
    const [h, anterior, autor] = [n(), k(), k()];
    const hora = Number(corta(8).readBigUInt64BE());
    if (!Number.isSafeInteger(hora)) return null;
    const relogio: Item[] = [];
    for (let i = n(); i > 0; i--) relogio.push([k(), n(), k()]);
    const provas: Buffer[] = [];
    for (let i = n(); i > 0; i--) provas.push(Buffer.from(corta(n())));
    let guardas: string[] | null = null;
    if (b[1] === 1) { guardas = []; for (let i = n(); i > 0; i--) guardas.push(k()); }
    const recomeco = b[2] === 1 ? Buffer.from(corta(n())) : null;
    const c = { h, anterior, autor, hora, relogio, provas, guardas, recomeco };
    // Um só jeito de escrever cada corte: senão o mesmo teria dois resumos.
    return o === b.length && emBytes(c).equals(b) ? c : null;
  } catch { return null; }
}

/** rodada (4) | de quem (32) | (quem (32) | hora (8) | assinatura (64))… */
const ASSINATURA = 104;
export function certEmBytes(x: Certificado): Buffer {
  return Buffer.concat([u32(x.c.r), chave(x.c.id), ...x.sigs.flatMap(([id, hora, sig]) => [chave(id), u64(hora), chave(sig)])]);
}
export function certDeBytes(b: Buffer): Certificado | null {
  if (b.length < 36 + ASSINATURA || (b.length - 36) % ASSINATURA !== 0) return null;
  const sigs: Assinatura[] = [];
  for (let i = 36; i < b.length; i += ASSINATURA) {
    const hora = Number(b.readBigUInt64BE(i + 32));
    if (!Number.isSafeInteger(hora)) return null;
    sigs.push([b.toString('hex', i, i + 32), hora, b.toString('hex', i + 40, i + ASSINATURA)]);
  }
  return { c: { r: b.readUInt32BE(0), id: b.toString('hex', 4, 36) }, sigs };
}
export function pontasEmBytes(v: Iterable<Ponta>): Buffer { return Buffer.concat([...v].flatMap(([w, n]) => [chave(w), u32(n)])); }
export function pontasDeBytes(b: Buffer): Ponta[] {
  const v: Ponta[] = [];
  for (let i = 0; i + 36 <= b.length; i += 36) v.push([b.toString('hex', i, i + 32), b.readUInt32BE(i + 32)]);
  return v;
}

export const hashDoCorte = (comunidade: Uint8Array, bytes: Uint8Array): string => resumoDe('corte/1', comunidade, bytes).toString('hex');

// ── Votos ───────────────────────────────────────────────────────────────────────────────

export const textoDoAceite = (comunidade: Uint8Array, corte: string, c: Cedula, hora: number): Buffer => resumoDe('aceite/1', comunidade, JSON.stringify([corte, c.r, c.id, hora]));
export const textoDoVoto = (comunidade: Uint8Array, v: Omit<Voto, 'sig'>): Buffer =>
  resumoDe('voto/1', comunidade, JSON.stringify([v.h, v.anterior, v.id, v.prometido === null ? null : [v.prometido.r, v.prometido.id], v.aceito === null ? null : [v.aceito.c.r, v.aceito.c.id, v.aceito.corte, v.aceito.hora, v.aceito.sig]]));

const cedulaBoa = (c: unknown): c is Cedula => typeof (c as Cedula)?.r === 'number' && Number.isSafeInteger((c as Cedula).r) && (c as Cedula).r >= 0 && (c as Cedula).r < 2 ** 32 && typeof (c as Cedula).id === 'string';
const horaBoa = (h: unknown): boolean => Number.isSafeInteger(h) && (h as number) >= 0;
/** Chega de fora: confere a forma e as assinaturas. */
export function votoBom(comunidade: Uint8Array, v: Voto): boolean {
  if (typeof v !== 'object' || v === null || typeof v.id !== 'string' || typeof v.sig !== 'string' || (v.prometido !== null && !cedulaBoa(v.prometido))) return false;
  const a = v.aceito;
  if (a !== null && (!cedulaBoa(a.c) || typeof a.corte !== 'string' || typeof a.sig !== 'string' || !horaBoa(a.hora) || v.prometido === null || comparaCedula(a.c, v.prometido) > 0)) return false;
  return confereAssinatura(v.sig, textoDoVoto(comunidade, v), v.id) && (a === null || confereAssinatura(a.sig, textoDoAceite(comunidade, a.corte, a.c, a.hora), v.id));
}
/** `a` diz mais que `b`? */
export function maisNovo(a: Voto, b: Voto): boolean {
  const de = (x: Cedula | null, y: Cedula | null): number => (x === null ? (y === null ? 0 : -1) : y === null ? 1 : comparaCedula(x, y));
  return (de(a.prometido, b.prometido) || de(a.aceito?.c ?? null, b.aceito?.c ?? null)) > 0;
}

export function certificadoBom(comunidade: Uint8Array, hash: string, cert: Certificado | null, guardas: readonly string[]): boolean {
  if (cert === null || !cedulaBoa(cert.c) || !Array.isArray(cert.sigs) || cert.sigs.length > guardas.length) return false;
  const quem = new Set<string>();
  for (const [id, hora, sig] of cert.sigs) if (guardas.includes(id) && !quem.has(id) && horaBoa(hora) && confereAssinatura(sig, textoDoAceite(comunidade, hash, cert.c, hora), id)) quem.add(id);
  return quem.size >= maioria(guardas.length);
}
/**
 * Quando foi confirmado: a mediana do relógio de quem assinou. Um relógio errado sozinho não decide. Do que um
 * corte seguinte cobre já não se guardam as assinaturas, e vale a hora do próprio corte, que a maioria conferiu.
 */
export function quandoFoi(f: Pick<Fechado, 'corte' | 'cert'>): number {
  if (f.cert === null) return f.corte.hora;
  const h = f.cert.sigs.map((s) => s[1]).sort((a, b) => a - b);
  return h[(h.length - 1) >> 1] ?? 0;
}

/**
 * O que quem propõe é obrigado a repetir, pelo que uma maioria contou que já aceitou. Um corte só pode ter
 * ganho se quem o aceitou, mais quem não respondeu, somam a maioria. `null`: nenhum pode, e a escolha é livre.
 */
export function obrigado(contaram: readonly Voto[], n: number): string | null {
  const por = new Map<string, { quantos: number; c: Cedula }>();
  for (const { aceito: a } of contaram) {
    if (a === null) continue;
    const x = por.get(a.corte);
    por.set(a.corte, { quantos: (x?.quantos ?? 0) + 1, c: x === undefined || comparaCedula(a.c, x.c) > 0 ? a.c : x.c });
  }
  const pode = [...por].filter(([, x]) => x.quantos + n - contaram.length >= maioria(n));
  return pode.sort((a, b) => comparaCedula(b[1].c, a[1].c) || b[1].quantos - a[1].quantos || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null;
}

export type Oferta = { readonly c: Cedula; readonly hash: string; readonly bytes: Buffer; readonly corte: Corte; readonly contaram: readonly Voto[] };

/** De quantos em quantos cortes quem monta passa a vez, mesmo sem falhar: quem monta escolhe o que entra. */
const VEZ = 8;

/** Tudo o que se sabe da votação de uma altura. */
export class Votacao {
  readonly comunidade: Uint8Array;
  readonly h: number;
  readonly anterior: string;
  readonly guardas: readonly string[];
  /** Propõe na rodada 0, sem perguntar antes. Sai do corte anterior: todos sabem que é a mesma pessoa. */
  readonly primeiro: string;
  readonly votos = new Map<string, Voto>();
  readonly ofertas = new Map<string, Oferta>();
  /** Por rodada e corte: quem aceitou. Aceitar outra coisa depois não desfaz. */
  readonly #aceites = new Map<string, { c: Cedula; hash: string; sigs: Map<string, Assinatura> }>();
  readonly #conta = new Map<string, number>();

  constructor(comunidade: Uint8Array, h: number, anterior: string, guardas: readonly string[], autorAnterior: string) {
    this.comunidade = comunidade; this.h = h; this.anterior = anterior; this.guardas = guardas;
    const i = guardas.indexOf(autorAnterior);
    this.primeiro = (i < 0 ? guardas[0] : guardas[(i + (h % VEZ === 0 ? 1 : 0)) % guardas.length]) ?? '';
  }
  /**
   * De quem é a rodada. Uma pessoa só por rodada, em rodízio: senão quem abre rodadas sem parar atropela
   * sempre a dos outros, e nada mais é confirmado.
   */
  dono(rodada: number): string { return this.guardas[(this.guardas.indexOf(this.primeiro) + rodada) % this.guardas.length] ?? ''; }
  #valida(c: Cedula | null): boolean { return c === null || (Number.isSafeInteger(c.r) && c.id === this.dono(c.r)); }
  get maioria(): number { return maioria(this.guardas.length); }
  /** `true` se trouxe algo novo. */
  recebe(v: Voto): boolean {
    if (v?.h !== this.h || v.anterior !== this.anterior || !this.guardas.includes(v.id) || !this.#valida(v.prometido) || !this.#valida(v.aceito?.c ?? null)) return false;
    const antes = this.votos.get(v.id);
    if (antes?.sig === v.sig || !votoBom(this.comunidade, v)) return false;
    const anotou = v.aceito !== null && this.#anota(v.id, v.aceito);
    const novo = antes === undefined || maisNovo(v, antes);
    if (novo) this.votos.set(v.id, v);
    return novo || anotou;
  }
  #anota(id: string, a: Aceite): boolean {
    const k = `${a.c.r}/${a.c.id}/${a.corte}`;
    const x = this.#aceites.get(k) ?? { c: a.c, hash: a.corte, sigs: new Map<string, Assinatura>() };
    // Quem vota em tudo só ocupa o próprio espaço.
    if (x.sigs.has(id) || (this.#conta.get(id) ?? 0) >= 64) return false;
    this.#conta.set(id, (this.#conta.get(id) ?? 0) + 1);
    x.sigs.set(id, [id, a.hora, a.sig]);
    this.#aceites.set(k, x);
    return true;
  }
  aceitou(id: string, c: Cedula, hash: string): boolean { return this.#aceites.get(`${c.r}/${c.id}/${hash}`)?.sigs.has(id) === true; }
  /** Uma proposta só vale com o aceite de quem propõe: é a assinatura dela. Uma por rodada. */
  recebeOferta(o: Oferta): boolean {
    const k = `${o.c.r}/${o.c.id}`;
    if (this.ofertas.has(k) || o.corte.h !== this.h || o.corte.anterior !== this.anterior || o.corte.recomeco !== null || !this.aceitou(o.c.id, o.c, o.hash) || !this.#rodadaBoa(o)) return false;
    this.ofertas.set(k, o);
    return true;
  }
  #rodadaBoa(o: Oferta): boolean {
    if (!this.#valida(o.c)) return false;
    if (o.c.r === 0) return o.corte.autor === o.c.id;
    const quem = new Set<string>();
    for (const v of o.contaram) {
      if (v?.h !== this.h || v.anterior !== this.anterior || !this.guardas.includes(v.id) || quem.has(v.id) || v.prometido === null || comparaCedula(v.prometido, o.c) !== 0 || !votoBom(this.comunidade, v)) return false;
      quem.add(v.id);
    }
    if (quem.size < this.maioria) return false;
    const f = obrigado(o.contaram, this.guardas.length);
    return f === null ? o.corte.autor === o.c.id : f === o.hash;
  }
  obrigada(o: Oferta): boolean { return o.c.r > 0 && obrigado(o.contaram, this.guardas.length) !== null; }
  /** Da rodada mais nova para a mais velha. */
  emOrdem(): Oferta[] { return [...this.ofertas.values()].sort((a, b) => comparaCedula(b.c, a.c)); }
  corpo(hash: string): Oferta | undefined { return [...this.ofertas.values()].find((o) => o.hash === hash); }
  /** Quem prometeu a esta rodada e ainda não aceitou nada nela. */
  prometeram(c: Cedula): Voto[] { return [...this.votos.values()].filter((v) => v.prometido !== null && comparaCedula(v.prometido, c) === 0 && (v.aceito === null || comparaCedula(v.aceito.c, c) < 0)); }
  /** A rodada mais nova que o dono abriu (quem abre promete primeiro a si), até a de número `ate`. */
  aberta(ate: number): Cedula | null {
    let m: Cedula | null = null;
    for (const v of this.votos.values()) if (v.prometido !== null && v.prometido.r > 0 && v.prometido.r <= ate && v.prometido.id === v.id && (m === null || comparaCedula(v.prometido, m) > 0)) m = v.prometido;
    return m;
  }
  /** Até que rodada a maioria já chegou. O que um guardião sozinho diz não apressa ninguém. */
  rodadaDaMaioria(): number { return [...this.votos.values()].map((v) => v.prometido?.r ?? 0).sort((a, b) => b - a)[this.maioria - 1] ?? 0; }
  decidido(): { hash: string; cert: Certificado } | null {
    for (const x of this.#aceites.values()) if (x.sigs.size >= this.maioria) return { hash: x.hash, cert: { c: x.c, sigs: [...x.sigs.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1)) } };
    return null;
  }
  /** O que sabe, num texto curto: se o vizinho sabe outra coisa, trocam tudo. */
  sabe(): string { return resumoDe(...[...this.votos.values()].map((v) => v.sig).sort(), '|', ...[...this.ofertas.keys()].sort()).toString('hex', 0, 8); }
}
