/**
 * §11, B7 — cada pessoa da chamada tem o seu estado de conexão, e ele chega à tela mesmo quando o
 * navegador não emite evento nenhum (correção de 2026-12-22).
 *
 * O prazo de L-11 é da chamada e se desarma no primeiro par que conecta. Quem ficasse para trás
 * parado em `new`, sem resposta da outra ponta, aparecia na grade como quem está calado.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useVoiceStore } from "../../store/voiceStore";
import { MalhaDeVoz } from "../voz";
import type { PortaDeVoz, TicketNoFio } from "../voz";

const ANA = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CAIO = "cc".repeat(32);
const PRAZO = 20_000;

class PcParado {
  connectionState: RTCPeerConnectionState = "new";
  signalingState = "stable";
  iceGatheringState = "complete";
  localDescription: unknown = null;
  remoteDescription = null;
  onconnectionstatechange: (() => void) | null = null;
  addTransceiver() {
    return { sender: { replaceTrack: async () => undefined, getParameters: () => ({ encodings: [{}] }), setParameters: async () => undefined }, receiver: { track: null } };
  }
  getTransceivers() { return []; }
  async createOffer() { return { type: "offer", sdp: "v=0" }; }
  async setLocalDescription(d: unknown) {
    this.localDescription = d;
    this.signalingState = "have-local-offer";
  }
  async getStats() { return new Map(); }
  restartIce() {}
  setConfiguration() {}
  close() {}
  ir(estado: RTCPeerConnectionState) {
    this.connectionState = estado;
    this.onconnectionstatechange?.();
  }
}

const ticket = (peerB: string) =>
  ({ sessionId: "s", channelId: "c", peerA: ANA, peerB, expiresAt: Date.now() + 3_600_000, sig: "ab".repeat(24) }) as unknown as TicketNoFio;

function chamada(roster: string[]) {
  const pcs: PcParado[] = [];
  const estados: Array<[string, string]> = [];
  const aoFalhar = vi.fn();
  const trilha = { kind: "audio", enabled: true, stop: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() };
  const malha = new MalhaDeVoz(
    {
      join: async () => ({
        sessionId: "s", roster: roster.map((keyHex) => ({ keyHex })), iceServers: [],
        tickets: [BIA, CAIO].map(ticket),
      }),
      leave: async () => undefined,
      signal: async () => undefined,
    } as unknown as PortaDeVoz,
    {
      capturar: async () => ({ getTracks: () => [trilha], getAudioTracks: () => [trilha] }) as unknown as MediaStream,
      conexao: () => { const pc = new PcParado(); pcs.push(pc); return pc as unknown as RTCPeerConnection; },
    },
    { aoFalhar, aoMudarPar: (p, e) => estados.push([p, e]), aoChegarAudio: vi.fn(), aoSair: vi.fn(), aoMicrofoneAusente: vi.fn() },
  );
  const de = (quem: string) => estados.filter(([p]) => p === quem).map(([, e]) => e);
  return { malha, pcs, de, aoFalhar, entrar: () => malha.entrar({ communityId: "k", channelId: "c", euHex: ANA, microfoneId: "default", agora: Date.now() }) };
}

describe("a malha diz o estado de cada par", () => {
  let viva: MalhaDeVoz | null = null;
  beforeEach(() => vi.useFakeTimers());
  afterEach(async () => {
    await viva?.sair();
    vi.useRealTimers();
  });

  it("quem entra é anunciado como chegando antes de qualquer evento do navegador", async () => {
    const c = chamada([ANA, BIA]);
    viva = c.malha;
    await c.entrar();
    expect(c.de(BIA)).toEqual(["new"]);
  });

  it("com a chamada de pé, quem não conecta em 20 s fica sem conexão; os outros seguem", async () => {
    const c = chamada([ANA, BIA, CAIO]);
    viva = c.malha;
    await c.entrar();
    c.pcs[0]!.ir("connected");
    await vi.advanceTimersByTimeAsync(PRAZO - 1);
    expect(c.de(CAIO)).toEqual(["new"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(c.de(CAIO)).toEqual(["new", "failed"]);
    expect(c.de(BIA)).toEqual(["new", "connected"]);
    // A falha é daquele par: a chamada inteira não falhou.
    expect(c.aoFalhar).not.toHaveBeenCalled();
  });

  it("o prazo vale para quem chega depois, e conectar o desarma", async () => {
    const c = chamada([ANA, BIA]);
    viva = c.malha;
    await c.entrar();
    c.pcs[0]!.ir("connected");
    c.malha.aplicarRoster([ANA, BIA, CAIO].map((keyHex) => ({ keyHex })));
    await vi.advanceTimersByTimeAsync(PRAZO - 1);
    c.pcs[1]!.ir("connected");
    await vi.advanceTimersByTimeAsync(PRAZO * 2);
    expect(c.de(CAIO)).toEqual(["new", "connected"]);
  });

  it("quem saiu no meio do prazo não vira uma falha atrasada", async () => {
    const c = chamada([ANA, BIA, CAIO]);
    viva = c.malha;
    await c.entrar();
    c.pcs[0]!.ir("connected");
    c.malha.aplicarRoster([ANA, BIA].map((keyHex) => ({ keyHex })));
    await vi.advanceTimersByTimeAsync(PRAZO * 2);
    expect(c.de(CAIO)).toEqual(["new", "closed"]);
  });
});

describe("o store guarda o estado de cada pessoa", () => {
  const CANAL = { id: "ch", communityId: "k", name: "sala", type: "voice", categoryId: "cat" };
  const daBia = () => useVoiceStore.getState().participants.find((p) => p.identityId.toLowerCase() === BIA)?.connectionToMe;

  beforeEach(() => {
    useVoiceStore.getState().configurarVoz(null);
    useVoiceStore.getState().join(CANAL as never, ANA);
  });
  afterEach(() => useVoiceStore.getState().leave());

  it("a conexão que muda antes de o roster chegar não se perde", () => {
    useVoiceStore.getState().aplicarEstadoDoPar(BIA, "connecting");
    useVoiceStore.getState().aplicarRoster([{ keyHex: ANA }, { keyHex: BIA }]);
    expect(daBia()).toBe("connecting");
  });

  describe("a chamada seguinte não herda a falha da anterior", () => {
    const outra = { ...CANAL, id: "ch2" };
    beforeEach(() => {
      useVoiceStore.getState().aplicarRoster([{ keyHex: ANA }, { keyHex: BIA }]);
      useVoiceStore.getState().aplicarEstadoDoPar(BIA, "failed");
      expect(daBia()).toBe("failed");
    });
    // O roster da chamada nova chega antes de a malha abrir o par com ela.
    const chegaORoster = () => useVoiceStore.getState().aplicarRoster([{ keyHex: ANA }, { keyHex: BIA }]);

    it("saindo e entrando de novo", () => {
      useVoiceStore.getState().leave();
      useVoiceStore.getState().join(outra as never, ANA);
      chegaORoster();
      expect(daBia()).toBe("ok");
    });

    it("trocando de canal direto", () => {
      useVoiceStore.getState().join(outra as never, ANA);
      chegaORoster();
      expect(daBia()).toBe("ok");
    });

    it("com a conexão antiga fechada só depois de a nova chamada começar, e na volta de uma queda", () => {
      // A malha fecha os pares antigos dentro de `entrar`, depois de o store já ter trocado.
      useVoiceStore.setState({ participants: [] });
      useVoiceStore.getState().aplicarEstadoDoPar(BIA, null);
      chegaORoster();
      expect(daBia()).toBe("ok");
    });
  });

  it("com o microfone ainda abrindo, quem está na sala aparece conectando, e não calado", () => {
    useVoiceStore.getState().configurarVoz({
      entrar: () => new Promise(() => {}), sair: async () => undefined, mudarSelf: () => undefined,
      definirMudo: () => undefined, definirVolume: () => undefined, fluxosParaGravacao: () => [],
    } as never);
    useVoiceStore.getState().join(CANAL as never, ANA);
    useVoiceStore.getState().aplicarRoster([{ keyHex: ANA }]);
    expect(useVoiceStore.getState().stage).toBe("connected");
    useVoiceStore.getState().aplicarRoster([{ keyHex: ANA }, { keyHex: BIA }]);
    expect(daBia()).toBe("connecting");
  });

  it("a chave do roster em outra caixa é a mesma pessoa", () => {
    useVoiceStore.getState().aplicarRoster([{ keyHex: ANA }, { keyHex: BIA.toUpperCase() }]);
    useVoiceStore.getState().aplicarEstadoDoPar(BIA, "failed");
    expect(daBia()).toBe("failed");
  });
});
