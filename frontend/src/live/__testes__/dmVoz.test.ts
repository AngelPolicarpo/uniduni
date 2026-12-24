/**
 * §31.15 — a chamada de uma conversa direta. B62 / §109.
 *
 * O que se afirma aqui é a **tabela de remoções** do lado do renderer, e cada caso nomeia a
 * peça de §17 que some. O WebRTC em si não entra: a `MalhaDeVoz` é a de §17.2 sem alteração,
 * e a evidência de duas pontas com mídia real é o smoke de §98.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  dmCallJoin: vi.fn<(id: string) => Promise<unknown>>(),
  dmCallLeave: vi.fn<(id: string) => Promise<unknown>>(),
  dmSignal: vi.fn<(a: unknown) => Promise<unknown>>(),
}));
const cliente = vi.hoisted(() => ({ subscribe: vi.fn() }));
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
const malha = vi.hoisted(() => ({
  entrar: vi.fn<(a: unknown) => Promise<unknown>>(),
  sair: vi.fn<() => Promise<unknown>>(),
  aplicarSinal: vi.fn<(a: unknown) => Promise<unknown>>(),
  aplicarIceServers: vi.fn<(a: unknown) => void>(),
  definirMudo: vi.fn<(m: boolean) => void>(),
  definirVideoLocal: vi.fn<(t: unknown, s: unknown) => Promise<void>>(),
  removerVideoLocal: vi.fn<() => Promise<void>>(),
  pares: vi.fn<() => string[]>(),
  enviarTrilha: vi.fn<(p: string, t: unknown, s: unknown) => Promise<unknown>>(),
  viaRelay: vi.fn<(p: string) => Promise<boolean>>(),
}));
/** §17.5/`T-41` — a declaração ao main. A ordem contra a captura é o que o teste afirma. */
const declarar = vi.hoisted(() => vi.fn<(a: unknown) => Promise<void>>());
/** A captura de vídeo, injetada: `CameraDaChamada` é a de produto, o dispositivo não é. */
const captura = vi.hoisted(() => ({
  getUserMedia: vi.fn<(c: unknown) => Promise<unknown>>(),
  getDisplayMedia: vi.fn<(c: unknown) => Promise<unknown>>(),
}));
/** O que o construtor da malha recebeu — é por onde a porta de §31.15 é inspecionada. */
const construida = vi.hoisted(() => ({ porta: null as unknown, eventos: null as unknown }));

vi.mock("../../ipc/api", () => ({ api, cliente }));
vi.mock("../../store/toastStore", () => ({ useToastStore: { getState: () => toast } }));
vi.mock("../voz", () => ({
  MalhaDeVoz: class {
    constructor(porta: unknown, _midia: unknown, eventos: unknown) {
      construida.porta = porta;
      construida.eventos = eventos;
    }
    entrar = malha.entrar;
    sair = malha.sair;
    aplicarSinal = malha.aplicarSinal;
    aplicarIceServers = malha.aplicarIceServers;
    definirMudo = malha.definirMudo;
    definirVideoLocal = malha.definirVideoLocal;
    removerVideoLocal = malha.removerVideoLocal;
    pares = malha.pares;
    enviarTrilha = malha.enviarTrilha;
    viaRelay = malha.viaRelay;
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
} from "../dmVoz";
import { cameraLocal, cameraRecebida } from "../cameraStreams";
import { telaDoApresentador, telaRecebida } from "../telaStreams";
import { TEXTO_SEM_ENDERECO_NA_DIRETA } from "../../features/dm/dmRegras";
import { useDmCallStore } from "../../store/dmCallStore";
import { useDmStore } from "../../store/dmStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useVoiceStore } from "../../store/voiceStore";

type Porta = {
  join(a: { communityId: string; channelId: string }): Promise<{
    sessionId: string;
    roster: Array<{ keyHex: string }>;
    tickets: unknown[];
    autorizacaoPorTransporte?: boolean;
  }>;
  signal(a: { peerKey: string; ticketId: string; sdp?: string; ice?: string }): Promise<unknown>;
};

const CONVERSA = "c".repeat(64);
const PAR = "b".repeat(64);

/** Uma trilha de vídeo falsa, com os três manipuladores que a DM usa como evidência. */
function trilhaFalsa(): MediaStreamTrack {
  return {
    kind: "video",
    label: "Câmera de teste",
    stop: vi.fn(),
    onended: null,
    onmute: null,
    onunmute: null,
  } as unknown as MediaStreamTrack;
}

function streamFalso(id: string, track: MediaStreamTrack): MediaStream {
  return {
    id,
    getVideoTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream;
}

/** Os eventos que `dmVoz` deu à malha — é por onde a trilha recebida é injetada. */
type Eventos = {
  aoChegarVideo: (
    peerHex: string,
    stream: MediaStream,
    track: MediaStreamTrack,
    origem: "camera" | "tela",
  ) => void;
  aoSumirVideo: (peerHex: string, origem: "camera" | "tela") => void;
};

/** Os assinantes registrados por `assinarDmVoz`, por tópico. */
function ouvinte(topic: string): (d: unknown) => void {
  const chamada = cliente.subscribe.mock.calls.find((c) => c[0] === topic);
  expect(chamada, `nenhum assinante de ${topic}`).toBeDefined();
  return (chamada as [string, (d: unknown) => void])[1];
}

beforeEach(() => {
  vi.clearAllMocks();
  useDmCallStore.getState().encerrou();
  useDmStore.setState({
    conversas: [
      { conversationId: CONVERSA, peer: { key: PAR, displayName: "Bia", handle: "@bia", avatarColor: 0 } } as never,
    ],
  });
  api.dmCallJoin.mockResolvedValue({
    sessionId: CONVERSA,
    peerKey: PAR,
    iceServers: [],
    peerOnCall: false,
  });
  api.dmCallLeave.mockResolvedValue({});
  api.dmSignal.mockResolvedValue({});
  malha.entrar.mockResolvedValue({ sessionId: CONVERSA, microfoneAusente: null });
  malha.sair.mockResolvedValue(undefined);
  malha.aplicarSinal.mockResolvedValue(undefined);
  malha.definirVideoLocal.mockResolvedValue(undefined);
  malha.removerVideoLocal.mockResolvedValue(undefined);
  captura.getUserMedia.mockImplementation(async () => streamFalso("local", trilhaFalsa()));
  captura.getDisplayMedia.mockImplementation(async () => {
    const v = trilhaFalsa();
    const a = { ...trilhaFalsa(), kind: "audio" } as unknown as MediaStreamTrack;
    return {
      id: "captura",
      getVideoTracks: () => [v],
      getAudioTracks: () => [a],
      getTracks: () => [v, a],
    } as unknown as MediaStream;
  });
  declarar.mockResolvedValue(undefined);
  malha.pares.mockReturnValue([PAR]);
  malha.enviarTrilha.mockResolvedValue({ encerrar: async () => undefined });
  malha.viaRelay.mockResolvedValue(false);
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: captura.getUserMedia,
      getDisplayMedia: captura.getDisplayMedia,
    },
  });
  vi.stubGlobal("window", { electron: { declareCaptureSession: declarar } });
});

describe("§31.15 — o que a porta de voz da DM NÃO leva", () => {
  it("a porta entrega roster de um e ticket nenhum, com a autorização vindo do transporte", async () => {
    const porta = construida.porta as Porta;
    const r = await porta.join({ communityId: CONVERSA, channelId: CONVERSA });
    // Ticket de mídia (§17.4): **NÃO REUTILIZADO**. A `remotePublicKey` do Noise é a
    // autorização, e sem a marca a malha recusaria todo sinal (passo 4 de §17.4).
    expect(r.tickets).toEqual([]);
    expect(r.autorizacaoPorTransporte).toBe(true);
    // Roster: **não existe**. Numa dupla ele é a própria conversa — uma entrada, sempre.
    expect(r.roster).toEqual([{ keyHex: PAR }]);
  });

  it("`dm.signal` sai sem `ticketId`: o campo não existe em §31.16.1", async () => {
    await chamar(CONVERSA);
    const porta = construida.porta as Porta;
    await porta.signal({ peerKey: PAR, ticketId: "irrelevante", sdp: "v=0" });
    expect(api.dmSignal).toHaveBeenCalledWith({ conversationId: CONVERSA, sdp: "v=0" });
    expect(api.dmSignal.mock.calls[0]?.[0]).not.toHaveProperty("ticketId");
    expect(api.dmSignal.mock.calls[0]?.[0]).not.toHaveProperty("peerKey");
  });
});

describe("§31.15 — a malha só sobe quando o outro atende (§99.13)", () => {
  it("chamar com o par fora deixa a conversa em `chamando`, sem microfone aberto", async () => {
    await chamar(CONVERSA);
    expect(useDmCallStore.getState().estado).toBe("chamando");
    // Subir aqui entregaria o STUN de terceiro ao agente na primeira coleta: numa DM quem
    // faz o papel do host é o par, e antes de ele atender o serviço dele não existe.
    expect(malha.entrar).not.toHaveBeenCalled();
  });

  it("o par atendendo sobe a malha", async () => {
    assinarDmVoz();
    await chamar(CONVERSA);
    ouvinte("dm.callState")({ conversationId: CONVERSA, peerKey: PAR, on: true, iceServers: [] });
    await vi.waitFor(() => expect(malha.entrar).toHaveBeenCalledTimes(1));
  });

  it("chamar quando o par JÁ está na chamada sobe a malha na hora", async () => {
    api.dmCallJoin.mockResolvedValue({ sessionId: CONVERSA, peerKey: PAR, iceServers: [], peerOnCall: true });
    await chamar(CONVERSA);
    expect(malha.entrar).toHaveBeenCalledTimes(1);
  });

  it("sem microfone na entrada, a chamada CONECTA em somente-escuta — com aviso, sem saída", async () => {
    // O defeito era `desligar()` no `catch`: sem mic não havia chamada. Agora o `entrar`
    // resolve com o motivo, e o motivo vira faixa — nunca `dmCallLeave`.
    api.dmCallJoin.mockResolvedValue({ sessionId: CONVERSA, peerKey: PAR, iceServers: [], peerOnCall: true });
    malha.entrar.mockResolvedValue({
      sessionId: CONVERSA,
      microfoneAusente: "O microfone escolhido não está mais disponível.",
    });
    await chamar(CONVERSA);
    const s = useDmCallStore.getState();
    expect(s.estado).toBe("na-chamada");
    expect(s.erroDeMicrofone).toBe("O microfone escolhido não está mais disponível.");
    expect(toast.showToast).not.toHaveBeenCalled();
    expect(api.dmCallLeave).not.toHaveBeenCalled();
  });

  it("o mic que morre no meio da chamada vira aviso local — a chamada não cai", async () => {
    api.dmCallJoin.mockResolvedValue({ sessionId: CONVERSA, peerKey: PAR, iceServers: [], peerOnCall: true });
    await chamar(CONVERSA);
    expect(useDmCallStore.getState().estado).toBe("na-chamada");
    (construida.eventos as { aoMicrofoneAusente: (m: string) => void }).aoMicrofoneAusente(
      "O microfone foi desconectado.",
    );
    const s = useDmCallStore.getState();
    expect(s.erroDeMicrofone).toBe("O microfone foi desconectado.");
    expect(s.estado).toBe("na-chamada");
    expect(api.dmCallLeave).not.toHaveBeenCalled();
  });
});

describe("§31.15 — `dm.callState` é a notificação que substitui o roster", () => {
  beforeEach(() => assinarDmVoz());

  it("o par ligando sem que eu tenha pedido nada põe a conversa em `recebendo`", () => {
    ouvinte("dm.callState")({ conversationId: CONVERSA, peerKey: PAR, on: true, iceServers: [] });
    const s = useDmCallStore.getState();
    expect(s.estado).toBe("recebendo");
    expect(s.conversationId).toBe(CONVERSA);
    expect(s.peerKey).toBe(PAR);
  });

  it("o par saindo diz que acabou, sem afirmar a causa: sair, cair e bloquear são indistinguíveis (L-28)", async () => {
    await chamar(CONVERSA);
    ouvinte("dm.callState")({ conversationId: CONVERSA, peerKey: PAR, on: false });
    await vi.waitFor(() => expect(useDmCallStore.getState().estado).toBe("fora"));
    expect(toast.showToast).toHaveBeenCalledWith("A chamada com Bia terminou.", "info");
  });

  it("quem desiste antes de eu atender deixa uma chamada perdida, com nome", async () => {
    ouvinte("dm.callState")({ conversationId: CONVERSA, peerKey: PAR, on: true, iceServers: [] });
    ouvinte("dm.callState")({ conversationId: CONVERSA, peerKey: PAR, on: false });
    await vi.waitFor(() => expect(useDmCallStore.getState().estado).toBe("fora"));
    expect(toast.showToast).toHaveBeenCalledWith("Chamada perdida de Bia.", "info");
  });

  it("a lista de ICE renovada numa chamada de pé não renegocia: `setConfiguration`, como §17.3", async () => {
    api.dmCallJoin.mockResolvedValue({ sessionId: CONVERSA, peerKey: PAR, iceServers: [], peerOnCall: true });
    await chamar(CONVERSA);
    useDmCallStore.getState().conectou();
    const servers = [{ urls: "stun:9.9.9.9:1" }];
    ouvinte("dm.callState")({ conversationId: CONVERSA, peerKey: PAR, on: true, iceServers: servers });
    expect(malha.aplicarIceServers).toHaveBeenCalledWith(servers);
  });
});

describe("§31.15 — sinal de outra conversa não entra na negociação corrente", () => {
  it("um `dm.signal` de conversa diferente é descartado", async () => {
    assinarDmVoz();
    await chamar(CONVERSA);
    ouvinte("dm.signal")({ conversationId: "a".repeat(64), peerKey: PAR, sdp: "v=0" });
    expect(malha.aplicarSinal).not.toHaveBeenCalled();
    ouvinte("dm.signal")({ conversationId: CONVERSA, peerKey: PAR, sdp: "v=0" });
    expect(malha.aplicarSinal).toHaveBeenCalledWith({ peerKey: PAR, ticketId: "", sdp: "v=0" });
  });
});

describe('§15.4 — "voz é uma só" vale numa DM', () => {
  it("chamar uma segunda conversa com uma chamada de pé é recusado, e nada é aberto", async () => {
    await chamar(CONVERSA);
    api.dmCallJoin.mockClear();
    await chamar("d".repeat(64));
    expect(api.dmCallJoin).not.toHaveBeenCalled();
    expect(toast.showToast).toHaveBeenCalledWith("Você já está numa chamada.", "error");
    expect(useDmCallStore.getState().conversationId).toBe(CONVERSA);
  });

  it("chamar numa DM com chamada de comunidade ativa encerra a chamada de comunidade automaticamente", async () => {
    useVoiceStore.setState({ channelId: "ch-comunidade" });
    const leaveSpy = vi.spyOn(useVoiceStore.getState(), "leave");
    await chamar(CONVERSA);
    expect(leaveSpy).toHaveBeenCalled();
    leaveSpy.mockRestore();
    useVoiceStore.setState({ channelId: null });
  });

  it("chamada de DM recebida com chamada de comunidade ativa é recusada no fio com toast (§15.4 / emenda 2026-09-09)", async () => {
    assinarDmVoz();
    useVoiceStore.setState({ channelId: "ch-comunidade" });
    ouvinte("dm.callState")({ conversationId: CONVERSA, peerKey: PAR, on: true });

    expect(api.dmCallLeave).toHaveBeenCalledWith(CONVERSA);
    expect(toast.showToast).toHaveBeenCalledWith(
      "Bia ligou, mas você já está numa chamada de voz.",
      "info",
    );
    expect(useDmCallStore.getState().estado).toBe("fora");
    useVoiceStore.setState({ channelId: null });
  });
});

describe("§8 1.1 — mudo e ensurdecer são preferência da instalação, também aqui", () => {
  beforeEach(() => {
    assinarDmVoz();
    api.dmCallJoin.mockResolvedValue({ sessionId: CONVERSA, peerKey: PAR, iceServers: [], peerOnCall: true });
  });
  afterEach(() => {
    useVoiceStore.setState({ selfMuted: false, selfDeafened: false });
    useSettingsStore.setState({ pttAtivo: false });
  });
  /** O último comando dado ao microfone, e se veio DEPOIS da captura, que o abre. */
  const microfone = () => {
    const ordem = malha.definirMudo.mock.invocationCallOrder.at(-1) ?? 0;
    expect(ordem).toBeGreaterThan(malha.entrar.mock.invocationCallOrder.at(-1) ?? 0);
    return malha.definirMudo.mock.calls.at(-1)?.[0] === true ? "cortado" : "aberto";
  };

  it("cortado na barra de usuário, a chamada nasce com ele cortado", async () => {
    useVoiceStore.setState({ selfMuted: true });
    await chamar(CONVERSA);
    expect(microfone()).toBe("cortado");
    expect(useDmCallStore.getState().mudo).toBe(true);
  });

  it("com \"segurar para falar\", o microfone só abre enquanto a tecla está apertada", async () => {
    // A preferência ficou aberta (o clique na barra, um desensurdecer): mesmo assim nasce cortado.
    useSettingsStore.setState({ pttAtivo: true });
    await chamar(CONVERSA);
    expect(microfone()).toBe("cortado");
    useVoiceStore.getState().aplicarPTT(true);
    expect(microfone()).toBe("aberto");
    useVoiceStore.getState().aplicarPTT(false);
    expect(microfone()).toBe("cortado");
  });

  it("o botão da chamada e o da barra são o mesmo interruptor, e nada disso vai ao par", async () => {
    await chamar(CONVERSA);
    expect(microfone()).toBe("aberto");
    definirMudo(true);
    expect(microfone()).toBe("cortado");
    expect(useVoiceStore.getState().selfMuted).toBe(true);
    useVoiceStore.getState().toggleMute();
    expect(microfone()).toBe("aberto");
    expect(useDmCallStore.getState().mudo).toBe(false);
    // §31.15 remove o roster; não existe `voiceState` numa DM, e um `dm.signal` com estado
    // de microfone seria mecanismo sem destinatário.
    expect(api.dmSignal).not.toHaveBeenCalled();
  });

  it("ensurdecer cala o par e corta o microfone; reativar devolve os dois", async () => {
    const tocando = { muted: false, volume: 1, dataset: {}, play: async () => {}, pause() {}, remove() {} };
    vi.stubGlobal("Audio", function Audio() { return tocando; });
    await chamar(CONVERSA);
    (construida.eventos as { aoChegarAudio: (p: string, s: unknown) => void }).aoChegarAudio(PAR, {});
    useVoiceStore.getState().toggleDeafen();
    expect(tocando.muted).toBe(true);
    expect(microfone()).toBe("cortado");
    useVoiceStore.getState().toggleDeafen();
    expect(tocando.muted).toBe(false);
    expect(microfone()).toBe("aberto");
  });

  it("desligar enquanto o microfone abre não deixa o app marcado como em chamada", async () => {
    const setVoiceActive = vi.fn();
    vi.stubGlobal("window", { electron: { setVoiceActive } });
    let abrir!: (r: unknown) => void;
    malha.entrar.mockReturnValueOnce(new Promise((ok) => { abrir = ok; }));
    const ligando = chamar(CONVERSA);
    await vi.waitFor(() => expect(malha.entrar).toHaveBeenCalled());
    await desligar();
    abrir({ sessionId: CONVERSA, microfoneAusente: null });
    await ligando;
    expect(setVoiceActive).not.toHaveBeenCalledWith(true);
    expect(useDmCallStore.getState().estado).toBe("fora");
  });
});

describe("chamar tem fim, e a falha tem saída", () => {
  afterEach(() => vi.useRealTimers());

  it("sem resposta em 60 s, a chamada termina sozinha: o outro lado toca em laço até alguém desistir", async () => {
    vi.useFakeTimers();
    await chamar(CONVERSA);
    vi.advanceTimersByTime(ESPERA_POR_RESPOSTA_MS - 1);
    expect(useDmCallStore.getState().estado).toBe("chamando");
    vi.advanceTimersByTime(1);
    expect(useDmCallStore.getState().estado).toBe("fora");
    expect(toast.showToast).toHaveBeenCalledWith("Bia: a chamada não foi atendida.", "info");
  });

  it("atendida, a espera não derruba a chamada que está de pé", async () => {
    assinarDmVoz();
    vi.useFakeTimers();
    await chamar(CONVERSA);
    ouvinte("dm.callState")({ conversationId: CONVERSA, peerKey: PAR, on: true, iceServers: [] });
    await vi.advanceTimersByTimeAsync(ESPERA_POR_RESPOSTA_MS * 2);
    expect(useDmCallStore.getState().estado).toBe("na-chamada");
  });

  it("a espera de uma chamada desligada não derruba a seguinte", async () => {
    vi.useFakeTimers();
    await chamar(CONVERSA);
    vi.advanceTimersByTime(40_000);
    await desligar();
    await chamar(CONVERSA);
    vi.advanceTimersByTime(40_000);
    expect(useDmCallStore.getState().estado).toBe("chamando");
  });

  it("entrar que falha não culpa o microfone", async () => {
    api.dmCallJoin.mockResolvedValue({ sessionId: CONVERSA, peerKey: PAR, iceServers: [], peerOnCall: true });
    malha.entrar.mockRejectedValue(new Error("sessão"));
    await chamar(CONVERSA);
    expect(useDmCallStore.getState().estado).toBe("fora");
    expect(toast.showToast).toHaveBeenCalledWith(
      "Não foi possível entrar na chamada com Bia. Tente de novo.",
      "error",
    );
  });
});

describe("§99 — o diagnóstico de uma chamada que não fechou", () => {
  const falhar = (motivo: string, codigo: string) =>
    (construida.eventos as { aoFalhar: (m: string, c: string) => void }).aoFalhar(motivo, codigo);

  it("não fala de quem hospeda a comunidade: numa conversa direta não há comunidade nem host", async () => {
    await chamar(CONVERSA);
    falhar("Sem endereço público: quem hospeda a comunidade não está alcançável.", "sem-endereco-publico");
    expect(useDmCallStore.getState().falha).toBe(TEXTO_SEM_ENDERECO_NA_DIRETA);
    expect(TEXTO_SEM_ENDERECO_NA_DIRETA).not.toMatch(/comunidade|host/i);
  });

  it("os outros motivos passam como a malha os escreveu", async () => {
    await chamar(CONVERSA);
    falhar("Os dois lados têm endereço público.", "furo-falhou");
    expect(useDmCallStore.getState().falha).toBe("Os dois lados têm endereço público.");
  });
});

describe("§31.15 — desligar", () => {
  it("sai da malha e avisa o núcleo; o estado volta a `fora`", async () => {
    await chamar(CONVERSA);
    await desligar();
    expect(malha.sair).toHaveBeenCalledTimes(1);
    expect(api.dmCallLeave).toHaveBeenCalledWith(CONVERSA);
    expect(useDmCallStore.getState().estado).toBe("fora");
  });
});


/* ─── §17.2 — a câmera na mesma malha, e a tela que não existe (B68) ───────── */

describe("§17.2 numa DM — a câmera é a MESMA malha da voz", () => {
  async function chamadaDePe(): Promise<void> {
    api.dmCallJoin.mockResolvedValue({
      sessionId: CONVERSA,
      peerKey: PAR,
      iceServers: [],
      peerOnCall: true,
    });
    await chamar(CONVERSA);
    useDmCallStore.getState().conectou();
  }

  it("ligar a câmera anexa a trilha à malha que já existe — nenhuma conexão nova", async () => {
    await chamadaDePe();
    await ligarCamera();
    // §17.2: voz e câmera na mesma `RTCPeerConnection`. Uma sessão nova seria a estrela de
    // §17.5, que numa DM não tem host que a autorize.
    expect(malha.definirVideoLocal).toHaveBeenCalledTimes(1);
    expect(useDmCallStore.getState().cameraLigada).toBe(true);
    expect(cameraLocal()).not.toBeNull();
  });

  it("ligar a câmera NÃO manda nada pelo fio: não há `voice.setSelf` numa DM", async () => {
    await chamadaDePe();
    api.dmSignal.mockClear();
    await ligarCamera();
    // §15.4 `voice.setSelf{cameraOn}` é aviso ao HOST, e §31.15 remove o host. A tabela
    // fechada de §31.8 não tem linha de câmera; inventá-la seria mecanismo sem destinatário.
    expect(api.dmSignal).not.toHaveBeenCalled();
  });

  it("a câmera não liga fora da chamada: antes do atendimento não há malha (§99.13)", async () => {
    await chamar(CONVERSA);
    expect(useDmCallStore.getState().estado).toBe("chamando");
    await ligarCamera();
    expect(malha.definirVideoLocal).not.toHaveBeenCalled();
    expect(useDmCallStore.getState().cameraLigada).toBe(false);
  });

  it("a câmera recusada pelo sistema vira motivo em português, e NÃO vira falha de chamada", async () => {
    await chamadaDePe();
    captura.getUserMedia.mockRejectedValue(
      Object.assign(new Error("negado"), { name: "NotAllowedError" }),
    );
    await ligarCamera();
    const s = useDmCallStore.getState();
    expect(s.erroDeCamera).toBe("O sistema não autorizou o acesso à câmera.");
    expect(s.cameraLigada).toBe(false);
    // O slot de `falha` é o de §99, e `faixaDeChamada` cola L-29 nele. Uma câmera negada
    // pelo SO ali mandaria a pessoa procurar defeito na rede.
    expect(s.falha).toBeNull();
  });

  it("desligar a chamada apaga a câmera: o dispositivo é desta máquina e ninguém o apaga por ela", async () => {
    await chamadaDePe();
    await ligarCamera();
    await desligar();
    expect(malha.removerVideoLocal).toHaveBeenCalled();
    expect(cameraLocal()).toBeNull();
    expect(useDmCallStore.getState().cameraLigada).toBe(false);
  });

  it("desligar só a câmera mantém a chamada de pé", async () => {
    await chamadaDePe();
    await ligarCamera();
    await desligarCamera();
    expect(useDmCallStore.getState().cameraLigada).toBe(false);
    expect(useDmCallStore.getState().estado).toBe("na-chamada");
    expect(api.dmCallLeave).not.toHaveBeenCalled();
  });
});

describe("§17.2 (emenda de 2026-09-03) — a origem vem do m-line, e é isso que dá tela à DM", () => {
  it("câmera e tela do par entram em lugares diferentes, sem `share.join` a consultar", () => {
    const eventos = construida.eventos as Eventos;
    const cam = trilhaFalsa();
    const tela = trilhaFalsa();
    eventos.aoChegarVideo(PAR, streamFalso("cam", cam), cam, "camera");
    eventos.aoChegarVideo(PAR, streamFalso("tela", tela), tela, "tela");

    // **É esta emenda que torna a tela possível aqui.** Sem ela, nada distinguiria as duas
    // numa dupla: a heurística da comunidade parte do `share.join`, que numa DM não existe.
    const s = useDmCallStore.getState();
    expect(s.parComCamera).toBe(true);
    expect(s.parComTela).toBe(true);
    expect(cameraRecebida(PAR)?.id).toBe("cam");
    expect(telaRecebida(PAR)?.id).toBe("tela");
  });

  it("a trilha parando é o ÚNICO sinal de que o par desligou — não há roster que o diga", () => {
    const eventos = construida.eventos as Eventos;
    const cam = trilhaFalsa();
    eventos.aoChegarVideo(PAR, streamFalso("cam", cam), cam, "camera");
    // §31.15 remove o roster, e nenhuma notificação de §31.8 declara câmera ou tela: não há
    // `voice.setSelf{cameraOn:false}` ecoado por host nenhum.
    eventos.aoSumirVideo(PAR, "camera");
    expect(useDmCallStore.getState().parComCamera).toBe(false);
    expect(cameraRecebida(PAR)).toBeNull();
  });

  it("a tela do par sumindo não apaga a câmera dele", () => {
    const eventos = construida.eventos as Eventos;
    const cam = trilhaFalsa();
    const tela = trilhaFalsa();
    eventos.aoChegarVideo(PAR, streamFalso("cam", cam), cam, "camera");
    eventos.aoChegarVideo(PAR, streamFalso("tela", tela), tela, "tela");
    eventos.aoSumirVideo(PAR, "tela");
    const s = useDmCallStore.getState();
    expect(s.parComTela).toBe(false);
    expect(s.parComCamera).toBe(true);
  });
});

describe("§31.15 (emenda de 2026-09-03) — a tela da DM é a malha de dois", () => {
  async function chamadaDePe(): Promise<void> {
    api.dmCallJoin.mockResolvedValue({
      sessionId: CONVERSA,
      peerKey: PAR,
      iceServers: [],
      peerOnCall: true,
    });
    await chamar(CONVERSA);
    useDmCallStore.getState().conectou();
  }

  it("o som é opt-in: o pedido leva `audio: false` a menos que a pessoa escolha", async () => {
    await chamadaDePe();
    await iniciarTela({ kind: "screen", audio: false });
    // §17.5 (emenda de 2026-09-03) — capturar o som de uma máquina não pode ser efeito
    // colateral de compartilhar a tela. O flag viaja na declaração, e o núcleo é quem
    // concede (§15.7); passá-lo sempre `true` tornaria o opt-in decorativo.
    expect(declarar).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
  });

  it("pedir com som declara `audio: true` — quem concede é o núcleo, não este lado", async () => {
    await chamadaDePe();
    await iniciarTela({ kind: "screen", audio: true });
    expect(declarar).toHaveBeenCalledWith(expect.objectContaining({ audio: true }));
  });

  it("o `conversationId` é o que se declara ao main: não há sessão de tela a citar", async () => {
    await chamadaDePe();
    await iniciarTela({ kind: "screen", audio: true });

    // §17.5/`T-41` — declarar ANTES de capturar continua obrigatório; o que muda é O QUE se
    // declara. Não há `share.start`, então não há `sessionId` de host: o escopo é a conversa,
    // a mesma substituição que `dm.callJoin` já faz.
    expect(declarar).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: CONVERSA, kind: "screen" }),
    );
    const ordem = declarar.mock.invocationCallOrder[0]!;
    expect(ordem).toBeLessThan(captura.getDisplayMedia.mock.invocationCallOrder[0]!);
  });

  it("a tela sobe pela conexão que a chamada já mantém, e o som dela junto", async () => {
    await chamadaDePe();
    await iniciarTela({ kind: "screen", audio: true });

    // Duas trilhas para o MESMO par: imagem e som. Não há segunda conexão, não há
    // `share.join` e não há ticket — a estrela de §17.5 com um espectador é esta malha.
    expect(malha.enviarTrilha).toHaveBeenCalledTimes(2);
    expect(malha.enviarTrilha.mock.calls.every((c) => c[0] === PAR)).toBe(true);
    expect(useDmCallStore.getState().telaLigada).toBe(true);
  });

  it("NENHUM comando de tela atravessa o núcleo — §31.8 não ganhou linha", async () => {
    await chamadaDePe();
    api.dmSignal.mockClear();
    await iniciarTela({ kind: "screen", audio: true });
    // A tela de uma DM não passa pelo núcleo em ponto nenhum: sem `share.start`, sem
    // `share.join`, sem `share.report`. O que existe é `replaceTrack` no m-line reservado.
    expect(api.dmSignal).not.toHaveBeenCalled();
  });

  it("não sobe fora da chamada: o m-line 2 vive numa conexão que ainda não existe", async () => {
    await chamar(CONVERSA);
    await iniciarTela({ kind: "screen", audio: true });
    expect(declarar).not.toHaveBeenCalled();
    expect(useDmCallStore.getState().telaLigada).toBe(false);
  });

  it("captura recusada vira motivo em português, e NÃO vira falha de chamada", async () => {
    await chamadaDePe();
    captura.getDisplayMedia.mockRejectedValue(
      Object.assign(new Error("negado"), { name: "NotAllowedError" }),
    );
    await iniciarTela({ kind: "screen", audio: true });
    const s = useDmCallStore.getState();
    expect(s.erroDeTela).toBe("A captura de tela não foi autorizada.");
    expect(s.telaLigada).toBe(false);
    // O slot de `falha` é o de §99, e `faixaDeChamada` cola L-29 nele.
    expect(s.falha).toBeNull();
  });

  it("no Electron, a recusa diz o motivo que o main deu (§17.5, emenda de 2026-12-22)", async () => {
    await chamadaDePe();
    const ponte = window.electron as unknown as Record<string, unknown>;
    ponte.captureOutcome = async () => "sem-fonte";
    captura.getDisplayMedia.mockRejectedValue(
      Object.assign(new Error("Invalid capture constraints"), { name: "AbortError" }),
    );
    await iniciarTela({ kind: "screen", audio: false });
    delete ponte.captureOutcome;
    expect(useDmCallStore.getState().erroDeTela).toBe("O sistema não ofereceu nada para transmitir.");
  });

  it("desistir na caixa do sistema não é erro, e leva embora o erro da tentativa anterior", async () => {
    await chamadaDePe();
    const ponte = window.electron as unknown as Record<string, unknown>;
    const desfecho = vi.fn(async () => "sem-fonte");
    ponte.captureOutcome = desfecho;
    captura.getDisplayMedia.mockRejectedValue(
      Object.assign(new Error("Invalid capture constraints"), { name: "AbortError" }),
    );
    await iniciarTela({ kind: "screen", audio: false });
    expect(useDmCallStore.getState().erroDeTela).not.toBeNull();
    desfecho.mockResolvedValue("seletor-cancelado");
    await iniciarTela({ kind: "screen", audio: false });
    delete ponte.captureOutcome;
    expect(useDmCallStore.getState().erroDeTela).toBeNull();
    expect(useDmCallStore.getState().telaLigada).toBe(false);
  });

  it("a fonte escolhida é a que se declara ao main", async () => {
    await chamadaDePe();
    await iniciarTela({ kind: "window", sourceId: "window:7:0", audio: false });
    expect(declarar).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "window", sourceId: "window:7:0" }),
    );
  });

  it("o som do próprio Uniduni fica de fora do som da tela", async () => {
    await chamadaDePe();
    await iniciarTela({ kind: "screen", audio: true });
    expect(captura.getDisplayMedia).toHaveBeenCalledWith(
      expect.objectContaining({ audio: { restrictOwnAudio: true }, systemAudio: "include" }),
    );
  });

  /* §17.3 — emenda de 2026-12-22: numa dupla, não ter caminho é não ter transmissão. */

  it("pelo relay, diz que a tela não vai ANTES de perguntar qual", async () => {
    await chamadaDePe();
    malha.viaRelay.mockResolvedValue(true);
    await iniciarTela({ kind: "screen", audio: false });
    expect(captura.getDisplayMedia).not.toHaveBeenCalled();
    expect(useDmCallStore.getState().erroDeTela).toMatch(/só vai por conexão direta/);
    expect(useDmCallStore.getState().telaLigada).toBe(false);
  });

  it("captura que não achou a quem ir para, em vez de ficar no ar para ninguém", async () => {
    await chamadaDePe();
    const track = trilhaFalsa();
    captura.getDisplayMedia.mockResolvedValue({ ...streamFalso("captura", track), getAudioTracks: () => [] });
    malha.enviarTrilha.mockResolvedValue(null);
    await iniciarTela({ kind: "screen", audio: false });
    expect(track.stop).toHaveBeenCalled();
    expect(useDmCallStore.getState().telaLigada).toBe(false);
    expect(useDmCallStore.getState().erroDeTela).toMatch(/não chegou a ser enviada/i);
  });

  /** Uma caixa do sistema aberta, que o teste responde quando quiser. */
  function caixaAberta() {
    const track = trilhaFalsa();
    let escolher!: () => void;
    captura.getDisplayMedia.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          escolher = () => resolve({ ...streamFalso("captura", track), getAudioTracks: () => [] });
        }),
    );
    return { track, escolher: () => escolher() };
  }

  it("desligar com a caixa do sistema aberta: escolher depois não captura nada", async () => {
    await chamadaDePe();
    const caixa = caixaAberta();
    const pedido = iniciarTela({ kind: "screen", audio: false });
    await vi.waitFor(() => expect(captura.getDisplayMedia).toHaveBeenCalled());
    await desligar();
    caixa.escolher();
    await pedido;
    expect(caixa.track.stop).toHaveBeenCalled();
    expect(malha.enviarTrilha).not.toHaveBeenCalled();
    const s = useDmCallStore.getState();
    expect([s.telaLigada, s.erroDeTela]).toEqual([false, null]);
    expect(telaDoApresentador()).toBeNull();
  });

  it("desligar antes de a caixa abrir: ela nem abre", async () => {
    await chamadaDePe();
    let declarada!: () => void;
    declarar.mockImplementationOnce(() => new Promise((resolve) => { declarada = resolve; }));
    const pedido = iniciarTela({ kind: "screen", audio: false });
    await vi.waitFor(() => expect(declarar).toHaveBeenCalled());
    await desligar();
    declarada();
    await pedido;
    expect(captura.getDisplayMedia).not.toHaveBeenCalled();
  });

  it("desligar enquanto o m-line negocia encerra o envio que chega atrasado", async () => {
    await chamadaDePe();
    const encerrar = vi.fn(async () => undefined);
    let abrir!: () => void;
    malha.enviarTrilha.mockImplementationOnce(
      () => new Promise((resolve) => { abrir = () => resolve({ encerrar }); }),
    );
    const pedido = iniciarTela({ kind: "screen", audio: false });
    await vi.waitFor(() => expect(malha.enviarTrilha).toHaveBeenCalled());
    await desligar();
    abrir();
    await pedido;
    expect(encerrar).toHaveBeenCalled();
    expect(useDmCallStore.getState().telaLigada).toBe(false);
  });

  it("recomeçar com a caixa velha aberta: vale a nova, e a velha é descartada", async () => {
    await chamadaDePe();
    const velha = caixaAberta();
    const primeiro = iniciarTela({ kind: "screen", audio: false });
    await vi.waitFor(() => expect(captura.getDisplayMedia).toHaveBeenCalledTimes(1));
    await iniciarTela({ kind: "screen", audio: false });
    const noAr = telaDoApresentador();
    expect(noAr).not.toBeNull();
    velha.escolher();
    await primeiro;
    expect(velha.track.stop).toHaveBeenCalled();
    expect(telaDoApresentador()).toBe(noAr);
    expect(useDmCallStore.getState().telaLigada).toBe(true);
  });

  it("desligar a chamada para a captura: o indicador do sistema não fica aceso para ninguém", async () => {
    await chamadaDePe();
    await iniciarTela({ kind: "screen", audio: true });
    await desligar();
    expect(useDmCallStore.getState().telaLigada).toBe(false);
    expect(telaDoApresentador()).toBeNull();
  });
});
