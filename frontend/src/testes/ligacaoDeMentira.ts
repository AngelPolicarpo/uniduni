/**
 * Um navegador e uma internet de mentira, para provar as ligações de uma chamada com o relógio do teste. Nada sai deste
 * processo, e cada queda acontece na hora que se quer.
 *
 * `PcDeMentira` imita o Chromium no que `par.ts` depende dele, e recusa o que ele recusa:
 *
 * - a negociação só anda na ordem certa. O que o navegador de verdade não aceitaria fica em `Internet.recusas`;
 * - os endereços aparecem aos poucos, e cada um só vale para a procura (`ice-ufrag`) de que nasceu;
 * - duas conexões se ligam quando cada uma leu a última descrição da outra **e conhece um endereço dela** por onde se
 *   chegue. Às vezes o de verdade se arranja com um lado só; aqui não, para um endereço perdido não passar despercebido;
 * - um caminho que morre só é notado seis segundos depois, e a mesma trilha posta de novo não avisa que voltou.
 */
import { vi } from "vitest";

/** De quanto em quanto o mundo anda. */
const TIQUE_MS = 50;
const ACHA_MS = { host: 1, srflx: 40, relay: 60 } as const;
const LIGA_MS = 50;
const TROCA_SOZINHO_MS = 2_500;
const NOTA_A_QUEDA_MS = 6_000;
const DESISTE_MS = 18_000;
const INSISTE_MS = 40_000;

type Tipo = keyof typeof ACHA_MS;
type Direcao = RTCRtpTransceiverDirection;
/** Como duas pessoas se alcançam sem ajuda: na mesma casa, pela internet (e cada uma precisa saber o seu endereço), ou não. */
export type Direto = "casa" | "internet" | "nada";

interface Endereco {
  readonly tipo: Tipo;
  readonly dono: string;
  readonly url: string;
  readonly procura: string;
}
/** Um endereço que ainda não apareceu. */
interface Pergunta {
  readonly tipo: Tipo;
  readonly url: string;
  readonly desde: number;
}
interface Descricao {
  readonly type: "offer" | "answer";
  readonly procura: string;
  readonly pc: string;
  readonly direcoes: readonly Direcao[];
  readonly enderecos: Endereco[];
}

const manda = (d: Direcao | null): boolean => d === "sendrecv" || d === "sendonly";
const ouve = (d: Direcao | null): boolean => d === "sendrecv" || d === "recvonly";
const direcao = (sai: boolean, entra: boolean): Direcao =>
  sai ? (entra ? "sendrecv" : "sendonly") : entra ? "recvonly" : "inactive";
const texto = (e: Endereco): string => `candidate:${e.tipo} ${e.dono} ${e.url} ${e.procura}`;
const escreve = (d: Descricao): RTCSessionDescriptionInit => ({
  type: d.type,
  sdp: `v=0\r\na=ice-ufrag:${d.procura}\r\na=x:${JSON.stringify(d)}\r\n`,
});
const le = (d: RTCSessionDescriptionInit): Descricao =>
  JSON.parse(/^a=x:(.*)\r?$/m.exec(d.sdp ?? "")?.[1] ?? "null") as Descricao;
const erro = (name: string, message: string): Error => Object.assign(new Error(message), { name });

let conta = 0;

export class Trilha {
  readonly id = `trilha-${++conta}`;
  readonly kind: "audio" | "video";
  readonly label: string;
  enabled = true;
  muted = false;
  /** Uma página que não muda não manda nada, e continua sendo compartilhada. Um microfone que trava, também não. */
  parada = false;
  readyState: MediaStreamTrackState = "live";
  onended: (() => void) | null = null;
  onmute: (() => void) | null = null;
  onunmute: (() => void) | null = null;

  constructor(kind: "audio" | "video", label = "") {
    this.kind = kind;
    this.label = label;
  }
  stop(): void {
    this.readyState = "ended";
  }
  /** O sistema a encerrou: cabo puxado, permissão retirada. */
  acaba(): void {
    this.readyState = "ended";
    this.onended?.();
  }
  getSettings(): MediaTrackSettings {
    return { deviceId: this.label, groupId: `grupo de ${this.label}` };
  }
}

export class Fluxo {
  readonly #trilhas: Trilha[];
  constructor(trilhas: readonly Trilha[] = []) {
    this.#trilhas = [...trilhas];
  }
  getTracks(): Trilha[] {
    return [...this.#trilhas];
  }
  getAudioTracks(): Trilha[] {
    return this.#trilhas.filter((t) => t.kind === "audio");
  }
  getVideoTracks(): Trilha[] {
    return this.#trilhas.filter((t) => t.kind === "video");
  }
  addTrack(t: Trilha): void {
    this.#trilhas.push(t);
  }
}

/** Uma das linhas de uma conexão: o que sai por ela, e o que chega. */
class Linha {
  readonly kind: "audio" | "video";
  mid: string | null = null;
  direction: Direcao;
  currentDirection: Direcao | null = null;
  readonly sender: {
    track: Trilha | null;
    replaceTrack(t: Trilha | null): Promise<void>;
    getParameters(): { encodings: object[] };
    setParameters(p: { encodings: object[] }): Promise<void>;
    getStats(): Promise<Map<string, object>>;
  };
  readonly receiver: {
    readonly track: Trilha;
    getSynchronizationSources(): Array<{ timestamp: number }>;
    getStats(): Promise<Map<string, object>>;
  };
  /** O teto com que se manda. */
  teto: object = {};
  pacotes = 0;
  bytes = 0;
  enviados = 0;
  perdidos = 0;
  chegouEm = -Infinity;
  /** A trilha de lá que chegou por último. */
  veio: Trilha | null = null;
  anunciada = false;

  constructor(pc: PcDeMentira, kind: "audio" | "video", direction: Direcao) {
    this.kind = kind;
    this.direction = direction;
    this.receiver = {
      track: Object.assign(new Trilha(kind, "de fora"), { muted: true }),
      // Só anda quando o som toca, e num computador sem saída de som nada toca.
      getSynchronizationSources: () => (pc.internet.semSaida.has(pc.dono) || this.veio === null ? [] : [{ timestamp: this.chegouEm }]),
      getStats: async () => new Map([["i", this.chegada()]]),
    };
    this.sender = {
      track: null,
      replaceTrack: async (t) => {
        pc.exigeAberta("replaceTrack");
        if (t !== null && t === this.sender.track && pc.desfez) {
          pc.recusa("a mesma trilha posta de novo depois de desfazer uma oferta: o processo da tela cai");
        }
        await null;
        pc.exigeAberta("replaceTrack");
        this.sender.track = t;
      },
      getParameters: () => ({ encodings: this.currentDirection === null ? [] : [{ ...this.teto }] }),
      setParameters: async ({ encodings }) => {
        this.teto = encodings[0] ?? {};
      },
      getStats: async () =>
        new Map<string, object>([
          ["o", { id: "o", type: "outbound-rtp", kind, packetsSent: this.enviados }],
          ["r", { id: "r", type: "remote-inbound-rtp", kind, roundTripTime: 0.042, packetsLost: this.perdidos }],
        ]),
    };
  }

  chegada(): object {
    return { id: `i${this.mid}`, type: "inbound-rtp", kind: this.kind, mid: this.mid, bytesReceived: this.bytes, packetsReceived: this.pacotes };
  }
}

interface Uso {
  readonly outra: PcDeMentira;
  readonly meu: Endereco;
  readonly dela: Endereco;
  readonly procuras: string;
  respostas: number;
  respondeuEm: number;
}

export class PcDeMentira {
  readonly internet: Internet;
  readonly id: string;
  readonly dono: string;
  signalingState: RTCSignalingState = "stable";
  connectionState: RTCPeerConnectionState = "new";
  onicecandidate: ((ev: { candidate: object | null }) => void) | null = null;
  ontrack: ((ev: object) => void) | null = null;
  onsignalingstatechange: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  /** Uma oferta minha já foi desfeita. */
  desfez = false;
  readonly #linhas: Linha[] = [];
  #config: RTCConfiguration;
  #local: { atual: Descricao | null; pendente: Descricao | null } = { atual: null, pendente: null };
  #remota: { atual: Descricao | null; pendente: Descricao | null } = { atual: null, pendente: null };
  /** A próxima oferta procura de novo. */
  #reinicia = false;
  #faltam: Pergunta[] = [];
  #coletaDesde: number | null = null;
  #conhecidos = new Set<string>();
  #uso: Uso | null = null;
  #possivelDesde: number | null = null;
  #vivaEm = 0;
  /** A procura em curso, e a que não deu em nada: só outra a substitui, e o prazo dela começa do zero. */
  #procurando = "";
  #desistiu: string | null = null;

  constructor(internet: Internet, dono: string, config: RTCConfiguration) {
    this.internet = internet;
    this.dono = dono;
    this.id = `pc-${String(++conta).padStart(6, "0")}`;
    this.#config = config;
    internet.pcs.set(this.id, this);
  }

  recusa(oQue: string): Error {
    this.internet.recusas.push(`${this.dono}: ${oQue}`);
    return erro("InvalidStateError", oQue);
  }
  exigeAberta(oQue: string): void {
    // Fechada no meio de um passo, a chamada seguinte falha, e isso é normal: quem a fez já a largou.
    if (this.signalingState === "closed") throw erro("InvalidStateError", `${oQue} numa conexão fechada`);
  }

  get #meuTexto(): Descricao | null {
    return this.#local.pendente ?? this.#local.atual;
  }
  get #textoDela(): Descricao | null {
    return this.#remota.pendente ?? this.#remota.atual;
  }
  get localDescription(): RTCSessionDescriptionInit | null {
    return this.#meuTexto === null ? null : escreve(this.#meuTexto);
  }
  get currentLocalDescription(): RTCSessionDescriptionInit | null {
    return this.#local.atual === null ? null : escreve(this.#local.atual);
  }

  addTransceiver(kind: "audio" | "video", { direction = "sendrecv" }: { direction?: Direcao } = {}): Linha {
    this.exigeAberta("addTransceiver");
    const l = new Linha(this, kind, direction);
    this.#linhas.push(l);
    return l;
  }
  getTransceivers(): Linha[] {
    return [...this.#linhas];
  }

  setConfiguration(config: RTCConfiguration): void {
    this.exigeAberta("setConfiguration");
    if (config.bundlePolicy !== this.#config.bundlePolicy) {
      this.recusa("trocar de servidores mudando o bundlePolicy");
      throw erro("InvalidModificationError", "bundlePolicy");
    }
    // Servidores diferentes pedem outra procura, na próxima oferta.
    if (JSON.stringify(config.iceServers) !== JSON.stringify(this.#config.iceServers)) this.#reinicia = true;
    this.#config = config;
  }
  getConfiguration(): RTCConfiguration {
    return this.#config;
  }
  restartIce(): void {
    this.#reinicia = true;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    await null;
    this.exigeAberta("createOffer");
    const antes = this.#local.atual?.procura;
    return escreve({
      type: "offer",
      procura: antes === undefined || this.#reinicia ? `u${++conta}` : antes,
      pc: this.id,
      direcoes: this.#linhas.map((l) => l.direction),
      enderecos: [],
    });
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    await null;
    this.exigeAberta("createAnswer");
    const dela = this.#remota.pendente;
    if (dela === null) throw this.recusa("responder sem oferta");
    const antes = this.#local.atual?.procura;
    return escreve({
      type: "answer",
      // Quem responde a uma procura nova também procura de novo.
      procura: antes === undefined || dela.procura !== this.#remota.atual?.procura ? `u${++conta}` : antes,
      pc: this.id,
      direcoes: this.#linhas.map((l, i) => {
        const d = dela.direcoes[i] ?? "inactive";
        return direcao(manda(l.direction) && ouve(d), ouve(l.direction) && manda(d));
      }),
      enderecos: [],
    });
  }

  async setLocalDescription(d: RTCSessionDescriptionInit): Promise<void> {
    await null;
    this.exigeAberta("setLocalDescription");
    if (d.type === "rollback") {
      if (this.signalingState !== "have-local-offer") throw this.recusa(`desfazer em ${this.signalingState}`);
      this.#local.pendente = null;
      this.desfez = true;
      this.#sinaliza("stable");
      return;
    }
    const cabe = d.type === "offer" ? ["stable", "have-local-offer"] : ["have-remote-offer"];
    if (!cabe.includes(this.signalingState)) throw this.recusa(`${d.type} minha em ${this.signalingState}`);
    const lida = le(d);
    const antes = this.#local.atual;
    // Sem procura nova, os endereços continuam sendo os mesmos.
    const minha: Descricao = antes?.procura === lida.procura ? { ...lida, enderecos: antes.enderecos } : lida;
    if (minha.enderecos !== antes?.enderecos) {
      this.#coleta();
      this.#reinicia = false;
    }
    if (d.type === "offer") {
      for (const [i, l] of this.#linhas.entries()) l.mid = String(i);
      this.#local.pendente = minha;
      this.#sinaliza("have-local-offer");
      return;
    }
    this.#local = { atual: minha, pendente: null };
    this.#remota = { atual: this.#remota.pendente, pendente: null };
    for (const [i, l] of this.#linhas.entries()) l.currentDirection = minha.direcoes[i] ?? "inactive";
    this.#comeca();
    this.#sinaliza("stable");
  }

  async setRemoteDescription(d: RTCSessionDescriptionInit): Promise<void> {
    await null;
    this.exigeAberta("setRemoteDescription");
    const cabe = d.type === "offer" ? ["stable", "have-remote-offer"] : ["have-local-offer"];
    if (!cabe.includes(this.signalingState)) throw this.recusa(`${d.type} dela em ${this.signalingState}`);
    const dela = le(d);
    const antes = this.#remota.atual;
    if (antes !== null && antes.pc !== dela.pc) throw this.recusa("uma conexão que troca de ponta");
    if (antes?.procura !== dela.procura) this.#conhecidos.clear();
    for (const e of dela.enderecos) this.#conhecidos.add(texto(e));
    if (d.type === "offer") {
      this.#remota.pendente = dela;
      for (const [i] of dela.direcoes.entries()) {
        const l = this.#linhas[i] ?? this.addTransceiver(i === 0 || i === 3 ? "audio" : "video", { direction: "recvonly" });
        l.mid = String(i);
      }
    } else {
      const minha = this.#local.pendente as Descricao;
      this.#local = { atual: minha, pendente: null };
      this.#remota = { atual: dela, pendente: null };
      for (const [i, l] of this.#linhas.entries()) {
        const [m, r] = [minha.direcoes[i] ?? "inactive", dela.direcoes[i] ?? "inactive"] as const;
        l.currentDirection = direcao(manda(m) && ouve(r), ouve(m) && manda(r));
      }
      this.#comeca();
    }
    this.#sinaliza(d.type === "offer" ? "have-remote-offer" : "stable");
    for (const [i, l] of this.#linhas.entries()) this.#anuncia(l, manda(dela.direcoes[i] ?? "inactive"));
  }

  /** Uma linha por onde ela passou a mandar, ou deixou de mandar. */
  #anuncia(l: Linha, vem: boolean): void {
    if (vem === l.anunciada) return;
    l.anunciada = vem;
    const { track } = l.receiver;
    if (vem) this.ontrack?.({ transceiver: l, receiver: l.receiver, track, streams: [] });
    else if (!track.muted) {
      track.muted = true;
      track.onmute?.();
    }
  }

  async addIceCandidate(c: RTCIceCandidateInit): Promise<void> {
    await null;
    this.exigeAberta("addIceCandidate");
    const dela = this.#textoDela;
    if (dela === null) throw this.recusa("um endereço antes da descrição");
    if (c.usernameFragment !== dela.procura) throw this.recusa("um endereço de outra procura");
    this.#conhecidos.add(c.candidate ?? "");
  }

  close(): void {
    this.signalingState = "closed";
    this.connectionState = "closed";
    this.internet.pcs.delete(this.id);
  }

  #sinaliza(s: RTCSignalingState): void {
    if (this.signalingState === s) return;
    this.signalingState = s;
    this.onsignalingstatechange?.();
  }
  #muda(s: RTCPeerConnectionState): void {
    if (this.connectionState === s) return;
    this.connectionState = s;
    this.onconnectionstatechange?.();
  }
  #comeca(): void {
    if (this.connectionState !== "new") return;
    this.#vivaEm = Date.now();
    this.#muda("connecting");
  }

  #coleta(): void {
    this.#coletaDesde = Date.now();
    const urls = (this.#config.iceServers ?? []).flatMap((s) => s.urls);
    const pede = (tipo: Tipo, url: string): Pergunta => ({ tipo, url, desde: Date.now() + ACHA_MS[tipo] });
    this.#faltam = [
      pede("host", "-"),
      ...urls.filter((u) => u.startsWith("stun:")).map((u) => pede("srflx", u)),
      ...urls.filter((u) => u.startsWith("turn:")).map((u) => pede("relay", u)),
    ];
  }

  tique(agora: number): void {
    if (this.signalingState === "closed") return;
    this.#acha(agora);
    this.#escolhe(agora);
    if (this.#procuras !== this.#procurando) {
      this.#procurando = this.#procuras;
      if (this.connectionState !== "connected") this.#vivaEm = agora;
      if (this.connectionState === "failed") this.#muda("connecting");
    }
    const u = this.#uso;
    const deLa = u === null || u.outra.signalingState === "closed" ? null : u.outra.#uso;
    if (u !== null && deLa?.outra === this && deLa.procuras === u.procuras && this.internet.passa(u.meu, u.dela)) {
      this.#vivaEm = agora;
      if (agora - u.respondeuEm >= TROCA_SOZINHO_MS) {
        u.respostas++;
        u.respondeuEm = agora;
      }
      this.#muda("connected");
      if (this.connectionState === "connected") this.#recebe(u.outra, agora);
      return;
    }
    const sem = agora - this.#vivaEm;
    if (this.connectionState === "connected" && sem >= NOTA_A_QUEDA_MS) this.#muda("disconnected");
    else if ((this.connectionState === "disconnected" || this.connectionState === "connecting") && sem >= DESISTE_MS) {
      this.#desistiu = this.#procuras;
      this.#uso = null;
      this.#muda("failed");
    }
  }
  /** As duas procuras em curso, a minha e a dela, com os mesmos nomes dos dois lados. */
  get #procuras(): string {
    return [this.#meuTexto?.procura, this.#textoDela?.procura].sort().join("/");
  }

  /** Um endereço por vez, à medida que os servidores respondem. */
  #acha(agora: number): void {
    const d = this.#meuTexto;
    if (d === null) return;
    const prontos = this.#faltam.filter((f) => agora >= f.desde && this.internet.responde(f.tipo, f.url, this.dono));
    // O navegador insiste com um servidor calado por quarenta segundos, e depois o esquece.
    this.#faltam = this.#faltam.filter((f) => !prontos.includes(f) && agora - f.desde < INSISTE_MS);
    for (const { tipo, url } of prontos) {
      const e: Endereco = { tipo, dono: this.dono, url, procura: d.procura };
      if (d.enderecos.some((x) => x.tipo === tipo && x.url === url)) continue;
      d.enderecos.push(e);
      const init = { candidate: texto(e), sdpMid: "0", sdpMLineIndex: 0, usernameFragment: d.procura };
      this.onicecandidate?.({ candidate: { ...init, type: tipo, toJSON: () => init } });
    }
    if (this.#coletaDesde !== null && agora - this.#coletaDesde > 200) {
      this.#coletaDesde = null;
      this.onicecandidate?.({ candidate: null });
    }
  }

  /** Dos caminhos que as duas pontas conhecem, o melhor que funciona. Uma das duas decide, para as duas. */
  #escolhe(agora: number): void {
    const [meu, dela] = [this.#meuTexto, this.#textoDela];
    const outra = dela === null ? undefined : this.internet.pcs.get(dela.pc);
    if (meu === null || dela === null || outra === undefined || this.id > outra.id) return;
    const [seu, deMim] = [outra.#meuTexto, outra.#textoDela];
    if (seu?.procura !== dela.procura || deMim?.procura !== meu.procura) return;
    const procuras = this.#procuras;
    if (this.#desistiu === procuras || outra.#desistiu === procuras) return;
    let melhor: readonly [Endereco, Endereco] | null = null;
    for (const a of meu.enderecos) {
      for (const b of seu.enderecos) {
        if (!outra.#conhecidos.has(texto(a)) || !this.#conhecidos.has(texto(b)) || !this.internet.passa(a, b)) continue;
        if (melhor === null || ACHA_MS[a.tipo] < ACHA_MS[melhor[0].tipo]) melhor = [a, b];
      }
    }
    const u = this.#uso;
    const mesma = u !== null && u.procuras === procuras;
    const [a, b] = melhor ?? [];
    if (a === undefined || b === undefined || (mesma && u.meu === a && u.dela === b)) {
      this.#possivelDesde = null;
      return;
    }
    // Na mesma procura, o que morreu demora a ser trocado por outro que já se conhecia.
    if (mesma && ACHA_MS[a.tipo] >= ACHA_MS[u.meu.tipo] && agora - this.#vivaEm < TROCA_SOZINHO_MS) return;
    this.#possivelDesde ??= agora;
    if (agora - this.#possivelDesde < LIGA_MS) return;
    this.#possivelDesde = null;
    const novo = { procuras, respostas: 1, respondeuEm: agora };
    this.#uso = { ...novo, outra, meu: a, dela: b };
    outra.#uso = { ...novo, outra: this, meu: b, dela: a };
  }

  /** Um tique do que ela manda: dois pacotes de voz, um pedaço de imagem. */
  #recebe(outra: PcDeMentira, agora: number): void {
    for (const [i, l] of this.#linhas.entries()) {
      const dela = outra.#linhas[i];
      const t = dela?.sender.track ?? null;
      if (dela === undefined || t === null || t.readyState === "ended" || t.parada) continue;
      if (!manda(dela.currentDirection) || !ouve(l.currentDirection)) continue;
      dela.enviados += 2;
      if (this.internet.perde()) {
        dela.perdidos += 2;
        continue;
      }
      l.pacotes += 2;
      l.bytes += t.kind === "audio" ? 160 : 4_000;
      l.chegouEm = agora;
      l.veio = t;
      if (l.receiver.track.muted) {
        l.receiver.track.muted = false;
        l.receiver.track.onunmute?.();
      }
    }
  }

  async getStats(): Promise<Map<string, object>> {
    this.exigeAberta("getStats");
    const u = this.#uso;
    const r = new Map<string, object>();
    if (u !== null) {
      r.set("t", { id: "t", type: "transport", selectedCandidatePairId: "p" });
      r.set("p", { id: "p", type: "candidate-pair", state: "succeeded", nominated: true, localCandidateId: "l", responsesReceived: u.respostas });
      r.set("l", { id: "l", type: "local-candidate", candidateType: u.meu.tipo, ...(u.meu.tipo === "relay" ? { url: u.meu.url } : {}) });
    }
    for (const l of this.#linhas) r.set(`i${l.mid}`, l.chegada());
    return r;
  }

  /** Por onde esta conexão passa agora, com quem, e se passa. */
  get passaPor(): { readonly com: string; readonly tipo: Tipo; readonly url: string } | null {
    const u = this.#uso;
    return u === null || this.connectionState !== "connected" ? null : { com: u.outra.dono, tipo: u.meu.tipo, url: u.meu.url };
  }
  /** O que chegou por uma linha no último instante. */
  chegando(linha: number): { readonly veio: Trilha; readonly receptora: Trilha; readonly com: string } | null {
    const l = this.#linhas[linha];
    if (l === undefined || l.veio === null || this.#uso === null || Date.now() - l.chegouEm > 8 * TIQUE_MS) return null;
    return { veio: l.veio, receptora: l.receiver.track, com: this.#uso.outra.dono };
  }
}

const entre = (a: string, b: string): string => [a, b].sort().join("+");

/**
 * Quem alcança quem. As pessoas têm nome, e cada uma serve de caminho às outras (`turn:de-bia`) por onde o Uniduni delas
 * esteja ligado, como na vida real. `stun:fora` é um servidor que não é de ninguém da chamada.
 */
export class Internet {
  readonly pcs = new Map<string, PcDeMentira>();
  /** O que o navegador de verdade recusaria. Vazia no fim de todo teste. */
  readonly recusas: string[] = [];
  /** Quem não tem por onde tocar som. */
  readonly semSaida = new Set<string>();
  /** Servidores que não respondem. */
  readonly mudos = new Set<string>();
  /** Um pacote de som ou de imagem se perde? */
  perde: () => boolean = () => false;
  /** Quem está sem rede nenhuma, e de quem o núcleo morreu e ainda não voltou. */
  readonly semRede = new Set<string>();
  readonly semNucleo = new Set<string>();
  readonly #direto = new Map<string, Direto>();
  readonly #soltos = new Set<string>();
  /** Quantas vezes o núcleo de cada um já nasceu: o que passava pelo anterior acabou com ele. */
  readonly #nucleos = new Map<string, number>();
  readonly #relogio = setInterval(() => {
    const agora = Date.now();
    for (const pc of [...this.pcs.values()]) pc.tique(agora);
  }, TIQUE_MS);

  conexao(dono: string, config: RTCConfiguration): PcDeMentira {
    return new PcDeMentira(this, dono, config);
  }
  /** Como as duas se alcançam sem passar por ninguém. */
  direto(a: string, b: string, como: Direto): void {
    this.#direto.set(entre(a, b), como);
  }
  /** A conexão que o Uniduni mantém entre os dois computadores. */
  uniduni(a: string, b: string, ligados: boolean): void {
    if (ligados) this.#soltos.delete(entre(a, b));
    else this.#soltos.add(entre(a, b));
  }
  ligados(a: string, b: string): boolean {
    if (a === b) return true;
    return !this.#soltos.has(entre(a, b)) && [a, b].every((x) => !this.semRede.has(x) && !this.semNucleo.has(x));
  }
  /** O servidor que o computador de uma pessoa oferece às outras. */
  turn(dono: string): string {
    return `turn:de-${dono}/${this.#nucleos.get(dono) ?? 0}`;
  }
  morreNucleo(dono: string): void {
    this.semNucleo.add(dono);
    this.#nucleos.set(dono, (this.#nucleos.get(dono) ?? 0) + 1);
  }

  responde(tipo: Tipo, url: string, quem: string): boolean {
    if (tipo === "host") return !this.semRede.has(quem);
    if (this.mudos.has(url)) return false;
    const dono = /^\w+:de-([^/]+)/.exec(url)?.[1];
    if (dono === undefined) return !this.semRede.has(quem);
    // O meu próprio computador não sabe como me veem de fora.
    if (tipo === "srflx") return dono !== quem && this.ligados(dono, quem);
    return url === this.turn(dono) && this.ligados(dono, quem);
  }
  passa(a: Endereco, b: Endereco): boolean {
    if (a.tipo === "relay" || b.tipo === "relay") {
      return a.tipo === b.tipo && a.url === b.url && this.responde("relay", a.url, a.dono) && this.responde("relay", b.url, b.dono);
    }
    if (this.semRede.has(a.dono) || this.semRede.has(b.dono)) return false;
    const como = this.#direto.get(entre(a.dono, b.dono)) ?? "casa";
    return como === "casa" ? a.tipo === "host" && b.tipo === "host" : como === "internet" && a.tipo === "srflx" && b.tipo === "srflx";
  }

  /** As conexões que uma pessoa tem abertas. */
  de(dono: string): PcDeMentira[] {
    return [...this.pcs.values()].filter((pc) => pc.dono === dono);
  }
  fecha(): void {
    clearInterval(this.#relogio);
  }
}

const { port1, port2 } = new MessageChannel();
let assentou = (): void => undefined;
port1.onmessage = () => assentou();
/** Tudo o que já podia continuar continua. */
const assenta = (): Promise<void> =>
  new Promise((r) => {
    assentou = r;
    port2.postMessage(null);
  });

/** O tempo anda, um acontecimento por vez: entre dois deles assenta o que o primeiro começou, como no navegador. */
export async function passa(ms: number): Promise<void> {
  let chegou = false;
  setTimeout(() => {
    chegou = true;
  }, ms);
  while (!chegou) {
    vi.advanceTimersToNextTimer();
    await assenta();
  }
}
/** Anda até ser verdade, e devolve quanto levou. */
export async function ate(oQue: string, verdade: () => boolean, noMaximo: number): Promise<number> {
  const desde = Date.now();
  while (!verdade()) {
    if (Date.now() - desde >= noMaximo) throw new Error(`não aconteceu em ${noMaximo} ms: ${oQue}`);
    await passa(TIQUE_MS);
  }
  return Date.now() - desde;
}
