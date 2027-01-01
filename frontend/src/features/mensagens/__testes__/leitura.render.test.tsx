// @vitest-environment jsdom
/** Ler: quando a conversa conta como lida, e onde o divisor "Novas mensagens" fica (§9 2.1, U-33). */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useLeitura } from "../useLeitura";
import { useUiStore } from "../../../store/uiStore";

const ABERTA = Date.UTC(2026, 11, 7, 12);
interface Linha {
  id: string;
  seq: number;
  em: number;
}
const antes = (seq: number): Linha => ({ id: `m${seq}`, seq, em: ABERTA - 60_000 + seq });
const agora = (seq: number): Linha => ({ id: `m${seq}`, seq, em: ABERTA + seq * 1000 });

const noFim = { current: true };
const marcar = vi.fn();
let naFrente = true;
let divisor: string | undefined;

function Tela({ conversa = "c1", linhas, parouEm }: { conversa?: string; linhas: Linha[]; parouEm?: number }) {
  const { primeiraNova } = useLeitura({
    conversa,
    pronta: linhas.length > 0,
    naoLidas: parouEm === undefined ? 0 : 1,
    mensagens: linhas.length,
    noFim,
    marcar,
    parouEm,
    acha: (seq) => linhas.find((l) => l.seq === seq) ?? (seq > (linhas.at(-1)?.seq ?? Infinity) ? "a-caminho" : undefined),
  });
  divisor = primeiraNova;
  return null;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: ABERTA });
  vi.spyOn(document, "hasFocus").mockImplementation(() => naFrente);
  naFrente = true;
  noFim.current = true;
  marcar.mockClear();
});
afterEach(() => {
  cleanup();
  useUiStore.setState(useUiStore.getInitialState(), true);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("abre com o divisor na primeira não lida, e ler não o tira de lá", () => {
  const { rerender } = render(<Tela linhas={[antes(1), antes(2), antes(3)]} parouEm={2} />);
  expect(divisor).toBe("m2");
  expect(marcar).toHaveBeenCalledTimes(1);
  rerender(<Tela linhas={[antes(1), antes(2), antes(3)]} />);
  expect(divisor).toBe("m2");
});

it("em janela estreita, a lista de conversas não lê o histórico escondido", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  useUiStore.getState().abrirDm();
  render(<Tela linhas={[antes(1), antes(2)]} parouEm={2} />);
  expect(marcar).not.toHaveBeenCalled();
  act(() => useUiStore.getState().setMobilePane("content"));
  expect(marcar).toHaveBeenCalledTimes(1);
  expect(divisor).toBe("m2");
});

it("a contagem que chega depois de abrir vale", () => {
  const { rerender } = render(<Tela linhas={[antes(1), antes(2)]} />);
  rerender(<Tela linhas={[antes(1), antes(2)]} parouEm={2} />);
  expect(divisor).toBe("m2");
});

it("o que é escrito enquanto se lê no fim é lido na hora, sem divisor", () => {
  const { rerender } = render(<Tela linhas={[antes(1)]} />);
  rerender(<Tela linhas={[antes(1), agora(2)]} parouEm={2} />);
  expect(marcar).toHaveBeenCalledTimes(1);
  expect(divisor).toBeUndefined();
  rerender(<Tela linhas={[antes(1), agora(2)]} />);
  // A contagem que passou na frente da mensagem também.
  rerender(<Tela linhas={[antes(1), agora(2)]} parouEm={3} />);
  expect(divisor).toBeUndefined();
});

it("com a janela atrás de outra nada é lido, e o divisor marca onde se parou", () => {
  const { rerender } = render(<Tela linhas={[antes(1)]} />);
  naFrente = false;
  rerender(<Tela linhas={[antes(1), agora(2)]} parouEm={2} />);
  rerender(<Tela linhas={[antes(1), agora(2), agora(3)]} parouEm={2} />);
  expect(marcar).not.toHaveBeenCalled();
  expect(divisor).toBe("m2");
  naFrente = true;
  act(() => void window.dispatchEvent(new Event("focus")));
  expect(marcar).toHaveBeenCalledTimes(1);
  expect(divisor).toBe("m2");
});

it("depois de lido, o divisor dá lugar ao da próxima ausência", () => {
  const { rerender } = render(<Tela linhas={[antes(1), antes(2)]} parouEm={2} />);
  rerender(<Tela linhas={[antes(1), antes(2)]} />);
  naFrente = false;
  rerender(<Tela linhas={[antes(1), antes(2), agora(3)]} parouEm={3} />);
  expect(divisor).toBe("m3");
});

it("quem lê mais acima não leu o que chega no fim", () => {
  const { rerender } = render(<Tela linhas={[antes(1)]} />);
  noFim.current = false;
  rerender(<Tela linhas={[antes(1), agora(2)]} parouEm={2} />);
  expect(marcar).not.toHaveBeenCalled();
  expect(divisor).toBe("m2");
});

it("a posição fora da tela espera a mensagem aparecer, e depois é ela que vale", () => {
  const { rerender } = render(<Tela linhas={[antes(5), antes(6)]} parouEm={2} />);
  expect(divisor).toBeUndefined();
  rerender(<Tela linhas={[antes(1), antes(2), antes(5), antes(6)]} />);
  expect(divisor).toBe("m2");
  // Entrou uma antes: a mesma mensagem agora é a 3.
  rerender(<Tela linhas={[antes(1), { ...antes(2), id: "outra" }, { ...antes(3), id: "m2" }]} />);
  expect(divisor).toBe("m2");
});

it("trocar de conversa recomeça", () => {
  const { rerender } = render(<Tela linhas={[antes(1), antes(2)]} parouEm={2} />);
  rerender(<Tela conversa="c2" linhas={[antes(7)]} />);
  expect(divisor).toBeUndefined();
});
