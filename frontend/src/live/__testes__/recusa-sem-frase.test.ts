/**
 * Recusa que não está na lista: a tela diz o que fazer, e o código vai para o console. O núcleo
 * repassa também o código do sistema (`EACCES`), e ele aparecia entre parênteses para a pessoa.
 */
import { afterEach, expect, it, vi } from "vitest";
import { motivoDaRecusa } from "../recusas";

afterEach(() => vi.restoreAllMocks());

it.each(["EACCES", "SQLITE_READONLY", "E_BAD_SIGNATURE"])("%s não chega à tela", (code) => {
  const console_ = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(motivoDaRecusa(code)).toBe(
    "Algo deu errado. Tente de novo. Se continuar, feche e abra o Uniduni.",
  );
  expect(console_).toHaveBeenCalledWith(expect.any(String), code);
});

it("a recusa que tem frase não vai para o console", () => {
  const console_ = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(motivoDaRecusa("E_PERMISSION_DENIED")).toBe("Seu cargo não tem permissão para esta ação.");
  expect(console_).not.toHaveBeenCalled();
});
