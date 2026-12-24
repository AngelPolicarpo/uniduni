/**
 * As recusas comuns que uma pessoa provoca usando o aplicativo. Cada frase tem de ser verdade
 * sobre o que o núcleo recusou e dizer a saída: "espere um instante" não abre uma cota que conta
 * registros, e um arquivo vazio não "passa do tamanho máximo".
 */
import { expect, it } from "vitest";
import { explicarFalha, motivoDaRecusa } from "../recusas";

it("a cota (R-15) não promete que esperar resolve", () => {
  const frase = motivoDaRecusa("E_QUOTA_EXCEEDED");
  expect(frase).not.toMatch(/tempo|instante/);
  expect(frase).toMatch(/conforme as outras pessoas escrevem/);
  expect(explicarFalha("E_QUOTA_EXCEEDED")).toBe("você chegou ao limite de mensagens e mudanças nesta comunidade");
});

it("o anexo recusado pelo tamanho é o arquivo vazio: teto não há (§13.8)", () => {
  expect(motivoDaRecusa("E_ATTACHMENT_TOO_LARGE")).toBe("O arquivo está vazio.");
});

it.each([
  ["E_NOT_FOUND", /excluído/],
  ["E_VALIDATION", /Confira/],
  ["E_LIMIT_EXCEEDED", /exclua/],
])("%s diz o que houve e a saída", (codigo, saida) => {
  expect(motivoDaRecusa(codigo)).toMatch(saida);
});
