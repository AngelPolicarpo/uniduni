// @vitest-environment jsdom
/**
 * `dm.typing` vale 5 s do outro lado e tem teto de 1 aviso a cada 2 s (`backend-v2.md` §31.8). O
 * campo avisava só ao sair do vazio: numa frase mais longa o "digitando…" apagava para o par no
 * meio da escrita, com a pessoa ainda digitando.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../../live/dm", async (original) => ({
  ...(await original<typeof import("../../../live/dm")>()),
  avisarDigitacao: vi.fn(async () => undefined),
}));

import { avisarDigitacao } from "../../../live/dm";
import { DmComposer } from "../DmComposer";

const CONVERSA = "cc".repeat(32);
const digitar = (value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: "Mensagem para Bia" }), { target: { value } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(avisarDigitacao).mockReset().mockResolvedValue(undefined);
  render(<DmComposer conversationId={CONVERSA} nomeDoPar="Bia" desabilitado={false} />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("quem continua digitando segue aparecendo para o par, dentro do teto do núcleo", () => {
  const avisos: number[] = [];
  vi.mocked(avisarDigitacao).mockImplementation(async (_conversa, on) => {
    if (on) avisos.push(Date.now());
  });
  for (let letras = 1; letras <= 60; letras++) {
    digitar("a".repeat(letras));
    vi.advanceTimersByTime(200);
  }
  const intervalos = avisos.slice(1).map((t, i) => t - avisos[i]!);
  expect(intervalos.length).toBeGreaterThanOrEqual(3);
  expect(Math.max(...intervalos)).toBeLessThan(5_000);
  expect(Math.min(...intervalos)).toBeGreaterThanOrEqual(2_000);
});

it("apagar tudo avisa que parou, uma vez, e recomeçar avisa na hora", () => {
  digitar("oi");
  digitar("");
  digitar("o");
  expect(vi.mocked(avisarDigitacao).mock.calls.map(([, on]) => on)).toEqual([true, false, true]);
});
