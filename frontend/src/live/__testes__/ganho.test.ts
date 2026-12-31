import { afterEach, describe, expect, it, vi } from "vitest";
import { Fluxo, Trilha } from "../../testes/ligacaoDeMentira";
import { amplificarTela, encerrarEnvio, prepararEnvio, somEnviado } from "../ganho";

function bancada() {
  const imagem = new Trilha("video");
  const som = new Trilha("audio");
  const local = new Trilha("audio");
  const captura = new Fluxo([imagem, som]) as unknown as MediaStream;
  const fechar = vi.fn(async () => {});
  const nos: { gain: { value: number } }[] = [];
  const picos = { curve: new Float32Array(), connect: vi.fn() };
  vi.stubGlobal("MediaStream", Fluxo);
  vi.stubGlobal("AudioContext", class {
    createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
    createGain = () => {
      const no = { gain: { value: 1 }, connect: vi.fn() };
      nos.push(no);
      return no;
    };
    createWaveShaper = () => picos;
    createMediaStreamDestination = () => ({ stream: new Fluxo([local]) });
    close = fechar;
  });
  return { captura, imagem, som, local, fechar, nos, picos };
}

afterEach(() => vi.unstubAllGlobals());

describe("controle do som compartilhado", () => {
  it("uma trilha para todos os espectadores, com limites e liberação ao parar", () => {
    const { captura, imagem, som, local, fechar, nos } = bancada();
    const destino = prepararEnvio(captura);
    const controle = somEnviado(captura)!;
    expect(destino.getVideoTracks()[0]).toBe(imagem);
    expect(destino.getAudioTracks()[0]).toBe(local);
    expect(destino.getAudioTracks()[0]!.contentHint).toBe("music");
    for (const [pedido, esperado] of [[0, 0], [200, 2], [600, 3], [NaN, 1]] as const) {
      controle.ajustar(pedido);
      expect(nos[0]!.gain.value).toBe(esperado);
      expect(controle.stream).toBe(destino);
    }
    encerrarEnvio(captura);
    expect(somEnviado(captura)).toBeUndefined();
    expect([imagem, som, local].map((t) => t.readyState)).toEqual(["ended", "ended", "ended"]);
    expect(fechar).toHaveBeenCalledOnce();
  });

  it("ao fechar o reforço local libera só a cópia, sem parar a tela recebida", () => {
    const { captura, imagem, som, local, fechar, nos, picos } = bancada();
    const reforco = amplificarTela(captura, 200)!;
    const nivel = (x: number) => picos.curve[Math.round((1 + x * nos[1]!.gain.value) * (picos.curve.length - 1) / 2)]!;
    expect(nivel(0.5)).toBeCloseTo(0.5);
    expect(nivel(3)).toBeLessThanOrEqual(1);
    expect(nivel(-3)).toBeCloseTo(-nivel(3));
    expect(nivel(0)).toBe(0);
    reforco.fechar();
    expect([imagem, som, local].map((t) => t.readyState)).toEqual(["live", "live", "ended"]);
    expect(fechar).toHaveBeenCalledOnce();
  });

  it("uma tela sem som continua sem som", () => {
    const { imagem, nos } = bancada();
    const tela = new Fluxo([imagem]) as unknown as MediaStream;
    expect(prepararEnvio(tela)).toBe(tela);
    expect(somEnviado(tela)).toBeUndefined();
    expect(nos).toHaveLength(0);
  });
});
