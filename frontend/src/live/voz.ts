/**
 * Uma chamada: quem está nela, o que sai deste computador e o que chega de cada um.
 *
 * Não há servidor no meio. Cada pessoa é um `Par` (`par.ts`), ligado direto a este computador, e o
 * som que sai é um só para todos (`som.ts`). Quem está na chamada é o núcleo que diz, pela lista, e
 * só dessas pessoas se aceita recado: ele já conferiu quem pode estar ali e quem assinou cada um.
 *
 * Voz é uma só: uma instalação está em no máximo uma chamada, e esta classe é usada de novo na
 * próxima. Há duas malhas no app, a das salas e a das conversas diretas, e uma encerra a outra.
 */
import { motivoDaFalha, type MotivoDaFalha, type Servidor } from "./caminho";
import { Par, souOIniciador, type EnvioDeTrilha, type OrigemDaTrilha, type TetoDeVideo } from "./par";
import type { Mensagem } from "./distribuicao/canal";
import type { Medicao } from "./distribuicao/banda";
import { Som } from "./som";

export type { Servidor } from "./caminho";
export { souOIniciador, type EnvioDeTrilha, type OrigemDaTrilha } from "./par";
export { motivoDoErroDeMicrofone } from "./som";

/** Alguém na lista da chamada. */
export interface NaChamada {
  readonly keyHex: string;
  readonly plateia?: { chat: boolean; reacoes: boolean };
  /** Fora do ar há pouco: ainda pode voltar, e continua na lista até o núcleo desistir dela. */
  readonly semSinal?: boolean;
  /** Com o microfone fechado, ou fora da vez. Ausentes, não se sabe. */
  readonly muted?: boolean;
  readonly deafened?: boolean;
  readonly semVez?: boolean;
  /** Ausentes, não se sabe: a imagem dela é procurada do mesmo jeito. */
  readonly cameraOn?: boolean;
  readonly sharing?: boolean;
}

/** O que a malha pede ao núcleo. */
export interface PortaDeVoz {
  join(a: { communityId: string; channelId: string }): Promise<{
    sessionId: string;
    roster: readonly NaChamada[];
    /**
     * Numa conversa direta não há lista que diga quem está com a câmera ou a tela ligada. Quem diz é
     * a direção da linha de vídeo de cada um, e ligar ou desligar custa uma negociação.
     */
    presencaPelaDirecao?: boolean;
  }>;
  leave(a?: { sessionId: string }): Promise<unknown>;
  signal(a: { peerKey: string; sdp?: string; ice?: string }): Promise<unknown>;
  /** Os servidores que podem levar até esta pessoa, agora. */
  caminhos(peerKey: string, semCaminho: boolean): Promise<readonly Servidor[]>;
}

export interface FabricaDeMidia {
  /** O microfone escolhido, lido na hora. */
  capturar(): Promise<MediaStream>;
  conexao(config: RTCConfiguration): RTCPeerConnection;
}

export interface EventosDaMalha {
  aoDistribuir?: (peer: string, dado: Mensagem) => void;
  aoRondar?: () => void;
  aoPlateia?: (peerHex: string, texto: string) => void;
  /** Passou do prazo e ninguém ligou. Uma vez por chamada, e a malha segue tentando. */
  aoFalhar: (motivo: MotivoDaFalha) => void;
  /** `new`, `connected`, `disconnected` (caiu, e está voltando), `failed` (passou do prazo) ou `closed`. */
  aoMudarPar: (peerHex: string, estado: RTCPeerConnectionState) => void;
  aoChegarAudio: (peerHex: string, stream: MediaStream) => void;
  /** Há imagem chegando. Pode repetir, sempre com o mesmo `stream` enquanto a conexão for a mesma. */
  aoChegarVideo?: (peerHex: string, stream: MediaStream, trilha: MediaStreamTrack, origem: OrigemDaTrilha) => void;
  aoSumirVideo?: (peerHex: string, origem: OrigemDaTrilha) => void;
  /** A chamada acabou, ou vai começar outra. Antes da limpeza. */
  aoSair?: () => void;
  /** O microfone não abriu, ou parou no meio. A chamada segue, só ouvindo. */
  aoMicrofoneAusente?: (motivo: string) => void;
}

export interface OpcoesDaMalha {
  /** Nos testes. */
  contexto?(): AudioContext | null;
  agora?(): number;
}

const RONDA_MS = 500;
/** Recados que chegam enquanto o núcleo ainda responde à entrada. */
const GUARDADOS = 200;

/**
 * A câmera sai uma vez para cada pessoa. O total cabe numa internet de casa, e em sala cheia, com
 * todos em quadros pequenos, ela sai menor.
 */
const CAMERA_AO_TODO_BPS = 4_000_000;
export function tetoDaCamera(pessoas: number): TetoDeVideo {
  return {
    maxBitrate: Math.round(Math.max(150_000, Math.min(1_200_000, CAMERA_AO_TODO_BPS / Math.max(1, pessoas)))),
    scaleResolutionDownBy: pessoas > 8 ? 2 : 1,
  };
}

export class MalhaDeVoz {
  readonly #porta: PortaDeVoz;
  readonly #midia: FabricaDeMidia;
  readonly #eventos: EventosDaMalha;
  readonly #agora: () => number;
  readonly #som: Som;
  readonly #pares = new Map<string, Par>();
  readonly #semSinal = new Set<string>();
  readonly #surdos = new Set<string>();
  #camera: MediaStreamTrack | null = null;
  #tetos = new Map<string, TetoDeVideo>();
  #sessionId: string | null = null;
  #eu = "";
  #presencaPelaDirecao = false;
  #precisaDosDeFora = false;
  #ligou = false;
  #falhou = false;
  #ronda: ReturnType<typeof setInterval> | null = null;
  /** Entrar e sair, um de cada vez. O número sobe a cada pedido: o que foi atropelado não vale. */
  #fila: Promise<unknown> = Promise.resolve();
  #pedido = 0;
  #entrando = false;
  #guardados: { peerKey: string; sdp?: string; ice?: string }[] = [];

  constructor(porta: PortaDeVoz, midia: FabricaDeMidia, eventos: EventosDaMalha, opcoes: OpcoesDaMalha = {}) {
    this.#porta = porta;
    this.#midia = midia;
    this.#eventos = eventos;
    this.#agora = opcoes.agora ?? (() => performance.now());
    this.#som = new Som({
      capturar: () => midia.capturar(),
      aoTrocar: () => this.#acertaTodos(),
      aoPerder: (motivo) => eventos.aoMicrofoneAusente?.(motivo),
      ...(opcoes.contexto === undefined ? {} : { contexto: opcoes.contexto }),
    });
  }

  get sessionId(): string | null {
    return this.#sessionId;
  }
  /** O núcleo ainda não respondeu à entrada: a sessão corrente pode ser a anterior. */
  get entrando(): boolean {
    return this.#entrando;
  }
  /** O que os outros ouvem deste computador, para a gravação local. */
  get streamLocal(): MediaStream | null {
    return this.#som.stream;
  }
  /** O microfone aberto agora. `null`: nenhum. */
  get microfone(): Pick<MediaTrackSettings, "deviceId" | "groupId"> | null {
    return this.#som.microfone;
  }

  // ── Entrar e sair ───────────────────────────────────────────────────────────────────────

  /**
   * O núcleo decide antes de o microfone abrir. Aceita a entrada, as ligações e o microfone correm
   * juntos: já se ouve a sala enquanto o sistema pergunta se o app pode usar o microfone.
   */
  entrar(a: { communityId: string; channelId: string; euHex: string }): Promise<void> {
    const pedido = ++this.#pedido;
    return this.#enfileira(async () => {
      // Atropelada antes de começar: quem veio depois é que vale.
      if (pedido !== this.#pedido) return;
      this.#entrando = true;
      try {
        this.#limpa();
        const r = await this.#porta.join({ communityId: a.communityId, channelId: a.channelId });
        // Saiu, ou foi para outra, enquanto o núcleo respondia. Quem pediu vem logo atrás na fila.
        if (pedido !== this.#pedido) return;
        this.#sessionId = r.sessionId;
        this.#eu = a.euHex.toLowerCase();
        this.#presencaPelaDirecao = r.presencaPelaDirecao === true;
        void this.#som.abre().then((motivo) => {
          if (motivo !== null) this.#eventos.aoMicrofoneAusente?.(motivo);
        });
        this.#entrando = false;
        this.#ronda = setInterval(() => this.#olhaTodos(), RONDA_MS);
        this.aplicarRoster(r.roster);
        for (const s of this.#guardados.splice(0)) this.aplicarSinal(s);
      } finally {
        this.#entrando = false;
        this.#guardados = [];
      }
    });
  }

  sair(): Promise<void> {
    this.#pedido++;
    return this.#enfileira(async () => {
      const sessao = this.#sessionId;
      this.#limpa();
      await this.#porta.leave(sessao === null ? undefined : { sessionId: sessao }).catch(() => undefined);
    });
  }

  #enfileira<T>(op: () => Promise<T>): Promise<T> {
    const vez = this.#fila.then(op, op);
    this.#fila = vez.catch(() => undefined);
    return vez;
  }

  #limpa(): void {
    this.#eventos.aoSair?.();
    if (this.#ronda !== null) clearInterval(this.#ronda);
    this.#ronda = null;
    for (const p of this.#pares.values()) p.fecha();
    this.#pares.clear();
    this.#tetos.clear();
    this.#semSinal.clear();
    this.#surdos.clear();
    // A câmera fica: quem a ligou é quem a tira, e ela já pode ter sido ligada para a chamada que vem.
    this.#som.fecha();
    this.#sessionId = null;
    this.#precisaDosDeFora = this.#ligou = this.#falhou = false;
  }

  // ── Quem está na chamada ────────────────────────────────────────────────────────────────

  /** A lista de agora: liga-se a quem chegou, e fecha-se com quem saiu. */
  aplicarRoster(lista: readonly NaChamada[]): void {
    // Enquanto entro também não há sessão: o que chega é de antes da resposta, e a dela já é a mais nova.
    if (this.#sessionId === null) return;
    const agora = new Map(lista.map((p) => [p.keyHex.toLowerCase(), p]));
    const ouvindo = !agora.get(this.#eu)?.deafened;
    agora.delete(this.#eu);
    const quantas = this.#pares.size;
    for (const [id, par] of this.#pares) {
      if (agora.has(id)) continue;
      this.#pares.delete(id);
      this.#tetos.delete(id);
      this.#semSinal.delete(id);
      this.#surdos.delete(id);
      par.fecha();
    }
    for (const [id, p] of agora) {
      const par = this.#pares.get(id) ?? this.#chegou(id);
      par.plateia(!!p.plateia);
      par.esperaImagem(p.cameraOn !== false || p.sharing !== false);
      par.esperaVoz(ouvindo && p.muted === false && p.semVez !== true && p.semSinal !== true);
      // A saída local continua aplicando o silêncio imediatamente. Após o anúncio
      // do núcleo, cada remetente também poupa uma cópia da voz e da música.
      if (this.#surdos.has(id) !== !!p.deafened) {
        if (p.deafened) this.#surdos.add(id);
        else this.#surdos.delete(id);
        void par.acerta();
      }
      if (p.semSinal === true) this.#semSinal.add(id);
      else if (this.#semSinal.delete(id)) par.acorda();
    }
    // Quantas pessoas recebem a câmera muda o quanto dela vai para cada uma.
    if (this.#camera !== null && quantas !== this.#pares.size) this.#acertaTodos();
  }

  #chegou(id: string): Par {
    const e = this.#eventos;
    const par = new Par(id, souOIniciador(this.#eu, id), {
      agora: this.#agora,
      conexao: (config) => this.#midia.conexao(config),
      caminhos: (semCaminho) => this.#porta.caminhos(id, semCaminho),
      manda: (recado) => this.#porta.signal({ peerKey: id, ...recado }),
      voz: () => this.#surdos.has(id) ? null : this.#som.trilha,
      camera: () => this.#tetos.get(id)?.maxBitrate === 0 ? null : this.#camera,
      tetoDaCamera: () => this.#tetos.get(id) ?? tetoDaCamera(this.#pares.size),
      ...(e.aoDistribuir && { aoDistribuir: (dado: Mensagem) => {
        if (this.#pares.get(id) === par && !this.#semSinal.has(id)) e.aoDistribuir?.(id, dado);
      } }),
      presencaPelaDirecao: () => this.#presencaPelaDirecao,
      precisaDosDeFora: () => this.#precisaDosDeFora,
      precisouDosDeFora: () => {
        this.#precisaDosDeFora = true;
      },
      aoMudar: (estado) => e.aoMudarPar(id, estado),
      aoChegarAudio: (stream) => e.aoChegarAudio(id, stream),
      ...(e.aoPlateia && { aoPlateia: (texto: string) => e.aoPlateia?.(id, texto) }),
      aoChegarVideo: (stream, trilha, origem) => e.aoChegarVideo?.(id, stream, trilha, origem),
      aoSumirVideo: (origem) => e.aoSumirVideo?.(id, origem),
    });
    this.#pares.set(id, par);
    return par;
  }

  ajustarCameras(tetos: Map<string, TetoDeVideo>): void {
    const antigos = this.#tetos;
    this.#tetos = tetos;
    if (!this.#camera) return;
    for (const [id, p] of this.#pares) {
      if (JSON.stringify(antigos.get(id)) !== JSON.stringify(tetos.get(id))) void p.acerta();
    }
  }

  get alturaDaCamera(): number | null {
    return this.#camera ? (this.#camera.getSettings().height ?? 720) : null;
  }

  podeDistribuir(id: string): boolean {
    return !this.#semSinal.has(id) && this.#pares.get(id)?.direto === true;
  }

  enviarDados(id: string, dado: Mensagem): boolean {
    return !this.#semSinal.has(id) && this.#pares.get(id)?.enviarDados(dado) === true;
  }

  telaRecebida(id: string): MediaStream | undefined { return this.#pares.get(id)?.telaRecebida; }
  get ouvintes(): number { return this.#pares.size - this.#surdos.size; }

  async medirRede(): Promise<Map<string, Medicao>> {
    const lidas = new Map<string, Medicao>();
    await Promise.all([...this.#pares].map(async ([id, p]) => {
      const a = await p.medirRede();
      if (a) lidas.set(id, a);
    }));
    return lidas;
  }

  enviarPlateia(id: string, texto: string): boolean {
    return !this.#semSinal.has(id) && this.#pares.get(id)?.enviarPlateia(texto) === true;
  }

  /** Um recado de alguém da chamada. O núcleo já conferiu de quem é. */
  aplicarSinal(a: { peerKey: string; sdp?: string; ice?: string }): void {
    if (this.#entrando) {
      if (this.#guardados.length < GUARDADOS) this.#guardados.push(a);
      return;
    }
    this.#pares.get(a.peerKey.toLowerCase())?.recebe(a);
  }

  /** Tenta já com quem está sem conexão. `rede`: a deste computador voltou. */
  acordar(rede = false): void {
    for (const p of this.#pares.values()) p.acorda(rede);
  }
  /** O núcleo deste computador reiniciou no meio da chamada. Quem perdeu o caminho com isso recomeça quando for acordado. */
  async nucleoVoltou(): Promise<void> {
    await Promise.all([...this.#pares.values()].map((p) => p.nucleoVoltou()));
  }
  /** Quem se ligou a este computador, e quem se soltou dele. Com as duas vazias, mudou a quem os outros estão ligados. */
  caminhosMudaram(ligou: readonly string[], caiu: readonly string[]): void {
    for (const p of this.#pares.values()) p.caminhosMudaram(ligou, caiu);
  }

  pares(): string[] {
    return [...this.#pares.keys()];
  }

  #olhaTodos(): void {
    const pares = [...this.#pares.values()];
    for (const p of pares) p.ronda();
    this.#eventos.aoRondar?.();
    this.#ligou ||= pares.some((p) => p.ligado);
    // Sozinho na sala não há com quem ligar, e com uma ligação que seja a chamada existe: daí em
    // diante, quem não liga aparece só no quadro dela.
    if (this.#ligou || this.#falhou || pares.length === 0 || pares.some((p) => p.estado !== "failed")) return;
    this.#falhou = true;
    const motivo = motivoDaFalha({
      temRede: pares.some((p) => p.achouRede),
      respondeu: pares.some((p) => p.respondeu),
    });
    console.log(`[voz] ninguém ligou: ${motivo.codigo}`);
    this.#eventos.aoFalhar(motivo);
  }

  #acertaTodos(): void {
    for (const p of this.#pares.values()) void p.acerta();
  }

  // ── O som que sai ───────────────────────────────────────────────────────────────────────

  definirMudo(mudo: boolean): void {
    this.#som.mudo(mudo);
  }
  /** Fora da vez, ou calada por quem modera: nem a voz nem a música saem, e a pessoa não reabre daqui. */
  definirMudoImpositivo(imposto: boolean): void {
    this.#som.imposto(imposto);
  }
  /**
   * O microfone escolhido mudou, ou o jeito de tratá-lo. Se o novo não abre, o de antes continua. Fora de uma chamada
   * nenhum abre: a próxima já lê a escolha nova.
   */
  trocarMicrofone(): Promise<void> {
    return this.#sessionId === null ? Promise.resolve() : this.#som.troca();
  }
  /** De 0 a 100. Vale para a próxima chamada também. */
  definirVolumeEntrada(p: number): void {
    this.#som.volume(p / 100);
  }
  /** `false`: a captura veio sem som, ou não há como misturar. */
  ativarMusica(sistema: MediaStream): boolean {
    return this.#sessionId !== null && this.#som.toca(sistema);
  }
  desativarMusica(): void {
    this.#som.semMusica();
  }
  /** De 0 a 1. */
  definirVolumeMusica(v: number): void {
    this.#som.volumeDaMusica(v);
  }
  definirReverb(ajuste: import("./reverb").Reverb): void {
    this.#som.reverb(ajuste);
  }
  nivelDeVoz(): number | null {
    return this.#som.nivel();
  }
  get vozAudivel(): boolean {
    return this.#som.audivel;
  }

  // ── A imagem que sai ────────────────────────────────────────────────────────────────────

  /** A câmera vai a todos da chamada, inclusive a quem chegar depois. */
  async definirVideoLocal(trilha: MediaStreamTrack): Promise<void> {
    this.#camera = trilha;
    await Promise.all([...this.#pares.values()].map((p) => p.acerta()));
  }
  async removerVideoLocal(): Promise<void> {
    this.#camera = null;
    this.#tetos.clear();
    await Promise.all([...this.#pares.values()].map((p) => p.acerta()));
  }
  /** Uma trilha da tela, a uma pessoa. `null`: ela não está na chamada. */
  enviarTrilha(parHex: string, trilha: MediaStreamTrack): EnvioDeTrilha | null {
    return this.#pares.get(parHex.toLowerCase())?.envia(trilha) ?? null;
  }
  /** A ligação com ela passa pelo computador de outra pessoa, e por ali a tela não vai. */
  viaAjuda(parHex: string): boolean {
    return this.#pares.get(parHex.toLowerCase())?.viaAjuda === true;
  }
  /** Quem assiste espera esta imagem de novo: a próxima leitura que crescer conta como chegada. */
  rearmarVideo(parHex: string, origem: OrigemDaTrilha): void {
    this.#pares.get(parHex.toLowerCase())?.rearma(origem);
  }
}
