/**
 * §5.9 — a preferência do sistema, para o que a regra de `index.css` não alcança: o temporizador
 * que espera uma saída e a rolagem suave pedida em JavaScript, que o Chromium faz assim mesmo.
 */
export function movimentoReduzido(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
