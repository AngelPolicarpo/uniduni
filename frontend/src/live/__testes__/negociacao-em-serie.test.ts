/**
 * §17.2/§17.4 — uma negociação por vez em cada par (correção de 2026-12-22).
 *
 * O duplo de `voz.test.ts` aceita qualquer descrição em qualquer estado, e por isso não vê esta
 * corrida. O daqui tem as duas coisas que a decidem no navegador: a fila de operações da conexão,
 * em que cada passo leva tempo, e o erro de estado de quem chega fora de hora.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { MalhaDeVoz } from "../voz";
import type { PortaDeVoz, TicketNoFio } from "../voz";

/** Quem oferta primeiro é a chave menor (`souOIniciador`). */
const ANA = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CAIO = "cc".repeat(32);

const passar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));
/** Operações feitas e sinais entregues. Um tempo fixo não bastava com a máquina ocupada. */
let movimento = 0;
async function assentar(): Promise<void> {
  for (let antes = -1, paradas = 0; paradas < 3; ) {
    await passar(15);
    paradas = movimento === antes ? paradas + 1 : 0;
    antes = movimento;
  }
}

function foraDeHora(operacao: string, estado: string): Error {
  return Object.assign(new Error(`${operacao} em ${estado}`), { name: "InvalidStateError" });
}

let serie = 0;

class PcFiel {
  connectionState = "new";
  signalingState = "stable";
  iceGatheringState = "complete";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  onsignalingstatechange: (() => void) | null = null;
  readonly candidatos: unknown[] = [];
  respostasCriadas = 0;
  readonly #tx: Array<Record<string, unknown>> = [];
  readonly #id = ++serie;
  #versao = 0;
  #assentada: { local: RTCSessionDescriptionInit | null; remota: RTCSessionDescriptionInit | null } = { local: null, remota: null };
  #cadeia: Promise<unknown> = Promise.resolve();

  #operar<T>(passo: () => T): Promise<T> {
    const vez = this.#cadeia.then(async () => {
      await passar();
      movimento++;
      if (this.signalingState === "closed") throw foraDeHora("operação", "closed");
      return passo();
    });
    this.#cadeia = vez.catch(() => undefined);
    return vez;
  }
  #mudar(estado: string): void {
    if (this.signalingState === estado) return;
    this.signalingState = estado;
    this.onsignalingstatechange?.();
  }
  #descrever(type: "offer" | "answer"): RTCSessionDescriptionInit {
    return { type, sdp: `v=0\r\no=- ${this.#id} ${++this.#versao} IN IP4 127.0.0.1\r\n` };
  }
  addTransceiver(_tipo: string, init?: { direction?: string }) {
    const sender = { track: null as unknown, replaceTrack: async (t: unknown) => { sender.track = t; }, getParameters: () => ({ encodings: [{}] }), setParameters: async () => undefined };
    const t = { mid: String(this.#tx.length), direction: init?.direction ?? "sendrecv", sender, receiver: { track: null } };
    this.#tx.push(t);
    return t;
  }
  getTransceivers() { return this.#tx; }
  createOffer() { return this.#operar(() => this.#descrever("offer")); }
  createAnswer() {
    return this.#operar(() => {
      if (this.signalingState !== "have-remote-offer") throw foraDeHora("createAnswer", this.signalingState);
      this.respostasCriadas++;
      return this.#descrever("answer");
    });
  }
  setLocalDescription(d: RTCSessionDescriptionInit) {
    return this.#operar(() => {
      const permitido = d.type === "answer" ? ["have-remote-offer"] : d.type === "rollback" ? ["have-local-offer", "have-remote-offer"] : ["stable", "have-local-offer"];
      if (!permitido.includes(this.signalingState)) throw foraDeHora(`setLocalDescription(${d.type})`, this.signalingState);
      if (d.type === "rollback") {
        this.localDescription = this.#assentada.local;
        this.remoteDescription = this.#assentada.remota;
        return this.#mudar("stable");
      }
      this.localDescription = d;
      if (d.type === "answer") this.#assentada = { local: d, remota: this.remoteDescription };
      this.#mudar(d.type === "offer" ? "have-local-offer" : "stable");
    });
  }
  setRemoteDescription(d: RTCSessionDescriptionInit) {
    return this.#operar(() => {
      const permitido = d.type === "answer" ? ["have-local-offer"] : ["stable", "have-remote-offer"];
      if (!permitido.includes(this.signalingState)) throw foraDeHora(`setRemoteDescription(${d.type})`, this.signalingState);
      if (this.#tx.length === 0) for (const k of ["audio", "video", "video", "audio"]) this.addTransceiver(k, { direction: "recvonly" });
      this.remoteDescription = d;
      if (d.type === "answer") this.#assentada = { local: this.localDescription, remota: d };
      this.#mudar(d.type === "offer" ? "have-remote-offer" : "stable");
    });
  }
  async addIceCandidate(c: unknown) { this.candidatos.push(c); }
  async getStats() { return new Map(); }
  restartIce() {}
  setConfiguration() {}
  close() { this.signalingState = "closed"; this.connectionState = "closed"; }
}

const trilha = (kind: string) => ({ kind, enabled: true, stop: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() });
const microfone = () => {
  const t = trilha("audio");
  return { getTracks: () => [t], getAudioTracks: () => [t] } as unknown as MediaStream;
};
const ticket = (a: string, b: string): TicketNoFio =>
  ({ sessionId: "s", channelId: "c", peerA: a, peerB: b, expiresAt: Date.now() + 60_000, sig: "ab".repeat(24) }) as unknown as TicketNoFio;

type Sinal = Parameters<PortaDeVoz["signal"]>[0];

/** Uma ponta. `enviar` decide o que acontece com o que ela manda. */
function ponta(eu: string, roster: string[], enviar: (s: Sinal) => Promise<void>, semRoster = false, capturar = async () => microfone()) {
  const pcs: PcFiel[] = [];
  const estados: string[] = [];
  const malha = new MalhaDeVoz(
    {
      join: async () => ({
        sessionId: "s", roster: roster.map((keyHex) => ({ keyHex })), iceServers: [],
        tickets: semRoster ? [] : roster.filter((k) => k !== eu).map((k) => ticket(eu, k)),
        ...(semRoster ? { presencaPelaDirecao: true, autorizacaoPorTransporte: true } : {}),
      }),
      leave: async () => undefined,
      signal: enviar,
    } as unknown as PortaDeVoz,
    { capturar, conexao: () => { const pc = new PcFiel(); pcs.push(pc); return pc as unknown as RTCPeerConnection; } },
    { aoFalhar: vi.fn(), aoMudarPar: (_p, e) => estados.push(e), aoChegarAudio: vi.fn(), aoSair: vi.fn(), aoMicrofoneAusente: vi.fn() },
  );
  return { malha, pcs, estados, entrar: () => malha.entrar({ communityId: "k", channelId: "c", euHex: eu, microfoneId: "default", agora: Date.now() }) };
}

/** Ana e Bia ligadas por um cano. `vezes` entrega cada descrição mais de uma vez, de uma vez só. */
function ligadas({ vezes = 1, atraso = 0, semRoster = false, anaSozinha = false } = {}) {
  const erros: string[] = [];
  const descricoes = { ana: new Set<string>(), bia: new Set<string>() };
  const cano = (de: string, nome: "ana" | "bia", destino: () => MalhaDeVoz) => async (s: Sinal) => {
    const desc = s.sdp === undefined ? null : (JSON.parse(s.sdp) as { type: string; sdp: string });
    if (desc !== null) descricoes[nome].add(`${desc.type} ${/^o=.*$/m.exec(desc.sdp)![0]}`);
    setTimeout(() => {
      movimento++;
      for (let i = 0; i < (desc === null ? 1 : vezes); i++) {
        destino().aplicarSinal({ ...s, peerKey: de }).catch((e: Error) => erros.push(e.message));
      }
    }, atraso);
  };
  const ana = ponta(ANA, anaSozinha ? [ANA] : [ANA, BIA], cano(ANA, "ana", () => bia.malha), semRoster);
  const bia = ponta(BIA, [ANA, BIA], cano(BIA, "bia", () => ana.malha), semRoster);
  const so = (nome: "ana" | "bia", tipo: string) => [...descricoes[nome]].filter((d) => d.startsWith(tipo));
  return { ana, bia, erros, so };
}

const vivas: MalhaDeVoz[] = [];
afterEach(async () => {
  for (const m of vivas.splice(0)) await m.sair();
});

describe("uma negociação por vez em cada par (§17.2, correção de 2026-12-22)", () => {
  it.each([0, 1, 2])("tickets renovados no meio da oferta (+%i ms) não geram uma segunda oferta", async (intervalo) => {
    const { ana, bia, erros, so } = ligadas({ anaSozinha: true });
    vivas.push(ana.malha, bia.malha);
    await ana.entrar();
    await bia.entrar();
    // O que o núcleo faz quando alguém entra: o roster na hora, os tickets a cada mudança dele.
    ana.malha.aplicarRoster([{ keyHex: ANA }, { keyHex: BIA }]);
    ana.malha.aplicarTickets([ticket(ANA, BIA)], Date.now());
    if (intervalo > 0) await passar(intervalo);
    ana.malha.aplicarTickets([ticket(ANA, BIA)], Date.now());
    await assentar();

    expect(so("ana", "offer")).toHaveLength(1);
    expect(so("bia", "answer")).toHaveLength(1);
    expect(erros).toEqual([]);
    expect(ana.estados).not.toContain("failed");
    expect([ana.pcs[0]!.signalingState, bia.pcs[0]!.signalingState]).toEqual(["stable", "stable"]);
  });

  it("a mesma oferta duas vezes na mesma rajada tem uma resposta só, e a resposta em dobro não é erro", async () => {
    const { ana, bia, erros, so } = ligadas({ vezes: 2 });
    vivas.push(ana.malha, bia.malha);
    await bia.entrar();
    await ana.entrar();
    await assentar();

    expect(bia.pcs[0]!.respostasCriadas).toBe(1);
    expect(so("bia", "answer")).toHaveLength(1);
    // Nenhuma das duas oferece de novo por causa da repetição.
    expect(so("ana", "offer")).toHaveLength(1);
    expect(so("bia", "offer")).toHaveLength(0);
    expect(erros).toEqual([]);
  });

  it.each([0, 1, 2, 3])("as duas câmeras ligando quase juntas (+%i ms) não marcam como falho quem está conectado", async (defasagem) => {
    const { ana, bia, erros } = ligadas({ semRoster: true, atraso: 1 });
    vivas.push(ana.malha, bia.malha);
    await Promise.all([ana.entrar(), bia.entrar()]);
    await assentar();
    ana.pcs[0]!.connectionState = "connected";
    bia.pcs[0]!.connectionState = "connected";

    const camera = () => ({ t: trilha("video") as unknown as MediaStreamTrack, s: { id: "cam" } as unknown as MediaStream });
    const [a, b] = [camera(), camera()];
    const ligando = ana.malha.definirVideoLocal(a.t, a.s);
    if (defasagem > 0) await passar(defasagem);
    await Promise.all([ligando, bia.malha.definirVideoLocal(b.t, b.s)]);
    await assentar();

    expect(erros).toEqual([]);
    expect([...ana.estados, ...bia.estados]).not.toContain("failed");
    for (const { pcs } of [ana, bia]) {
      expect(pcs[0]!.signalingState).toBe("stable");
      expect(pcs[0]!.getTransceivers()[1]!["direction"]).toBe("sendrecv");
    }
  });

  /** Um microfone que só abre quando o teste manda: a permissão pendente, o fone Bluetooth. */
  function microfoneLento() {
    let abrir = () => {};
    const pronto = new Promise<void>((r) => { abrir = r; });
    return { abrir: () => abrir(), capturar: () => pronto.then(microfone) };
  }

  it("o roster que chega enquanto o microfone abre não abre a conexão duas vezes", async () => {
    const mic = microfoneLento();
    const saiu: Sinal[] = [];
    const ana = ponta(ANA, [ANA, BIA], async (s) => void saiu.push(s), false, mic.capturar);
    vivas.push(ana.malha);
    const entrada = ana.entrar();
    await assentar();
    ana.malha.aplicarRoster([{ keyHex: ANA }, { keyHex: BIA }]);
    await assentar();
    // Nada sai antes de haver o que transmitir.
    expect(ana.pcs).toHaveLength(0);
    mic.abrir();
    await entrada;
    await assentar();

    expect(ana.pcs).toHaveLength(1);
    expect(ana.pcs[0]!.signalingState).toBe("have-local-offer");
    expect((ana.pcs[0]!.getTransceivers()[0]!["sender"] as { track: unknown }).track).not.toBeNull();
    expect(saiu.filter((s) => s.sdp !== undefined)).toHaveLength(1);
    expect(ana.estados).toEqual(["new"]);
  });

  it("vale o roster do meio da entrada: quem chegou é chamado, quem saiu não", async () => {
    const mic = microfoneLento();
    const para: string[] = [];
    const ana = ponta(ANA, [ANA, BIA], async (s) => void (s.sdp !== undefined && para.push(s.peerKey)), false, mic.capturar);
    vivas.push(ana.malha);
    const entrada = ana.entrar();
    await assentar();
    ana.malha.aplicarTickets([ticket(ANA, CAIO)], Date.now());
    ana.malha.aplicarRoster([{ keyHex: ANA }, { keyHex: CAIO }]);
    mic.abrir();
    await entrada;
    await assentar();
    expect(para).toEqual([CAIO]);
    expect(ana.pcs).toHaveLength(1);
  });

  it("quem volta com outra conexão é atendido por uma conexão nova, e não pela antiga", async () => {
    const { ana, bia, erros } = ligadas();
    vivas.push(ana.malha, bia.malha);
    await bia.entrar();
    await ana.entrar();
    await assentar();
    expect(bia.pcs).toHaveLength(1);

    // Entra de novo antes de o host tirá-la da lista: a Bia não vê ninguém sair.
    await ana.entrar();
    await assentar();
    expect(bia.pcs).toHaveLength(2);
    expect(bia.pcs[0]!.signalingState).toBe("closed");
    expect([ana.pcs[1]!.signalingState, bia.pcs[1]!.signalingState]).toEqual(["stable", "stable"]);
    // O microfone dela vai junto para a conexão nova.
    expect((bia.pcs[1]!.getTransceivers()[0]!["sender"] as { track: unknown }).track).not.toBeNull();
    expect(erros).toEqual([]);
  });

  it("quem volta enquanto recebe a minha tela fica na conexão que a leva", async () => {
    const { ana, bia } = ligadas();
    vivas.push(ana.malha, bia.malha);
    await bia.entrar();
    await ana.entrar();
    await assentar();
    const tela = trilha("video") as unknown as MediaStreamTrack;
    expect(await bia.malha.enviarTrilha(ANA, tela, {} as MediaStream)).not.toBeNull();
    await ana.entrar();
    await assentar();
    expect(bia.pcs).toHaveLength(1);
    expect((bia.pcs[0]!.getTransceivers()[2]!["sender"] as { track: unknown }).track).toBe(tela);
  });

  it("quem sai da chamada no meio da negociação não deixa uma exceção para trás", async () => {
    const bia = ponta(BIA, [ANA, BIA], async () => undefined);
    vivas.push(bia.malha);
    await bia.entrar();
    const oferta = JSON.stringify({ type: "offer", sdp: "v=0\r\no=- 9 1 IN IP4 0.0.0.0\r\n" });
    const aplicando = bia.malha.aplicarSinal({ peerKey: ANA, ticketId: "t", sdp: oferta });
    const naFila = bia.malha.aplicarSinal({ peerKey: ANA, ticketId: "t", ice: JSON.stringify({ candidate: "x" }) });
    await passar(1);
    bia.malha.aplicarRoster([{ keyHex: BIA }]);
    await expect(aplicando).resolves.toBeUndefined();
    await expect(naFila).resolves.toBeUndefined();
  });

  it("a vez não espera a rede: com a resposta presa no núcleo, os candidatos entram", async () => {
    const bia = ponta(BIA, [ANA, BIA], () => new Promise<void>(() => undefined));
    vivas.push(bia.malha);
    await bia.entrar();
    const oferta = JSON.stringify({ type: "offer", sdp: "v=0\r\no=- 9 1 IN IP4 0.0.0.0\r\n" });
    void bia.malha.aplicarSinal({ peerKey: ANA, ticketId: "t", sdp: oferta });
    void bia.malha.aplicarSinal({ peerKey: ANA, ticketId: "t", ice: JSON.stringify({ candidate: "c1" }) });
    await assentar();
    expect(bia.pcs[0]!.candidatos).toEqual([{ candidate: "c1" }]);
  });

  it("oferta que o núcleo recusou agora não é falha: a mesma volta na repetição", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      const saidas: string[] = [];
      let recusar = true;
      const ana = ponta(ANA, [ANA, BIA], async (s) => {
        if (recusar) throw Object.assign(new Error("sem caminho"), { code: "E_PEER_UNREACHABLE" });
        if (s.sdp !== undefined) saidas.push(s.sdp);
      });
      vivas.push(ana.malha);
      await ana.entrar();
      await assentar();
      expect(ana.estados).not.toContain("failed");
      recusar = false;
      vi.advanceTimersByTime(3_000);
      await assentar();
      expect(saidas).toHaveLength(1);
      expect(JSON.parse(saidas[0]!)).toEqual(ana.pcs[0]!.localDescription);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sinal guardado na entrada que não serve não leva junto os dos outros", async () => {
    let liberar: (s: MediaStream) => void = () => undefined;
    const respostas: string[] = [];
    const caio = ponta(CAIO, [ANA, BIA, CAIO], async (s) => { if (s.sdp !== undefined) respostas.push(s.peerKey); }, false,
      () => new Promise<MediaStream>((r) => { liberar = r; }));
    vivas.push(caio.malha);
    const entrando = caio.entrar();
    await passar(1);
    // As duas ofertas chegam enquanto o microfone abre; a da Ana vem estragada.
    void caio.malha.aplicarSinal({ peerKey: ANA, ticketId: "t", sdp: "{" });
    void caio.malha.aplicarSinal({ peerKey: BIA, ticketId: "t", sdp: JSON.stringify({ type: "offer", sdp: "v=0\r\no=- 8 1 IN IP4 0.0.0.0\r\n" }) });
    liberar(microfone());
    await entrando;
    await assentar();
    expect(respostas).toEqual([BIA]);
  });
});
