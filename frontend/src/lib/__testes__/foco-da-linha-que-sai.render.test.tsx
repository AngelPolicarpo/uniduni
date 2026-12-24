// @vitest-environment jsdom
/** O foco de uma lista cujas linhas saem, com a caixa que a linha abriu no meio do caminho. */
import { cleanup, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it } from "vitest";

import "../../testes/dialogoJsdom";
import { useFocoDaLinhaQueSai } from "../focoDaLinhaQueSai";

afterEach(cleanup);

interface Props {
  ids: string[];
  cartao?: { de: string; acoes: string[]; ocupado?: boolean };
}
function Lista({ ids, cartao }: Props) {
  const ref = useRef<HTMLUListElement>(null);
  const foco = useFocoDaLinhaQueSai(ref, "[data-linha-da-lista]");
  return (
    <ul ref={ref} {...foco}>
      {ids.map((id) => (
        <li key={id}>
          <button type="button" data-linha-da-lista={id}>{id}</button>
          {cartao?.de === id && (
            <dialog open aria-label="Cartão">
              {cartao.acoes.map((a) => <button key={a} type="button" disabled={cartao.ocupado}>{a}</button>)}
            </dialog>
          )}
        </li>
      ))}
    </ul>
  );
}
const botao = (nome: string) => screen.getByRole("button", { name: nome });
const comFoco = () => document.activeElement?.textContent;

it("a linha que sai deixa o foco com a que tomou o lugar", () => {
  const { rerender } = render(<Lista ids={["ana", "bia", "caio"]} />);
  botao("bia").focus();
  rerender(<Lista ids={["ana", "caio"]} />);
  expect(comFoco()).toBe("caio");
});

it("o botão que some do cartão aberto não leva o foco para a linha atrás dele", () => {
  const { rerender } = render(<Lista ids={["ana", "bia"]} cartao={{ de: "bia", acoes: ["Remover timeout", "Mensagem"] }} />);
  botao("bia").focus();
  botao("Remover timeout").focus();
  rerender(<Lista ids={["ana", "bia"]} cartao={{ de: "bia", acoes: ["Mensagem"] }} />);
  expect(document.activeElement).toBe(document.body);
  // Fechado o cartão, a linha recebe o foco que ele deixou.
  screen.getByRole<HTMLDialogElement>("dialog").close();
  expect(comFoco()).toBe("bia");
});

it("confirmar desabilita o botão, e o foco ainda sabe de que linha veio", () => {
  const { rerender } = render(<Lista ids={["ana", "bia", "caio"]} />);
  botao("bia").focus();
  const cartao = { de: "bia", acoes: ["Banir"] };
  rerender(<Lista ids={["ana", "bia", "caio"]} cartao={cartao} />);
  botao("Banir").focus();
  rerender(<Lista ids={["ana", "bia", "caio"]} cartao={{ ...cartao, ocupado: true }} />);
  // O navegador solta o foco do botão desabilitado; o jsdom só o faz se alguém pedir.
  botao("Banir").blur();
  rerender(<Lista ids={["ana", "caio"]} />);
  expect(comFoco()).toBe("caio");
});
