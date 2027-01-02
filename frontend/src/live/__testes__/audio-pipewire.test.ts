import { afterEach, expect, it, vi } from "vitest";
import { pararTrilha } from "../audioPipeWire";
import { capturarTela } from "../recusaDeCaptura";
import { opcoesDeCaptura } from "../opcoesDeCaptura";

afterEach(() => vi.unstubAllGlobals());

function ambiente(autorizar: boolean) {
  const bruto = { kind: "audio", stop: vi.fn() } as unknown as MediaStreamTrack;
  const trilhas: MediaStreamTrack[] = [bruto];
  const imagem = { kind: "video" };
  const stream = {
    getAudioTracks: () => [...trilhas],
    getVideoTracks: () => [imagem],
    removeTrack: (t: MediaStreamTrack) => trilhas.splice(trilhas.indexOf(t), 1),
    addTrack: (t: MediaStreamTrack) => trilhas.push(t),
  };
  const receber = vi.fn();
  const escrever = vi.fn(async (_bloco: AudioData) => {});
  const fechar = vi.fn(async () => {});
  const postMessage = vi.fn((_pedido: string, _destino: string, [porta]: MessagePort[]) => {
    porta.onmessage = ({ data }) => {
      receber(data);
      if (data === "parar") porta.close();
    };
    porta.postMessage(autorizar ? "pronto" : null);
    if (autorizar) porta.postMessage(new Uint8Array(1920));
  });
  vi.stubGlobal("window", { electron: { audioPipeWire: true }, postMessage });
  vi.stubGlobal("navigator", { mediaDevices: { getDisplayMedia: async () => stream } });
  vi.stubGlobal("MediaStreamTrackGenerator", class {
    writable = { getWriter: () => ({ write: escrever, close: fechar }) };
    stop = vi.fn();
  });
  vi.stubGlobal("AudioData", class {
    constructor(opcoes: AudioDataInit) { Object.assign(this, opcoes); }
    close() {}
  });
  return { bruto, imagem, receber, escrever, fechar, postMessage };
}

it("o Linux descarta o loopback, usa o PCM autorizado e fecha a porta com a trilha", async () => {
  const { bruto, receber, escrever, fechar } = ambiente(true);
  const stream = await capturarTela(opcoesDeCaptura("screen", true));
  expect(bruto.stop).toHaveBeenCalledOnce();
  expect(stream.getAudioTracks()).toHaveLength(1);
  const [som] = stream.getAudioTracks();
  expect(som).not.toBe(bruto);
  expect(som.contentHint).toBe("music");
  await vi.waitFor(() => expect(receber).toHaveBeenCalledWith("recebido"));
  expect(escrever.mock.calls[0][0]).toMatchObject({
    numberOfChannels: 2, numberOfFrames: 480, sampleRate: 48_000, format: "s16",
  });
  pararTrilha(som);
  await vi.waitFor(() => expect(receber).toHaveBeenCalledWith("parar"));
  expect(fechar).toHaveBeenCalledOnce();
});

it("a perda de isolamento mantém a imagem sem enviar o som bruto", async () => {
  const { bruto, imagem, fechar } = ambiente(false);
  const stream = await capturarTela(opcoesDeCaptura("screen", true));
  expect(bruto.stop).toHaveBeenCalledOnce();
  expect(stream.getVideoTracks()).toEqual([imagem]);
  expect(stream.getAudioTracks()).toEqual([]);
  expect(fechar).toHaveBeenCalledOnce();
});

it.each(["window", "screen"] as const)("%s sem permissão de áudio descarta o som bruto e não abre a porta", async (tipo) => {
  const { postMessage, bruto } = ambiente(false);
  const stream = await capturarTela(opcoesDeCaptura(tipo, tipo === "window"));
  expect(bruto.stop).toHaveBeenCalledOnce();
  expect(stream.getAudioTracks()).toEqual([]);
  expect(postMessage).not.toHaveBeenCalled();
});
