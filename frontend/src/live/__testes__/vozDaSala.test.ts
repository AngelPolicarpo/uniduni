/**
 * A chamada de uma sala (§17), entre o núcleo, a mídia e o que a tela lê. Aqui o núcleo, a malha e o computador são de
 * mentira; a malha de verdade tem os testes dela (`malha.test.ts`), e as pessoas com som são do ensaio do aplicativo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nucleo = vi.hoisted(() => ({
  ouvintes: new Map<string, (d: unknown) => void>(),
  voiceJoin: vi.fn<(a: object) => Promise<unknown>>(),
  voiceSetSelf: vi.fn<(a: object) => Promise<unknown>>(),
  shareStart: vi.fn<(a: object) => Promise<unknown>>(),
  shareJoin: vi.fn<(a: { sessionId: string }) => Promise<unknown>>(),
  musicStart: vi.fn<() => Promise<unknown>>(),
}));
const malha = vi.hoisted(() => ({
  porta: null as unknown,
  eventos: null as unknown,
  sessionId: null as string | null,
  entrando: false,
  streamLocal: null as unknown,
  pares: () => [] as string[],
  ouvintes: 0,
  alturaDaCamera: null,
  vozAudivel: true,
  nivelDeVoz: vi.fn<() => number | null>(),
  entrar: vi.fn<(a: { communityId: string; channelId: string; euHex: string }) => Promise<void>>(),
  sair: vi.fn<() => Promise<void>>(),
  aplicarRoster: vi.fn<(l: unknown) => void>(),
  aplicarSinal: vi.fn<(a: unknown) => void>(),
  definirMudo: vi.fn<(m: boolean) => void>(),
  definirMudoImpositivo: vi.fn<(m: boolean) => void>(),
  definirVideoLocal: vi.fn<(t: unknown) => Promise<void>>(),
  removerVideoLocal: vi.fn<() => Promise<void>>(),
  definirVolumeMusica: vi.fn<(v: number) => void>(),
  definirReverb: vi.fn(),
  ativarMusica: vi.fn<(s: unknown) => boolean>(),
  desativarMusica: vi.fn<() => void>(),
  enviarTrilha: vi.fn<(par: string, t: unknown) => unknown>(),
  viaAjuda: vi.fn<(par: string) => boolean>(),
  rearmarVideo: vi.fn<(par: string, origem: string) => void>(),
}));
const dmVoz = vi.hoisted(() => ({ desligar: vi.fn<() => Promise<void>>() }));
const captura = vi.hoisted(() => ({
  getDisplayMedia: vi.fn<(o: DisplayMediaStreamOptions) => Promise<MediaStream>>(),
  getUserMedia: vi.fn<(o: MediaStreamConstraints) => Promise<MediaStream>>(),
  enumerateDevices: vi.fn<() => Promise<unknown[]>>(),
}));

vi.mock("../../ipc/api", async (original) => ({
  ...(await original<typeof import("../../ipc/api")>()),
  api: new Proxy({}, { get: (_a, nome: string) => (nucleo as Record<string, unknown>)[nome] ?? (async () => null) }),
  cliente: { subscribe: (topico: string, f: (d: unknown) => void) => nucleo.ouvintes.set(topico, f) },
}));
vi.mock("../dmVoz", () => dmVoz);
vi.mock("../voz", async (original) => ({
  ...(await original<typeof import("../voz")>()),
  MalhaDeVoz: class {
    constructor(porta: unknown, _midia: unknown, eventos: unknown) {
      Object.assign(malha, { porta, eventos });
      return malha;
    }
  },
}));

import { cameraLocal, cameraRecebida } from "../cameraStreams";
import { telaDoApresentador, telaRecebida } from "../telaStreams";
import { configurarVoz } from "../vozDaSala";
import type { EventosDaMalha, PortaDeVoz } from "../voz";
import { IpcCommandError } from "../../ipc/frames";
import { useCommunityStore } from "../../store/communityStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useVoiceStore } from "../../store/voiceStore";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CAIO = "cc".repeat(32);
const CANAL = { id: "ch-voz", communityId: "c1", name: "sala", type: "voice", categoryId: "cat" };
const SESSAO = "s-voz";

const voz = () => useVoiceStore.getState();
const eventos = () => malha.eventos as Required<EventosDaMalha>;
const avisa = (topico: string, d: object) => nucleo.ouvintes.get(topico)!(d);
const lista = (participants: object[], channelId = CANAL.id) =>
  avisa("voice.roster", { sessionId: SESSAO, channelId, participants });
const recusa = (code: string) => new IpcCommandError({ code, message: "x" } as never);
/** O tempo de tudo o que já podia acontecer. */
const passa = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

const trilha = (kind: "video" | "audio", label = "x") =>
  ({ kind, label, stop: vi.fn(), onended: null as null | (() => void), getSettings: () => ({}) });
type Trilha = ReturnType<typeof trilha>;
const fluxo = (...ts: Trilha[]) =>
  ({
    getTracks: () => ts,
    getVideoTracks: () => ts.filter((t) => t.kind === "video"),
    getAudioTracks: () => ts.filter((t) => t.kind === "audio"),
  }) as unknown as MediaStream;

class AudioFalso {
  static todos: AudioFalso[] = [];
  muted = false;
  volume = 1;
  autoplay = false;
  srcObject: unknown = null;
  constructor() {
    AudioFalso.todos.push(this);
  }
  play = async () => undefined;
  pause = () => undefined;
  remove = () => undefined;
}

const acordado = vi.fn<(sim: boolean) => Promise<void>>();
const eletron = {
  setVoiceActive: acordado,
  declareCaptureSession: vi.fn<(a: object) => Promise<void>>(),
  captureOutcome: vi.fn<() => Promise<string | null>>(),
  captureSupport: vi.fn<() => Promise<{ screen: boolean; systemPicker: boolean } | null>>(),
};

vi.stubGlobal("window", { electron: eletron });
vi.stubGlobal("navigator", { mediaDevices: captura });
vi.stubGlobal("Audio", AudioFalso);
vi.spyOn(console, "log").mockImplementation(() => undefined);
// Uma vez, como o aplicativo faz.
const aqui = configurarVoz();

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  AudioFalso.todos = [];
  Object.assign(malha, { sessionId: null, entrando: false, streamLocal: null, vozAudivel: true });
  nucleo.voiceJoin.mockReset().mockImplementation(async () => ({ sessionId: SESSAO, roster: [{ keyHex: EU }] }));
  nucleo.voiceSetSelf.mockReset().mockResolvedValue({});
  nucleo.shareStart.mockReset().mockResolvedValue({ sessionId: "minha" });
  nucleo.shareJoin.mockReset().mockResolvedValue({ presenterKey: BIA });
  nucleo.musicStart.mockReset().mockResolvedValue({ sessionId: "musica" });
  dmVoz.desligar.mockReset().mockResolvedValue(undefined);
  // Como a de verdade: larga a chamada que havia, pergunta ao núcleo e só então liga alguma coisa.
  malha.entrar.mockReset().mockImplementation(async ({ communityId, channelId }) => {
    Object.assign(malha, { sessionId: null, entrando: true });
    try {
      malha.sessionId = (await (malha.porta as PortaDeVoz).join({ communityId, channelId })).sessionId;
    } finally {
      malha.entrando = false;
    }
  });
  malha.sair.mockReset().mockImplementation(async () => {
    malha.sessionId = null;
    for (const par of [BIA, CAIO]) eventos().aoMudarPar(par, "closed");
  });
  malha.nivelDeVoz.mockReset().mockReturnValue(0);
  malha.definirVideoLocal.mockReset().mockResolvedValue(undefined);
  malha.removerVideoLocal.mockReset().mockResolvedValue(undefined);
  malha.ativarMusica.mockReset().mockReturnValue(true);
  malha.enviarTrilha.mockReset().mockReturnValue(null);
  malha.viaAjuda.mockReset().mockReturnValue(false);
  acordado.mockReset().mockResolvedValue(undefined);
  eletron.declareCaptureSession.mockReset().mockResolvedValue(undefined);
  eletron.captureOutcome.mockReset().mockResolvedValue(null);
  eletron.captureSupport.mockReset().mockResolvedValue({ screen: true, systemPicker: false });
  captura.getDisplayMedia.mockReset().mockImplementation(async () => fluxo(trilha("video", "Tela 1"), trilha("audio")));
  captura.getUserMedia.mockReset().mockImplementation(async () => fluxo(trilha("video", "Webcam")));
  captura.enumerateDevices.mockReset().mockResolvedValue([]);
  useVoiceStore.setState({ selfMuted: false, selfDeafened: false, musicaVolume: 100, musicaErro: null });
  useSettingsStore.setState({ pttAtivo: false, outputVolume: 100, volumePorPessoa: {}, sensibilidadeVoz: 90 });
});
afterEach(async () => {
  voz().leave();
  await passa();
  vi.useRealTimers();
});

async function entro(roster: object[] = [{ keyHex: EU }, { keyHex: BIA }]): Promise<void> {
  nucleo.voiceJoin.mockResolvedValueOnce({ sessionId: SESSAO, roster });
  voz().join(CANAL as never, EU);
  await passa();
  expect(malha.sessionId).toBe(SESSAO);
}

describe("entrar", () => {
  it("o microfone só abre depois de a chamada de antes acabar, e fecha na hora", async () => {
    let terminar!: () => void;
    const terminando = () => dmVoz.desligar.mockReturnValueOnce(new Promise((r) => { terminar = r; }));
    terminando();
    voz().join(CANAL as never, EU);
    await passa();
    expect(malha.definirMudo).not.toHaveBeenCalled();
    expect(malha.entrar).not.toHaveBeenCalled();
    terminar();
    await passa();
    expect(malha.definirMudo).toHaveBeenLastCalledWith(false);
    voz().leave();
    useVoiceStore.setState({ selfMuted: true });
    terminando();
    voz().join(CANAL as never, EU);
    expect(malha.definirMudo).toHaveBeenLastCalledWith(true);
    terminar();
  });

  it("o pedido já diz como o microfone e o som estão", async () => {
    useVoiceStore.setState({ selfMuted: true, selfDeafened: true });
    await entro();
    expect(nucleo.voiceJoin).toHaveBeenCalledExactlyOnceWith({ communityId: "c1", channelId: CANAL.id, muted: true, deafened: true });
  });

  it("a lista vem na resposta: quem foi calada por alguém já entra calada", async () => {
    await entro([{ keyHex: EU, muted: true, calado: true }, { keyHex: BIA }]);
    expect(voz().participants.map((p) => p.identityId)).toEqual([EU, BIA]);
    expect(voz().mudoImposto).toBe(true);
    expect(malha.definirMudoImpositivo).toHaveBeenLastCalledWith(true);
  });

  it("sair enquanto a chamada direta termina não abre a sala que foi largada", async () => {
    let terminar!: () => void;
    dmVoz.desligar.mockReturnValueOnce(new Promise((r) => { terminar = r; }));
    voz().join(CANAL as never, EU);
    voz().leave();
    terminar();
    await passa();
    expect(malha.entrar).not.toHaveBeenCalled();
  });

  it("a resposta de uma sala não preenche a outra, para onde a pessoa já foi", async () => {
    const respostas: Array<(r: unknown) => void> = [];
    nucleo.voiceJoin.mockImplementation(() => new Promise((r) => { respostas.push(r); }));
    voz().join(CANAL as never, EU);
    await passa();
    voz().join({ ...CANAL, id: "ch-2" } as never, EU);
    await passa();
    respostas[0]!({ sessionId: "s1", roster: [{ keyHex: EU }, { keyHex: CAIO }] });
    await passa();
    expect(voz().participants.map((p) => p.identityId)).toEqual([EU]);
    respostas[1]!({ sessionId: "s2", roster: [{ keyHex: EU }, { keyHex: BIA }] });
    await passa();
    expect(voz().participants.map((p) => p.identityId)).toEqual([EU, BIA]);
  });
});

describe("com a comunidade ainda abrindo", () => {
  const abrindo = () => nucleo.voiceJoin.mockReset().mockRejectedValue(recusa("E_NOT_READY"));

  it("o pedido se repete até ela abrir, sem a pessoa ver recusa nenhuma", async () => {
    abrindo();
    voz().join(CANAL as never, EU);
    await passa(1_400);
    expect(nucleo.voiceJoin).toHaveBeenCalledTimes(3);
    expect(voz().stage).toBe("connecting");
    nucleo.voiceJoin.mockResolvedValue({ sessionId: SESSAO, roster: [{ keyHex: EU }] });
    await passa(200);
    expect(malha.sessionId).toBe(SESSAO);
    expect(voz().stage).toBe("connected");
  });

  it("a que não abre em 15 s para de ser pedida, e diz", async () => {
    abrindo();
    voz().join(CANAL as never, EU);
    await passa(15_000);
    expect(voz().stage).toBe("connecting");
    await passa(1_000);
    const pedidos = nucleo.voiceJoin.mock.calls.length;
    expect(voz()).toMatchObject({ stage: "failed", semChamada: { por: "falha", adiantaTentar: true } });
    await passa(5_000);
    expect(nucleo.voiceJoin).toHaveBeenCalledTimes(pedidos);
  });

  it("quem desistiu não entra por insistência", async () => {
    abrindo();
    voz().join(CANAL as never, EU);
    await passa(100);
    voz().leave();
    await passa(5_000);
    expect(nucleo.voiceJoin).toHaveBeenCalledOnce();
  });

  it("outra recusa não se repete", async () => {
    nucleo.voiceJoin.mockReset().mockRejectedValue(recusa("E_CHANNEL_FULL"));
    voz().join(CANAL as never, EU);
    await passa(5_000);
    expect(nucleo.voiceJoin).toHaveBeenCalledOnce();
    expect(voz()).toMatchObject({ motivoDaFalha: "O canal está cheio.", semChamada: { por: "recusa", adiantaTentar: true } });
  });
});

describe("o que a sala conta", () => {
  it("a lista chega à tela, à malha e ao volume de cada um; a de outra sala e a de antes de entrar, não", async () => {
    lista([{ keyHex: EU }, { keyHex: CAIO }]);
    expect(malha.aplicarRoster).not.toHaveBeenCalled();
    await entro();
    eventos().aoChegarAudio(BIA, fluxo());
    const nova = [{ keyHex: EU }, { keyHex: BIA, semVez: true }];
    lista(nova);
    expect(malha.aplicarRoster).toHaveBeenCalledExactlyOnceWith(nova);
    // Fora da vez não se ouve aqui, mande o aplicativo dela o que mandar.
    expect(AudioFalso.todos[0]).toMatchObject({ muted: true });
    lista([{ keyHex: CAIO }], "outra-sala");
    malha.entrando = true;
    lista([{ keyHex: CAIO }]);
    malha.entrando = false;
    expect(malha.aplicarRoster).toHaveBeenCalledOnce();
    expect(voz().participants.map((p) => p.identityId)).toEqual([EU, BIA]);
  });

  it.each([
    ["E_CHANNEL_NOT_FOUND", "O canal desta chamada foi excluído.", false],
    ["E_COMMUNITY_ENDED", "Esta comunidade foi encerrada.", false],
    ["E_PERMISSION_DENIED", "Você não tem mais permissão para falar neste canal.", false],
    ["E_CHANNEL_FULL", "O canal está cheio.", true],
    ["E_TIMED_OUT", "Você recebeu um timeout e saiu da chamada. Dá para voltar quando ele acabar.", true],
  ])("tirada da sala por %s", async (code, motivo, adiantaTentar) => {
    await entro();
    avisa("voice.revoked", { sessionId: "outra", code });
    expect(voz().semChamada).toBeNull();
    avisa("voice.revoked", { sessionId: SESSAO, code });
    expect(voz()).toMatchObject({ stage: "failed", motivoDaFalha: motivo, semChamada: { por: "encerramento", adiantaTentar } });
    await passa();
    expect(malha.sair).toHaveBeenCalled();
  });

  it("os recados vão à malha, e a fila e a ocupação à tela", async () => {
    await entro();
    avisa("voice.signal", { peerKey: BIA, sdp: "x" });
    expect(malha.aplicarSinal).toHaveBeenCalledExactlyOnceWith({ peerKey: BIA, sdp: "x" });
    const fila = { channelId: CANAL.id, open: true, items: [], turn: null };
    avisa("voice.queueChanged", fila);
    expect(voz().fila).toEqual(fila);
    useCommunityStore.setState((s) => ({ remote: { ...s.remote, channels: { "ch-9": { ...CANAL, id: "ch-9" } as never } } }));
    avisa("voice.occupancyChanged", { channelId: "ch-9", firstKeys: [BIA, CAIO], count: 7 });
    expect(useCommunityStore.getState().remote.channels["ch-9"]).toMatchObject({ voiceParticipantIds: [BIA, CAIO], voiceParticipantCount: 7 });
  });
});

describe("a voz dos outros", () => {
  it("quem entra ensurdecido não ouve ninguém; voltar a ouvir abre todos", async () => {
    useVoiceStore.setState({ selfMuted: true, selfDeafened: true });
    await entro();
    eventos().aoChegarAudio(BIA, fluxo());
    expect(AudioFalso.todos[0]).toMatchObject({ muted: true });
    voz().toggleDeafen();
    expect(AudioFalso.todos[0]).toMatchObject({ muted: false });
  });

  it("cada pessoa toca no volume que tem aqui, e quem fecha a ligação deixa de tocar", async () => {
    useSettingsStore.getState().setVolumeDaPessoa("c1", BIA, 40);
    useSettingsStore.setState({ outputVolume: 50 });
    await entro();
    eventos().aoChegarAudio(BIA, fluxo());
    expect(AudioFalso.todos[0]!.volume).toBeCloseTo(0.2);
    eventos().aoMudarPar(BIA, "connected");
    expect(voz().participants.find((p) => p.identityId === BIA)?.connectionToMe).toBe("ok");
    eventos().aoMudarPar(BIA, "closed");
    expect(AudioFalso.todos[0]!.srcObject).toBeNull();
  });
});

describe("o que a chamada liga neste computador", () => {
  /** O computador que não dorme, e o relógio que mede a fala. */
  const ligados = () => ({ acordado: acordado.mock.lastCall?.[0] === true, relogios: vi.getTimerCount() });

  it("liga quando a sala aceita, e desliga ao sair", async () => {
    await entro();
    expect(ligados()).toEqual({ acordado: true, relogios: 1 });
    voz().leave();
    await passa();
    expect(ligados()).toEqual({ acordado: false, relogios: 0 });
  });

  it("sair antes de a sala responder não deixa nada ligado", async () => {
    let responde!: (r: unknown) => void;
    nucleo.voiceJoin.mockImplementationOnce(() => new Promise((r) => { responde = r; }));
    voz().join(CANAL as never, EU);
    await passa();
    voz().leave();
    responde({ sessionId: SESSAO, roster: [{ keyHex: EU }] });
    await passa();
    expect(ligados()).toEqual({ acordado: false, relogios: 0 });
  });

  it("a troca recusada desliga o que era da chamada anterior", async () => {
    await entro();
    nucleo.voiceJoin.mockRejectedValueOnce(recusa("E_CHANNEL_FULL"));
    voz().join({ ...CANAL, id: "cheio" } as never, EU);
    await passa();
    expect(ligados()).toEqual({ acordado: false, relogios: 0 });
  });
});

describe("quem está falando (§17.6)", () => {
  const ditos = () => nucleo.voiceSetSelf.mock.calls.map(([a]) => (a as { speaking?: boolean }).speaking).filter((s) => s !== undefined);
  beforeEach(async () => {
    await entro();
    nucleo.voiceSetSelf.mockClear();
  });

  it("a sala sabe quando começa e quando acaba, e não a cada pausa entre duas palavras", async () => {
    malha.nivelDeVoz.mockReturnValue(0.2);
    await passa(250);
    expect(ditos()).toEqual([true]);
    malha.nivelDeVoz.mockReturnValue(0);
    await passa(500);
    malha.nivelDeVoz.mockReturnValue(0.2);
    await passa(500);
    expect(ditos()).toEqual([true]);
    malha.nivelDeVoz.mockReturnValue(0);
    await passa(1_000);
    expect(ditos()).toEqual([true, false]);
  });

  it("calar-se apaga na hora, sem esperar a pausa", async () => {
    malha.nivelDeVoz.mockReturnValue(0.2);
    await passa(250);
    malha.vozAudivel = false;
    await passa(250);
    expect(ditos()).toEqual([true, false]);
  });

  it("um aviso por vez, e o que se perdeu é repetido", async () => {
    let responde!: () => void;
    nucleo.voiceSetSelf.mockImplementationOnce(() => new Promise((r) => { responde = () => r({}); }));
    malha.nivelDeVoz.mockReturnValue(0.2);
    await passa(1_000);
    expect(ditos()).toEqual([true]);
    responde();
    await passa(1_000);
    expect(ditos()).toEqual([true]);
    // A sala ainda me vê calada: o aviso não chegou a ela.
    lista([{ keyHex: EU, speaking: false }, { keyHex: BIA }]);
    await passa(250);
    expect(ditos()).toEqual([true, true]);
    nucleo.voiceSetSelf.mockRejectedValueOnce(recusa("E_SESSION_GONE"));
    lista([{ keyHex: EU, speaking: false }, { keyHex: BIA }]);
    await passa(500);
    expect(ditos()).toEqual([true, true, true, true]);
  });

  it("sem como medir, nada é dito; e a sensibilidade é a escolhida", async () => {
    malha.nivelDeVoz.mockReturnValue(null);
    await passa(1_000);
    malha.nivelDeVoz.mockReturnValue(0.1);
    useSettingsStore.setState({ sensibilidadeVoz: 0 });
    await passa(1_000);
    expect(ditos()).toEqual([]);
    useSettingsStore.setState({ sensibilidadeVoz: 100 });
    await passa(250);
    expect(ditos()).toEqual([true]);
  });
});

describe("a câmera (§17.2)", () => {
  const minha = () => voz().participants.find((p) => p.identityId === EU)?.cameraOn === true;
  const contou = () => nucleo.voiceSetSelf.mock.calls.map(([a]) => (a as { cameraOn?: boolean }).cameraOn).filter((c) => c !== undefined);
  let cam: Trilha;
  beforeEach(async () => {
    cam = trilha("video", "Webcam");
    captura.getUserMedia.mockImplementation(async () => fluxo(cam));
    await entro();
    nucleo.voiceSetSelf.mockClear();
    voz().toggleCamera();
    await passa();
    expect(minha()).toBe(true);
  });

  it("ligada, aparece no próprio quadro, vai à malha, e a sala fica sabendo; desligada, o contrário", async () => {
    expect(cameraLocal()).not.toBeNull();
    expect(malha.definirVideoLocal).toHaveBeenCalledExactlyOnceWith(cam);
    voz().toggleCamera();
    await passa();
    expect(cameraLocal()).toBeNull();
    expect(cam.stop).toHaveBeenCalled();
    expect(contou()).toEqual([true, false]);
  });

  it("a que o cabo puxou apaga o botão e o ícone dos outros, e diz o que houve", async () => {
    cam.onended?.();
    await passa();
    expect(minha()).toBe(false);
    expect(voz().erroDeCamera).toBe("A câmera foi desconectada.");
    expect(contou()).toEqual([true, false]);
    expect(cameraLocal()).toBeNull();
    expect(malha.removerVideoLocal).toHaveBeenCalledOnce();
  });

  it("trocada nas configurações, o quadro mostra a nova; a nova que não liga apaga o botão, com o motivo", () => {
    aqui.aoTrocarCamera(null);
    expect(cameraLocal()).toBe(aqui.camera.stream);
    expect(minha()).toBe(true);
    aqui.aoTrocarCamera("A câmera está em uso por outro aplicativo.");
    expect(minha()).toBe(false);
    expect(voz().erroDeCamera).toBe("A câmera está em uso por outro aplicativo.");
    expect(contou()).toEqual([true, false]);
  });

  it("a que o sistema negou diz por quê; a que ficou aberta depois de a pessoa sair é solta sem dizer nada", async () => {
    voz().toggleCamera();
    captura.getUserMedia.mockRejectedValueOnce(Object.assign(new Error("x"), { name: "NotAllowedError" }));
    voz().toggleCamera();
    await passa();
    expect(voz().erroDeCamera).toBe("O sistema não autorizou o acesso à câmera.");
    const antes = cam.stop.mock.calls.length;
    let responde!: (s: MediaStream) => void;
    captura.getUserMedia.mockImplementationOnce(() => new Promise((r) => { responde = r; }));
    voz().toggleCamera();
    await passa();
    voz().leave();
    responde(fluxo(cam));
    await passa();
    expect(cam.stop.mock.calls.length).toBeGreaterThan(antes);
    expect(voz().erroDeCamera).toBeNull();
    expect(cameraLocal()).toBeNull();
  });

  it("a de outra pessoa acende com a imagem; quando a imagem para, quem decide o ícone é a sala", () => {
    const dela = fluxo();
    const daBia = () => voz().participants.find((p) => p.identityId === BIA)?.cameraOn;
    eventos().aoChegarVideo(BIA, dela, trilha("video") as never, "camera");
    expect(cameraRecebida(BIA)).toBe(dela);
    expect(daBia()).toBe(true);
    eventos().aoSumirVideo(BIA, "camera");
    expect(cameraRecebida(BIA)).toBeNull();
    expect(daBia()).toBe(true);
    lista([{ keyHex: EU }, { keyHex: BIA, cameraOn: false }]);
    expect(daBia()).toBe(false);
  });
});

describe("a tela dos outros (§17.5)", () => {
  const anuncia = () => avisa("share.started", { sessionId: "dela", presenterKey: BIA, channelId: CANAL.id });
  const daBia = () => voz().shares.find((s) => s.presenterId === BIA);
  const chega = (s = fluxo()) => eventos().aoChegarVideo(BIA, s, trilha("video") as never, "tela");
  beforeEach(async () => {
    await entro();
    voz().setExpanded(false);
  });
  afterEach(() => avisa("share.stopped", { sessionId: "dela", presenterKey: BIA }));

  it("a tela só é pedida ao clicar, inclusive com a chamada recolhida", async () => {
    anuncia();
    chega();
    expect(nucleo.shareJoin).not.toHaveBeenCalled();
    expect(telaRecebida(BIA)).toBeNull();
    expect(voz().expanded).toBe(false);
    voz().alternarVideoRecebido("dela");
    await passa();
    expect(nucleo.shareJoin).toHaveBeenCalledExactlyOnceWith({ sessionId: "dela" });
    // Uma imagem que já vinha por esta linha conta de novo como chegada.
    expect(malha.rearmarVideo).toHaveBeenCalledExactlyOnceWith(BIA, "tela");
    expect(daBia()?.phase).toBe("starting");
    expect(voz().expanded).toBe(true);
    const imagem = fluxo();
    chega(imagem);
    expect(daBia()?.phase).toBe("live");
    expect(voz().expanded).toBe(true);
    expect(telaRecebida(BIA)).toBe(imagem);
    eventos().aoSumirVideo(BIA, "tela");
    expect(telaRecebida(BIA)).toBeNull();
  });

  it("a minha e a que ocultei não são pedidas", async () => {
    avisa("share.started", { sessionId: "minha", presenterKey: EU, channelId: CANAL.id });
    anuncia();
    voz().alternarVideoRecebido("dela");
    await passa();
    voz().alternarVideoRecebido("dela");
    nucleo.shareJoin.mockClear();
    anuncia();
    await passa();
    expect(nucleo.shareJoin).not.toHaveBeenCalled();
  });

  it("a que não se deixou abrir diz isso na tela daquela pessoa", async () => {
    nucleo.shareJoin.mockRejectedValueOnce(recusa("E_SESSION_GONE"));
    anuncia();
    voz().alternarVideoRecebido("dela");
    await passa();
    expect(daBia()).toMatchObject({ phase: "failed", motivoDaFalha: "Não foi possível entrar na transmissão." });
  });

  it("pela ajuda de outra pessoa a imagem não vem, e a espera diz por quê", async () => {
    malha.viaAjuda.mockReturnValue(true);
    anuncia();
    voz().alternarVideoRecebido("dela");
    await passa(10_000);
    expect(daBia()?.espera).toMatch(/passa pelo computador de outra pessoa/);
  });

  it("a que acabou sai da tela com a imagem dela", async () => {
    anuncia();
    voz().alternarVideoRecebido("dela");
    chega();
    avisa("share.stopped", { sessionId: "dela", presenterKey: BIA });
    expect(voz().shares).toEqual([]);
    expect(telaRecebida(BIA)).toBeNull();
  });
});

describe("a minha tela", () => {
  const minha = () => voz().shares.find((s) => s.presenterId === EU);
  const saude = (...viewers: object[]) => avisa("share.health", { sessionId: "minha", viewers });
  async function apresento(): Promise<void> {
    voz().startShare({ kind: "screen", audio: true });
    await passa();
    expect(minha()?.phase).toBe("live");
  }
  beforeEach(() => entro());

  it("o som vem sem o do próprio Uniduni, e a minha imagem aparece para mim", async () => {
    await apresento();
    expect(captura.getDisplayMedia).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      audio: expect.objectContaining({ restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false }),
    }));
    expect(telaDoApresentador()).not.toBeNull();
    voz().stopShare();
    await passa();
    expect(telaDoApresentador()).toBeNull();
  });

  it("quem pediu para ver e não recebe aparece nela", async () => {
    malha.enviarTrilha.mockReturnValue({ vivo: true, definirBitrateKbps: async () => undefined, estatisticas: async () => null, encerrar: async () => undefined });
    malha.viaAjuda.mockImplementation((par) => par === BIA);
    await apresento();
    saude({ key: BIA, rttMs: 0, lossPct: 0, quality: "balanced" }, { key: CAIO, rttMs: 20, lossPct: 0, quality: "low" });
    expect(minha()?.semCaminho).toEqual([BIA]);
    expect(minha()?.saude.map((v) => v.key)).toEqual([BIA, CAIO]);
    avisa("share.viewersChanged", { sessionId: "minha", viewerCount: 2 });
    expect(minha()?.viewerCount).toBe(2);
  });

  it("parada pelo botão do sistema, ou por eu ter perdido a permissão, ela acaba aqui também", async () => {
    const tela = trilha("video", "Tela 1");
    captura.getDisplayMedia.mockResolvedValueOnce(fluxo(tela));
    await apresento();
    tela.onended?.();
    await passa();
    expect(voz().shares).toEqual([]);
    await apresento();
    avisa("share.failed", { sessionId: "minha" });
    expect(minha()).toMatchObject({ phase: "failed", motivoDaFalha: "Você não pode mais compartilhar a tela neste canal." });
  });
});

describe("o Modo Música (§17.5)", () => {
  /** O navegador diz o mesmo erro para tudo; quem separa é o processo principal. */
  const naoCaptura = (desfecho: string | null, systemPicker = false) => {
    captura.getDisplayMedia.mockRejectedValue(Object.assign(new Error("Error starting capture"), { name: "AbortError" }));
    eletron.captureOutcome.mockResolvedValue(desfecho);
    eletron.captureSupport.mockResolvedValue({ screen: true, systemPicker });
  };
  beforeEach(() => entro());

  const vez = (keyHex: string | null, paused = false, tempo = 30_000) => avisa("voice.queueChanged", {
    channelId: CANAL.id, open: true, items: [], paused,
    turn: keyHex && { keyHex, endsAt: Date.now() + tempo, ...(paused && { pausedRemainingMs: tempo }) },
  });

  it("a música acompanha a pausa e o tempo extra, mas termina ao trocar de cantor", async () => {
    vez(null);
    await voz().toggleMusica();
    vez(BIA);
    await voz().toggleMusica();
    expect(nucleo.musicStart).not.toHaveBeenCalled();
    expect(captura.getDisplayMedia).not.toHaveBeenCalled();
    vez(EU);
    const anterior = trilha("audio");
    captura.getDisplayMedia.mockResolvedValueOnce(fluxo(anterior));
    voz().definirMusicaVolume(145);
    await voz().toggleMusica();
    vez(EU, true);
    vez(EU, false, 90_000);
    expect(voz().musicaAtiva).toBe(true);
    expect(malha.desativarMusica).not.toHaveBeenCalled();
    vez(BIA);
    expect(malha.desativarMusica).toHaveBeenCalledOnce();
    vez(EU);
    expect(voz()).toMatchObject({ musicaAtiva: false, musicaPendente: false, musicaVolume: 145, selfMuted: false });
    expect(captura.getDisplayMedia).toHaveBeenCalledOnce();
    await voz().toggleMusica();
    anterior.onended?.();
    expect(voz()).toMatchObject({ musicaAtiva: true, musicaErro: null });
    vez(null);
    expect(malha.desativarMusica).toHaveBeenCalledTimes(2);
  });

  it("não abre o seletor se a vez terminar durante a consulta ao sistema", async () => {
    vez(EU);
    eletron.captureSupport.mockImplementationOnce(async () => {
      vez(BIA);
      return { screen: true, systemPicker: true };
    });
    await voz().toggleMusica();
    expect(captura.getDisplayMedia).not.toHaveBeenCalled();
    expect(voz()).toMatchObject({ musicaAtiva: false, musicaPendente: false, musicaErro: null });
  });

  it("a resposta tardia do seletor da vez anterior não toca nem na minha próxima vez", async () => {
    vez(EU);
    let escolhe!: (s: MediaStream) => void;
    captura.getDisplayMedia.mockImplementationOnce(() => new Promise((r) => { escolhe = r; }));
    const pedido = voz().toggleMusica();
    await passa();
    vez(BIA);
    vez(EU);
    const som = trilha("audio");
    escolhe(fluxo(som));
    await pedido;
    expect(som.stop).toHaveBeenCalled();
    expect(malha.ativarMusica).not.toHaveBeenCalled();
    expect(voz()).toMatchObject({ musicaAtiva: false, musicaPendente: false, musicaErro: null });
  });

  it("encerrar o karaokê no canal encerra a captura e permite um novo pedido em voz comum", async () => {
    vez(EU);
    await voz().toggleMusica();
    lista([{ keyHex: EU, plateia: { chat: true, reacoes: true } }]);
    expect(voz().musicaAtiva).toBe(true);
    lista([{ keyHex: EU }]);
    expect(voz()).toMatchObject({ musicaAtiva: false, fila: null });
    await voz().toggleMusica();
    expect(voz().musicaAtiva).toBe(true);
  });

  it("declara antes de capturar, fica com o som e larga a imagem", async () => {
    const [imagem, som] = [trilha("video"), trilha("audio")];
    captura.getDisplayMedia.mockImplementationOnce(async () => {
      expect(eletron.declareCaptureSession).toHaveBeenCalledExactlyOnceWith({ sessionId: "musica", kind: "screen", mode: "music" });
      return fluxo(imagem, som);
    });
    await voz().toggleMusica();
    expect(voz()).toMatchObject({ musicaAtiva: true, musicaErro: null });
    expect(malha.ativarMusica).toHaveBeenCalledOnce();
    expect(imagem.stop).toHaveBeenCalled();
    expect(som.stop).not.toHaveBeenCalled();
    await voz().toggleMusica();
    expect(malha.desativarMusica).toHaveBeenCalledOnce();
  });

  it("o reforço da música chega à malha e o volume guardado vale ao ligar", async () => {
    voz().definirMusicaVolume(380);
    expect(malha.definirVolumeMusica).toHaveBeenLastCalledWith(3);
    voz().definirMusicaVolume(100);
    expect(malha.definirVolumeMusica).toHaveBeenLastCalledWith(1);
    voz().definirMusicaVolume(40);
    malha.definirVolumeMusica.mockClear();
    await voz().toggleMusica();
    expect(malha.definirVolumeMusica).toHaveBeenLastCalledWith(0.4);
  });

  it.each([
    ["E_PERMISSION_DENIED", /seu cargo não tem permissão/i],
    ["E_SESSION_GONE", /ainda não está pronta/i],
    // Sem resposta do núcleo, ninguém acusa o cargo da pessoa.
    ["E_TIMEOUT", /não foi possível capturar o som/i],
  ])("o núcleo recusou com %s, e nada é capturado", async (code, frase) => {
    nucleo.musicStart.mockRejectedValueOnce(recusa(code));
    await voz().toggleMusica();
    expect(voz().musicaErro).toMatch(frase);
    expect(captura.getDisplayMedia).not.toHaveBeenCalled();
  });

  it.each([
    ["seletor-cancelado", false],
    ["falha-no-caminho", true],
  ])("fechar a caixa do sistema é desistência, e não mostra erro (%s)", async (desfecho, caixa) => {
    naoCaptura(desfecho, caixa);
    await voz().toggleMusica();
    expect(voz()).toMatchObject({ musicaAtiva: false, musicaPendente: false, musicaErro: null });
  });

  it.each(["falha-no-caminho", "nucleo-negou", "musica-sem-tela", null])("a recusa (%s) aparece", async (desfecho) => {
    naoCaptura(desfecho);
    await voz().toggleMusica();
    expect(voz().musicaErro).toMatch(/não foi possível capturar o som/i);
  });

  it("a captura sem som, e a que não se mistura, são soltas e dizem por quê", async () => {
    const [imagem, som] = [trilha("video"), trilha("audio")];
    captura.getDisplayMedia.mockResolvedValueOnce(fluxo(imagem));
    await voz().toggleMusica();
    expect(voz().musicaErro).toMatch(/começou sem som/);
    expect(imagem.stop).toHaveBeenCalled();
    captura.getDisplayMedia.mockResolvedValueOnce(fluxo(som));
    malha.ativarMusica.mockReturnValueOnce(false);
    await voz().toggleMusica();
    expect(voz().musicaErro).toMatch(/misturar a música/);
    expect(som.stop).toHaveBeenCalled();
  });

  it("a que o sistema encerra desliga o modo", async () => {
    const som = trilha("audio");
    captura.getDisplayMedia.mockResolvedValueOnce(fluxo(som));
    await voz().toggleMusica();
    som.onended?.();
    expect(voz().musicaAtiva).toBe(false);
    expect(voz().musicaErro).toMatch(/o sistema encerrou a captura do som/);
  });

  it("a caixa respondida depois de a chamada acabar não toca em lugar nenhum, nem na sala seguinte", async () => {
    let escolhe!: (s: MediaStream) => void;
    captura.getDisplayMedia.mockImplementationOnce(() => new Promise((r) => { escolhe = r; }));
    const pedido = voz().toggleMusica();
    await passa();
    voz().leave();
    await entro();
    const som = trilha("audio");
    escolhe(fluxo(som));
    await pedido;
    expect(som.stop).toHaveBeenCalled();
    expect(malha.ativarMusica).not.toHaveBeenCalled();
    expect(voz()).toMatchObject({ musicaAtiva: false, musicaPendente: false, musicaErro: null });
  });

  describe("onde o sistema não entrega o próprio som", () => {
    const monitor = { kind: "audioinput", deviceId: "mon", label: "Monitor of Built-in Audio" };
    beforeEach(() => eletron.captureSupport.mockResolvedValue({ screen: false, systemPicker: false }));

    it("vale a entrada que a pessoa criou para isso, sem o tratamento da voz", async () => {
      const [permissao, som] = [trilha("audio"), trilha("audio")];
      captura.enumerateDevices.mockResolvedValueOnce([{ ...monitor, label: "" }]).mockResolvedValue([monitor]);
      captura.getUserMedia.mockResolvedValueOnce(fluxo(permissao)).mockResolvedValueOnce(fluxo(som));
      await voz().toggleMusica();
      expect(voz().musicaAtiva).toBe(true);
      // A primeira só serviu para o sistema dizer os nomes.
      expect(permissao.stop).toHaveBeenCalled();
      expect(captura.getUserMedia).toHaveBeenLastCalledWith({
        audio: { deviceId: { exact: "mon" }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      expect(captura.getDisplayMedia).not.toHaveBeenCalled();
    });

    it.each([
      ["não há nenhuma", async () => [{ kind: "audioinput", deviceId: "mic", label: "Microfone" }]],
      ["o sistema não deixa ver", async () => Promise.reject(new Error("x"))],
    ])("%s: o modo não existe ali, e a frase diz o que fazer", async (_o, lista) => {
      captura.enumerateDevices.mockImplementation(lista);
      await voz().toggleMusica();
      expect(voz().musicaErro).toMatch(/indisponível nesta plataforma/);
    });
  });
});

it("o que se grava é quem se ouve aqui e o que sai daqui", async () => {
  vi.stubGlobal("MediaStream", class {});
  await entro();
  const [dela, meu] = [new MediaStream(), new MediaStream()];
  eventos().aoChegarAudio(BIA, dela);
  expect(voz().consultarFluxos()).toEqual([dela]);
  malha.streamLocal = meu;
  expect(voz().consultarFluxos()).toEqual([dela, meu]);
});
