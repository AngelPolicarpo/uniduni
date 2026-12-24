// @vitest-environment jsdom
/**
 * Dispositivos — a escolha da tecla do apertar para falar: o nome que aparece na tela e as
 * teclas que não podem virar atalho.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSettingsStore } from "../../../store/settingsStore";
import { AccountDevicesTab } from "../AccountDevicesTab";
import { nomeDaTecla } from "../nomeDaTecla";

vi.mock("../../../live/sons", () => ({ tocarSom: vi.fn() }));

beforeEach(() => useSettingsStore.setState({ pttAtivo: true, pttTecla: "F2" }));
afterEach(() => {
  cleanup();
  useSettingsStore.setState(useSettingsStore.getInitialState());
});

function escolher(tecla: string) {
  render(<AccountDevicesTab />);
  fireEvent.click(screen.getByRole("button", { name: "Trocar tecla" }));
  return fireEvent.keyDown(window, { key: tecla });
}

it("o espaço tem nome, em vez de aparecer em branco", () => {
  escolher(" ");
  expect(useSettingsStore.getState().pttTecla).toBe(" ");
  expect(screen.getByText("Espaço")).toBeTruthy();
});

it("Tab sai do controle e não vira atalho", () => {
  // `true`: ninguém chamou `preventDefault`, e o foco anda.
  expect(escolher("Tab")).toBe(true);
  expect(useSettingsStore.getState().pttTecla).toBe("F2");
  expect(screen.getByRole("button", { name: "Trocar tecla" })).toBeTruthy();
});

it("Esc cancela e mantém a tecla de antes", () => {
  escolher("Escape");
  expect(useSettingsStore.getState().pttTecla).toBe("F2");
});

it("acento morto não serve: continua esperando uma tecla", () => {
  escolher("Dead");
  expect(useSettingsStore.getState().pttTecla).toBe("F2");
  expect(screen.getByRole("button", { name: "Aperte a tecla…" })).toBeTruthy();
});

it("sair do botão desiste da escolha", () => {
  render(<AccountDevicesTab />);
  const botao = screen.getByRole("button", { name: "Trocar tecla" });
  fireEvent.click(botao);
  fireEvent.blur(botao);
  fireEvent.keyDown(window, { key: "k" });
  expect(useSettingsStore.getState().pttTecla).toBe("F2");
});

it("escolher uma tecla que escreve diz na hora que ela não abre o microfone num campo", () => {
  render(<AccountDevicesTab />);
  const aviso = /escreve em vez de abrir o microfone/;
  expect(screen.queryByText(aviso)).toBeNull();
  const trocar = (key: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Trocar tecla" }));
    fireEvent.keyDown(window, { key });
  };
  trocar(" ");
  expect(screen.getByText(aviso).getAttribute("role")).toBe("status");
  trocar("Control");
  expect(screen.queryByText(aviso)).toBeNull();
});

it.each([
  ["v", "V"],
  ["Control", "Ctrl"],
  ["ArrowUp", "Seta para cima"],
  ["F2", "F2"],
])("%s aparece como %s", (tecla, nome) => expect(nomeDaTecla(tecla)).toBe(nome));
