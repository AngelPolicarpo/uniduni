/**
 * §6.4.2 (emenda de 2026-12-08) — a cor livre e a foto, do fio à tela.
 *
 * O fio manda `0x00RRGGBB` e o id da foto; o domínio guarda `#rrggbb`. Fora da faixa a cor
 * livre some (vale o token), como o `fold` faria. Como texto, a cor de cargo livre é
 * clareada até ler sobre o fundo escuro; a curada passa pela classe de sempre.
 */
import { describe, expect, it } from "vitest";

import { aparencia, cargo, corLivreDoCargo, membroDeRef } from "../../live/adaptadores";
import { aparenciaDoPar } from "../../features/dm/dmRegras";
import tokens from "../../styles/tokens.css?raw";
import { contraste } from "../cor";
import { CONTRASTE_DO_NOME, corDoCargoComoFundo, corDoCargoComoTexto, legivelComoTexto } from "../role";

describe("adaptadores", () => {
  it("número vira hex; fora da faixa e id malformado somem", () => {
    expect(aparencia({ avatarRgb: 0x336699, avatarImageId: "a".repeat(64) })).toEqual({
      avatarRgb: "#336699",
      avatarImageId: "a".repeat(64),
    });
    expect(aparencia({ avatarRgb: 0x1000000, avatarImageId: "xyz" })).toEqual({});
    expect(aparencia({})).toEqual({});
    expect(corLivreDoCargo(0)).toEqual({ colorRgb: "#000000" });
    expect(corLivreDoCargo(-1)).toEqual({});
  });

  it("membro, cargo e par de DM carregam a aparência", () => {
    const m = membroDeRef("c", {
      key: "k".repeat(64),
      displayName: "Ana",
      handle: "h",
      avatarColor: "1",
      avatarRgb: 0xabcdef,
      avatarImageId: "b".repeat(64),
      collision: false,
    });
    expect(m.avatarRgb).toBe("#abcdef");
    expect(m.avatarImageId).toBe("b".repeat(64));
    const r = cargo(
      { id: "r", name: "Mod", color: "2", colorRgb: 0x102030, rank: "a", permissions: [], mentionable: false, isFounder: false, isDefault: false, memberCount: 0 },
      0,
    );
    expect(r.colorRgb).toBe("#102030");
    expect(aparenciaDoPar({ avatarRgb: 0xff0000, avatarImageId: "c".repeat(64) })).toEqual({ rgb: "#ff0000", imageId: "c".repeat(64) });
    expect(aparenciaDoPar({})).toEqual({});
  });
});

describe("cor de cargo na tela", () => {
  it("curada usa a classe; livre vai em estilo", () => {
    expect(corDoCargoComoTexto({ color: "role-gold" })).toEqual({ className: "text-role-gold" });
    // O neutro é o cargo de todo mundo: o nome não sai apagado, só o ponto fica cinza.
    expect(corDoCargoComoTexto({ color: "role-neutral" })).toEqual({ className: "text-text-primary" });
    expect(corDoCargoComoFundo({ color: "role-neutral" })).toEqual({ className: "bg-role-neutral" });
    expect(corDoCargoComoFundo({ color: "role-gold" })).toEqual({ className: "bg-role-gold" });
    expect(corDoCargoComoFundo({ color: "role-gold", colorRgb: "#123456" }).style).toEqual({ backgroundColor: "#123456" });
  });

  it("a livre escura é clareada até ler; a clara passa como veio", () => {
    const escura = legivelComoTexto("#1b2a3c");
    // Medida só no fundo mais escuro, ela ficava em 3,9:1 na conversa.
    for (const fundo of ["app", "sidebar", "primary", "elevated"]) {
      const cor = new RegExp(`--color-surface-${fundo}: (#[0-9a-f]{6});`).exec(tokens)![1]!;
      expect(contraste(escura, cor), fundo).toBeGreaterThanOrEqual(CONTRASTE_DO_NOME);
    }
    expect(legivelComoTexto("#ffee00")).toBe("#ffee00");
    expect(corDoCargoComoTexto({ color: "role-gold", colorRgb: "#1b2a3c" }).style).toEqual({ color: escura });
  });
});
