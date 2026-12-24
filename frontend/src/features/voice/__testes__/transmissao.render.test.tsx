// @vitest-environment jsdom
/**
 * Os ajustes da transmissão (§17.5) para quem usa o teclado e o leitor de tela: a escolha em vigor
 * era só um círculo pintado, e entrar em Resolução largava o foco no corpo da página.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useVoiceStore } from "../../../store/voiceStore";
import { TransmissionSettings } from "../TransmissionSettings";

const inicial = useVoiceStore.getState();
const linha = (name: RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  useVoiceStore.setState({
    localId: "eu",
    shares: [{
      sessionId: "s", presenterId: "eu", channelId: "c", viewerCount: 1, quality: "high", phase: "live",
      sourceLabel: "", comAudio: false, motivoDaFalha: null, saude: [], oculto: false,
    }],
    capturaDaTela: { height: 1080, frameRate: 15 },
    definirCaptura: vi.fn(),
  } as never);
});
afterEach(() => {
  cleanup();
  useVoiceStore.setState(inicial, true);
});

it("a escolha em vigor é anunciada, no modo e dentro de cada ajuste", () => {
  render(<TransmissionSettings />);
  const marcadas = () => screen.getAllByRole("button", { pressed: true }).map((b) => b.textContent);
  expect(marcadas()).toEqual([expect.stringContaining("Leitura")]);
  fireEvent.click(linha(/^Resolução/));
  expect(marcadas()).toEqual(["1080p"]);
});

it("entrar num ajuste e voltar não larga o foco", () => {
  render(<TransmissionSettings />);
  for (const [nome, abrir] of [["Resolução", /^Resolução/], ["Taxa de quadros", /^Taxa/], ["Qualidade", /^Qualidade/]] as const) {
    fireEvent.click(linha(abrir));
    const voltar = linha(new RegExp(`^Voltar de ${nome}`));
    expect(document.activeElement).toBe(voltar);
    fireEvent.click(voltar);
    expect(document.activeElement).toBe(linha(abrir));
  }
});
