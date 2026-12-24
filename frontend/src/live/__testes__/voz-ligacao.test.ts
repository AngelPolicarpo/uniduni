/**
 * §17.4 — o fio entre a malha de voz e o store, em `sincronizacao.ts`.
 *
 * `voz.ts` e `voiceStore.ts` têm os testes deles com portas falsas. Aqui só a malha, o núcleo e o
 * `<audio>` são falsos: o que se mede é o que esta camada faz entre os três.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CANAL = { id: "ch-voz", communityId: "c1", name: "sala", type: "voice" as const, categoryId: "cat-1" };

const ouvintes = vi.hoisted(() => new Map<string, (d: unknown) => void>());
const api = vi.hoisted(() => ({
  voiceJoin: vi.fn(async () => ({ sessionId: "s1", roster: [], iceServers: [], tickets: [] })),
  voiceSetSelf: vi.fn(async () => ({})),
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

type Porta = { join: (a: { communityId: string; channelId: string }) => Promise<unknown> };
type Eventos = { aoChegarAudio: (p: string, s: unknown) => void; aoSair: () => void };
/** Sem `entrar`, a captura fica pendurada: é o diálogo de permissão do sistema aberto. */
const malha = vi.hoisted(() => ({
  porta: null as unknown,
  eventos: null as unknown,
  sessionId: null as string | null,
  entrar: null as (() => Promise<unknown>) | null,
  definirMudo: vi.fn<(mudo: boolean) => void>(),
}));
vi.mock("../voz", async (original) => ({
  ...(await original<typeof import("../voz")>()),
  MalhaDeVoz: class {
    constructor(porta: unknown, _midia: unknown, eventos: unknown) {
      Object.assign(malha, { porta, eventos });
      return new Proxy(this, {
        get: (_a, nome) =>
          nome === "then" ? undefined
          : nome === "sessionId" ? malha.sessionId
          : nome === "definirMudo" ? malha.definirMudo
          : nome === "entrar" ? (malha.entrar ?? (() => new Promise(() => undefined)))
          : vi.fn(async () => undefined),
      });
    }
  },
}));

import { IpcCommandError } from "../../ipc/frames";
import { useIdentityStore } from "../../store/identityStore";
import { useVoiceStore } from "../../store/voiceStore";
import { useCommunityStore } from "../../store/communityStore";
import { desligar as desligarDmVoz } from "../dmVoz";
import { reconectarSincronizacao } from "../sincronizacao";

const saidas: Array<{ muted: boolean }> = [];
class AudioFalso {
  muted = false;
  volume = 1;
  autoplay = false;
  srcObject: unknown = null;
  dataset: Record<string, string> = {};
  constructor() {
    saidas.push(this);
  }
  play = async () => undefined;
  pause = () => undefined;
  remove = () => undefined;
}

const voz = () => useVoiceStore.getState();
const aceitarEntrada = () => (malha.porta as Porta).join({ communityId: CANAL.communityId, channelId: CANAL.id });

beforeAll(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.stubGlobal("window", { electron: {} });
  await reconectarSincronizacao().catch(() => undefined);
});
beforeEach(() => {
  vi.stubGlobal("Audio", AudioFalso);
  saidas.length = 0;
  api.voiceSetSelf.mockClear();
  useIdentityStore.setState({ identity: { id: EU } as never });
});
afterEach(() => {
  (malha.eventos as Eventos).aoSair();
  voz().leave();
  useVoiceStore.setState({ selfMuted: false, selfDeafened: false });
});

it("quem entra calado conta ao host assim que ele aceita, sem esperar o microfone abrir", async () => {
  useVoiceStore.setState({ selfMuted: true });
  voz().join(CANAL as never, EU);
  await aceitarEntrada();
  expect(api.voiceSetSelf).toHaveBeenCalledExactlyOnceWith({ muted: true, deafened: false });
});

it("o microfone só abre quando a malha já largou a chamada anterior", async () => {
  malha.definirMudo.mockClear();
  voz().join(CANAL as never, EU);
  expect(malha.definirMudo).not.toHaveBeenCalled();
  // `join` é a malha pedindo a entrada, depois de limpar a chamada que havia.
  await aceitarEntrada();
  expect(malha.definirMudo).toHaveBeenLastCalledWith(false);
});

it("quem entra de microfone aberto não tem o que contar", async () => {
  voz().join(CANAL as never, EU);
  await aceitarEntrada();
  expect(api.voiceSetSelf).not.toHaveBeenCalled();
});

describe("quem o host cala (§16.4, §17.4)", () => {
  const negado = () => Promise.reject(new IpcCommandError({ code: "E_PERMISSION_DENIED", message: "" } as never));

  it("chega calado já na resposta da entrada, mesmo com o próprio mudo ligado", async () => {
    // Na fila do karaokê com "Apertar para falar": sem isto, a tecla abria o microfone fora da vez.
    useVoiceStore.setState({ selfMuted: true });
    api.voiceJoin.mockResolvedValueOnce({ sessionId: "s1", roster: [{ keyHex: EU, muted: true }], iceServers: [], tickets: [] } as never);
    voz().join(CANAL as never, EU);
    await aceitarEntrada();
    expect(voz().mudoImposto).toBe(true);
  });

  it("e quem só entrou mudo por escolha não é dado por calado", async () => {
    useVoiceStore.setState({ selfMuted: true });
    api.voiceJoin.mockResolvedValueOnce({ sessionId: "s1", roster: [{ keyHex: EU, muted: false }], iceServers: [], tickets: [] } as never);
    voz().join(CANAL as never, EU);
    await aceitarEntrada();
    expect(voz().mudoImposto).toBe(false);
  });

  it("a recusa de abrir o microfone o mantém fechado, e o resto do pedido segue", async () => {
    useVoiceStore.setState({ selfMuted: true, selfDeafened: true });
    voz().join(CANAL as never, EU);
    api.voiceSetSelf.mockImplementationOnce(negado);
    // Voltar a ouvir abre o microfone junto; o host recusa essa parte.
    voz().toggleDeafen();
    await vi.waitFor(() => expect(voz().mudoImposto).toBe(true));
    expect(voz().participants[0]?.muted).toBe(true);
    expect(api.voiceSetSelf).toHaveBeenLastCalledWith({ deafened: false });
  });

  it("outra falha ao contar ao host não cala ninguém", async () => {
    voz().join(CANAL as never, EU);
    api.voiceSetSelf.mockImplementationOnce(() => Promise.reject(new Error("prazo")));
    voz().toggleMute();
    api.voiceSetSelf.mockImplementationOnce(() => Promise.reject(new Error("prazo")));
    voz().toggleMute();
    await new Promise((r) => setTimeout(r, 0));
    expect(voz().mudoImposto).toBe(false);
  });
});

describe("o que o host conta da chamada", () => {
  const BIA = "bb".repeat(32);
  const publicar = (participants: unknown[], channelId = CANAL.id) =>
    ouvintes.get("voice.roster")!({ communityId: "c1", sessionId: "s1", channelId, participants });
  const naSala = () => voz().participants.map((p) => p.identityId);
  async function entrar(roster: unknown[]) {
    api.voiceJoin.mockResolvedValueOnce({ sessionId: "s1", roster, iceServers: [], tickets: [] } as never);
    voz().join(CANAL as never, EU);
    await aceitarEntrada();
    malha.sessionId = "s1";
  }
  afterEach(() => {
    malha.sessionId = null;
    useCommunityStore.setState((s) => ({ remote: { ...s.remote, channels: {} } }));
  });

  it("o roster de outra sala não mexe na minha", async () => {
    await entrar([{ keyHex: EU }]);
    publicar([{ keyHex: EU }, { keyHex: BIA }]);
    publicar([{ keyHex: "cc".repeat(32) }], "outra-sala");
    expect(naSala()).toEqual([EU, BIA]);
  });

  it("a saída de outra pessoa não solta o microfone de quem o host cala", async () => {
    useVoiceStore.setState({ selfMuted: true });
    await entrar([{ keyHex: EU, muted: true }, { keyHex: BIA }]);
    publicar([{ keyHex: EU, muted: true }, { keyHex: BIA }]);
    ouvintes.get("voice.revoked")!({ communityId: "c1", sessionId: "s1", targetKey: BIA });
    publicar([{ keyHex: EU, muted: true }]);
    expect(naSala()).toEqual([EU]);
    expect(voz().mudoImposto).toBe(true);
  });

  it("na fala livre, o mudo que o host guardou é o meu: tentar de novo não me dá por calado", async () => {
    useCommunityStore.setState((s) => ({
      remote: { ...s.remote, channels: { [CANAL.id]: { ...CANAL, speechMode: "free" } as never } },
    }));
    await entrar([{ keyHex: EU, muted: true }]);
    expect(voz().mudoImposto).toBe(false);
    // Abri o microfone enquanto a chamada estava fora: o host ainda me mostra mudo aos outros.
    expect(api.voiceSetSelf).toHaveBeenCalledExactlyOnceWith({ muted: false, deafened: false });
  });

  it("no karaokê, a vez que passa cala na hora quem já estava mudo por escolha", async () => {
    // Para o host nada mudou, e ele não publica roster: a tecla de falar abria o microfone até a recusa.
    const modo = (speechMode: string) =>
      useCommunityStore.setState((s) => ({
        remote: { ...s.remote, channels: { [CANAL.id]: { ...CANAL, speechMode } as never } },
      }));
    const vezDe = (keyHex: string) =>
      ouvintes.get("voice.queueChanged")!({ channelId: CANAL.id, open: true, items: [], turn: { keyHex, endsAt: 1 } });
    modo("queue");
    useVoiceStore.setState({ selfMuted: true });
    await entrar([{ keyHex: EU, muted: false }]);
    vezDe(EU);
    expect(voz().mudoImposto).toBe(false);
    vezDe(BIA);
    expect(voz().mudoImposto).toBe(true);
    // Na fala livre a fila que sobrou não cala ninguém.
    modo("free");
    publicar([{ keyHex: EU, muted: false }]);
    vezDe(BIA);
    expect(voz().mudoImposto).toBe(false);
  });

  it("sair enquanto a chamada direta termina não abre a que foi largada", async () => {
    let terminar = () => {};
    vi.mocked(desligarDmVoz).mockImplementationOnce(() => new Promise<void>((ok) => (terminar = ok)));
    const entrada = vi.fn(async () => ({ sessionId: "s1", microfoneAusente: null }));
    malha.entrar = entrada;
    voz().join(CANAL as never, EU);
    voz().leave();
    terminar();
    await new Promise((r) => setTimeout(r, 0));
    malha.entrar = null;
    expect(entrada).not.toHaveBeenCalled();
  });
});

it("quem entra ensurdecido não ouve ninguém, mesmo antes de o host saber", () => {
  useVoiceStore.setState({ selfMuted: true, selfDeafened: true });
  voz().join(CANAL as never, EU);
  // O primeiro roster do host sai sem o que a pessoa escolheu.
  ouvintes.get("voice.roster")!({ participants: [{ keyHex: EU, muted: false, deafened: false }, { keyHex: BIA }] });
  (malha.eventos as Eventos).aoChegarAudio(BIA, { id: "voz-da-bia" });
  expect(saidas.map((s) => s.muted)).toEqual([true]);
});

it.each([
  ["channel-deleted", false],
  ["community-ended", false],
  [undefined, true],
])("encerrada pelo host (%s): só oferece voltar se houver para onde", (reason, adiantaTentar) => {
  voz().join(CANAL as never, EU);
  ouvintes.get("voice.failed")!({ reason });
  expect(voz().semChamada).toEqual({ por: "encerramento", adiantaTentar });
});

describe("sair antes de o host responder", () => {
  /** O que a chamada liga nesta máquina: o computador que não suspende (§17.2) e o relógio de fala. */
  const ligados = () => ({ acordado: acordar.mock.lastCall?.[0] === true, relogios: vi.getTimerCount() });
  const acordar = vi.fn(async (_ativa: boolean) => undefined);
  let responder: () => void = () => undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { electron: { setVoiceActive: acordar } });
    acordar.mockClear();
    malha.entrar = () =>
      new Promise((ok) => (responder = () => ok({ sessionId: "s1", microfoneAusente: null })));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.stubGlobal("window", { electron: {} });
    Object.assign(malha, { sessionId: null, entrar: null });
  });

  it("não deixa ligado nada de uma chamada que não aconteceu", async () => {
    voz().join(CANAL as never, EU);
    await vi.advanceTimersByTimeAsync(0);
    voz().leave();
    // A malha descarta a entrada que já não é a corrente, e responde sem ter sessão.
    responder();
    await vi.advanceTimersByTimeAsync(0);
    expect(ligados()).toEqual({ acordado: false, relogios: 0 });
  });

  it("nem se a saída vier enquanto a fila do canal é lida", async () => {
    voz().join(CANAL as never, EU);
    await vi.advanceTimersByTimeAsync(0);
    malha.sessionId = "s1";
    responder();
    await Promise.resolve();
    malha.sessionId = null;
    voz().leave();
    await vi.advanceTimersByTimeAsync(0);
    expect(ligados()).toEqual({ acordado: false, relogios: 0 });
  });

  it("e a troca recusada desliga o que era da chamada anterior", async () => {
    malha.sessionId = "s1";
    malha.entrar = async () => ({ sessionId: "s1", microfoneAusente: null });
    voz().join(CANAL as never, EU);
    await vi.advanceTimersByTimeAsync(0);
    expect(ligados()).toEqual({ acordado: true, relogios: 1 });
    malha.entrar = async () => Promise.reject(new Error("E_CHANNEL_FULL"));
    voz().join({ ...CANAL, id: "cheio" } as never, EU);
    await vi.advanceTimersByTimeAsync(0);
    expect(ligados()).toEqual({ acordado: false, relogios: 0 });
  });

  it("e a chamada aceita liga os dois", async () => {
    voz().join(CANAL as never, EU);
    await vi.advanceTimersByTimeAsync(0);
    malha.sessionId = "s1";
    responder();
    await vi.advanceTimersByTimeAsync(0);
    expect(ligados()).toEqual({ acordado: true, relogios: 1 });
  });
});
