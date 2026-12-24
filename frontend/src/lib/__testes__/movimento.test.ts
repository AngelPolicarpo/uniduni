import { expect, it } from "vitest";
import tokens from "../../styles/tokens.css?raw";

// Quem remove o que está saindo é um temporizador: sem segurar o último quadro, o aviso voltava
// inteiro por um quadro antes de sumir.
it("toda animação de saída segura o último quadro até o elemento sair", () => {
  const saidas = [...tokens.matchAll(/--animate-[a-z-]+-out: ([^;]+);/g)].map((m) => m[1]);
  expect(saidas.length).toBeGreaterThan(0);
  for (const saida of saidas) expect(saida).toMatch(/ forwards$/);
});
