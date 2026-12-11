/** O motivo entre parênteses dos avisos de B18/B65: frase, nunca o código cru. */
import { describe, expect, it } from "vitest";
import { explicarFalha } from "../recusas";

describe("explicarFalha", () => {
  it("código conhecido vira a frase dele, em minúscula e sem ponto", () => {
    const f = explicarFalha("E_CHANNEL_READ_ONLY");
    expect(f).not.toContain("E_");
    expect(f[0]).toBe(f[0]!.toLowerCase());
    expect(f.endsWith(".")).toBe(false);
  });
  it("código desconhecido diz que é código", () => {
    expect(explicarFalha("E_NADA_DISSO")).toBe("código E_NADA_DISSO");
  });
  it("descarte de §11.7 vira frase; o motivo novo não some", () => {
    expect(explicarFalha("descartada (channel-deleted)")).not.toContain("channel-deleted");
    expect(explicarFalha("descartada (outro)")).toBe("descartada: outro");
  });
  it("texto que já é frase passa", () => {
    expect(explicarFalha(" o núcleo reiniciou antes de registrar ")).toBe("o núcleo reiniciou antes de registrar");
  });
});
