/**
 * A cor de destaque da conta (`frontend.md` §10 3.1, aba Aparência — emenda de 2026-12-08).
 *
 * É preferência **local**: não viaja, não replica, e cada conta deste computador tem a sua
 * (`settingsStore`, persistida por conta). Aplicar é sobrescrever em `:root` os papéis
 * de §5.3 que derivam do accent; `null` remove a sobrescrita e devolve os valores de
 * `styles/tokens.css`.
 *
 * O que NÃO muda: a cor 7 do catálogo de avatar e ícone, que é dado do log e tem variável
 * própria (`--color-avatar-accent`).
 */

import { TINTA_CLARA, TINTA_ESCURA, ajustarLuminosidade, comAlfa, contraste, normalizarHex } from "./cor";

/** O accent de `tokens.css` (§5.3). */
export const DESTAQUE_PADRAO = "#7b6ef6";

/** `--color-surface-app`: o fundo sobre o qual o destaque também vira texto (links, menções). */
const FUNDO_DO_APP = "#0e0f14";

/**
 * Abaixo disso o destaque como texto sobre o fundo escuro deixa de ser legível (WCAG 1.4.11,
 * 3:1 para componente de interface). A tela avisa; não recusa — a escolha é de quem usa.
 */
export const CONTRASTE_MINIMO_DO_DESTAQUE = 3;

export interface CoresDoDestaque {
  readonly padrao: string;
  readonly hover: string;
  readonly pressionado: string;
  readonly fundoSuave: string;
  readonly textoSobre: string;
  readonly baseDaAcao: string;
}

/**
 * Os botões misturam de 11% a 25% da base ao destaque. Com tinta clara,
 * escurecemos o fundo. Com tinta escura, clareamos o fundo. O limite de
 * 3,85 na amostra preserva o violeta original e dá margem para chegar a
 * 4,5 no texto pequeno, inclusive ao passar o ponteiro.
 */
export function coresDoDestaque(hex: string): CoresDoDestaque {
  const padrao = normalizarHex(hex);
  if (padrao === null) throw new Error(`cor inválida: ${hex}`);
  const tintaClara = contraste(padrao, TINTA_CLARA) >= 3.85;
  return {
    padrao,
    hover: ajustarLuminosidade(padrao, 0.06),
    pressionado: ajustarLuminosidade(padrao, -0.06),
    fundoSuave: comAlfa(padrao, 0.16),
    textoSobre: tintaClara ? TINTA_CLARA : TINTA_ESCURA,
    baseDaAcao: tintaClara ? "#000000" : TINTA_CLARA,
  };
}

/** O destaque como texto sobre o fundo do app tem contraste suficiente? */
export function destaqueLegivel(hex: string): boolean {
  return contraste(hex, FUNDO_DO_APP) >= CONTRASTE_MINIMO_DO_DESTAQUE;
}

const VARIAVEIS = {
  padrao: "--color-accent-default",
  hover: "--color-accent-hover",
  pressionado: "--color-accent-active",
  fundoSuave: "--color-accent-muted-bg",
  textoSobre: "--color-text-on-accent",
  baseDaAcao: "--color-accent-action-base",
} as const satisfies Record<keyof CoresDoDestaque, string>;

/**
 * Aplica (ou, com `null` ou valor inválido, remove) a cor de destaque. A sobrescrita é
 * estilo inline em `:root`, que vence o `@theme` de `tokens.css` sem tocar nele.
 */
export function aplicarCorDeDestaque(
  hex: string | null,
  raiz: HTMLElement | null = typeof document === "undefined" ? null : document.documentElement,
): void {
  if (raiz === null) return;
  const cor = hex === null ? null : normalizarHex(hex);
  if (cor === null) {
    for (const v of Object.values(VARIAVEIS)) raiz.style.removeProperty(v);
    return;
  }
  const cores = coresDoDestaque(cor);
  for (const [papel, v] of Object.entries(VARIAVEIS) as Array<[keyof CoresDoDestaque, string]>) {
    raiz.style.setProperty(v, cores[papel]);
  }
}
