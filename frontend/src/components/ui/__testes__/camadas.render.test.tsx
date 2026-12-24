// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import { Modal } from "../Modal";
import { Popover } from "../Popover";
import { Button } from "../Button";
import { TextField } from "../TextField";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("o segundo clique de quem abriu o modal não o fecha; um clique no scrim, depois, fecha", () => {
  vi.useFakeTimers();
  const fechar = vi.fn();
  render(<Modal open title="Compartilhar tela" onClose={fechar}>Conteúdo</Modal>);
  const scrim = screen.getByRole("dialog", { name: "Compartilhar tela" });

  // A mão andou entre os dois cliques: o sistema conta dois cliques simples.
  vi.advanceTimersByTime(150);
  fireEvent.click(scrim, { detail: 1 });
  // Duplo clique lento, já fora do prazo, mas ainda contado como duplo pelo sistema.
  vi.advanceTimersByTime(600);
  fireEvent.click(scrim, { detail: 2 });
  vi.advanceTimersByTime(1_000);
  expect(fechar).not.toHaveBeenCalled();

  fireEvent.click(scrim, { detail: 1 });
  vi.advanceTimersByTime(1_000);
  expect(fechar).toHaveBeenCalledOnce();
});

it("Esc fecha o modal que acabou de abrir", () => {
  vi.useFakeTimers();
  const fechar = vi.fn();
  render(<Modal open title="Compartilhar tela" onClose={fechar}>Conteúdo</Modal>);
  fireEvent(screen.getByRole("dialog", { name: "Compartilhar tela" }), new Event("cancel", { cancelable: true }));
  vi.advanceTimersByTime(1_000);
  expect(fechar).toHaveBeenCalledOnce();
});

it("Esc na confirmação não dispensa também o perfil", () => {
  const fecharPerfil = vi.fn();
  const perfil = (confirmar: boolean) => (
    <Popover anchor={new DOMRect(20, 40, 30, 30)} label="Perfil" onClose={fecharPerfil}>
      <Modal open={confirmar} title="Confirmar" onClose={() => {}}>Conteúdo</Modal>
    </Popover>
  );
  const { rerender } = render(perfil(true));
  fireEvent.keyDown(screen.getByRole("dialog", { name: "Confirmar" }), { key: "Escape" });
  expect(fecharPerfil).not.toHaveBeenCalled();
  rerender(perfil(false));
  fireEvent.keyDown(screen.getByRole("dialog", { name: "Perfil" }), { key: "Escape" });
  expect(fecharPerfil).toHaveBeenCalledOnce();
});

it("a ação conserva o nome acessível enquanto carrega", () => {
  render(<Button loading>Salvar alterações</Button>);
  expect(screen.getByRole("button", { name: "Salvar alterações", busy: true }).hasAttribute("disabled")).toBe(true);
});

it("foca o campo de nome depois que o formulário fica visível", async () => {
  render(
    <Modal open title="Criar canal" onClose={() => {}}>
      <TextField autoFocus label="Nome do canal" value="" onChange={() => {}} />
    </Modal>,
  );
  await Promise.resolve();
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Nome do canal" }));
});

it("o popover só anima depois de medido: antes, a animação o mostrava no canto da tela", () => {
  const popover = <Popover anchor={new DOMRect(20, 40, 30, 30)} label="Perfil" onClose={() => {}}>Cartão</Popover>;
  // O servidor não roda efeitos: é o quadro antes da medida.
  const antes = renderToStaticMarkup(popover);
  expect(antes).toContain("tablet:opacity-0");
  expect(antes).not.toContain("animate-modal-in");
  render(popover);
  const depois = screen.getByRole("dialog", { name: "Perfil" }).className;
  expect(depois).toContain("animate-modal-in");
  expect(depois).not.toContain("opacity-0");
});
