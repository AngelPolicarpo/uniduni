/**
 * A câmera numa chamada (§17.2): o dispositivo que abre e fecha, e o botão que só acende depois de haver imagem. O caminho
 * dela até os outros é da ligação (`par.test.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CameraDaChamada, motivoDoErroDeCamera } from "../camera";
import { useVoiceStore, type PortaDeMalha } from "../../store/voiceStore";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);

const trilha = (kind: "video" | "audio" = "video", label = "Integrated Webcam") =>
  ({ kind, label, stop: vi.fn(), onended: null }) as unknown as MediaStreamTrack;
const imagem = (...trilhas: MediaStreamTrack[]) =>
  ({
    getTracks: () => trilhas,
    getVideoTracks: () => trilhas.filter((t) => t.kind === "video"),
  }) as unknown as MediaStream;

function montar() {
  const malha = {
    definirVideoLocal: vi.fn(async (_t: MediaStreamTrack) => undefined),
    removerVideoLocal: vi.fn(async () => undefined),
  };
  const capturar = vi.fn<() => Promise<MediaStream>>();
  const aoEncerrarNaFonte = vi.fn();
  return { malha, capturar, aoEncerrarNaFonte, camera: new CameraDaChamada(malha, { capturar }, { aoEncerrarNaFonte }) };
}

describe("o dispositivo", () => {
  it("ligar entrega a imagem à chamada, com o nome que o sistema dá à câmera", async () => {
    const { camera, malha, capturar } = montar();
    const cam = trilha();
    capturar.mockResolvedValue(imagem(cam));
    expect(await camera.ligar()).toEqual({ rotulo: "Integrated Webcam" });
    expect(malha.definirVideoLocal).toHaveBeenCalledExactlyOnceWith(cam);
    expect(camera).toMatchObject({ ligada: true, rotuloDaFonte: "Integrated Webcam" });
    expect(camera.stream).not.toBeNull();
  });

  it("desligar tira a imagem da chamada e apaga a luz da câmera", async () => {
    const { camera, malha, capturar } = montar();
    const cam = trilha();
    capturar.mockResolvedValue(imagem(cam));
    await camera.ligar();
    await camera.desligar();
    expect(malha.removerVideoLocal).toHaveBeenCalledOnce();
    expect(cam.stop).toHaveBeenCalled();
    expect(camera).toMatchObject({ ligada: false, stream: null, rotuloDaFonte: "" });
    // Já desligada, não há o que tirar.
    await camera.desligar();
    expect(malha.removerVideoLocal).toHaveBeenCalledOnce();
  });

  it("ligar com ela já ligada é trocar: a de antes apaga primeiro", async () => {
    const { camera, malha, capturar } = montar();
    const [velha, nova] = [trilha(), trilha("video", "Câmera USB")];
    capturar.mockResolvedValueOnce(imagem(velha)).mockResolvedValueOnce(imagem(nova));
    await camera.ligar();
    await camera.ligar();
    expect(velha.stop).toHaveBeenCalled();
    expect(nova.stop).not.toHaveBeenCalled();
    expect(malha.definirVideoLocal.mock.calls).toEqual([[velha], [nova]]);
  });

  it.each([
    ["uma captura sem imagem", async (c: ReturnType<typeof montar>, som: MediaStreamTrack) => {
      c.capturar.mockResolvedValue(imagem(som));
    }],
    ["a chamada que não a aceita", async (c: ReturnType<typeof montar>, som: MediaStreamTrack) => {
      c.capturar.mockResolvedValue(imagem(trilha(), som));
      c.malha.definirVideoLocal.mockRejectedValueOnce(new Error("não entrou"));
    }],
  ])("%s não deixa nada aberto", async (_o, prepara) => {
    const c = montar();
    const outra = trilha("audio");
    await prepara(c, outra);
    await expect(c.camera.ligar()).rejects.toThrow();
    expect(outra.stop).toHaveBeenCalled();
    expect(c.camera).toMatchObject({ ligada: false, stream: null });
  });

  it("a que para por fora avisa; a que eu desliguei, não", async () => {
    const { camera, capturar, aoEncerrarNaFonte } = montar();
    const cam = trilha();
    capturar.mockResolvedValue(imagem(cam));
    await camera.ligar();
    cam.onended?.(new Event("ended"));
    expect(aoEncerrarNaFonte).toHaveBeenCalledOnce();
    await camera.desligar();
    expect(cam.onended).toBeNull();
  });

  it("desligar com a pergunta do sistema aberta: a que vier é solta, e a chamada nem fica sabendo", async () => {
    const { camera, malha, capturar } = montar();
    let responde!: (s: MediaStream) => void;
    capturar.mockImplementation(() => new Promise((r) => { responde = r; }));
    const ligando = camera.ligar();
    await vi.waitFor(() => expect(capturar).toHaveBeenCalled());
    const desligando = camera.desligar();
    const cam = trilha();
    responde(imagem(cam));
    await expect(ligando).rejects.toMatchObject({ name: "CapturaCanceladaError" });
    await desligando;
    expect(cam.stop).toHaveBeenCalled();
    expect(malha.definirVideoLocal).not.toHaveBeenCalled();
    expect(camera.ligada).toBe(false);
  });
});

it.each([
  ["NotAllowedError", "O sistema não autorizou o acesso à câmera."],
  ["SecurityError", "O sistema não autorizou o acesso à câmera."],
  ["NotFoundError", "Não há câmera ligada a este computador."],
  ["OverconstrainedError", "A câmera escolhida não está mais disponível."],
  ["NotReadableError", "A câmera está em uso por outro aplicativo."],
  ["AbortError", "A câmera está em uso por outro aplicativo."],
  ["OutroErro", "Não foi possível ligar a câmera."],
])("%s se diz “%s”", (name, frase) => expect(motivoDoErroDeCamera({ name })).toBe(frase));

describe("o botão", () => {
  const voz = () => useVoiceStore.getState();
  const minha = () => voz().participants.find((p) => p.identityId === EU)?.cameraOn === true;
  const contou = () => mudarSelf.mock.calls.map(([p]) => p.cameraOn).filter((c) => c !== undefined);
  let ligar: ReturnType<typeof vi.fn<() => Promise<{ erro: string | null }>>>;
  let desligar: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let mudarSelf: ReturnType<typeof vi.fn<PortaDeMalha["mudarSelf"]>>;

  beforeEach(() => {
    [ligar, desligar, mudarSelf] = [vi.fn(async () => ({ erro: null })), vi.fn(async () => undefined), vi.fn()];
    voz().configurarVoz({
      entrar: async () => undefined, sair: async () => undefined, mudarSelf, definirMudo: vi.fn(), definirSurdo: vi.fn(),
      definirMudoImpositivo: vi.fn(), definirMusica: async () => ({ erro: null }), definirVolumeMusica: vi.fn(),
      mutarParticipante: async () => undefined, fluxosParaGravacao: () => [],
    });
    voz().configurarCamera({ ligar, desligar });
    voz().join({ id: "ch-voz", communityId: "c1", name: "sala", type: "voice", categoryId: "cat" } as never, EU);
    for (const f of [mudarSelf, desligar]) f.mockClear();
  });
  afterEach(() => {
    voz().leave();
    voz().configurarCamera(null);
    voz().configurarVoz(null);
  });
  async function ligada(): Promise<void> {
    voz().toggleCamera();
    await vi.waitFor(() => expect(minha()).toBe(true));
  }

  it("a sala só fica sabendo depois de haver imagem", async () => {
    let abre!: () => void;
    ligar.mockImplementation(() => new Promise((r) => { abre = () => r({ erro: null }); }));
    voz().toggleCamera();
    // Outro clique com a pergunta do sistema aberta não pede uma segunda câmera.
    voz().toggleCamera();
    expect(ligar).toHaveBeenCalledOnce();
    expect(minha()).toBe(false);
    expect(contou()).toEqual([]);
    abre();
    await vi.waitFor(() => expect(minha()).toBe(true));
    expect(contou()).toEqual([true]);
  });

  it("a que o sistema negou diz por quê, e a sala não ouve falar dela", async () => {
    ligar.mockResolvedValue({ erro: "O sistema não autorizou o acesso à câmera." });
    voz().toggleCamera();
    await vi.waitFor(() => expect(voz().cameraPendente).toBe(false));
    expect(voz().erroDeCamera).toBe("O sistema não autorizou o acesso à câmera.");
    expect(minha()).toBe(false);
    expect(contou()).toEqual([]);
  });

  it("a pedida numa sala e respondida na seguinte não acende nada nesta", async () => {
    const respostas: Array<(r: { erro: string | null }) => void> = [];
    ligar.mockImplementation(() => new Promise((r) => { respostas.push(r); }));
    voz().toggleCamera();
    voz().join({ id: "ch-2", communityId: "c1", name: "outra", type: "voice", categoryId: "cat" } as never, EU);
    voz().toggleCamera();
    respostas[0]!({ erro: null });
    await vi.waitFor(() => expect(ligar).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(minha()).toBe(false);
    expect(voz().cameraPendente).toBe(true);
    respostas[1]!({ erro: "A câmera está em uso por outro aplicativo." });
    await vi.waitFor(() => expect(voz().cameraPendente).toBe(false));
    expect(voz().erroDeCamera).toBe("A câmera está em uso por outro aplicativo.");
    expect(minha()).toBe(false);
    expect(contou()).toEqual([]);
  });

  it("desligar não espera ninguém", async () => {
    await ligada();
    voz().toggleCamera();
    expect(minha()).toBe(false);
    expect(desligar).toHaveBeenCalledOnce();
    expect(contou()).toEqual([true, false]);
  });

  it("a que caiu sozinha apaga o botão, e diz o que houve", async () => {
    await ligada();
    voz().cameraCaiu("A câmera foi desconectada.");
    expect(minha()).toBe(false);
    expect(voz().erroDeCamera).toBe("A câmera foi desconectada.");
  });

  it("sair da chamada apaga a luz", async () => {
    await ligada();
    voz().leave();
    expect(desligar).toHaveBeenCalledOnce();
  });

  it("a lista da sala não apaga a minha; e a de outra pessoa acende com a imagem, sem esperar a lista", async () => {
    await ligada();
    voz().aplicarRoster([{ keyHex: EU, cameraOn: false }, { keyHex: BIA, cameraOn: false }]);
    expect(minha()).toBe(true);
    voz().cameraDoParChegou(BIA);
    expect(voz().participants.find((p) => p.identityId === BIA)?.cameraOn).toBe(true);
  });
});
