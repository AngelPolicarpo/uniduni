import { describe, expect, it } from "vitest";
import { opcoesDeCaptura } from "../opcoesDeCaptura";

/** §17.5 — o que se pede ao `getDisplayMedia`, com som e sem ele. */
describe("opcoesDeCaptura", () => {
  it("sem som escolhido, não pede som nenhum", () => {
    expect(opcoesDeCaptura("screen", false)).toEqual({ video: true, audio: false });
    expect(opcoesDeCaptura("window", false)).toEqual({ video: true, audio: false });
  });

  // Sem `restrictOwnAudio`, o som da máquina leva as vozes da chamada de volta a quem fala.
  it("com som, pede o da máquina sem o do próprio Uniduni", () => {
    expect(opcoesDeCaptura("screen", true)).toEqual({
      video: true,
      audio: {
        restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false,
        autoGainControl: false, channelCount: 2, sampleRate: 48_000,
      },
      windowAudio: "exclude",
      systemAudio: "include",
    });
  });

  it("de uma janela, nunca pede o som da máquina", () => {
    expect(opcoesDeCaptura("window", true)).toMatchObject({ windowAudio: "window", systemAudio: "exclude" });
  });
});
