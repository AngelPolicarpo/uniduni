/** O motivo entre parênteses dos avisos de B18/B65: frase, nunca o código cru. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { explicarFalha } from "../recusas";

afterEach(() => vi.restoreAllMocks());

describe("explicarFalha", () => {
  it("código conhecido vira a frase dele, em minúscula e sem ponto", () => {
    const f = explicarFalha("E_CHANNEL_READ_ONLY");
    expect(f).not.toContain("E_");
    expect(f[0]).toBe(f[0]!.toLowerCase());
    expect(f.endsWith(".")).toBe(false);
  });
  it.each(["E_NADA_DISSO", "E_INTERNAL", "EACCES"])("%s, sem frase própria, vira uma que cabe ali", (codigo) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(explicarFalha(codigo)).toBe("algo deu errado no Uniduni");
  });
  it("o código sem frase vai para o console", () => {
    const console_ = vi.spyOn(console, "warn").mockImplementation(() => {});
    explicarFalha("E_NADA_DISSO");
    expect(console_).toHaveBeenCalledWith(expect.any(String), "E_NADA_DISSO");
  });
  it.each([
    ["E_COMMUNITY_FORKED", "as cópias desta comunidade divergiram"],
    ["E_NO_PORT", "o Uniduni ainda está se reconectando"],
  ])("%s tem duas frases, e só a primeira vai entre parênteses", (codigo, frase) => {
    expect(explicarFalha(codigo)).toBe(frase);
  });
  it("descarte de §11.7 vira frase; o motivo novo vai para o console", () => {
    expect(explicarFalha("descartada (channel-deleted)")).toBe("o canal foi excluído");
    const console_ = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(explicarFalha("descartada (outro)")).toBe("o envio foi descartado");
    expect(console_).toHaveBeenCalledWith(expect.any(String), "outro");
  });
  it("texto que já é frase passa", () => {
    expect(explicarFalha(" o Uniduni reiniciou antes de registrar ")).toBe("o Uniduni reiniciou antes de registrar");
  });
});
