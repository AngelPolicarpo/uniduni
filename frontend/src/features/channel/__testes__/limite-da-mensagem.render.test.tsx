// @vitest-environment jsdom
/**
 * O teto de 4000 code points (§8.6), na caixa e no editor no lugar.
 *
 * Sem ele a tela aceitava tudo: o texto saía do campo e virava uma mensagem que o núcleo recusa em
 * toda tentativa, e a edição longa demais fechava o editor e se perdia. O que se afirma: nada sai,
 * o texto fica onde está, e a tela diz quanto passou.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaixaDeMensagem } from "../CaixaDeMensagem";
import { MessageEditor } from "../MessageEditor";
import { LIMITE_DA_MENSAGEM, restamPertoDoLimite } from "../edicaoDoCampo";

afterEach(cleanup);

function Caixa({ onEnviar }: { onEnviar: () => void }) {
  const campo = useRef<HTMLTextAreaElement>(null);
  const [valor, setValor] = useState("");
  return (
    <CaixaDeMensagem campo={campo} rotulo="Escrever" valor={valor} onMudar={setValor} onEnviar={onEnviar} podeEnviar={valor !== ""} />
  );
}
const campo = (name: string) => screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
const escrever = (name: string, value: string) => fireEvent.change(campo(name), { target: { value } });

describe("restamPertoDoLimite", () => {
  it("conta code points, como o núcleo: um emoji é um, não dois", () => {
    expect(restamPertoDoLimite("😀".repeat(LIMITE_DA_MENSAGEM))).toBe(0);
    expect(restamPertoDoLimite("😀".repeat(2100))).toBeNull();
  });

  it("longe do limite não diz nada", () => {
    expect(restamPertoDoLimite("a".repeat(3799))).toBeNull();
    expect(restamPertoDoLimite("a".repeat(3800))).toBe(200);
  });
});

it("a caixa avisa perto do limite, e acima dele não envia nem corta o texto", () => {
  const onEnviar = vi.fn();
  render(<Caixa onEnviar={onEnviar} />);
  escrever("Escrever", "a".repeat(3999));
  expect(document.body.textContent).toContain("Resta 1 caractere.");
  escrever("Escrever", "a".repeat(4163));
  expect(document.body.textContent).toContain("163 caracteres acima do limite de 4.000. Encurte para enviar.");
  fireEvent.keyDown(campo("Escrever"), { key: "Enter" });
  expect(onEnviar).not.toHaveBeenCalled();
  expect(campo("Escrever").value).toHaveLength(4163);
  expect((screen.getByRole("button", { name: "Enviar mensagem" }) as HTMLButtonElement).disabled).toBe(true);
  escrever("Escrever", "a".repeat(4000));
  fireEvent.keyDown(campo("Escrever"), { key: "Enter" });
  expect(onEnviar).toHaveBeenCalledOnce();
});

it("o editor acima do limite continua aberto com o texto", () => {
  const onSave = vi.fn();
  render(<MessageEditor message={{ content: "oi" }} onCancel={() => {}} onSave={onSave} />);
  escrever("Editar mensagem", "a".repeat(4001));
  fireEvent.keyDown(campo("Editar mensagem"), { key: "Enter" });
  expect(onSave).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("1 caractere acima do limite de 4.000. Encurte para salvar.");
});
