// @vitest-environment jsdom
/**
 * A rolagem comum do canal, da thread e da conversa direta (§9 2.1, U-33): abre no fim e segue o
 * fim; lendo mais acima, nada do que chega tira a leitura do lugar; e há como voltar.
 *
 * O jsdom não tem layout: cada linha declara a altura em `data-altura`, e a posição sai da soma.
 */

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { VoltarAoFim } from "../VoltarAoFim";
import { useRolagemDaConversa } from "../useRolagemDaConversa";

const JANELA = 400;
const altura = (el: Element) => Number((el as HTMLElement).dataset["altura"] ?? 0);
const linhas = (lista: Element) => Array.from(lista.querySelectorAll("[data-altura]"));
const total = (lista: Element) => linhas(lista).reduce((soma, l) => soma + altura(l), 0);
const lista = () => screen.getByTestId("lista");
/** Onde a mensagem está dentro da área visível: é o que não pode mudar para quem lê. */
const lugar = (id: string) =>
  document.querySelector(`[data-mensagem="${id}"]`)!.getBoundingClientRect().top;

let aoCrescer: () => void = () => {};

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(JANELA);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return total(this);
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.dataset["altura"] === undefined) return new DOMRect(0, 0, 500, JANELA);
    const todas = linhas(lista());
    const antes = todas.slice(0, todas.indexOf(this)).reduce((soma, l) => soma + altura(l), 0);
    return new DOMRect(0, antes - lista().scrollTop, 500, altura(this));
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(avisar: () => void) {
        aoCrescer = avisar;
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface Linha {
  id: string;
  altura?: number;
}

function Conversa(props: { conversa?: string; linhas: Linha[]; enviada?: string }) {
  const rolagem = useRolagemDaConversa({
    conversa: props.conversa ?? "c1",
    enviada: props.enviada,
  });
  return (
    <section>
      <div data-testid="lista" ref={rolagem.lista} onScroll={rolagem.aoRolar}>
        <div ref={rolagem.conteudo}>
          {props.linhas.map((l) => (
            <article key={l.id} data-mensagem={l.id} data-altura={l.altura ?? 100} />
          ))}
        </div>
      </div>
      <VoltarAoFim
        lista={rolagem.lista}
        mensagens={props.linhas}
        ultimaDeOutros={props.linhas.findLast((l) => !l.id.startsWith("minha"))?.id}
        irAoFim={rolagem.irAoFim}
      />
      <textarea />
    </section>
  );
}

const de = (inicio: number, fim: number): Linha[] =>
  Array.from({ length: fim - inicio + 1 }, (_, i) => ({ id: `m${inicio + i}` }));

function rolarPara(topo: number) {
  lista().scrollTop = topo;
  fireEvent.scroll(lista());
}
const distancia = () => total(lista()) - lista().scrollTop;

describe("a rolagem da conversa", () => {
  it("abre no fim, e o anexo que chega depois não o empurra para fora", () => {
    render(<Conversa linhas={de(1, 20)} />);
    expect(distancia()).toBe(0);

    // O cartão do anexo se desenha sem que a lista de mensagens mude.
    document.querySelector<HTMLElement>('[data-mensagem="m20"]')!.dataset["altura"] = "170";
    expect(distancia()).toBe(70);
    act(() => aoCrescer());
    expect(distancia()).toBe(0);
  });

  // O passo que o navegador dava sozinho parecia rolagem de quem lê: com reações e anexo chegando
  // juntos, a 1440×900 o canal parava 102px antes do fim.
  it("um scroll atrasado no mesmo ponto não desliga o acompanhamento antes do ResizeObserver", () => {
    render(<Conversa linhas={de(1, 20)} />);
    document.querySelector<HTMLElement>('[data-mensagem="m20"]')!.dataset["altura"] = "720";
    fireEvent.scroll(lista());
    act(() => aoCrescer());
    expect(distancia()).toBe(0);
  });

  it("só a conversa posiciona a lista: a ancoragem do navegador fica desligada", () => {
    render(<Conversa linhas={[{ id: "a" }]} />);
    expect(lista().style.overflowAnchor).toBe("none");
  });

  it("o histórico que entra por cima não move o que se lia, nem com a rolagem no topo", () => {
    const { rerender } = render(<Conversa linhas={de(51, 80)} />);
    for (const topo of [0, 730]) {
      rolarPara(topo);
      const antes = lugar("m60");
      rerender(<Conversa linhas={de(topo === 0 ? 21 : 1, 80)} />);
      expect(lugar("m60")).toBe(antes);
      fireEvent.scroll(lista());
    }
  });

  it("o que se estica acima da leitura também não a move", () => {
    render(<Conversa linhas={de(1, 30)} />);
    rolarPara(1050);
    const antes = lugar("m12");
    document.querySelector<HTMLElement>('[data-mensagem="m3"]')!.dataset["altura"] = "260";
    act(() => aoCrescer());
    expect(lugar("m12")).toBe(antes);
  });

  it("mensagem nova com a leitura acima: nada anda, e “Novas mensagens” leva ao fim", () => {
    const { rerender } = render(<Conversa linhas={de(1, 20)} />);
    expect(screen.queryByRole("button")).toBeNull();
    rolarPara(1400);
    // Perto do fim e sem novidade não há o que oferecer.
    expect(screen.queryByRole("button")).toBeNull();

    rerender(<Conversa linhas={de(1, 21)} />);
    expect(lista().scrollTop).toBe(1400);
    fireEvent.click(screen.getByRole("button", { name: "Novas mensagens" }));
    expect(distancia()).toBe(0);
    expect(document.activeElement).toBe(document.querySelector("textarea"));

    fireEvent.scroll(lista());
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("longe do fim sem novidade há só a seta, e a minha própria mensagem não conta como nova", () => {
    const { rerender } = render(<Conversa linhas={de(1, 20)} />);
    rolarPara(300);
    rerender(<Conversa linhas={[...de(1, 20), { id: "minha1" }]} />);
    expect(screen.queryByText("Novas mensagens")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ir para o fim da conversa" }));
    expect(distancia()).toBe(0);
  });

  it("enviar lendo mais acima leva até a mensagem; a que se assenta depois não puxa de novo", () => {
    const { rerender } = render(<Conversa linhas={de(1, 20)} />);
    rolarPara(300);
    rerender(<Conversa linhas={[...de(1, 20), { id: "minha1" }]} enviada="minha1" />);
    expect(distancia()).toBe(0);

    rolarPara(300);
    rerender(<Conversa linhas={de(1, 21)} />);
    expect(lista().scrollTop).toBe(300);
  });

  it("rolagem que ainda não virou evento é de quem lê: o redesenho não a desfaz", () => {
    const { rerender } = render(<Conversa linhas={de(1, 20)} />);
    rolarPara(1000);
    lista().scrollTop = 500;
    rerender(<Conversa linhas={de(1, 21)} />);
    expect(lista().scrollTop).toBe(500);
  });

  it("a que entra no meio, antes do que se lia, não move a leitura nem é “Novas mensagens”", () => {
    const { rerender } = render(<Conversa linhas={de(1, 30)} />);
    rolarPara(1550);
    const antes = lugar("m18");
    rerender(<Conversa linhas={[...de(1, 10), { id: "retroativa" }, ...de(11, 30)]} />);
    expect(lugar("m18")).toBe(antes);
    expect(screen.queryByText("Novas mensagens")).toBeNull();
  });

  it("nem quando a última é minha: a que entra antes dela não é envio novo", () => {
    const { rerender } = render(<Conversa linhas={[...de(1, 30), { id: "minha1" }]} enviada="minha1" />);
    rolarPara(1550);
    const antes = lugar("m18");
    rerender(<Conversa linhas={[...de(1, 10), { id: "retroativa" }, ...de(11, 30), { id: "minha1" }]} enviada="minha1" />);
    expect(lugar("m18")).toBe(antes);
  });

  it("quem está no fim continua no fim quando algo entra no meio", () => {
    const { rerender } = render(<Conversa linhas={de(1, 30)} />);
    rerender(<Conversa linhas={[...de(1, 10), { id: "retroativa" }, ...de(11, 30)]} />);
    expect(distancia()).toBe(0);
  });

  it("o histórico que entra por cima, ou a última que alguém apaga, não são “Novas mensagens”", () => {
    const minhas = Array.from({ length: 20 }, (_, i) => ({ id: `minha${i}` }));
    const { rerender, unmount } = render(<Conversa linhas={minhas} />);
    rolarPara(100);
    rerender(<Conversa linhas={[...de(1, 5), ...minhas]} />);
    expect(screen.queryByText("Novas mensagens")).toBeNull();
    rerender(<Conversa linhas={[...de(1, 5), ...minhas, { id: "m6" }]} />);
    expect(screen.getByText("Novas mensagens")).toBeTruthy();
    unmount();

    const outra = render(<Conversa linhas={de(1, 20)} />);
    rolarPara(300);
    outra.rerender(<Conversa linhas={de(1, 19)} />);
    expect(screen.queryByText("Novas mensagens")).toBeNull();
  });

  it("trocar de conversa abre a outra no fim", () => {
    const { rerender } = render(<Conversa linhas={de(1, 20)} />);
    rolarPara(300);
    rerender(<Conversa conversa="c2" linhas={de(101, 140)} />);
    expect(distancia()).toBe(0);
  });
});
