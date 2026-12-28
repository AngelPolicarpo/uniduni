// @vitest-environment jsdom
/**
 * O que as duas chamadas, a de uma sala e a de uma conversa, usam deste computador (§10, 3.1): o que se escolhe nas
 * configurações, e o que se liga e se desliga dele, vale na hora.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Fluxo, Trilha } from "../../testes/ligacaoDeMentira";
import type { ChamadaAqui } from "../chamada";

const nucleo = vi.hoisted(() => ({ ouvintes: new Map<string, (d: unknown) => void>() }));
vi.mock("../../ipc/api", async (original) => ({
  ...(await original<typeof import("../../ipc/api")>()),
  api: new Proxy({}, { get: () => async () => null }),
  cliente: { subscribe: (topico: string, f: (d: unknown) => void) => nucleo.ouvintes.set(topico, f) },
}));

const um = (kind: MediaDeviceKind, deviceId: string, groupId = deviceId): MediaDeviceInfo =>
  ({ kind, deviceId, label: deviceId, groupId }) as MediaDeviceInfo;
const falha = (name: string): Error => Object.assign(new Error(name), { name });
const assenta = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

let ligados: MediaDeviceInfo[];
let muda: () => void;
let getUserMedia: ReturnType<typeof vi.fn<(o: MediaStreamConstraints) => Promise<Fluxo>>>;
let janela: AbortController;
async function abre() {
  const { useSettingsStore: ajustes } = await import("../../store/settingsStore");
  const { useToastStore } = await import("../../store/toastStore");
  const avisos = vi.spyOn(useToastStore.getState(), "showToast").mockImplementation(() => "");
  return { ...(await import("../chamada")), ajustes, avisos };
}

/** Uma chamada em curso, que anota o que lhe pedem. */
function chamada(sessionId: string | null = "s1") {
  const malha = {
    sessionId,
    microfone: { deviceId: "default", groupId: "placa" } as MediaTrackSettings | null,
    trocarMicrofone: vi.fn(async () => undefined),
    definirVolumeEntrada: vi.fn<(v: number) => void>(),
    caminhosMudaram: vi.fn<(ligou: readonly string[], caiu: readonly string[]) => void>(),
    acordar: vi.fn<(rede?: boolean) => void>(),
  };
  const camera = { ligada: false, ligar: vi.fn(async () => undefined) };
  const som = { acerta: vi.fn<() => void>() };
  const aqui = {
    malha,
    camera,
    som,
    aoMicrofone: vi.fn<(motivo: string | null) => void>(),
    aoTrocarCamera: vi.fn<(motivo: string | null) => void>(),
  };
  return aqui as typeof aqui & ChamadaAqui;
}

beforeEach(() => {
  vi.resetModules();
  // As escolhas ficam guardadas, e as de um teste não podem valer no outro.
  localStorage.clear();
  nucleo.ouvintes.clear();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.stubGlobal("MediaStream", Fluxo);
  ligados = [um("audioinput", "default", "placa"), um("audioinput", "usb"), um("audiooutput", "default", "placa")];
  muda = () => undefined;
  getUserMedia = vi.fn(async () => new Fluxo([new Trilha("audio")]));
  const mediaDevices = {
    getUserMedia,
    enumerateDevices: async () => ligados,
    addEventListener: (_n: string, f: () => void) => (muda = f),
  };
  Object.defineProperty(navigator, "mediaDevices", { value: mediaDevices, configurable: true });
  // Cada teste liga o produto de novo: o que o anterior deixou ouvindo a janela não pode responder por este.
  janela = new AbortController();
  const { addEventListener } = window;
  vi.spyOn(window, "addEventListener").mockImplementation((n: string, f: EventListenerOrEventListenerObject) => {
    addEventListener.call(window, n, f, { signal: janela.signal });
  });
  return () => {
    janela.abort();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  };
});

describe("o microfone e a câmera que se abrem", () => {
  it("são os escolhidos, e limpar a voz é uma escolha só", async () => {
    const { MIDIA, capturarCamera, ajustes } = await abre();
    ajustes.setState({ microphoneId: "usb", processamentoVoz: true, cameraId: "default" });
    await MIDIA.capturar();
    ajustes.setState({ microphoneId: "default", processamentoVoz: false, cameraId: "webcam" });
    await MIDIA.capturar();
    await capturarCamera();
    const limpa = (sim: boolean) => ({ echoCancellation: sim, noiseSuppression: sim, autoGainControl: sim });
    expect(getUserMedia.mock.calls.map(([o]) => o)).toEqual([
      { audio: { deviceId: { exact: "usb" }, ...limpa(true) } },
      { audio: limpa(false) },
      { video: { deviceId: { exact: "webcam" } } },
    ]);
  });
});

describe("o que se escolhe nas configurações", () => {
  it("o volume do microfone vale em toda chamada, desde a partida e antes mesmo de haver uma", async () => {
    const { seguirDispositivos, ajustes } = await abre();
    ajustes.setState({ inputVolume: 70 });
    const [sala, conversa] = [chamada(), chamada(null)];
    seguirDispositivos([sala, conversa]);
    ajustes.setState({ inputVolume: 40 });
    ajustes.setState({ outputVolume: 10 });
    expect([sala, conversa].map((c) => c.malha.definirVolumeEntrada.mock.calls.flat())).toEqual([[70, 40], [70, 40]]);
  });

  it("outro microfone, ou outro jeito de tratá-lo, só reabre na que está em curso", async () => {
    const { seguirDispositivos, ajustes } = await abre();
    const [sala, conversa] = [chamada(), chamada(null)];
    seguirDispositivos([sala, conversa]);
    await assenta();
    ajustes.setState({ microphoneId: "usb" });
    ajustes.setState({ processamentoVoz: false });
    ajustes.setState({ outputId: "fone" });
    await assenta();
    expect([sala.malha.trocarMicrofone.mock.calls.length, conversa.malha.trocarMicrofone.mock.calls.length]).toEqual([2, 0]);
    expect(sala.aoMicrofone.mock.calls).toEqual([[null], [null]]);
  });

  it("se o novo não abre e o de antes continua, é um aviso; se não sobrou nenhum, a chamada é que diz", async () => {
    const { seguirDispositivos, ajustes, avisos } = await abre();
    const sala = chamada();
    seguirDispositivos([sala]);
    sala.malha.trocarMicrofone.mockRejectedValue(falha("NotReadableError"));
    ajustes.setState({ microphoneId: "usb" });
    await assenta();
    expect([avisos.mock.calls, sala.aoMicrofone.mock.calls]).toEqual([
      [["O microfone está em uso por outro aplicativo. O de antes continua em uso.", "error"]],
      [],
    ]);
    sala.malha.microfone = null;
    ajustes.setState({ microphoneId: "outro" });
    await assenta();
    expect([avisos.mock.calls.length, sala.aoMicrofone.mock.calls]).toEqual([1, [["O microfone está em uso por outro aplicativo."]]]);
  });

  it("a saída, o volume dela e o de cada pessoa chegam a quem está sendo ouvido", async () => {
    const { seguirDispositivos, ajustes } = await abre();
    const [sala, conversa] = [chamada(), chamada(null)];
    seguirDispositivos([sala, conversa]);
    const antes = sala.som.acerta.mock.calls.length;
    ajustes.setState({ outputId: "fone" });
    ajustes.setState({ outputVolume: 30 });
    ajustes.setState({ volumePorPessoa: { c1: { ana: 20 } } });
    ajustes.setState({ cameraId: "webcam" });
    expect([sala.som.acerta.mock.calls.length - antes, conversa.som.acerta.mock.calls.length]).toEqual([3, 0]);
  });

  it("outra câmera só abre se há uma ligada, e a tela sabe se ela não veio", async () => {
    const { seguirDispositivos, ajustes } = await abre();
    const sala = chamada();
    seguirDispositivos([sala]);
    ajustes.setState({ cameraId: "a" });
    expect(sala.camera.ligar).not.toHaveBeenCalled();
    Object.assign(sala.camera, { ligada: true });
    ajustes.setState({ cameraId: "b" });
    await assenta();
    sala.camera.ligar.mockRejectedValueOnce(falha("NotReadableError"));
    ajustes.setState({ cameraId: "c" });
    await assenta();
    // Desligada no meio da troca: foi a pessoa, e não há o que avisar.
    sala.camera.ligar.mockRejectedValueOnce(falha("CapturaCanceladaError"));
    ajustes.setState({ cameraId: "d" });
    await assenta();
    expect(sala.aoTrocarCamera.mock.calls).toEqual([[null], ["A câmera está em uso por outro aplicativo."]]);
  });
});

describe("o que se liga e se desliga do computador", () => {
  async function ligada() {
    const m = await abre();
    m.ajustes.setState({ microphoneId: "usb" });
    const sala = chamada();
    sala.malha.microfone = { deviceId: "usb", groupId: "usb" };
    // Quem reabre fica com o que vale agora.
    sala.malha.trocarMicrofone.mockImplementation(async () => {
      const certo = ligados.find((d) => d.deviceId === "usb") ?? ligados.find((d) => d.deviceId === "default");
      if (certo === undefined) throw falha("NotFoundError");
      sala.malha.microfone = { deviceId: certo.deviceId, groupId: certo.groupId };
    });
    m.seguirDispositivos([sala]);
    await assenta();
    const plugou = async (lista: MediaDeviceInfo[]): Promise<number> => {
      ligados = lista;
      const antes = sala.malha.trocarMicrofone.mock.calls.length;
      muda();
      await assenta();
      return sala.malha.trocarMicrofone.mock.calls.length - antes;
    };
    return { ...m, sala, plugou };
  }
  const [padrao, usb, saida] = [um("audioinput", "default", "placa"), um("audioinput", "usb"), um("audiooutput", "fone")];

  it("o microfone escolhido que sai dá lugar ao do sistema, e volta a ser usado quando volta", async () => {
    const { sala, plugou } = await ligada();
    expect(await plugou([padrao])).toBe(1);
    expect(sala.malha.microfone?.deviceId).toBe("default");
    expect(await plugou([padrao, usb])).toBe(1);
    expect(sala.malha.microfone?.deviceId).toBe("usb");
    expect(sala.aoMicrofone.mock.calls).toEqual([[null], [null]]);
  });

  it("nada muda no microfone, nada reabre: uma saída nova é só uma saída nova", async () => {
    const { sala, plugou } = await ligada();
    const antes = sala.som.acerta.mock.calls.length;
    expect(await plugou([padrao, usb, saida])).toBe(0);
    expect(sala.som.acerta.mock.calls.length).toBe(antes + 1);
  });

  it("o do sistema que passa a ser outro aparelho é outro microfone, embora tenha o mesmo nome", async () => {
    const { sala, plugou, ajustes } = await ligada();
    ajustes.setState({ microphoneId: "default" });
    sala.malha.microfone = { deviceId: "default", groupId: "placa" };
    sala.malha.trocarMicrofone.mockResolvedValue(undefined);
    expect(await plugou([um("audioinput", "default", "fone novo")])).toBe(1);
  });

  it("sem nenhum, a chamada diz o que houve, e o primeiro que se liga é usado", async () => {
    const { sala, plugou, avisos } = await ligada();
    sala.malha.microfone = null;
    await plugou([]);
    expect(sala.aoMicrofone.mock.calls).toEqual([["Não há microfone ligado a este computador."]]);
    await plugou([padrao]);
    expect(sala.aoMicrofone.mock.calls.at(-1)).toEqual([null]);
    // Não foi a pessoa que pediu: não há aviso à parte.
    expect(avisos).not.toHaveBeenCalled();
  });
});

describe("a rede", () => {
  it("os caminhos que o núcleo ganha e perde, e a rede que volta, chegam às chamadas em curso", async () => {
    const { seguirDispositivos } = await abre();
    const [sala, conversa] = [chamada(), chamada(null)];
    seguirDispositivos([sala, conversa]);
    nucleo.ouvintes.get("voice.paths")?.({ ligou: ["ana"], caiu: ["bia"] });
    window.dispatchEvent(new Event("online"));
    expect(sala.malha.caminhosMudaram.mock.calls).toEqual([[["ana"], ["bia"]]]);
    expect(sala.malha.acordar.mock.calls).toEqual([[true]]);
    expect([conversa.malha.caminhosMudaram.mock.calls, conversa.malha.acordar.mock.calls]).toEqual([[], []]);
  });
});

describe("a voz de cada pessoa", () => {
  const voz = () => new Fluxo([new Trilha("audio")]) as unknown as MediaStream;

  it("toca por um elemento só, que já nasce no volume e no silêncio dela, e fora do que a tela desenha", async () => {
    const { SomDosOutros, ajustes } = await abre();
    const nascidos: Array<{ el: HTMLAudioElement; mudo: boolean; volume: number }> = [];
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (this: HTMLMediaElement) {
      nascidos.push({ el: this as HTMLAudioElement, mudo: this.muted, volume: this.volume });
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    ajustes.setState({ outputVolume: 50 });
    const como = new Map([["ana", { volume: 60, mudo: true }], ["bia", { volume: 100, mudo: false }]]);
    const som = new SomDosOutros((par) => como.get(par)!);
    const [a, b] = [voz(), voz()];
    som.toca("ana", a);
    som.toca("bia", b);
    som.toca("ana", a);
    expect(nascidos.map((n) => [n.mudo, n.volume])).toEqual([[true, 0.3], [false, 0.5], [true, 0.3]]);
    expect([nascidos[0]!.el === nascidos[2]!.el, play.mock.calls.length]).toEqual([true, 3]);
    expect(som.fluxos).toEqual([a, b]);

    // Ensurdecer, ou mexer num volume, vale na hora para todos.
    como.set("ana", { volume: 100, mudo: false });
    ajustes.setState({ outputVolume: 100 });
    som.acerta();
    expect([nascidos[0]!.el, nascidos[1]!.el].map((el) => [el.muted, el.volume])).toEqual([[false, 1], [false, 1]]);

    const { el } = nascidos[0]!;
    const pai = el.parentElement;
    som.larga("ana");
    som.larga("ana");
    expect([som.fluxos, el.srcObject, el.parentElement, pai?.contains(el)]).toEqual([[b], null, null, false]);
  });
});
