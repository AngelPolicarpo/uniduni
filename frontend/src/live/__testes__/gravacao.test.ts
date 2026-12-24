/**
 * §17.2 — a gravação local é o que esta máquina ouve, do começo ao fim. As fontes eram as da hora
 * em que se apertou o botão: quem entrava depois, quem caía e voltava e o microfone trocado no meio
 * ficavam fora do arquivo, sem aviso.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { descartarGravacao, gravacaoEmCurso, iniciarGravacao, pararGravacao } from "../gravacao";

const ligadas = new Set<string>();
let fatia: (() => void) | undefined;

const fluxo = (nome: string) => {
  const trilha = { id: nome };
  return { nome, getAudioTracks: () => [trilha] } as unknown as MediaStream;
};
const semSom = { getAudioTracks: () => [] } as unknown as MediaStream;

beforeEach(() => {
  ligadas.clear();
  vi.stubGlobal("AudioContext", class {
    resume = async () => undefined;
    close = async () => undefined;
    createMediaStreamDestination = () => ({ stream: {} });
    createMediaStreamSource = ({ nome }: { nome: string }) => ({
      connect: () => ligadas.add(nome),
      disconnect: () => ligadas.delete(nome),
    });
  });
  vi.stubGlobal("MediaRecorder", class {
    state = "inactive";
    mimeType = "audio/webm";
    ondataavailable: ((ev: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() {
      this.state = "recording";
      fatia = () => this.ondataavailable?.({ data: new Blob(["x"]) });
    }
    stop() {
      this.state = "inactive";
      fatia?.();
      this.onstop?.();
    }
  });
});
afterEach(() => {
  descartarGravacao();
  vi.unstubAllGlobals();
});

it("quem entra depois, quem volta e o microfone trocado entram no arquivo", async () => {
  let fluxos = [fluxo("Bia"), fluxo("eu")];
  expect(iniciarGravacao(() => fluxos)).toBe(true);
  expect([...ligadas]).toEqual(["Bia", "eu"]);

  fluxos = [...fluxos, fluxo("Caio")];
  fatia?.();
  expect([...ligadas]).toEqual(["Bia", "eu", "Caio"]);

  fluxos = [fluxo("Bia de volta"), fluxo("eu, no outro microfone"), fluxos[2]!];
  fatia?.();
  expect([...ligadas].sort()).toEqual(["Bia de volta", "Caio", "eu, no outro microfone"]);

  expect((await pararGravacao())?.size).toBeGreaterThan(0);
  expect(ligadas.size).toBe(0);
});

it("sem som nenhum não começa", () => {
  expect(iniciarGravacao(() => [])).toBe(false);
  expect(iniciarGravacao(() => [semSom])).toBe(false);
  expect(gravacaoEmCurso()).toBe(false);
});
