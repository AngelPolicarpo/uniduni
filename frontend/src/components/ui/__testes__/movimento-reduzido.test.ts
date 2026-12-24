/**
 * §5.9 — com movimento reduzido, nada transita. O popover, o menu e o balão montam em (0, 0), são
 * medidos e só então vão para o lugar. Quem não declara transição tem `transition-property: all`:
 * com qualquer duração, mesmo 0.01ms, a posição também transita, e eles piscavam no canto da tela.
 * O jsdom não desenha, então o que se guarda aqui é a regra.
 */
import { expect, it } from "vitest";
import css from "../../../index.css?raw";

it("com movimento reduzido a duração das transições é zero, e não quase zero", () => {
  const regra = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  expect(/transition-duration:\s*([^;!]+?)\s*!important/.exec(regra)?.[1]).toBe("0s");
});
