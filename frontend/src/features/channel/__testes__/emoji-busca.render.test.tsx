// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import { EmojiPicker } from "../EmojiPicker";

afterEach(cleanup);

it("filtra sem acentos e confirma o emoji pelo teclado", () => {
  const escolher = vi.fn();
  const fechar = vi.fn();
  render(<EmojiPicker onPick={escolher} onClose={fechar} />);
  const busca = screen.getByRole("searchbox");
  expect(document.activeElement).toBe(busca);
  fireEvent.change(busca, { target: { value: "CORACAO" } });
  expect(screen.getByRole("button", { name: "Coração" }).textContent).toBe("❤️");
  fireEvent.keyDown(busca, { key: "Enter" });
  expect(escolher).toHaveBeenCalledWith("❤️");
  expect(fechar).toHaveBeenCalledOnce();
});

it("mantém a busca vazia sem selecionar e navega pela grade após limpar", () => {
  const escolher = vi.fn();
  render(<EmojiPicker onPick={escolher} onClose={vi.fn()} />);
  const busca = screen.getByRole("searchbox");
  fireEvent.change(busca, { target: { value: "xyz" } });
  expect(screen.getByRole("status").textContent).toContain("Nenhum emoji");
  fireEvent.keyDown(busca, { key: "Enter" });
  expect(escolher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Limpar busca" }));
  fireEvent.keyDown(busca, { key: "ArrowDown" });
  const primeiro = screen.getByRole("button", { name: "Positivo" });
  expect(document.activeElement).toBe(primeiro);
  fireEvent.keyDown(primeiro, { key: "ArrowRight" });
  const segundo = screen.getByRole("button", { name: "Coração" });
  expect(document.activeElement).toBe(segundo);
  fireEvent.keyDown(segundo, { key: "ArrowUp" });
  expect(document.activeElement).toBe(busca);
});
