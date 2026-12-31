// O que a tela mandou, lido com desconfiança (§15.1 regra 8). Cada comando declara a forma do que espera. Campo ausente
// continua ausente; presente com outra forma é recusa com o nome do campo, nunca descarte (B21): um convite com
// `maxUses: "5"` não pode nascer sem limite. Faixa e regra são de quem as conhece; aqui se confere só a forma.

/** Recusa com nome: o roteador a leva na resposta (§20.1). */
export function recusa(code: string, mais: { readonly field?: string; readonly retryAfterMs?: number; readonly details?: unknown } = {}): never {
  throw Object.assign(new Error(code), { code, ...mais });
}

const NAO: unique symbol = Symbol('fora da forma');
type Nao = typeof NAO;
/** Devolve o valor lido, ou `NAO`. */
export type Leitor<T> = (v: unknown) => T | Nao;
export type Talvez<T> = Leitor<T> & { readonly talvez: true };
export type Forma = Readonly<Record<string, Leitor<unknown>>>;
type Valor<L> = L extends (v: unknown) => infer R ? Exclude<R, Nao> : never;
/** O que se tem depois de ler: o que era opcional e não veio não está lá. */
export type Lido<F extends Forma> =
  & { readonly [K in keyof F as F[K] extends { readonly talvez: true } ? never : K]: Valor<F[K]> }
  & { readonly [K in keyof F as F[K] extends { readonly talvez: true } ? K : never]?: Valor<F[K]> };

const se = <T>(ok: (v: unknown) => v is T): Leitor<T> => (v) => (ok(v) ? v : NAO);

export const texto = se((v): v is string => typeof v === 'string' && v.length > 0);
export const binario = se((v): v is ArrayBuffer => v instanceof ArrayBuffer && v.byteLength > 0);
/** O vazio também vale: apagar uma descrição é uma edição. */
export const textoLivre = se((v): v is string => typeof v === 'string');
export const numero = se((v): v is number => typeof v === 'number' && Number.isFinite(v));
export const inteiro = se((v): v is number => Number.isSafeInteger(v));
export const natural = se((v): v is number => Number.isSafeInteger(v) && (v as number) >= 0);
export const aoMenosUm = se((v): v is number => Number.isSafeInteger(v) && (v as number) >= 1);
export const sim = se((v): v is boolean => typeof v === 'boolean');
/** Uma chave ou um resumo: 64 letras em hexadecimal. */
export const chave: Leitor<string> = (v) => (typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v) ? v.toLowerCase() : NAO);
export const um = <const T extends string>(...opcoes: readonly T[]): Leitor<T> => (v) => (opcoes.includes(v as T) ? (v as T) : NAO);
export const lista = <T>(de: Leitor<T>): Leitor<readonly T[]> => (v) => {
  if (!Array.isArray(v)) return NAO;
  const lidos: T[] = [];
  for (let i = 0; i < v.length; i++) {
    if (!Object.hasOwn(v, i)) return NAO;
    const x = de(v[i]);
    if (x === NAO) return NAO;
    lidos.push(x);
  }
  return lidos;
};
/** Uma lista de que se aproveita o que presta: o resto é deixado de lado, sem recusar o pedido. */
export const osQueServem = <T>(de: Leitor<T>): Leitor<readonly T[]> => (v) => (Array.isArray(v) ? v.map((x) => de(x)).filter((x): x is Awaited<T> & T => x !== NAO) : NAO);
export const ouNada = <T>(de: Leitor<T>): Leitor<T | null> => (v) => (v === null ? null : de(v));
export const objeto = <F extends Forma>(forma: F): Leitor<Lido<F>> => (v) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return NAO;
  const r = campos(v, forma);
  return typeof r === 'string' ? NAO : r;
};
export const talvez = <T>(de: Leitor<T>): Talvez<T> => Object.assign((v: unknown) => de(v), { talvez: true as const });

/** O que se leu, ou o nome do primeiro campo fora da forma. O que veio a mais não passa daqui. */
function campos<F extends Forma>(bruto: object, forma: F): Lido<F> | string {
  const veio = bruto as Readonly<Record<string, unknown>>;
  const lido: Record<string, unknown> = {};
  for (const [campo, de] of Object.entries(forma)) {
    const v = Object.hasOwn(veio, campo) ? veio[campo] : undefined;
    if (v === undefined && 'talvez' in de) continue;
    const x = de(v);
    if (x === NAO) return campo;
    lido[campo] = x;
  }
  return lido as Lido<F>;
}

/** O argumento de um comando. Fora da forma, é recusa com o nome do campo. */
export function le<F extends Forma>(bruto: unknown, forma: F): Lido<F> {
  const r = campos(typeof bruto === 'object' && bruto !== null && !Array.isArray(bruto) ? bruto : {}, forma);
  return typeof r === 'string' ? recusa('E_VALIDATION', { field: r }) : r;
}
