/**
 * A minha tela numa conversa direta (§31.15).
 *
 * É a de uma sala (`tela.ts`) sem quase nada dela: só há uma pessoa do outro lado, ela já foi aceita na
 * conversa, e por isso não há sessão a abrir, audiência a acompanhar nem qualidade a repartir. Com uma
 * ligação só, o próprio navegador já ajusta a imagem à rede dela.
 *
 * O que não muda é a ordem (`T-41`): declara-se a captura ao processo principal, que pergunta ao núcleo
 * se a chamada está de pé, e só então a tela é capturada. No lugar da sessão vai a conversa.
 */
import { pararTrilha } from "./audioPipeWire";
import { CapturaRecusada, desistencia, motivoDaFalhaDeCaptura } from "./recusaDeCaptura";
import { prepararEnvio, encerrarEnvio, somEnviado } from "./ganho";
import type { EnvioDeTrilha } from "./voz";

function log(msg: string): void {
  console.log(`[dm-tela] ${msg}`);
}

export interface PortaDaMalhaDeTela {
  /** Quem está na chamada comigo: nenhuma pessoa, ou uma. */
  pares(): string[];
  enviarTrilha(parHex: string, trilha: MediaStreamTrack): EnvioDeTrilha | null;
}

export interface FabricaDeCapturaDeTela {
  declararSessao(a: { sessionId: string; kind: "screen" | "window"; sourceId: string | null; audio: boolean }): Promise<void>;
  capturar(a: { kind: "screen" | "window"; audio: boolean }): Promise<MediaStream>;
}

export interface EventosDaTelaDaDm {
  /** A pessoa parou pelo botão do sistema. */
  aoEncerrarNaFonte(): void;
}

/**
 * Por que a captura não aconteceu. `null` é desistência, que não é erro. Fora do Electron,
 * `NotAllowedError` tanto é a caixa fechada quanto a permissão negada, e as duas pedem a mesma coisa.
 */
export function motivoDoErroDeTela(e: unknown): string | null {
  if (e instanceof CapturaRecusada) return motivoDaFalhaDeCaptura(e);
  const nome = (e as { name?: string } | null)?.name ?? "";
  if (nome === "AbortError") return null;
  if (nome === "NotAllowedError" || nome === "SecurityError") return "A captura de tela não foi autorizada.";
  if (nome === "NotFoundError") return "A fonte escolhida não está mais disponível.";
  return "Não foi possível compartilhar a tela.";
}

export class TelaDaDm {
  readonly #malha: PortaDaMalhaDeTela;
  readonly #captura: FabricaDeCapturaDeTela;
  readonly #eventos: EventosDaTelaDaDm;
  #stream: MediaStream | null = null;
  #envios: EnvioDeTrilha[] = [];
  /** Sobe a cada `parar`: a caixa do sistema que ainda estava aberta não vale mais nada. */
  #paradas = 0;

  constructor(malha: PortaDaMalhaDeTela, captura: FabricaDeCapturaDeTela, eventos: EventosDaTelaDaDm) {
    this.#malha = malha;
    this.#captura = captura;
    this.#eventos = eventos;
  }

  get transmitindo(): boolean {
    return this.#stream !== null;
  }
  /** A minha tela, para a conferência de quem apresenta. */
  get stream(): MediaStream | null {
    return this.#stream;
  }

  async iniciar(a: {
    conversationId: string;
    kind: "screen" | "window";
    sourceId?: string | null;
    audio: boolean;
  }): Promise<void> {
    this.parar();
    const paradas = this.#paradas;
    const { kind, audio } = a;
    await this.#captura.declararSessao({ sessionId: a.conversationId, kind, sourceId: a.sourceId ?? null, audio });
    if (paradas !== this.#paradas) throw desistencia();
    const stream = await this.#captura.capturar({ kind, audio });
    const imagem = stream.getVideoTracks()[0];
    if (paradas !== this.#paradas || imagem === undefined) {
      for (const t of stream.getTracks()) pararTrilha(t);
      throw imagem === undefined
        ? Object.assign(new Error("captura sem imagem"), { name: "NotFoundError" })
        : desistencia();
    }
    this.#stream = stream;
    prepararEnvio(stream);
    imagem.onended = () => {
      log("encerrada pelo sistema");
      this.#eventos.aoEncerrarNaFonte();
    };
    this.serve();
    log(`no ar · '${imagem.label}'${stream.getAudioTracks().length === 0 ? " · sem som" : " · com som"}`);
  }

  /** Manda a quem está na chamada. De novo quando a pessoa volta: a ligação com ela é outra. */
  serve(): void {
    if (this.#stream === null || this.#envios.some((e) => e.vivo)) return;
    const trilhas = (somEnviado(this.#stream)?.stream ?? this.#stream).getTracks();
    this.#envios = this.#malha
      .pares()
      .flatMap((par) => trilhas.map((t) => this.#malha.enviarTrilha(par, t)))
      .filter((e) => e !== null);
  }

  /** Tira a tela da ligação e solta a captura: sem a segunda metade, o aviso do sistema ficaria aceso. */
  parar(): void {
    this.#paradas++;
    if (this.#stream === null) return;
    for (const e of this.#envios) void e.encerrar().catch(() => undefined);
    this.#envios = [];
    encerrarEnvio(this.#stream);
    this.#stream = null;
    log("encerrada");
  }
}
