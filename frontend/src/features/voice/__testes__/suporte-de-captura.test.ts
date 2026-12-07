/**
 * `backend-v2.md` §17.5 (emenda de 2026-12-07, B32) — o tipo de captura ao alcance do seletor.
 *
 * O que se afirma: onde a escolha da fonte é do produto, ou não se sabe o que o sistema
 * oferece, nada é escondido; onde é do sistema e ele diz o que oferece, só isso fica. É a
 * regra que impede "Uma janela" de ir ao portal que só tem telas e voltar como desistência
 * muda — o `smoke:portal` mede o portal real dizendo `AvailableSourceTypes` = 1.
 */

import { describe, expect, it } from "vitest";
import { tipoOferecido, type SuporteDeCaptura } from "../suporteDeCaptura";

const base: SuporteDeCaptura = { screen: true, window: false, platform: "linux", systemPicker: true };

describe("tipoOferecido — o que a caixa do sistema oferece", () => {
  it("sem suporte ainda, ou com a escolha do produto, os dois tipos ficam", () => {
    expect(tipoOferecido(null, "window")).toBe(true);
    const doProduto = { ...base, systemPicker: false, systemSourceTypes: ["screen" as const] };
    expect(tipoOferecido(doProduto, "window")).toBe(true);
  });

  it("onde não se sabe (ausente ou null), nada é escondido", () => {
    expect(tipoOferecido(base, "window")).toBe(true);
    expect(tipoOferecido({ ...base, systemSourceTypes: null }, "window")).toBe(true);
  });

  it("o portal que só tem telas tira a janela do alcance, e só ela", () => {
    const soTelas = { ...base, systemSourceTypes: ["screen" as const] };
    expect(tipoOferecido(soTelas, "screen")).toBe(true);
    expect(tipoOferecido(soTelas, "window")).toBe(false);
  });

  it("o portal sem nada a oferecer não deixa tipo nenhum", () => {
    const nada = { ...base, systemSourceTypes: [] };
    expect(tipoOferecido(nada, "screen")).toBe(false);
    expect(tipoOferecido(nada, "window")).toBe(false);
  });
});
