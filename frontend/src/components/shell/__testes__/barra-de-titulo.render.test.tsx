// @vitest-environment jsdom
/**
 * Os botões da janela com um modal aberto. O véu cobre a janela inteira e o resto da página fica
 * inerte: Minimizar e Maximizar pareciam borrados, e clicar neles fechava o modal.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import App from "../../../App";
import { Modal } from "../../ui/Modal";
import { TitleBar } from "../TitleBar";
import { AccountAppearanceTab } from "../../../features/settings/AccountAppearanceTab";
import { useSettingsStore } from "../../../store/settingsStore";

const ponte = {
  windowIsMaximized: vi.fn(async () => false),
  windowMinimize: vi.fn(),
  windowMaximize: vi.fn(),
  windowClose: vi.fn(),
  windowToTray: vi.fn(),
  windowSetCloseToTray: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  useSettingsStore.setState({ fecharNaBandeja: false });
  Object.defineProperty(window, "electron", { configurable: true, value: ponte });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "electron");
});

describe("com um modal aberto", () => {
  it("os botões da janela agem na janela, e o modal continua", () => {
    const fechar = vi.fn();
    render(
      <>
        <TitleBar />
        <Modal open onClose={fechar} title="Criar comunidade">corpo</Modal>
      </>,
    );
    // Só o que está dentro do diálogo recebe clique; o resto da página fica inerte.
    const barra = within(screen.getByRole("dialog"));
    fireEvent.click(barra.getByRole("button", { name: "Minimizar", hidden: true }));
    fireEvent.click(barra.getByRole("button", { name: "Maximizar", hidden: true }));
    fireEvent.click(barra.getByRole("button", { name: "Enviar para a bandeja", hidden: true }));
    expect(ponte.windowToTray).toHaveBeenCalledOnce();
    expect(ponte.windowMinimize).toHaveBeenCalledOnce();
    expect(ponte.windowMaximize).toHaveBeenCalledOnce();
    expect(fechar).not.toHaveBeenCalled();
  });

  it("quem usa teclado ou leitor de tela só encontra o Fechar do diálogo", () => {
    render(
      <>
        <TitleBar />
        <Modal open onClose={vi.fn()} title="Criar comunidade">corpo</Modal>
      </>,
    );
    const dialogo = within(screen.getByRole("dialog"));
    expect(dialogo.getAllByRole("button", { name: "Fechar" })).toHaveLength(1);
    for (const b of dialogo.getAllByRole("button", { name: /Minimizar|Maximizar/, hidden: true })) {
      expect(b.tabIndex).toBe(-1);
    }
  });

  it("a barra segue o diálogo de cima, e some com ele", () => {
    const pilha = (confirmando: boolean) => (
      <>
        <TitleBar />
        <Modal open onClose={vi.fn()} title="De baixo">corpo</Modal>
        {confirmando && <Modal open onClose={vi.fn()} title="De cima">corpo</Modal>}
      </>
    );
    const naBarraDe = (nome: string) =>
      within(screen.getByRole("dialog", { name: nome })).queryAllByRole("button", { name: "Minimizar", hidden: true }).length;
    const { rerender } = render(pilha(true));
    expect([naBarraDe("De baixo"), naBarraDe("De cima")]).toEqual([0, 1]);
    rerender(pilha(false));
    expect(naBarraDe("De baixo")).toBe(1);
  });
});

it("a borda de cima redimensiona: as alças vêm depois da barra, e recortam o arrasto dela", () => {
  // O Electron junta as áreas na ordem do documento: antes da barra, o `no-drag` delas não valia.
  Object.defineProperty(window, "electron", { configurable: true, value: { ...ponte, windowSetBounds: vi.fn() } });
  const { container } = render(<App />);
  const barra = screen.getByRole("banner", { name: "Barra de título" });
  const alca = container.querySelector(".cursor-ns-resize")!;
  expect(barra.compareDocumentPosition(alca) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("a seta envia à bandeja sem minimizar e o X só passa a fazer isso por escolha da pessoa", () => {
  render(<><TitleBar /><AccountAppearanceTab /></>);
  expect(ponte.windowSetCloseToTray).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByRole("button", { name: "Enviar para a bandeja" }));
  expect(ponte.windowToTray).toHaveBeenCalledOnce();
  expect(ponte.windowMinimize).not.toHaveBeenCalled();
  expect(ponte.windowClose).not.toHaveBeenCalled();
  const opcao = screen.getByRole("switch", { name: "Manter na bandeja ao fechar" });
  fireEvent.click(opcao);
  expect(ponte.windowSetCloseToTray).toHaveBeenLastCalledWith(true);
  fireEvent.click(opcao);
  expect(ponte.windowSetCloseToTray).toHaveBeenLastCalledWith(false);
});

it("no Windows deixa a moldura e os botões com o sistema e preserva o atalho da bandeja", () => {
  Object.defineProperty(window, "electron", {
    configurable: true, value: { ...ponte, nativeWindowControls: true, windowSetBounds: vi.fn() },
  });
  const { container } = render(<App />);
  const barra = screen.getByRole("banner", { name: "Barra de título" });
  expect(within(barra).getAllByRole("button")).toHaveLength(1);
  fireEvent.click(within(barra).getByRole("button", { name: "Enviar para a bandeja" }));
  expect(ponte.windowToTray).toHaveBeenCalledOnce();
  expect(container.querySelector(".cursor-ns-resize")).toBeNull();
  fireEvent.doubleClick(barra);
  expect(ponte.windowMaximize).not.toHaveBeenCalled();
});

it("Fechar fecha na hora: não pergunta nada (§18.7)", () => {
  render(<TitleBar />);
  fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
  expect(ponte.windowClose).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});
