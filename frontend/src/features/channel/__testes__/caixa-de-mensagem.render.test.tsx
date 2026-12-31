// @vitest-environment jsdom
/**
 * A caixa de escrever é a mesma no canal e na conversa direta (§6 · §9, 2.1).
 *
 * Eram duas: a da conversa direta tinha ficado sem emoji, sem formatação e com a resposta e o
 * anexo desenhados de outro jeito. O que se afirma vale para as duas, e o que é regra de cada
 * destino fica em `Composer` e em `DmComposer`.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import { CaixaDeMensagem } from "../CaixaDeMensagem";
import type { CaixaDeMensagemProps } from "../CaixaDeMensagem";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (document as { execCommand?: unknown }).execCommand;
});

function Caixa({ inicial = "", ...props }: { inicial?: string } & Partial<CaixaDeMensagemProps>) {
  const campo = useRef<HTMLTextAreaElement>(null);
  const [valor, setValor] = useState(inicial);
  return (
    <CaixaDeMensagem
      campo={campo}
      rotulo="Escrever"
      valor={valor}
      onMudar={setValor}
      onEnviar={() => {}}
      podeEnviar={valor.trim() !== ""}
      {...props}
    />
  );
}
const campo = () => screen.getByRole("textbox", { name: "Escrever" }) as HTMLTextAreaElement;
const botao = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

it("devolve o cursor à caixa no clique em Enviar", () => {
  const enviou = vi.fn();
  render(<Caixa inicial="olá" onEnviar={enviou} />);
  const enviar = botao("Enviar mensagem");
  enviar.focus();
  fireEvent.click(enviar);
  expect(enviou).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(campo());
});

it("volta ao rascunho com o cursor no fim do texto", () => {
  render(<Caixa inicial="rascunho" />);
  expect(campo().selectionStart).toBe(8);
});

it("Ctrl+B põe e tira o negrito, com o texto ainda selecionado", () => {
  render(<Caixa inicial="levar toalhas" />);
  campo().setSelectionRange(6, 13);
  fireEvent.keyDown(campo(), { key: "b", ctrlKey: true });
  expect(campo().value).toBe("levar **toalhas**");
  expect([campo().selectionStart, campo().selectionEnd]).toEqual([8, 15]);
  fireEvent.click(botao("Negrito"));
  expect(campo().value).toBe("levar toalhas");
});

it("o emoji entra no cursor, pelo comando que o Ctrl+Z desfaz", () => {
  const editar = vi.fn(() => false);
  (document as { execCommand?: unknown }).execCommand = editar;
  render(<Caixa inicial="oi  tudo bem" />);
  campo().setSelectionRange(3, 3);
  fireEvent.click(botao("Emoji"));
  fireEvent.click(botao("Festa"));
  expect(editar).toHaveBeenCalledWith("insertText", false, "🎉");
  expect(campo().value).toBe("oi 🎉 tudo bem");
});

it("Esc cancela a resposta, e sem resposta fica para a camada de fora", () => {
  const onCancelarResposta = vi.fn();
  const resposta = { nome: "Nina", trecho: "Isso!" };
  const { rerender } = render(<Caixa resposta={resposta} onCancelarResposta={onCancelarResposta} />);
  expect(fireEvent.keyDown(campo(), { key: "Escape" })).toBe(false);
  expect(onCancelarResposta).toHaveBeenCalledOnce();
  rerender(<Caixa resposta={null} onCancelarResposta={onCancelarResposta} />);
  expect(fireEvent.keyDown(campo(), { key: "Escape" })).toBe(true);
});

it("sem permissão de anexar o clipe some; com um anexo, fica desligado", () => {
  const { rerender } = render(<Caixa />);
  expect(screen.queryByRole("button", { name: "Anexar arquivo" })).toBeNull();
  rerender(<Caixa onAnexar={() => {}} anexo={{ fase: "preparando", ticketId: "t", nome: "a.pdf", tamanho: 10 }} />);
  expect(botao("Anexar arquivo").disabled).toBe(true);
});

it("o Enter que confirma um acento não envia", () => {
  const onEnviar = vi.fn();
  render(<Caixa inicial="voc" onEnviar={onEnviar} />);
  fireEvent.keyDown(campo(), { key: "Enter", isComposing: true });
  expect(onEnviar).not.toHaveBeenCalled();
  fireEvent.keyDown(campo(), { key: "Enter" });
  expect(onEnviar).toHaveBeenCalledOnce();
});
