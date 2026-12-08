/**
 * Aritmética de cor livre — o seletor de cor, a tinta sobre fundo livre e a cor curada mais
 * próxima.
 *
 * Tudo aqui trabalha com `#rrggbb` minúsculo, que é a forma canônica desta camada. No fio a
 * cor livre é um `u32` `0x00RRGGBB` (`backend-v2.md` §6.4.2, emenda de 2026-12-08); a
 * conversão entre as duas fica em `numeroDaCorLivre`/`hexDaCorLivre`.
 *
 * Nada aqui decide domínio: a validação que conta é a do núcleo (§15.4). O que este módulo
 * garante é que a tela só ofereça o que o núcleo aceita e que o que ela desenha seja legível.
 */

export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface Hsv {
  /** 0–360. */
  readonly h: number;
  /** 0–1. */
  readonly s: number;
  /** 0–1. */
  readonly v: number;
}

/** O maior valor que o fio aceita para cor livre (`0xFFFFFF`). */
export const COR_LIVRE_MAX = 0xffffff;

/**
 * `#abc`, `#aabbcc`, `aabbcc` (caixa qualquer, espaço nas pontas) → `#aabbcc`. Qualquer
 * outra coisa → `null`: o campo hex do seletor só aceita o que vira uma cor.
 */
export function normalizarHex(bruto: string): string | null {
  const s = bruto.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(s)) {
    return `#${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`;
  }
  return /^[0-9a-f]{6}$/.test(s) ? `#${s}` : null;
}

export function hexParaRgb(hex: string): Rgb {
  const n = normalizarHex(hex);
  if (n === null) throw new Error(`cor inválida: ${hex}`);
  const v = Number.parseInt(n.slice(1), 16);
  return { r: (v >> 16) & 0xff, g: (v >> 8) & 0xff, b: v & 0xff };
}

function byte(x: number): number {
  return Math.min(255, Math.max(0, Math.round(x)));
}

export function rgbParaHex({ r, g, b }: Rgb): string {
  return `#${((byte(r) << 16) | (byte(g) << 8) | byte(b)).toString(16).padStart(6, "0")}`;
}

/** `#rrggbb` → `u32` do fio. */
export function numeroDaCorLivre(hex: string): number {
  const n = normalizarHex(hex);
  if (n === null) throw new Error(`cor inválida: ${hex}`);
  return Number.parseInt(n.slice(1), 16);
}

/** `u32` do fio → `#rrggbb`; fora de `0..0xFFFFFF` (ou não inteiro) → `null`. */
export function hexDaCorLivre(bruto: unknown): string | null {
  const n = typeof bruto === "string" && bruto.trim() !== "" ? Number(bruto) : bruto;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > COR_LIVRE_MAX) return null;
  return `#${n.toString(16).padStart(6, "0")}`;
}

export function rgbParaHsv({ r, g, b }: Rgb): Hsv {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

export function hsvParaRgb({ h, s, v }: Hsv): Rgb {
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] =
    hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

// ─── Luminância e contraste (WCAG 2.x) ─────────────────────────────────────────────────

function linear(c8: number): number {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function gama(c: number): number {
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return v * 255;
}

export function luminancia(hex: string): number {
  const { r, g, b } = hexParaRgb(hex);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** Razão de contraste WCAG entre duas cores (1–21). */
export function contraste(a: string, b: string): number {
  const la = luminancia(a);
  const lb = luminancia(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** A tinta escura do produto (`--color-surface-app`) — a de §5.4 sobre as cores curadas. */
export const TINTA_ESCURA = "#0e0f14";
export const TINTA_CLARA = "#ffffff";

/**
 * A tinta legível sobre um fundo livre: a escura, que é a das cores curadas (`lib/avatar.ts`),
 * a não ser que a clara contraste mais. Sem isso, um vermelho escuro escolhido no seletor
 * levaria iniciais pretas ilegíveis.
 */
export function tintaSobre(fundo: string): string {
  return contraste(fundo, TINTA_ESCURA) >= contraste(fundo, TINTA_CLARA) ? TINTA_ESCURA : TINTA_CLARA;
}

// ─── OKLab / OKLCH ─────────────────────────────────────────────────────────────────────

interface Oklab {
  readonly l: number;
  readonly a: number;
  readonly b: number;
}

function paraOklab(hex: string): Oklab {
  const { r, g, b } = hexParaRgb(hex);
  const lr = linear(r);
  const lg = linear(g);
  const lb = linear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

function deOklab({ l: L, a, b }: Oklab): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return rgbParaHex({
    r: gama(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: gama(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: gama(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  });
}

/** Distância perceptual (OKLab euclidiana). */
export function distancia(a: string, b: string): number {
  const x = paraOklab(a);
  const y = paraOklab(b);
  return Math.hypot(x.l - y.l, x.a - y.a, x.b - y.b);
}

/**
 * A candidata perceptualmente mais próxima. É o que vai no `u8` curado ao lado da cor livre
 * (§6.4.2, emenda de 2026-12-08): quem roda um binário anterior vê a aproximação.
 */
export function maisProxima<T extends { readonly hex: string }>(hex: string, candidatas: readonly T[]): T {
  if (candidatas.length === 0) throw new Error("sem candidatas");
  let melhor = candidatas[0]!;
  let menor = distancia(hex, melhor.hex);
  for (const c of candidatas.slice(1)) {
    const d = distancia(hex, c.hex);
    if (d < menor) {
      melhor = c;
      menor = d;
    }
  }
  return melhor;
}

/**
 * Clareia (`delta > 0`) ou escurece a cor pela luminosidade do OKLCH, preservando matiz e
 * croma — é como o hover e o pressionado do accent (§5.3) se derivam de uma cor livre.
 */
export function ajustarLuminosidade(hex: string, delta: number): string {
  const c = paraOklab(hex);
  return deOklab({ ...c, l: Math.min(1, Math.max(0, c.l + delta)) });
}

/** `#rrggbb` + alfa → `rgba(r, g, b, a)`. */
export function comAlfa(hex: string, alfa: number): string {
  const { r, g, b } = hexParaRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alfa})`;
}
