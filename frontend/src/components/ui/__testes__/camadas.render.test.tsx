// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import { Modal } from "../Modal";
import { Popover } from "../Popover";
import { Button } from "../Button";
import { TextField } from "../TextField";

afterEach(cleanup);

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
