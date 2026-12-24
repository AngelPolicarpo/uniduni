/**
 * Pilha de toasts (§6, §15): até 3; acima disso sai o mais antigo **que não é erro**.
 *
 * O erro não some sozinho porque precisa ser lido. Antes, um quarto toast qualquer o
 * derrubava pelo `slice(-3)` — a recusa sumia da tela sem ninguém dispensar.
 */
import { describe, expect, it } from "vitest";
import { empilhar, type Toast } from "../toastStore";

const t = (id: string, variant: Toast["variant"]): Toast => ({ id, message: id, variant, venceEm: 0 });

describe("empilhar", () => {
  it("até 3, só acrescenta", () => {
    expect(empilhar([t("a", "success"), t("b", "info")], t("c", "success")).map((x) => x.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("o quarto derruba o mais antigo que não é erro, e o erro fica", () => {
    const pilha = [t("erro", "error"), t("ok1", "success"), t("ok2", "success")];
    expect(empilhar(pilha, t("novo", "success")).map((x) => x.id)).toEqual(["erro", "ok2", "novo"]);
  });

  it("só erros na pilha: o mais antigo deles sai, para o novo aparecer", () => {
    const pilha = [t("e1", "error"), t("e2", "error"), t("e3", "error")];
    expect(empilhar(pilha, t("ok", "success")).map((x) => x.id)).toEqual(["e2", "e3", "ok"]);
  });
});
