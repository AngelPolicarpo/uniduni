/**
 * A minha tela numa chamada de comunidade (§17.5): a captura, e a quem ela vai.
 *
 * Não há ligação nova. A imagem vai pela que a voz já mantém com cada pessoa, e quem sabe o que é uma
 * ligação é a malha (`voz.ts`); aqui só se conhecem trilhas, pessoas e teto de banda.
 *
 * **Primeiro a permissão, depois a captura** (`T-41`): `share.start` → declaração ao processo
 * principal → `getDisplayMedia`. Ao contrário, o aviso de captura do sistema acenderia à toa para quem
 * não pode compartilhar.
 *
 * **Recebe quem pediu para ver**, e não quem está na chamada. É o núcleo que diz quem pediu, e com que
 * qualidade a tela vai a cada um: este módulo mede a rede de cada pessoa e conta, ele decide.
 */
import { SHARE_QUALITY_KBPS, type ShareQualityDto, type ShareViewerHealthDto } from "../ipc/api";
import { desistencia, motivoDaFalhaDeCaptura } from "./recusaDeCaptura";
import { prepararEnvio, encerrarEnvio } from "./ganho";
import type { EnvioDeTrilha } from "./voz";

function log(msg: string): void {
  console.log(`[tela] ${msg}`);
}

/** De quanto em quanto se mede a rede de quem assiste (§17.6). */
const MEDE_MS = 2_000;

/** O que este módulo precisa da malha. */
export interface PortaDaMalha {
  /** `null`: a pessoa não está na chamada. */
  enviarTrilha(parHex: string, trilha: MediaStreamTrack): EnvioDeTrilha | null;
  /** A ligação com ela passa pelo computador de outra pessoa, e por ali a tela não vai. */
  viaAjuda(parHex: string): boolean;
}

/** O que este módulo pede ao núcleo (§15.4). */
export interface PortaDeTela {
  start(a: { channelId: string; quality: ShareQualityDto }): Promise<{ sessionId: string }>;
  stop(a: { sessionId: string }): Promise<unknown>;
  join(a: { sessionId: string }): Promise<{ presenterKey: string }>;
  leave(a: { sessionId: string }): Promise<unknown>;
  setQuality(a: { sessionId: string; quality: ShareQualityDto }): Promise<unknown>;
  report(a: {
    sessionId: string;
    samples: Array<{ viewerKey: string; rttMs: number; lossPct: number }>;
  }): Promise<unknown>;
}

/** O que o processo principal precisa saber antes de conceder a captura. */
export interface DeclaracaoDeCaptura {
  /** É por ela que ele pergunta ao núcleo se pode. `null` desfaz a declaração anterior. */
  sessionId: string | null;
  kind: "screen" | "window";
  /** A fonte apontada no seletor. `null` é "a primeira do tipo". */
  sourceId: string | null;
  audio: boolean;
}

export interface FabricaDeCaptura {
  declararSessao(a: DeclaracaoDeCaptura): Promise<void>;
  capturar(a: { kind: "screen" | "window"; audio: boolean }): Promise<MediaStream>;
}

export interface EventosDaTela {
  /** Um teto de vídeo por ligação. Zero suspende só a imagem RTP. */
  distribuir?(id: string, imagem: MediaStreamTrack, tetos: Map<string, number>, comSom: boolean): Map<string, number>;
  aoParar?(): void;
  /** A transmissão não subiu. */
  aoFalhar(motivo: string): void;
  /** A pessoa parou pelo botão do sistema, que não passa pelo Uniduni. */
  aoEncerrarNaFonte(): void;
  /** Quem pediu para ver e não recebe, porque a ligação passa pelo computador de outra pessoa. */
  aoMudarSemCaminho?(pares: readonly string[]): void;
}

/** O que a captura está entregando, lido da trilha: a fonte pode aproximar ou ignorar o que se pede. */
export interface PerfilDeCaptura {
  height: number | null;
  frameRate: number | null;
}

interface PedidoDeTela {
  channelId: string;
  quality?: ShareQualityDto;
  kind?: "screen" | "window";
  sourceId?: string | null;
  audio?: boolean;
}

/** Quem recebe a minha tela. O teto de banda é da imagem; o som ou vai, ou não vai. */
interface Espectador {
  readonly imagem: EnvioDeTrilha;
  readonly som: EnvioDeTrilha | null;
  teto: number | null;
  altura?: number;
}

const SEM_DECLARACAO: DeclaracaoDeCaptura = { sessionId: null, kind: "screen", sourceId: null, audio: false };

/**
 * Sem nome para dar, o sistema põe no rótulo da captura o id dela (`screen:-3:0`), que não é nome.
 * Vazio é "não há o que dizer além de que é uma tela".
 */
export function nomeDaFonte(rotulo: string): string {
  if (rotulo.startsWith("window:")) return "Janela";
  return /^(screen|web-contents-media-stream):/.test(rotulo) ? "" : rotulo;
}

function perfilDaTrilha(trilha: MediaStreamTrack): PerfilDeCaptura {
  const { height, frameRate } = trilha.getSettings();
  return { height: height ?? null, frameRate: frameRate === undefined ? null : Math.round(frameRate) };
}

function encerra(e: Espectador): void {
  void e.imagem.encerrar().catch(() => undefined);
  void e.som?.encerrar().catch(() => undefined);
}

/** A tela que este computador apresenta: uma por vez, por mais que o canal aceite a de várias pessoas. */
export class EstrelaDeTela {
  readonly #porta: PortaDeTela;
  readonly #malha: PortaDaMalha;
  readonly #captura: FabricaDeCaptura;
  readonly #eventos: EventosDaTela;
  readonly #espectadores = new Map<string, Espectador>();
  #sessionId: string | null = null;
  #stream: MediaStream | null = null;
  #imagem: MediaStreamTrack | null = null;
  #som: MediaStreamTrack | null = null;
  /** Quem quer ver, como o núcleo disse por último: pode ser antes de haver o que mostrar. */
  #audiencia: readonly ShareViewerHealthDto[] = [];
  #semCaminho = "";
  #relogio: ReturnType<typeof setInterval> | null = null;
  /**
   * Começar e parar, um de cada vez e na ordem em que foram pedidos. "Tentar de novo" pede os dois
   * seguidos, e juntos o segundo captura enquanto o primeiro ainda desfaz: a tela nova nasceria morta.
   */
  #fila: Promise<unknown> = Promise.resolve();
  /** Sobe quando se pede para parar, e não na vez dele na fila: a caixa do sistema pode estar aberta. */
  #paradas = 0;

  constructor(porta: PortaDeTela, malha: PortaDaMalha, captura: FabricaDeCaptura, eventos: EventosDaTela) {
    this.#porta = porta;
    this.#malha = malha;
    this.#captura = captura;
    this.#eventos = eventos;
  }

  get sessionId(): string | null {
    return this.#sessionId;
  }
  /** Quem está recebendo a minha tela. */
  get espectadores(): string[] {
    return [...this.#espectadores.keys()];
  }
  /** A minha tela, para a conferência de quem apresenta. */
  get stream(): MediaStream | null {
    return this.#stream;
  }
  get rotuloDaFonte(): string {
    return nomeDaFonte(this.#imagem?.label ?? "");
  }
  /** A captura veio com som. Pedir não basta: nem todo sistema separa o som de uma janela. */
  get comAudio(): boolean {
    return this.#som !== null;
  }

  #enfileira<T>(op: () => Promise<T>): Promise<T> {
    const vez = this.#fila.then(op, op);
    this.#fila = vez.catch(() => undefined);
    return vez;
  }

  // ── Apresentar ──────────────────────────────────────────────────────────────────────────

  apresentar(a: PedidoDeTela): Promise<{ sessionId: string }> {
    const paradas = this.#paradas;
    return this.#enfileira(() => this.#apresenta(a, () => paradas !== this.#paradas));
  }

  async #apresenta(a: PedidoDeTela, desistiu: () => boolean): Promise<{ sessionId: string }> {
    if (desistiu()) throw desistencia();
    const { sessionId } = await this.#porta.start({ channelId: a.channelId, quality: a.quality ?? "balanced" });
    this.#sessionId = sessionId;
    const kind = a.kind ?? "screen";
    const audio = a.audio === true;
    await this.#captura.declararSessao({ sessionId, kind, sourceId: a.sourceId ?? null, audio });
    // Parou enquanto o núcleo respondia: abrir a caixa do sistema seria perguntar à toa. Quem limpa é
    // o `parar` que vem logo atrás na fila, aqui e nas desistências abaixo.
    if (desistiu()) throw desistencia();
    try {
      const stream = await this.#captura.capturar({ kind, audio });
      this.#stream = stream;
      this.#imagem = stream.getVideoTracks()[0] ?? null;
      this.#som = prepararEnvio(stream).getAudioTracks()[0] ?? null;
    } catch (e) {
      if (!desistiu()) await this.#naoSubiu(e);
      throw e;
    }
    if (desistiu()) throw desistencia();
    const imagem = this.#imagem;
    if (imagem === null) {
      const erro = new Error("captura sem imagem");
      await this.#naoSubiu(erro);
      throw erro;
    }
    log(`no ar · '${imagem.label}'${audio ? (this.comAudio ? " · com som" : " · sem som: a fonte não o entregou") : ""}`);
    imagem.onended = () => {
      log("encerrada pelo sistema");
      this.#eventos.aoEncerrarNaFonte();
    };
    this.#relogio = setInterval(() => void this.medir(), MEDE_MS);
    this.aplicarSaude(sessionId, this.#audiencia);
    return { sessionId };
  }

  /**
   * O motivo vai antes de a sessão acabar: `share.stopped` volta antes da própria resposta, e quem o
   * recebe tira o cartão da tela. Depois disso, o motivo não teria onde aparecer.
   */
  async #naoSubiu(e: unknown): Promise<void> {
    log(`não subiu: ${e instanceof Error ? e.message : String(e)}`);
    const motivo = motivoDaFalhaDeCaptura(e);
    if (motivo !== null) this.#eventos.aoFalhar(motivo);
    await this.#para();
  }

  parar(): Promise<void> {
    this.#paradas++;
    return this.#enfileira(() => this.#para());
  }

  async #para(): Promise<void> {
    const sessionId = this.#sessionId;
    if (sessionId === null) return;
    if (this.#relogio !== null) clearInterval(this.#relogio);
    this.#relogio = null;
    this.#eventos.aoParar?.();
    for (const e of this.#espectadores.values()) encerra(e);
    this.#espectadores.clear();
    if (this.#stream) encerrarEnvio(this.#stream);
    this.#stream = this.#imagem = this.#som = this.#sessionId = null;
    this.#audiencia = [];
    this.#semCaminho = "";
    await this.#captura.declararSessao(SEM_DECLARACAO).catch(() => undefined);
    await this.#porta.stop({ sessionId }).catch(() => undefined);
    log("encerrada");
  }

  // ── A quem ela vai ──────────────────────────────────────────────────────────────────────

  /**
   * `share.health`: quem quer ver, e com que qualidade a tela vai a cada um. Chega inteira, e a última
   * é que vale. Quem ainda não aparece na chamada deste lado entra na próxima, dois segundos depois.
   */
  recalcular(): void {
    if (this.#sessionId) this.aplicarSaude(this.#sessionId, this.#audiencia);
  }

  aplicarSaude(sessionId: string, viewers: readonly ShareViewerHealthDto[]): void {
    if (sessionId !== this.#sessionId) return;
    this.#audiencia = viewers;
    const imagem = this.#imagem;
    if (imagem === null) return;
    const pedidos = new Map(viewers.map(v => [v.key.toLowerCase(), SHARE_QUALITY_KBPS[v.quality]]));
    const agora = this.#eventos.distribuir?.(sessionId, imagem, pedidos, this.comAudio) ?? pedidos;
    for (const [par, e] of this.#espectadores) {
      // Quem saiu da chamada e voltou é outra ligação: o envio de antes não leva a lugar nenhum.
      if (agora.has(par) && e.imagem.vivo) continue;
      this.#espectadores.delete(par);
      encerra(e);
      log(`${par.slice(0, 8)} deixou de ver`);
    }
    for (const [par, teto] of agora) {
      const e = this.#espectadores.get(par) ?? this.#serve(par, imagem);
      const altura = imagem.getSettings().height;
      if (e === null || (e.teto === teto && e.altura === altura)) continue;
      e.teto = teto;
      e.altura = altura;
      const ajuste = this.#eventos.distribuir ? e.imagem.definirBitrateKbps(teto, true) : e.imagem.definirBitrateKbps(teto);
      void ajuste.catch(() => { e.teto = null; });
    }
    this.#contaSemCaminho();
  }

  #serve(par: string, trilha: MediaStreamTrack): Espectador | null {
    const imagem = this.#malha.enviarTrilha(par, trilha);
    if (imagem === null) return null;
    const som = this.#som === null ? null : this.#malha.enviarTrilha(par, this.#som);
    const e: Espectador = { imagem, som, teto: null };
    this.#espectadores.set(par, e);
    return e;
  }

  #contaSemCaminho(): void {
    const agora = this.espectadores.filter((par) => this.#malha.viaAjuda(par)).sort();
    if (agora.join() === this.#semCaminho) return;
    this.#semCaminho = agora.join();
    this.#eventos.aoMudarSemCaminho?.(agora);
  }

  /** Uma volta do relógio: o que a rede de cada um está dizendo. O que se faz com isso volta por `share.health`. */
  async medir(): Promise<void> {
    const sessionId = this.#sessionId;
    if (sessionId === null) return;
    this.#contaSemCaminho();
    const lidas = await Promise.all(
      [...this.#espectadores].map(async ([viewerKey, e]) => {
        if (!e.teto) return [];
        const lida = await e.imagem.estatisticas().catch(() => null);
        return lida === null ? [] : [{ viewerKey, ...lida }];
      }),
    );
    const samples = lidas.flat();
    if (samples.length === 0 || sessionId !== this.#sessionId) return;
    await this.#porta.report({ sessionId, samples }).catch(() => undefined);
  }

  // ── O que quem apresenta ajusta ─────────────────────────────────────────────────────────

  /** O teto de banda de todos. Quem o põe em cada ligação é o `share.health` que vem em seguida. */
  async definirQualidade(sessionId: string, quality: ShareQualityDto): Promise<void> {
    await this.#porta.setQuality({ sessionId, quality });
  }

  /** Resolução e quadros por segundo da captura. `null` é "como a fonte entregar". */
  async definirCaptura(a: PerfilDeCaptura): Promise<PerfilDeCaptura> {
    const trilha = this.#imagem;
    if (trilha === null) return { height: null, frameRate: null };
    try {
      // Sem nada pedido, isto é o que desfaz o pedido anterior.
      await trilha.applyConstraints({
        ...(a.height === null ? {} : { height: { max: a.height } }),
        ...(a.frameRate === null ? {} : { frameRate: { max: a.frameRate } }),
      });
    } catch {
      log("a fonte não aceitou a mudança, e segue como estava");
    }
    return perfilDaTrilha(trilha);
  }

  perfilDeCaptura(): PerfilDeCaptura {
    return this.#imagem === null ? { height: null, frameRate: null } : perfilDaTrilha(this.#imagem);
  }

  // ── A tela dos outros ───────────────────────────────────────────────────────────────────

  /** Pede para ver. Devolve de quem é. */
  async assistir(sessionId: string): Promise<string> {
    return (await this.#porta.join({ sessionId })).presenterKey;
  }

  /** Quem apresenta para de mandar, e o que esta tela custava em rede e processador vai a zero. */
  async deixarDeAssistir(sessionId: string): Promise<void> {
    await this.#porta.leave({ sessionId });
  }
}
