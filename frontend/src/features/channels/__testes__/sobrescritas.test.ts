/** §10 3.4 (emenda de 2026-12-11) — o rascunho da aba Permissões. */
import { describe, expect, it } from "vitest";
import { cargosMudados, comEstado, entradaDe, estadoDe, listaDe, permissoesDoEscopo, rascunhoDe } from "../sobrescritas";

describe("rascunho da aba Permissões", () => {
  const original = rascunhoDe([
    { roleId: "base", allow: [], deny: ["add_reactions"] },
    { roleId: "dj", allow: ["pin_messages"], deny: [] },
  ]);

  it("lê os três estados e devolve a entrada inteira, em ordem estável", () => {
    expect(estadoDe(original, "base", "add_reactions")).toBe("negar");
    expect(estadoDe(original, "dj", "pin_messages")).toBe("permitir");
    expect(estadoDe(original, "dj", "send_messages")).toBe("herdar");
    const r = comEstado(original, "base", "send_messages", "negar");
    expect(entradaDe(r, "base")).toEqual({ allow: [], deny: ["add_reactions", "send_messages"] });
  });

  it("só os cargos mexidos saem; voltar ao que era não conta, e herdar em tudo tira o cargo", () => {
    let r = comEstado(original, "base", "send_messages", "negar");
    r = comEstado(r, "dj", "pin_messages", "herdar");
    expect(cargosMudados(original, r).sort()).toEqual(["base", "dj"]);
    expect(entradaDe(r, "dj")).toEqual({ allow: [], deny: [] });
    expect(listaDe(r).map((o) => o.roleId)).toEqual(["base"]);
    r = comEstado(r, "base", "send_messages", "herdar");
    r = comEstado(r, "dj", "pin_messages", "permitir");
    expect(cargosMudados(original, r)).toEqual([]);
  });

  it("cada escopo mostra só o que faz sentido nele", () => {
    expect(permissoesDoEscopo("text")).toHaveLength(6);
    expect(permissoesDoEscopo("voice")).toEqual(["voice_speak", "voice_mute_others", "voice_share_screen"]);
    expect(permissoesDoEscopo("categoria")).toHaveLength(9);
  });
});
