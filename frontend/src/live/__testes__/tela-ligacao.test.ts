/**
 * §17.5 — o fio entre a malha, a estrela de tela e o store, em `sincronizacao.ts`.
 *
 * `tela.ts` e `voiceStore.ts` têm os testes deles com portas falsas, e uma linha a menos aqui
 * passa por todos: o aviso existe, a tela sabe mostrá-lo, e ninguém liga um ao outro. Aqui só a
 * malha e o núcleo são falsos.
 */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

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
          : nome === "pares" ? () => ["bb".repeat(32)]
          : nome === "then" ? undefined
          : vi.fn(async () => undefined),
      });
    }
  },
}));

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
  expect(daBia()?.espera).toMatch(/não é direta/i);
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
