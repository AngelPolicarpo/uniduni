/**
 * As telas compartilhadas de uma chamada, no estado que a tela lê (§17.5): o que cada um manda na sua e o que faz com a dos
 * outros, e o que se diz enquanto a imagem não vem.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useVoiceStore, type PerfilDeCaptura, type PortaDeTelaStore } from "../voiceStore";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CAIO = "cc".repeat(32);
const CANAL = { id: "ch-voz", communityId: "c1", name: "sala", type: "voice", categoryId: "cat" };
const PRAZO = 10_000;

const voz = () => useVoiceStore.getState();
const tela = (sessionId: string) => voz().shares.find((s) => s.sessionId === sessionId);
const anuncia = (sessionId: string, presenterKey: string) => voz().telaComecou({ sessionId, presenterKey, channelId: CANAL.id });
function comeca(sessionId: string, presenterKey: string) {
  anuncia(sessionId, presenterKey);
  voz().alternarVideoRecebido(sessionId);
  voz().setExpanded(false);
  porta.assistir.mockClear();
}

let porta: { [K in keyof PortaDeTelaStore]: ReturnType<typeof vi.fn<PortaDeTelaStore[K]>> };
beforeEach(() => {
  vi.useFakeTimers();
  voz().configurarVoz(null);
  voz().join(CANAL as never, EU);
  porta = {
    apresentar: vi.fn(async () => ({ sessionId: "minha", sourceLabel: "Tela 1", comAudio: false })),
    parar: vi.fn(async () => undefined),
    assistir: vi.fn(async (_s: string): Promise<{ erro: string | null }> => ({ erro: null })),
    deixarDeAssistir: vi.fn(async () => undefined),
    definirQualidade: vi.fn(async () => true),
    definirCaptura: vi.fn(async (a: PerfilDeCaptura) => a),
    perfilDeCaptura: vi.fn(() => ({ height: 1080, frameRate: 60 })),
    viaAjuda: vi.fn(() => false),
  };
  voz().configurarTela(porta);
});
afterEach(() => {
  voz().leave();
  voz().configurarTela(null);
  vi.useRealTimers();
});

/** A minha no ar. */
async function apresento(): Promise<void> {
  voz().startShare({ kind: "window", sourceId: "janela-7", quality: "balanced", audio: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(tela("minha")?.phase).toBe("live");
}
/** A da Bia no ar, e a imagem dela chegando aqui. */
function assisto(): void {
  comeca("dela", BIA);
  voz().telaChegou("dela");
}

describe("a minha", () => {
  it("a banda só muda no rótulo quando valeu", async () => {
    await apresento();
    porta.definirQualidade.mockResolvedValueOnce(false);
    voz().setQuality("low");
    await vi.advanceTimersByTimeAsync(0);
    expect(tela("minha")?.quality).toBe("balanced");
    voz().setQuality("high");
    await vi.advanceTimersByTimeAsync(0);
    expect(porta.definirQualidade).toHaveBeenLastCalledWith("minha", "high");
    expect(tela("minha")?.quality).toBe("high");
  });

  it("da captura, vale o que a fonte ficou entregando, e não o que se pediu", async () => {
    await apresento();
    porta.definirCaptura.mockResolvedValueOnce({ height: 486, frameRate: 60 });
    voz().definirCaptura({ height: 480 });
    await vi.advanceTimersByTimeAsync(0);
    expect(porta.definirCaptura).toHaveBeenCalledWith({ height: 480, frameRate: 60 });
    expect(voz().capturaDaTela).toEqual({ height: 486, frameRate: 60 });
  });

  it("não há o que ocultar: quem apresenta não se assiste", async () => {
    await apresento();
    voz().alternarVideoRecebido("minha");
    expect(tela("minha")?.oculto).toBe(false);
    expect(porta.deixarDeAssistir).not.toHaveBeenCalled();
  });

  it('"Tentar de novo" repete a mesma fonte, e não outra do mesmo tipo', async () => {
    await apresento();
    voz().telaFalhou("Não foi possível iniciar a transmissão de tela.");
    expect(tela("minha")).toMatchObject({ phase: "failed", motivoDaFalha: "Não foi possível iniciar a transmissão de tela." });
    voz().retryShare("minha");
    await vi.advanceTimersByTimeAsync(0);
    expect(porta.apresentar).toHaveBeenCalledTimes(2);
    expect(porta.apresentar).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "window", sourceId: "janela-7", quality: "balanced", audio: true }),
    );
    expect(porta.assistir).not.toHaveBeenCalled();
    expect(tela("minha")?.phase).toBe("live");
  });

  it("a que acaba sem eu pedir para a captura também: o aviso do sistema não fica aceso", async () => {
    await apresento();
    porta.parar.mockClear();
    voz().telaParou("minha");
    expect(porta.parar).toHaveBeenCalledOnce();
    expect(voz()).toMatchObject({ shares: [], shareSessionId: null });
  });
});

describe("a dos outros", () => {
  it("quem assiste não mexe na banda nem na captura de quem apresenta", () => {
    assisto();
    voz().setQuality("high");
    voz().definirCaptura({ height: 480 });
    expect(porta.definirQualidade).not.toHaveBeenCalled();
    expect(porta.definirCaptura).not.toHaveBeenCalled();
    expect(tela("dela")?.quality).toBe("balanced");
  });

  it("ocultar deixa de recebê-la, e mostrar pede a imagem de novo", async () => {
    assisto();
    voz().alternarVideoRecebido("dela");
    expect(porta.deixarDeAssistir).toHaveBeenCalledExactlyOnceWith("dela");
    expect(tela("dela")).toMatchObject({ oculto: true, phase: "live" });
    // Oculta, não há imagem a esperar.
    await vi.advanceTimersByTimeAsync(PRAZO * 3);
    expect(tela("dela")).toMatchObject({ oculto: true, phase: "live" });
    voz().alternarVideoRecebido("dela");
    expect(porta.assistir).toHaveBeenCalledExactlyOnceWith("dela");
    expect(tela("dela")).toMatchObject({ oculto: false, phase: "starting" });
    expect(porta.parar).not.toHaveBeenCalled();
  });

  it("ocultar e parar são de cada uma, com várias no canal", () => {
    assisto();
    comeca("do-caio", CAIO);
    voz().alternarVideoRecebido("dela");
    expect(voz().shares.map((s) => s.oculto)).toEqual([true, false]);
    voz().telaParou("dela");
    expect(voz().shares.map((s) => s.sessionId)).toEqual(["do-caio"]);
    // O consentimento vale só para uma transmissão.
    anuncia("dela-2", BIA);
    expect(tela("dela-2")?.oculto).toBe(true);
  });

  it("anunciar, repetir e até receber imagem atrasada não inscreve o ouvinte", async () => {
    voz().setExpanded(false);
    anuncia("dela", BIA);
    anuncia("dela", BIA);
    voz().telaChegou("dela");
    await vi.advanceTimersByTimeAsync(PRAZO * 3);
    expect(voz().expanded).toBe(false);
    expect(tela("dela")).toMatchObject({ phase: "available", oculto: true });
    expect(porta.assistir).not.toHaveBeenCalled();
    voz().alternarVideoRecebido("dela");
    expect(porta.assistir).toHaveBeenCalledExactlyOnceWith("dela");
    expect(voz().expanded).toBe(true);
  });

  it("a recusa de entrar aparece na tela daquela pessoa, e tentar de novo pede a dela", async () => {
    comeca("dela", BIA);
    voz().telaFalhou("Não foi possível entrar na transmissão.", "dela");
    expect(tela("dela")).toMatchObject({ phase: "failed", motivoDaFalha: "Não foi possível entrar na transmissão." });
    porta.assistir.mockResolvedValueOnce({ erro: "Não foi possível entrar na transmissão." });
    voz().retryShare("dela");
    expect(porta.assistir).toHaveBeenCalledExactlyOnceWith("dela");
    expect(tela("dela")).toMatchObject({ phase: "starting", motivoDaFalha: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(tela("dela")?.phase).toBe("failed");
    expect(porta.apresentar).not.toHaveBeenCalled();
  });
});

describe("enquanto a imagem não vem", () => {
  it("na primeira vez é espera, e não falha: quem compartilha pode estar escolhendo", async () => {
    comeca("dela", BIA);
    await vi.advanceTimersByTimeAsync(PRAZO - 1);
    expect(tela("dela")?.espera).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(tela("dela")).toMatchObject({ phase: "starting", motivoDaFalha: null });
    expect(tela("dela")?.espera).toMatch(/pode estar escolhendo/);
    voz().telaChegou("dela");
    expect(tela("dela")).toMatchObject({ phase: "live", espera: null });
  });

  it("tentar de novo durante a espera recomeça o prazo", async () => {
    comeca("dela", BIA);
    await vi.advanceTimersByTimeAsync(PRAZO);
    voz().retryShare("dela");
    expect(porta.assistir).toHaveBeenCalledExactlyOnceWith("dela");
    await vi.advanceTimersByTimeAsync(PRAZO - 1);
    expect(tela("dela")).toMatchObject({ phase: "starting", espera: null });
    await vi.advanceTimersByTimeAsync(1);
    expect(tela("dela")?.espera).toMatch(/pode estar escolhendo/);
  });

  it("pela ajuda de outra pessoa ela não vem, e a grade se abre para dizer isso", async () => {
    porta.viaAjuda.mockReturnValue(true);
    comeca("dela", BIA);
    voz().setExpanded(false);
    await vi.advanceTimersByTimeAsync(PRAZO);
    expect(porta.viaAjuda).toHaveBeenCalledWith(BIA);
    expect(tela("dela")?.espera).toMatch(/passa pelo computador de outra pessoa/);
    expect(voz().expanded).toBe(true);
  });

  it.each([
    [false, "A transmissão demorou muito para responder."],
    [true, "Esta tela não chega até você: a ligação de vocês passa pelo computador de outra pessoa, e por ali só vão a voz e a câmera."],
  ])("quem já a viu e a pediu de volta sabe que ela existe: o silêncio é falha (pela ajuda: %s)", async (ajuda, motivo) => {
    porta.viaAjuda.mockReturnValue(ajuda);
    assisto();
    voz().alternarVideoRecebido("dela");
    voz().alternarVideoRecebido("dela");
    await vi.advanceTimersByTimeAsync(PRAZO);
    expect(tela("dela")).toMatchObject({ phase: "failed", motivoDaFalha: motivo });
  });

  it("a grade abre com a primeira imagem, e não com o anúncio; quem a recolheu depois escolheu", () => {
    voz().setExpanded(false);
    comeca("desistiu", BIA);
    voz().telaParou("desistiu");
    comeca("dela", BIA);
    expect(voz().expanded).toBe(false);
    voz().telaChegou("dela");
    expect(voz().expanded).toBe(true);
    voz().setExpanded(false);
    voz().telaChegou("dela");
    expect(voz().expanded).toBe(false);
  });

  it("sair da chamada leva o prazo junto", async () => {
    comeca("dela", BIA);
    voz().leave();
    await vi.advanceTimersByTimeAsync(PRAZO);
    expect(voz()).toMatchObject({ channelId: null, expanded: false, shares: [] });
  });
});
