// @vitest-environment jsdom
/**
 * Aba Aparência (emenda de 2026-12-08) — a cor de destaque da conta. O que se prende aqui é a
 * ligação do seletor com a store e com `:root`: amostra grava o hex, a cor personalizada
 * grava o que o campo hex diz, e "Restaurar padrão" devolve `null` e limpa a sobrescrita.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useSettingsStore } from "../../../store/settingsStore";
import { aplicarCorDeDestaque } from "../../../lib/tema";
import { AccountAppearanceTab } from "../AccountAppearanceTab";

afterEach(cleanup);

beforeEach(() => {
  act(() => useSettingsStore.setState({ corDeDestaque: null }));
});

describe("cor de destaque", () => {
  it("a amostra grava o hex na store; restaurar volta a `null`", () => {
    render(<AccountAppearanceTab />);
    expect(screen.queryByRole("button", { name: "Restaurar padrão" })).toBeNull();
    expect(screen.getByRole("button", { name: "Violeta (padrão)" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Azul" }));
    expect(useSettingsStore.getState().corDeDestaque).toBe("#4fa3d1");
    expect(screen.getByRole("button", { name: "Azul" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Restaurar padrão" }));
    expect(useSettingsStore.getState().corDeDestaque).toBeNull();
  });

  it("a cor personalizada sai do campo hex", () => {
    render(<AccountAppearanceTab />);
    fireEvent.click(screen.getByRole("button", { name: "Cor personalizada" }));
    fireEvent.change(screen.getByLabelText("Hex"), { target: { value: "#12ab34" } });
    expect(useSettingsStore.getState().corDeDestaque).toBe("#12ab34");
    expect(screen.getByRole("button", { name: "Cor personalizada" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("um destaque escuro demais avisa, sem recusar", () => {
    render(<AccountAppearanceTab />);
    fireEvent.click(screen.getByRole("button", { name: "Cor personalizada" }));
    fireEvent.change(screen.getByLabelText("Hex"), { target: { value: "#1a1030" } });
    expect(screen.getByRole("status").textContent).toMatch(/Pouco contraste/);
    expect(useSettingsStore.getState().corDeDestaque).toBe("#1a1030");
  });

  it("valor que não é cor não entra na store", () => {
    useSettingsStore.getState().setCorDeDestaque("azul");
    expect(useSettingsStore.getState().corDeDestaque).toBeNull();
  });

  it("aplicar e restaurar mexem só no estilo inline de `:root`", () => {
    aplicarCorDeDestaque("#4cc38a");
    expect(document.documentElement.style.getPropertyValue("--color-accent-default")).toBe("#4cc38a");
    aplicarCorDeDestaque(null);
    expect(document.documentElement.style.getPropertyValue("--color-accent-default")).toBe("");
  });
});
