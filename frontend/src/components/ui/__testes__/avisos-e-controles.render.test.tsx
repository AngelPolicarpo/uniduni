// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import { useToastStore } from "../../../store/toastStore";
import { AcoesDoModal, Modal } from "../Modal";
import { Button } from "../Button";
import { ToastViewport } from "../Toast";
import { Toggle } from "../Toggle";
import { Tooltip } from "../Tooltip";

beforeEach(() => useToastStore.setState({ toasts: [] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const avisar = (texto: string) => act(() => void useToastStore.getState().showToast(texto, "error"));

it("com um modal aberto, o aviso é desenhado dentro dele, e volta à página quando ele sai", () => {
  const tela = (aberto: boolean) => (
    <>
      <Modal open={aberto} title="Configurações" onClose={() => {}}>
        Conteúdo
      </Modal>
      <ToastViewport />
    </>
  );
  const { rerender } = render(tela(true));
  avisar("Não foi possível salvar");
  const dialogo = screen.getByRole("dialog", { name: "Configurações" });
  expect(within(dialogo).getByText("Não foi possível salvar")).toBeTruthy();

  rerender(tela(false));
  expect(dialogo.contains(screen.getByText("Não foi possível salvar"))).toBe(false);
});

it("com uma confirmação aberta sobre outro modal, o aviso fica na confirmação", () => {
  const tela = (confirmando: boolean) => (
    <>
      <Modal open title="Cargos" onClose={() => {}}>
        <Modal open={confirmando} title="Excluir cargo" onClose={() => {}}>
          Confirmação
        </Modal>
      </Modal>
      <ToastViewport />
    </>
  );
  const { rerender } = render(tela(false));
  rerender(tela(true));
  avisar("Esse cargo está no seu nível ou acima dele.");
  expect(within(screen.getByRole("dialog", { name: "Excluir cargo" })).getByText(/no seu nível/)).toBeTruthy();
});

it("abrir um modal não recomeça o prazo do aviso, nem a entrada dele", () => {
  vi.useFakeTimers();
  const tela = (aberto: boolean) => (
    <>
      <Modal open={aberto} title="Criar canal" onClose={() => {}}>
        Conteúdo
      </Modal>
      <ToastViewport />
    </>
  );
  const { rerender } = render(tela(false));
  act(() => void useToastStore.getState().showToast("Chave copiada", "success"));
  const cartao = () => screen.getByText("Chave copiada").parentElement!;
  expect(cartao().className).toContain("animate-toast-in");
  act(() => void vi.advanceTimersByTime(3_000));
  rerender(tela(true));
  expect(cartao().className).not.toContain("animate-toast-in");
  act(() => void vi.advanceTimersByTime(1_000));
  act(() => void vi.advanceTimersByTime(200));
  expect(screen.queryByText("Chave copiada")).toBeNull();
});

it("quem para no aviso para ler tem o prazo inteiro de volta", () => {
  vi.useFakeTimers();
  render(<ToastViewport />);
  act(() => void useToastStore.getState().showToast("Chave copiada", "success"));
  const cartao = screen.getByText("Chave copiada").parentElement!;
  act(() => void vi.advanceTimersByTime(3_900));
  fireEvent.pointerEnter(cartao);
  act(() => void vi.advanceTimersByTime(10_000));
  fireEvent.pointerLeave(cartao);
  act(() => void vi.advanceTimersByTime(3_900));
  expect(screen.getByText("Chave copiada")).toBeTruthy();
  act(() => void vi.advanceTimersByTime(100));
  act(() => void vi.advanceTimersByTime(200));
  expect(screen.queryByText("Chave copiada")).toBeNull();
});

it("com movimento reduzido, o aviso dispensado sai na hora", () => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", (consulta: string) => ({ matches: consulta.includes("reduced-motion") }));
  render(<ToastViewport />);
  avisar("Não foi possível salvar");
  fireEvent.click(screen.getByRole("button", { name: "Dispensar" }));
  act(() => void vi.advanceTimersByTime(1));
  expect(screen.queryByText("Não foi possível salvar")).toBeNull();
});

it("dispensar o aviso não fecha o modal por baixo dele", () => {
  vi.useFakeTimers();
  const fechar = vi.fn();
  render(
    <>
      <Modal open title="Configurações" onClose={fechar}>
        <AcoesDoModal>
          <Button>Salvar</Button>
        </AcoesDoModal>
      </Modal>
      <ToastViewport />
    </>,
  );
  avisar("Não foi possível salvar");
  act(() => void vi.advanceTimersByTime(1_000));
  fireEvent.click(screen.getByRole("button", { name: "Dispensar" }));
  act(() => void vi.advanceTimersByTime(1_000));
  expect(screen.queryByText("Não foi possível salvar")).toBeNull();
  expect(fechar).not.toHaveBeenCalled();
});

it("o texto do interruptor também o alterna", () => {
  const mudar = vi.fn();
  render(<Toggle checked={false} onChange={mudar} label="Somente leitura" description="Só alguns cargos escrevem" />);
  fireEvent.click(screen.getByText("Só alguns cargos escrevem"));
  expect(mudar).toHaveBeenCalledExactlyOnceWith(true);
});

it("sem espaço em cima, o tooltip vai para baixo em vez de cobrir o botão", () => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "tooltip" ? new DOMRect(0, 0, 80, 26) : new DOMRect(200, 4, 32, 32);
  });
  render(
    <Tooltip label="Membros" side="top">
      <button type="button">M</button>
    </Tooltip>,
  );
  fireEvent.pointerEnter(screen.getByRole("button").parentElement!);
  act(() => void vi.advanceTimersByTime(600));
  // Base do gatilho (36) mais o vão de 8.
  expect(screen.getByRole("tooltip").style.getPropertyValue("--tooltip-y")).toBe("44px");
});
