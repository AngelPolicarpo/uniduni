/**
 * A aritmética do seletor de cor livre (§6.4.2, emenda de 2026-12-08). O que importa aqui é
 * o que a tela promete ao núcleo — só `#rrggbb` vira número do fio — e o que ela desenha ser
 * legível.
 */

import { describe, expect, it } from "vitest";
import {
  TINTA_CLARA,
  TINTA_ESCURA,
  ajustarLuminosidade,
  comAlfa,
  contraste,
  hexDaCorLivre,
  hexParaRgb,
  hsvParaRgb,
  luminancia,
  normalizarHex,
  numeroDaCorLivre,
  rgbParaHex,
  rgbParaHsv,
  tintaSobre,
} from "../cor";

describe("normalizarHex", () => {
  it("aceita as três formas e devolve `#rrggbb` minúsculo", () => {
    expect(normalizarHex("#ABC")).toBe("#aabbcc");
    expect(normalizarHex("  7B6EF6 ")).toBe("#7b6ef6");
    expect(normalizarHex("#7b6ef6")).toBe("#7b6ef6");
  });

  it("recusa o que não é cor", () => {
    for (const s of ["", "#", "#12345", "#1234567", "xyzxyz", "#gg0000", "rgb(1,2,3)"]) {
      expect(normalizarHex(s), s).toBeNull();
    }
  });
});

describe("cor livre no fio", () => {
  it("`#rrggbb` ↔ `u32`", () => {
    expect(numeroDaCorLivre("#7b6ef6")).toBe(0x7b6ef6);
    expect(hexDaCorLivre(0x7b6ef6)).toBe("#7b6ef6");
    expect(hexDaCorLivre(0)).toBe("#000000");
    expect(hexDaCorLivre(0xffffff)).toBe("#ffffff");
    expect(hexDaCorLivre(String(0x7b6ef6))).toBe("#7b6ef6");
  });

  it("fora da faixa é `null`, não uma cor inventada", () => {
    for (const b of [-1, 0x1000000, 1.5, "", null, undefined, "abc", {}]) {
      expect(hexDaCorLivre(b), String(b)).toBeNull();
    }
  });
});

describe("HSV", () => {
  it("ida e volta preserva a cor", () => {
    for (const hex of ["#7b6ef6", "#e8b84b", "#000000", "#ffffff", "#00ff00", "#123456"]) {
      expect(rgbParaHex(hsvParaRgb(rgbParaHsv(hexParaRgb(hex))))).toBe(hex);
    }
  });

  it("matiz dos primários", () => {
    expect(rgbParaHsv(hexParaRgb("#ff0000")).h).toBe(0);
    expect(rgbParaHsv(hexParaRgb("#00ff00")).h).toBe(120);
    expect(rgbParaHsv(hexParaRgb("#0000ff")).h).toBe(240);
  });
});

describe("contraste e tinta", () => {
  it("os extremos da escala WCAG", () => {
    expect(luminancia("#000000")).toBe(0);
    expect(luminancia("#ffffff")).toBeCloseTo(1);
    expect(contraste("#000000", "#ffffff")).toBeCloseTo(21);
  });

  it("fundo claro leva tinta escura; fundo escuro, tinta clara", () => {
    expect(tintaSobre("#e8b84b")).toBe(TINTA_ESCURA);
    expect(tintaSobre("#ffffff")).toBe(TINTA_ESCURA);
    expect(tintaSobre("#5a0000")).toBe(TINTA_CLARA);
    expect(tintaSobre("#000000")).toBe(TINTA_CLARA);
  });
});

describe("luminosidade (hover/pressionado do destaque)", () => {
  it("clarear clareia e escurecer escurece", () => {
    const base = "#7b6ef6";
    expect(luminancia(ajustarLuminosidade(base, 0.06))).toBeGreaterThan(luminancia(base));
    expect(luminancia(ajustarLuminosidade(base, -0.06))).toBeLessThan(luminancia(base));
  });

  it("delta zero devolve a mesma cor", () => {
    expect(ajustarLuminosidade("#4fa3d1", 0)).toBe("#4fa3d1");
  });

  it("`comAlfa`", () => {
    expect(comAlfa("#7b6ef6", 0.16)).toBe("rgba(123, 110, 246, 0.16)");
  });
});
