import { codePointsNormalizados } from "./texto";

/**
 * §8.6 — `displayName`: 2 a 32 **code points**, medidos DEPOIS de `trim`, colapso de
 * espaço interno e NFKC. É a mesma conta de `checkDisplayName` no núcleo, e a tela
 * precisa fazê-la igual: contando `String.length` (UTF-16) ela aceitava um emoji
 * sozinho — 2 unidades, 1 code point — que o núcleo devolvia como `E_VALIDATION`,
 * e recusava vinte emojis, que o núcleo aceitaria.
 *
 * Mora aqui porque são dois campos: o da criação (§7, 0.1) e o de Minha conta (§10, 3.1).
 */
export const NOME_MIN = 2;
export const NOME_MAX = 32;
/** Acima disto o contador vira `feedback-warning` (§7, 0.1). */
export const NOME_AVISO_EM = 28;

export function validarNomeDeExibicao(bruto: string): string | undefined {
  const n = codePointsNormalizados(bruto);
  if (n === 0) return "Digite um nome de exibição.";
  if (n < NOME_MIN) return `O nome precisa ter pelo menos ${NOME_MIN} caracteres.`;
  // O campo já clampa em `NOME_MAX` code points, mas o colapso de espaço e o NFKC
  // rodam depois: o ramo existe porque o núcleo mede o texto normalizado, e sem ele
  // a tela não tinha o que dizer quando essa conta discordasse.
  if (n > NOME_MAX) return `O nome pode ter no máximo ${NOME_MAX} caracteres.`;
  return undefined;
}
