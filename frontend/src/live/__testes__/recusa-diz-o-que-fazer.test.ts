/**
 * As recusas comuns que uma pessoa provoca usando o aplicativo. Cada frase tem de ser verdade
 * sobre o que o núcleo recusou e dizer a saída: um arquivo vazio não "passa do tamanho máximo", e
 * o que se perdeu no caminho pode ter acontecido.
 */
import { expect, it } from "vitest";
import { motivoDaRecusa } from "../recusas";

it("o anexo recusado pelo tamanho é o arquivo vazio: teto não há (§13.8)", () => {
  expect(motivoDaRecusa("E_ATTACHMENT_TOO_LARGE")).toBe("O arquivo está vazio.");
});

it.each([
  ["E_NOT_FOUND", /excluído/],
  ["E_VALIDATION", /Confira/],
  ["E_LIMIT_EXCEEDED", /exclua/],
  ["E_OUTBOX_FULL", /Espere/],
  ["E_TIMEOUT", /Confira se a mudança aconteceu/],
])("%s diz o que houve e a saída", (codigo, saida) => {
  expect(motivoDaRecusa(codigo)).toMatch(saida);
});
