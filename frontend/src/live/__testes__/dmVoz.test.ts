/**
 * A chamada de uma conversa direta (§31.15), do lado da tela: quem está do outro lado, o que cada queda faz e o que se conta
 * ao núcleo. A malha aqui é de mentira; a de verdade tem os testes dela (`voz.test.ts`, `par.test.ts`), e as duas pontas com
 * som são do ensaio do aplicativo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  dmCallJoin: vi.fn<(id: string, muted: boolean) => Promise<unknown>>(),
  dmCallLeave: vi.fn<(id: string) => Promise<unknown>>(),
  dmCallSetSelf: vi.fn<(id: string, muted: boolean) => Promise<unknown>>(),
  dmCallIceFor: vi.fn<(id: string) => Promise<unknown>>(),
  dmSignal: vi.fn<(a: unknown) => Promise<unknown>>(),
}));
const cliente = vi.hoisted(() => ({ subscribe: vi.fn() }));
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
const malha = vi.hoisted(() => ({
  entrar: vi.fn<(a: { communityId: string; channelId: string; euHex: string }) => Promise<unknown>>(),
  sair: vi.fn<() => Promise<unknown>>(),
  aplicarSinal: vi.fn<(a: unknown) => void>(),
  aplicarRoster: vi.fn<(a: unknown) => void>(),
  acordar: vi.fn<() => void>(),
  caminhosMudaram: vi.fn<(ligou: string[], caiu: string[]) => void>(),
  nucleoVoltou: vi.fn<() => Promise<void>>(),
  definirMudo: vi.fn<(m: boolean) => void>(),
  definirVideoLocal: vi.fn<(t: unknown) => Promise<void>>(),
  removerVideoLocal: vi.fn<() => Promise<void>>(),
  pares: vi.fn<() => string[]>(),
  enviarTrilha: vi.fn<(p: string, t: unknown) => unknown>(),
}));
/** `T-41` — a declaração ao processo principal. A ordem contra a captura é o que o teste afirma. */
const declarar = vi.hoisted(() => vi.fn<(a: unknown) => Promise<void>>());
const captura = vi.hoisted(() => ({
  getUserMedia: vi.fn<(c: unknown) => Promise<unknown>>(),
  getDisplayMedia: vi.fn<(c: unknown) => Promise<unknown>>(),
}));
/** O que o construtor da malha recebeu. */
const construida = vi.hoisted(() => ({ porta: null as unknown, eventos: null as unknown }));

vi.mock("../../ipc/api", () => ({ api, cliente }));
vi.mock("../../store/toastStore", () => ({ useToastStore: { getState: () => toast } }));
vi.mock("../voz", async (original) => ({
  ...(await original<typeof import("../voz")>()),
  MalhaDeVoz: class {
    constructor(porta: unknown, _midia: unknown, eventos: unknown) {
      construida.porta = porta;
      construida.eventos = eventos;
      Object.assign(this, malha);
    }
  },
}));

import {
  assinarDmVoz,
  chamar,
  definirMudo,
  desligar,
  desligarCamera,
  ESPERA_POR_RESPOSTA_MS,
  iniciarTela,
  ligarCamera,
  voltarAChamadaDireta,
} from "../dmVoz";
import { cameraLocal, cameraRecebida } from "../cameraStreams";
import { telaDoApresentador, telaRecebida } from "../telaStreams";
import { IpcCommandError } from "../../ipc/frames";
import { useDmCallStore } from "../../store/dmCallStore";
import { useDmStore } from "../../store/dmStore";
import { useIdentityStore } from "../../store/identityStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useVoiceStore } from "../../store/voiceStore";

interface Porta {
  join(a: { communityId: string; channelId: string }): Promise<{
    sessionId: string;
    roster: Array<{ keyHex: string; muted?: boolean }>;
    presencaPelaDirecao?: boolean;
  }>;
  signal(a: { peerKey: string; sdp?: string; ice?: string }): Promise<unknown>;
  caminhos(par: string, semCaminho: boolean): Promise<unknown>;
}
interface Eventos {
  aoMudarPar(par: string, estado: string): void;
  aoChegarAudio(par: string, stream: unknown): void;
  aoChegarVideo(par: string, stream: MediaStream, track: MediaStreamTrack, origem: "camera" | "tela"): void;
  aoSumirVideo(par: string, origem: "camera" | "tela"): void;
  aoFalhar(motivo: { codigo: string; texto: string }): void;
  aoMicrofoneAusente(motivo: string): void;
}
const porta = () => construida.porta as Porta;
const eventos = () => construida.eventos as Eventos;

const EU = "a".repeat(64);
const CONVERSA = "c".repeat(64);
const PAR = "b".repeat(64);
const chamada = () => useDmCallStore.getState();

function trilhaFalsa(kind = "video"): MediaStreamTrack {
  return { kind, label: `${kind} de teste`, stop: vi.fn(), onended: null } as unknown as MediaStreamTrack;
}
function streamFalso(id: string, ...trilhas: MediaStreamTrack[]): MediaStream {
  return {
    id,
    getVideoTracks: () => trilhas.filter((t) => t.kind === "video"),
    getAudioTracks: () => trilhas.filter((t) => t.kind === "audio"),
    getTracks: () => trilhas,
  } as unknown as MediaStream;
}

const responde = (peerOnCall: boolean, peerMuted = false) => ({ sessionId: CONVERSA, peerKey: PAR, peerOnCall, peerMuted });
/** Um aviso do núcleo. */
function avisa(topico: string, d: object): void {
  const assinante = cliente.subscribe.mock.calls.find((c) => c[0] === topico);
  expect(assinante, `ninguém ouve ${topico}`).toBeDefined();
  (assinante as [string, (d: unknown) => void])[1]({ conversationId: CONVERSA, peerKey: PAR, ...d });
}
const elaEntra = (muted = false) => avisa("dm.callState", { on: true, muted });
const elaSai = () => avisa("dm.callState", { on: false });
const reiniciou = () => voltarAChamadaDireta({ tipo: "epoch" } as never);
async function naChamada(): Promise<void> {
  api.dmCallJoin.mockResolvedValue(responde(true));
  await chamar(CONVERSA);
  eventos().aoMudarPar(PAR, "connected");
  expect(chamada().estado).toBe("na-chamada");
}

// Uma vez, como o aplicativo faz: cada assinatura a mais responderia de novo ao mesmo aviso.
assinarDmVoz();
const assinaturas = [...cliente.subscribe.mock.calls];

beforeEach(async () => {
  vi.clearAllMocks();
  cliente.subscribe.mock.calls.push(...assinaturas);
  api.dmCallJoin.mockResolvedValue(responde(false));
  for (const f of [api.dmCallLeave, api.dmCallSetSelf, api.dmSignal]) f.mockResolvedValue({});
  api.dmCallIceFor.mockResolvedValue({ iceServers: [{ urls: ["turn:127.0.0.1:1"] }] });
  // A de verdade pergunta ao núcleo antes de ligar qualquer coisa.
  malha.entrar.mockImplementation(async ({ communityId, channelId }) => {
    await porta().join({ communityId, channelId });
  });
  for (const f of [malha.sair, malha.nucleoVoltou, malha.definirVideoLocal, malha.removerVideoLocal, declarar]) {
    f.mockResolvedValue(undefined);
  }
  malha.pares.mockReturnValue([PAR]);
  malha.enviarTrilha.mockImplementation(() => ({ vivo: true, encerrar: async () => undefined }));
  captura.getUserMedia.mockImplementation(async () => streamFalso("local", trilhaFalsa()));
  captura.getDisplayMedia.mockImplementation(async () => streamFalso("captura", trilhaFalsa(), trilhaFalsa("audio")));
  vi.stubGlobal("navigator", { mediaDevices: captura });
  vi.stubGlobal("window", { electron: { declareCaptureSession: declarar, setVoiceActive: vi.fn() } });
  vi.stubGlobal("Audio", function Audio() {
    return { muted: false, volume: 1, play: async () => {}, pause() {}, remove() {} };
  });

  useIdentityStore.setState({ identity: { id: EU } as never });
  useVoiceStore.setState({ channelId: null, selfMuted: false, selfDeafened: false });
  useSettingsStore.setState({ pttAtivo: false });
  useDmStore.setState({
    conversas: [{ conversationId: CONVERSA, peer: { key: PAR, displayName: "Bia", handle: "@bia", avatarColor: 0 } } as never],
  });
});
afterEach(async () => {
  vi.useRealTimers();
  await desligar();
});

describe("§31.15 — o que a malha recebe da conversa", () => {
  it("a lista é a outra pessoa, quando ela está; é a linha de vídeo que diz se há câmera", async () => {
    await chamar(CONVERSA);
    expect(await porta().join({ communityId: CONVERSA, channelId: CONVERSA })).toEqual({
      sessionId: CONVERSA, roster: [], presencaPelaDirecao: true,
    });
    api.dmCallJoin.mockResolvedValue(responde(true, true));
    expect((await porta().join({ communityId: CONVERSA, channelId: CONVERSA })).roster).toEqual([{ keyHex: PAR, muted: true }]);
  });

  it("o recado vai para a conversa, e os caminhos são os dela", async () => {
    await chamar(CONVERSA);
    await porta().signal({ peerKey: PAR, sdp: "v=0" });
    expect(api.dmSignal).toHaveBeenCalledWith({ conversationId: CONVERSA, sdp: "v=0" });
    expect(await porta().caminhos(PAR, true)).toEqual([{ urls: ["turn:127.0.0.1:1"] }]);
    expect(api.dmCallIceFor).toHaveBeenCalledWith(CONVERSA, true);
  });

  it("depois de desligar, um recado atrasado não sai para lugar nenhum", async () => {
    await chamar(CONVERSA);
    await desligar();
    await porta().signal({ peerKey: PAR, sdp: "v=0" });
    expect(await porta().caminhos(PAR, false)).toEqual([]);
    expect(api.dmSignal).not.toHaveBeenCalled();
    expect(api.dmCallIceFor).not.toHaveBeenCalled();
  });

  it("o recado de outra conversa não entra na ligação desta", async () => {
    await chamar(CONVERSA);
    avisa("dm.signal", { conversationId: "d".repeat(64), sdp: "v=0" });
    expect(malha.aplicarSinal).not.toHaveBeenCalled();
    avisa("dm.signal", { sdp: "v=0" });
    expect(malha.aplicarSinal).toHaveBeenCalledWith({ peerKey: PAR, sdp: "v=0" });
  });
});

describe("§31.15 — ligar e atender", () => {
  it("ligar entra já na chamada: o microfone abre em “Chamando…” e quem atende ouve na hora", async () => {
    await chamar(CONVERSA);
    expect(chamada()).toMatchObject({ estado: "chamando", conversationId: CONVERSA, estadoDoPar: null });
    expect(malha.entrar).toHaveBeenCalledWith({ communityId: CONVERSA, channelId: CONVERSA, euHex: EU });
    expect(malha.aplicarRoster).not.toHaveBeenCalled();
  });

  it("ela atende: dali até o som passar é conexão, e não mais “Chamando…”", async () => {
    await chamar(CONVERSA);
    elaEntra();
    expect(chamada()).toMatchObject({ estado: "na-chamada", estadoDoPar: "connecting" });
    expect(malha.aplicarRoster).toHaveBeenLastCalledWith([{ keyHex: PAR, muted: false }]);
    eventos().aoMudarPar(PAR, "connected");
    expect(chamada().estadoDoPar).toBe("connected");
  });

  it("quem atende já encontra a outra pessoa do outro lado", async () => {
    elaEntra();
    expect(chamada()).toMatchObject({ estado: "recebendo", conversationId: CONVERSA });
    expect(malha.entrar).not.toHaveBeenCalled();
    api.dmCallJoin.mockResolvedValue(responde(true));
    await chamar(CONVERSA);
    expect(chamada().estado).toBe("na-chamada");
    expect(api.dmCallJoin).toHaveBeenCalledTimes(1);
  });

  it("dois cliques em “Ligar” são uma chamada só", async () => {
    await Promise.all([chamar(CONVERSA), chamar(CONVERSA)]);
    expect(malha.entrar).toHaveBeenCalledTimes(1);
    expect(toast.showToast).not.toHaveBeenCalled();
  });

  it("entrar que falha diz o que não deu, sem culpar o microfone", async () => {
    malha.entrar.mockRejectedValueOnce(new Error("sem resposta"));
    await chamar(CONVERSA);
    expect(toast.showToast).toHaveBeenLastCalledWith("Não foi possível ligar para Bia. Tente de novo.", "error");
    expect(chamada().estado).toBe("fora");

    elaEntra();
    malha.entrar.mockRejectedValueOnce(new Error("sem resposta"));
    await chamar(CONVERSA);
    expect(toast.showToast).toHaveBeenLastCalledWith("Não foi possível atender Bia. Tente de novo.", "error");
    expect(api.dmCallLeave).toHaveBeenCalledTimes(2);
  });

  it("sem resposta em 60 s a chamada termina sozinha: do outro lado toca até alguém desistir", async () => {
    vi.useFakeTimers();
    await chamar(CONVERSA);
    vi.advanceTimersByTime(ESPERA_POR_RESPOSTA_MS - 1);
    expect(chamada().estado).toBe("chamando");
    vi.advanceTimersByTime(1);
    expect(chamada().estado).toBe("fora");
    expect(toast.showToast).toHaveBeenCalledWith("Bia: a chamada não foi atendida.", "info");
  });

  it("atendida, essa espera acabou; e a de uma chamada desligada não derruba a seguinte", async () => {
    vi.useFakeTimers();
    await chamar(CONVERSA);
    vi.advanceTimersByTime(40_000);
    await desligar();
    await chamar(CONVERSA);
    vi.advanceTimersByTime(40_000);
    expect(chamada().estado).toBe("chamando");
    elaEntra();
    vi.advanceTimersByTime(ESPERA_POR_RESPOSTA_MS * 2);
    expect(chamada().estado).toBe("na-chamada");
  });
});

describe("§31.15 — desligar acaba para as duas", () => {
  it("quem desliga conta ao núcleo e solta a mídia", async () => {
    await naChamada();
    await desligar();
    expect(malha.sair).toHaveBeenCalledTimes(1);
    expect(api.dmCallLeave).toHaveBeenCalledWith(CONVERSA);
    expect(chamada()).toMatchObject({ estado: "fora", conversationId: null, estadoDoPar: null });
  });

  it("ela saiu: a frase não diz por quê, porque daqui não se sabe (L-28)", async () => {
    await naChamada();
    elaSai();
    expect(chamada().estado).toBe("fora");
    expect(toast.showToast).toHaveBeenCalledWith("A chamada com Bia terminou.", "info");
  });

  it("quem desiste antes de eu atender deixa uma chamada perdida", () => {
    elaEntra();
    elaSai();
    expect(chamada().estado).toBe("fora");
    expect(toast.showToast).toHaveBeenCalledWith("Chamada perdida de Bia.", "info");
  });

  it("desligar com o pedido de entrar ainda no ar: a resposta que chega depois não reabre nada", async () => {
    let responder!: (r: unknown) => void;
    api.dmCallJoin.mockReturnValueOnce(new Promise((ok) => { responder = ok; }));
    const ligando = chamar(CONVERSA);
    await vi.waitFor(() => expect(api.dmCallJoin).toHaveBeenCalled());
    await desligar();
    responder(responde(true));
    await ligando;
    expect(chamada().estado).toBe("fora");
    expect(malha.aplicarRoster).not.toHaveBeenCalled();
    expect(window.electron!.setVoiceActive).toHaveBeenLastCalledWith(false);
    expect(toast.showToast).not.toHaveBeenCalled();
  });
});

describe("§31.15 — cair não é desligar", () => {
  it("ela volta de uma queda: procura já por onde chegar a ela, sem recomeçar a chamada", async () => {
    await naChamada();
    malha.acordar.mockClear();
    malha.caminhosMudaram.mockClear();
    elaEntra();
    expect(malha.acordar).toHaveBeenCalledTimes(1);
    expect(malha.caminhosMudaram).toHaveBeenCalledWith([PAR], []);
    // O som que seguia por outro caminho não parou, e a tela não finge que parou.
    expect(chamada().estadoDoPar).toBe("connected");
    expect(malha.entrar).toHaveBeenCalledTimes(1);
  });

  it("a tela que eu mandava volta a ir para ela, pela ligação nova", async () => {
    await naChamada();
    const envio = { vivo: true, encerrar: vi.fn(async () => undefined) };
    malha.enviarTrilha.mockReturnValue(envio);
    await iniciarTela({ kind: "screen", audio: false });
    malha.enviarTrilha.mockClear();
    elaEntra();
    expect(malha.enviarTrilha).not.toHaveBeenCalled();
    envio.vivo = false;
    elaEntra();
    expect(malha.enviarTrilha).toHaveBeenCalled();
  });

  it("o som que caiu diz “Conectando…”, e o que não passa diz por quê, contado para dois", async () => {
    await naChamada();
    eventos().aoMudarPar(PAR, "disconnected");
    expect(chamada().estadoDoPar).toBe("connecting");
    eventos().aoFalhar({ codigo: "sem-caminho", texto: "frase de sala, com participantes" });
    expect(chamada().falha).toContain("a rede e a da outra pessoa".replace("a rede", "a sua rede"));
    expect(chamada().estado).toBe("na-chamada");
    eventos().aoMudarPar(PAR, "connected");
    expect(chamada()).toMatchObject({ falha: null, estadoDoPar: "connected" });
  });
});

describe("§15.2 — o núcleo reiniciou no meio da chamada", () => {
  it("diz de novo que está nela, com o microfone como está, e continua", async () => {
    await naChamada();
    useVoiceStore.getState().toggleMute();
    api.dmCallJoin.mockClear();
    await reiniciou();
    expect(malha.nucleoVoltou).toHaveBeenCalledTimes(1);
    expect(api.dmCallJoin.mock.calls).toEqual([[CONVERSA, true]]);
    expect(chamada().estado).toBe("na-chamada");
    expect(malha.entrar).toHaveBeenCalledTimes(1);
    expect(toast.showToast).not.toHaveBeenCalled();
  });

  it("ela ainda não voltou: espera por ela, e só então diz que acabou", async () => {
    await naChamada();
    vi.useFakeTimers();
    api.dmCallJoin.mockResolvedValue(responde(false));
    await reiniciou();
    vi.advanceTimersByTime(ESPERA_POR_RESPOSTA_MS - 1);
    expect(chamada().estado).toBe("na-chamada");
    vi.advanceTimersByTime(1);
    expect(chamada().estado).toBe("fora");
    expect(toast.showToast).toHaveBeenCalledWith("A chamada com Bia terminou.", "info");
  });

  it("morreu outra vez no meio da pergunta: ela é refeita na volta seguinte", async () => {
    await naChamada();
    api.dmCallJoin.mockRejectedValueOnce(new IpcCommandError({ code: "E_CORE_RESTARTED", message: "" } as never));
    await reiniciou();
    expect(chamada().estado).toBe("na-chamada");
    await reiniciou();
    expect(chamada().estado).toBe("na-chamada");
    expect(toast.showToast).not.toHaveBeenCalled();
  });

  it("a conversa não aceita mais chamada: acabou, e diz", async () => {
    await naChamada();
    api.dmCallJoin.mockRejectedValueOnce(new IpcCommandError({ code: "E_DM_NOT_AUTHORIZED", message: "" } as never));
    await reiniciou();
    expect(chamada().estado).toBe("fora");
    expect(toast.showToast).toHaveBeenCalledWith("A chamada com Bia terminou.", "info");
  });

  it("desligar enquanto ele volta vale: a chamada não reabre sozinha", async () => {
    await naChamada();
    let voltar!: () => void;
    malha.nucleoVoltou.mockReturnValueOnce(new Promise<void>((ok) => { voltar = ok; }));
    api.dmCallJoin.mockClear();
    const volta = reiniciou();
    await desligar();
    voltar();
    await volta;
    expect(api.dmCallJoin).not.toHaveBeenCalled();
    expect(chamada().estado).toBe("fora");
  });

  it("ainda tocava: some sem dizer nada, e o núcleo novo toca de novo se ela continuar ligando", async () => {
    elaEntra();
    await reiniciou();
    expect(chamada().estado).toBe("fora");
    expect(api.dmCallLeave).not.toHaveBeenCalled();
    expect(toast.showToast).not.toHaveBeenCalled();
    elaEntra();
    expect(chamada().estado).toBe("recebendo");
  });

  it("um aviso perdido, sem reinício, não mexe na chamada", async () => {
    await naChamada();
    await voltarAChamadaDireta({ tipo: "stale", topic: "dm.appended" } as never);
    expect(malha.nucleoVoltou).not.toHaveBeenCalled();
  });
});

describe("§15.4 — voz é uma só", () => {
  it("com uma chamada de pé, ligar para outra pessoa é recusado sem mexer nela", async () => {
    await naChamada();
    api.dmCallJoin.mockClear();
    await chamar("d".repeat(64));
    expect(api.dmCallJoin).not.toHaveBeenCalled();
    expect(toast.showToast).toHaveBeenCalledWith("Você já está numa chamada.", "error");
    expect(chamada().conversationId).toBe(CONVERSA);
  });

  it("ligar estando numa sala sai da sala", async () => {
    useVoiceStore.setState({ channelId: "sala" });
    const sair = vi.spyOn(useVoiceStore.getState(), "leave").mockImplementation(() => {});
    await chamar(CONVERSA);
    expect(sair).toHaveBeenCalledTimes(1);
    sair.mockRestore();
  });

  it("quem liga para quem já está numa sala, ou noutra chamada, não o interrompe", async () => {
    useVoiceStore.setState({ channelId: "sala" });
    elaEntra();
    expect(chamada().estado).toBe("fora");
    expect(api.dmCallLeave).toHaveBeenCalledWith(CONVERSA);
    expect(toast.showToast).toHaveBeenCalledWith("Bia ligou, mas você já está numa chamada.", "info");
    useVoiceStore.setState({ channelId: null });

    await naChamada();
    avisa("dm.callState", { conversationId: "d".repeat(64), on: true });
    expect(chamada()).toMatchObject({ conversationId: CONVERSA, estado: "na-chamada" });
    expect(api.dmCallLeave).toHaveBeenLastCalledWith("d".repeat(64));
  });
});

describe("§8 1.1 — o microfone e o áudio são os da barra de usuário", () => {
  const microfone = () => (malha.definirMudo.mock.lastCall?.[0] === true ? "fechado" : "aberto");

  it("fechado antes, a chamada nasce com ele fechado, e a outra pessoa já entra sabendo", async () => {
    useVoiceStore.setState({ selfMuted: true });
    await chamar(CONVERSA);
    expect(microfone()).toBe("fechado");
    expect(malha.definirMudo.mock.invocationCallOrder[0]).toBeLessThan(malha.entrar.mock.invocationCallOrder[0]!);
    expect(api.dmCallJoin).toHaveBeenCalledWith(CONVERSA, true);
    expect(chamada().mudo).toBe(true);
  });

  it("com “Apertar para falar”, só abre enquanto a tecla está apertada", async () => {
    useSettingsStore.setState({ pttAtivo: true });
    await chamar(CONVERSA);
    expect(microfone()).toBe("fechado");
    useVoiceStore.getState().aplicarPTT(true);
    expect(microfone()).toBe("aberto");
    useVoiceStore.getState().aplicarPTT(false);
    expect(microfone()).toBe("fechado");
  });

  it("o botão da chamada e o da barra são o mesmo interruptor, e ela fica sabendo de cada um", async () => {
    await naChamada();
    definirMudo(true);
    expect([microfone(), useVoiceStore.getState().selfMuted]).toEqual(["fechado", true]);
    useVoiceStore.getState().toggleMute();
    expect([microfone(), chamada().mudo]).toEqual(["aberto", false]);
    expect(api.dmCallSetSelf.mock.calls).toEqual([[CONVERSA, true], [CONVERSA, false]]);
  });

  it("enquanto só toca, ninguém fica sabendo do meu microfone", () => {
    elaEntra();
    definirMudo(true);
    expect(api.dmCallSetSelf).not.toHaveBeenCalled();
  });

  it("ensurdecer cala a outra pessoa e fecha o microfone; reativar devolve os dois", async () => {
    const tocando = { muted: false, volume: 1, play: async () => {}, pause() {}, remove() {} };
    vi.stubGlobal("Audio", function Audio() { return tocando; });
    await naChamada();
    eventos().aoChegarAudio(PAR, {});
    useVoiceStore.getState().toggleDeafen();
    expect([tocando.muted, microfone()]).toEqual([true, "fechado"]);
    useVoiceStore.getState().toggleDeafen();
    expect([tocando.muted, microfone()]).toEqual([false, "aberto"]);
  });

  it("sem microfone a chamada segue, só ouvindo, e para a outra pessoa conta como fechado", async () => {
    await naChamada();
    eventos().aoMicrofoneAusente("O microfone foi desconectado.");
    expect(chamada()).toMatchObject({ estado: "na-chamada", erroDeMicrofone: "O microfone foi desconectado." });
    expect(api.dmCallSetSelf).toHaveBeenLastCalledWith(CONVERSA, true);
    expect(api.dmCallLeave).not.toHaveBeenCalled();
  });

  it("o microfone dela: a barra diz, e a malha não estranha o silêncio", async () => {
    await naChamada();
    avisa("dm.callMuted", { muted: true });
    expect(chamada().parMudo).toBe(true);
    expect(malha.aplicarRoster).toHaveBeenLastCalledWith([{ keyHex: PAR, muted: true }]);
    avisa("dm.callMuted", { conversationId: "d".repeat(64), muted: false });
    expect(chamada().parMudo).toBe(true);
    avisa("dm.callMuted", { muted: false });
    expect(chamada().parMudo).toBe(false);
  });
});

/* ─── A câmera e a tela ──────────────────────────────────────────── */

describe("§17.2 — a câmera vai pela ligação da voz", () => {
  it("liga, aparece no próprio quadro e não manda aviso nenhum: é a imagem que diz", async () => {
    await naChamada();
    await ligarCamera();
    expect(malha.definirVideoLocal).toHaveBeenCalledTimes(1);
    expect(chamada().cameraLigada).toBe(true);
    expect(cameraLocal()).not.toBeNull();
    expect(api.dmSignal).not.toHaveBeenCalled();
  });

  it("não liga enquanto ainda chama: acenderia o dispositivo para ninguém", async () => {
    await chamar(CONVERSA);
    await ligarCamera();
    expect(captura.getUserMedia).not.toHaveBeenCalled();
    expect(chamada().cameraLigada).toBe(false);
  });

  it("dois cliques com a pergunta do sistema aberta não abrem duas câmeras", async () => {
    await naChamada();
    await Promise.all([ligarCamera(), ligarCamera()]);
    expect(captura.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("a que o sistema recusou tem o motivo dela, e não vira falha da chamada", async () => {
    await naChamada();
    captura.getUserMedia.mockRejectedValue(Object.assign(new Error("negado"), { name: "NotAllowedError" }));
    await ligarCamera();
    expect(chamada()).toMatchObject({
      erroDeCamera: "O sistema não autorizou o acesso à câmera.", cameraLigada: false, falha: null,
    });
  });

  it("desligar só a câmera mantém a chamada; desligar a chamada apaga a câmera", async () => {
    await naChamada();
    await ligarCamera();
    await desligarCamera();
    expect(chamada()).toMatchObject({ cameraLigada: false, estado: "na-chamada" });
    await ligarCamera();
    await desligar();
    expect(malha.removerVideoLocal).toHaveBeenCalledTimes(2);
    expect(cameraLocal()).toBeNull();
    expect(chamada().cameraLigada).toBe(false);
  });

  it("desligar a chamada com a pergunta da câmera aberta: a que vier é solta, sem erro na tela", async () => {
    await naChamada();
    const trilha = trilhaFalsa();
    let permitir!: () => void;
    captura.getUserMedia.mockReturnValueOnce(new Promise((ok) => { permitir = () => ok(streamFalso("local", trilha)); }));
    const ligando = ligarCamera();
    await vi.waitFor(() => expect(captura.getUserMedia).toHaveBeenCalled());
    const desligando = desligar();
    permitir();
    await Promise.all([ligando, desligando]);
    expect(trilha.stop).toHaveBeenCalled();
    expect(chamada()).toMatchObject({ cameraLigada: false, erroDeCamera: null });
  });

  it("a câmera e a tela dela entram cada uma no seu lugar, e uma sumir não apaga a outra", async () => {
    await naChamada();
    const [cam, tela] = [trilhaFalsa(), trilhaFalsa()];
    eventos().aoChegarVideo(PAR, streamFalso("cam", cam), cam, "camera");
    eventos().aoChegarVideo(PAR, streamFalso("tela", tela), tela, "tela");
    expect([cameraRecebida(PAR)?.id, telaRecebida(PAR)?.id]).toEqual(["cam", "tela"]);
    expect(chamada()).toMatchObject({ parComCamera: true, parComTela: true });
    eventos().aoSumirVideo(PAR, "tela");
    expect(chamada()).toMatchObject({ parComCamera: true, parComTela: false });
    eventos().aoSumirVideo(PAR, "camera");
    expect([cameraRecebida(PAR), chamada().parComCamera]).toEqual([null, false]);
  });
});

describe("§31.15 — a tela numa conversa direta", () => {
  it("declara a conversa antes de capturar, com a fonte e o som que a pessoa escolheu", async () => {
    await naChamada();
    await iniciarTela({ kind: "window", sourceId: "window:7:0", audio: false });
    expect(declarar).toHaveBeenCalledWith({ sessionId: CONVERSA, kind: "window", sourceId: "window:7:0", audio: false });
    expect(declarar.mock.invocationCallOrder[0]).toBeLessThan(captura.getDisplayMedia.mock.invocationCallOrder[0]!);
  });

  it("com som, vão a imagem e o som pela mesma ligação, sem o som do próprio Uniduni", async () => {
    await naChamada();
    await iniciarTela({ kind: "screen", audio: true });
    expect(captura.getDisplayMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        audio: expect.objectContaining({ restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false }),
        systemAudio: "include",
      }),
    );
    expect(malha.enviarTrilha.mock.calls.map(([par, t]) => [par, (t as MediaStreamTrack).kind])).toEqual([
      [PAR, "video"], [PAR, "audio"],
    ]);
    expect(chamada().telaLigada).toBe(true);
    // Nada disso passa pelo núcleo: numa conversa não há sessão de tela.
    expect(api.dmSignal).not.toHaveBeenCalled();
  });

  it("não sobe enquanto ainda chama", async () => {
    await chamar(CONVERSA);
    await iniciarTela({ kind: "screen", audio: true });
    expect(declarar).not.toHaveBeenCalled();
    expect(chamada().telaLigada).toBe(false);
  });

  it("a captura recusada tem o motivo dela; desistir não é erro, e leva embora o da tentativa anterior", async () => {
    await naChamada();
    const recusa = (name: string) => captura.getDisplayMedia.mockRejectedValue(Object.assign(new Error("não"), { name }));
    recusa("NotAllowedError");
    await iniciarTela({ kind: "screen", audio: false });
    expect(chamada()).toMatchObject({ erroDeTela: "A captura de tela não foi autorizada.", telaLigada: false, falha: null });

    // No aplicativo, quem sabe o motivo é o processo principal.
    const captureOutcome = vi.fn(async () => "sem-fonte");
    Object.assign(window.electron!, { captureOutcome });
    recusa("AbortError");
    await iniciarTela({ kind: "screen", audio: false });
    expect(chamada().erroDeTela).toBe("O sistema não ofereceu nada para transmitir.");
    captureOutcome.mockResolvedValue("seletor-cancelado");
    await iniciarTela({ kind: "screen", audio: false });
    expect(chamada()).toMatchObject({ erroDeTela: null, telaLigada: false });
  });

  it("parar pelo botão do sistema apaga a transmissão daqui também", async () => {
    await naChamada();
    const imagem = trilhaFalsa();
    captura.getDisplayMedia.mockResolvedValue(streamFalso("captura", imagem));
    await iniciarTela({ kind: "screen", audio: false });
    imagem.onended!(new Event("ended"));
    expect(chamada().telaLigada).toBe(false);
    expect(imagem.stop).toHaveBeenCalled();
    expect(telaDoApresentador()).toBeNull();
  });

  /** Uma caixa do sistema aberta, que o teste responde quando quiser. */
  function caixaAberta() {
    const imagem = trilhaFalsa();
    let escolher!: () => void;
    captura.getDisplayMedia.mockReturnValueOnce(
      new Promise((ok) => { escolher = () => ok(streamFalso("captura", imagem)); }),
    );
    return { imagem, escolher: () => escolher() };
  }

  it("desligar com a caixa do sistema aberta: escolher depois não transmite nada", async () => {
    await naChamada();
    const caixa = caixaAberta();
    const pedido = iniciarTela({ kind: "screen", audio: false });
    await vi.waitFor(() => expect(captura.getDisplayMedia).toHaveBeenCalled());
    await desligar();
    caixa.escolher();
    await pedido;
    expect(caixa.imagem.stop).toHaveBeenCalled();
    expect(malha.enviarTrilha).not.toHaveBeenCalled();
    expect(chamada()).toMatchObject({ telaLigada: false, erroDeTela: null });
    expect(telaDoApresentador()).toBeNull();
  });

  it("desligar antes de a caixa abrir: ela nem abre", async () => {
    await naChamada();
    let declarada!: () => void;
    declarar.mockReturnValueOnce(new Promise((ok) => { declarada = ok; }));
    const pedido = iniciarTela({ kind: "screen", audio: false });
    await vi.waitFor(() => expect(declarar).toHaveBeenCalled());
    await desligar();
    declarada();
    await pedido;
    expect(captura.getDisplayMedia).not.toHaveBeenCalled();
  });

  it("recomeçar com a caixa velha aberta: vale a nova, e a velha é solta", async () => {
    await naChamada();
    const velha = caixaAberta();
    const primeiro = iniciarTela({ kind: "screen", audio: false });
    await vi.waitFor(() => expect(captura.getDisplayMedia).toHaveBeenCalledTimes(1));
    await iniciarTela({ kind: "screen", audio: false });
    const noAr = telaDoApresentador();
    expect(noAr).not.toBeNull();
    velha.escolher();
    await primeiro;
    expect(velha.imagem.stop).toHaveBeenCalled();
    expect(telaDoApresentador()).toBe(noAr);
    expect(chamada().telaLigada).toBe(true);
  });

  it("desligar a chamada solta a captura: o aviso do sistema não fica aceso para ninguém", async () => {
    await naChamada();
    const imagem = trilhaFalsa();
    captura.getDisplayMedia.mockResolvedValue(streamFalso("captura", imagem));
    const encerrar = vi.fn(async () => undefined);
    malha.enviarTrilha.mockReturnValue({ vivo: true, encerrar });
    await iniciarTela({ kind: "screen", audio: false });
    await desligar();
    expect(imagem.stop).toHaveBeenCalled();
    expect(encerrar).toHaveBeenCalled();
    expect(chamada().telaLigada).toBe(false);
    expect(telaDoApresentador()).toBeNull();
  });
});
