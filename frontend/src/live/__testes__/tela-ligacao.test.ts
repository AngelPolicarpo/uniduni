/**
 * §17.5 — o fio entre a malha, a estrela de tela e o store, em `sincronizacao.ts`.
 *
 * `tela.ts` e `voiceStore.ts` têm os testes deles com portas falsas, e uma linha a menos aqui
 * passa por todos: o aviso existe, a tela sabe mostrá-lo, e ninguém liga um ao outro. Aqui só a
 * malha e o núcleo são falsos.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CANAL = { id: "ch-voz", communityId: "c1", name: "sala", type: "voice" as const, categoryId: "cat-1" };

const ouvintes = vi.hoisted(() => new Map<string, (d: unknown) => void>());
const api = vi.hoisted(() => ({
  shareStart: vi.fn(async () => ({ sessionId: "minha" })),
  shareJoin: vi.fn(async () => ({ ticketId: "t", presenterKey: "bb".repeat(32) })),
  musicStart: vi.fn(async () => ({ sessionId: "m".repeat(64) })),
}));
vi.mock("../../ipc/api", async (original) => ({
  ...(await original<typeof import("../../ipc/api")>()),
  api: new Proxy({}, { get: (_a, nome: string) => (api as Record<string, unknown>)[nome] ?? vi.fn(async () => null) }),
  cliente: {
    subscribe: (topico: string, f: (d: unknown) => void) => ouvintes.set(topico, f),
    onResync: vi.fn(),
    handleCoreEpoch: vi.fn(),
  },
}));
vi.mock("../sessao", async (original) => ({
  ...(await original<typeof import("../sessao")>()),
  useSessao: { getState: () => ({ estado: "pronta", reconectar: async () => undefined }) },
  assinarCicloDoNucleo: vi.fn(),
}));
vi.mock("../dmVoz", () => ({ assinarDmVoz: vi.fn(), desligar: vi.fn(async () => undefined) }));

type Eventos = { aoChegarVideo: (p: string, s: unknown, t: unknown, origem: "camera" | "tela") => void };
const malha = vi.hoisted(() => ({
  eventos: null as unknown,
  viaRelay: vi.fn<(p: string) => Promise<boolean>>(),
  enviarTrilha: vi.fn<(p: string, t: unknown, s: unknown) => Promise<unknown>>(),
  definirVolumeMusica: vi.fn<(g: number) => void>(),
}));
vi.mock("../voz", async (original) => ({
  ...(await original<typeof import("../voz")>()),
  MalhaDeVoz: class {
    constructor(_porta: unknown, _midia: unknown, eventos: unknown) {
      malha.eventos = eventos;
      return new Proxy(this, {
        get: (_a, nome) =>
          nome === "viaRelay" ? malha.viaRelay
          : nome === "enviarTrilha" ? malha.enviarTrilha
          : nome === "definirVolumeMusica" ? malha.definirVolumeMusica
          : nome === "ativarMusica" ? async () => true
          : nome === "pares" ? () => ["bb".repeat(32)]
          : nome === "then" ? undefined
          : vi.fn(async () => undefined),
      });
    }
  },
}));

import { IpcCommandError } from "../../ipc/frames";
import { useIdentityStore } from "../../store/identityStore";
import { useVoiceStore } from "../../store/voiceStore";
import { reconectarSincronizacao } from "../sincronizacao";

const getDisplayMedia = vi.fn<(o: DisplayMediaStreamOptions) => Promise<MediaStream>>();
const evento = (topico: string, d: unknown) => ouvintes.get(topico)!(d);
const voz = () => useVoiceStore.getState();

function captura(): MediaStream {
  const video = { kind: "video", label: "Tela 1", stop: vi.fn(), onended: null, getSettings: () => ({}) };
  return {
    getVideoTracks: () => [video], getAudioTracks: () => [], getTracks: () => [video],
  } as unknown as MediaStream;
}

beforeAll(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.stubGlobal("window", { electron: { declareCaptureSession: vi.fn(async () => undefined) } });
  await reconectarSincronizacao().catch(() => undefined);
});
beforeEach(() => {
  vi.stubGlobal("navigator", { mediaDevices: { getDisplayMedia } });
  getDisplayMedia.mockReset().mockImplementation(async () => captura());
  malha.viaRelay.mockReset().mockResolvedValue(false);
  malha.enviarTrilha.mockReset().mockResolvedValue(null);
  malha.definirVolumeMusica.mockReset();
  useIdentityStore.setState({ identity: { id: EU } as never });
  voz().join(CANAL as never, EU);
  voz().setExpanded(false);
});
afterEach(() => {
  voz().leave();
  vi.useRealTimers();
});

const anunciar = () => evento("share.started", { sessionId: "dela", presenterKey: BIA, channelId: CANAL.id });
const daBia = () => voz().shares.find((s) => s.presenterId === BIA);

it("a grade abre com a trilha que chega, e não com o `share.started`", () => {
  anunciar();
  expect(daBia()?.phase).toBe("starting");
  expect(voz().expanded).toBe(false);
  (malha.eventos as Eventos).aoChegarVideo(BIA, { id: "tela" }, {}, "tela");
  expect(daBia()?.phase).toBe("live");
  expect(voz().expanded).toBe(true);
  evento("share.stopped", { sessionId: "dela", presenterKey: BIA });
});

it("a trilha que chegou antes do anúncio vale assim que ele chega", () => {
  (malha.eventos as Eventos).aoChegarVideo(BIA, { id: "tela" }, {}, "tela");
  expect(voz().expanded).toBe(false);
  anunciar();
  expect(daBia()?.phase).toBe("live");
  expect(voz().expanded).toBe(true);
  evento("share.stopped", { sessionId: "dela", presenterKey: BIA });
});

it("quem assiste pelo relay descobre pela malha", async () => {
  vi.useFakeTimers();
  malha.viaRelay.mockResolvedValue(true);
  anunciar();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(malha.viaRelay).toHaveBeenCalledWith(BIA);
  expect(daBia()?.espera).toMatch(/só vai por conexão direta/);
});

it("quem apresenta vê, na própria transmissão, quem não tem caminho", async () => {
  malha.viaRelay.mockResolvedValue(true);
  voz().startShare({ kind: "screen", audio: true });
  await vi.waitFor(() => expect(voz().shares[0]?.phase).toBe("live"));
  evento("share.health", { sessionId: "minha", viewers: [{ key: BIA, quality: "balanced" }] });
  await vi.waitFor(() => expect(voz().shares[0]?.semCaminho).toEqual([BIA]));
});

it("a tela com som e o Modo Música pedem o som sem o do próprio Uniduni", async () => {
  voz().startShare({ kind: "screen", audio: true });
  await vi.waitFor(() => expect(getDisplayMedia).toHaveBeenCalledTimes(1));
  await voz().toggleMusica();
  expect(getDisplayMedia).toHaveBeenCalledTimes(2);
  for (const [pedido] of getDisplayMedia.mock.calls) {
    expect(pedido).toMatchObject({ audio: { restrictOwnAudio: true } });
  }
});

// O store e a ligação dividiam por 100, cada um: o controle em 100% dava ganho 0,01.
it("o volume da música chega à malha de 0 a 1, e o salvo vale ao ligar", async () => {
  voz().definirMusicaVolume(100);
  expect(malha.definirVolumeMusica).toHaveBeenLastCalledWith(1);
  voz().definirMusicaVolume(40);
  expect(malha.definirVolumeMusica).toHaveBeenLastCalledWith(0.4);

  malha.definirVolumeMusica.mockClear();
  await voz().toggleMusica();
  expect(malha.definirVolumeMusica).toHaveBeenLastCalledWith(0.4);
  voz().definirMusicaVolume(100);
});

describe("o Modo Música que não começa, ou para, diz o motivo certo (§17.5)", () => {
  const eletron = () => window.electron as unknown as Record<string, unknown>;
  const musica = { kind: "audio", label: "Som do sistema", stop: vi.fn(), onended: null as null | (() => void) };
  const comSom = () =>
    ({ getVideoTracks: () => [], getAudioTracks: () => [musica], getTracks: () => [musica] }) as unknown as MediaStream;
  /** O Chromium diz `AbortError` para tudo; o desfecho do main é quem separa. */
  const recusar = (desfecho: string | null, caixaDoSistema = false) => {
    getDisplayMedia.mockRejectedValue(Object.assign(new Error("Error starting capture"), { name: "AbortError" }));
    eletron().captureOutcome = async () => desfecho;
    eletron().captureSupport = async () => ({ screen: true, window: true, platform: "linux", systemPicker: caixaDoSistema });
  };
  afterEach(() => {
    delete eletron().captureOutcome;
    delete eletron().captureSupport;
    useVoiceStore.setState({ selfMuted: false });
  });

  it.each([
    ["E_PERMISSION_DENIED", /seu cargo não tem permissão/i],
    ["E_SESSION_GONE", /ainda não está pronta/i],
    ["E_NOT_IN_CALL", /ainda não está pronta/i],
    // O núcleo que não respondeu não acusa o cargo de ninguém.
    ["E_TIMEOUT", /não foi possível capturar o som/i],
  ])("o núcleo recusou com %s", async (code, frase) => {
    api.musicStart.mockRejectedValueOnce(new IpcCommandError({ code, message: "" } as never));
    await voz().toggleMusica();
    expect(voz().musicaErro).toMatch(frase);
  });

  it.each([
    ["seletor-cancelado", false],
    // O ramo de música do main não separa a caixa fechada da que quebrou: `getSources` rejeita.
    ["falha-no-caminho", true],
  ])("fechar a caixa do sistema é desistência, e não mostra erro (%s)", async (desfecho, caixaDoSistema) => {
    recusar(desfecho, caixaDoSistema);
    await voz().toggleMusica();
    expect(voz()).toMatchObject({ musicaAtiva: false, musicaPendente: false, musicaErro: null });
  });

  it.each(["falha-no-caminho", "nucleo-negou", "musica-sem-tela", null])("a recusa (%s) aparece", async (desfecho) => {
    recusar(desfecho);
    await voz().toggleMusica();
    expect(voz().musicaErro).toMatch(/não foi possível capturar o som/i);
  });

  it("a captura que o sistema encerra desliga a música", async () => {
    getDisplayMedia.mockResolvedValue(comSom());
    await voz().toggleMusica();
    expect(voz().musicaAtiva).toBe(true);
    musica.onended?.();
    expect(voz().musicaAtiva).toBe(false);
    expect(voz().musicaErro).toMatch(/o sistema encerrou a captura do som/);
  });
});
