/**
 * A minha câmera numa chamada (§17.2 e §9, 2.3.2), seja numa sala ou numa conversa.
 *
 * Este módulo sabe o que é uma câmera: o dispositivo escolhido, a permissão do sistema, o motivo da
 * recusa. Quem sabe levar a imagem aos outros é a malha (`voz.ts`), e ela vai a todos da chamada, como a
 * voz.
 *
 * **Captura-se primeiro e avisa-se depois**, ao contrário da tela. A câmera não pede permissão a
 * ninguém da comunidade, e `cameraOn` é só um aviso: dado antes, ele acenderia o ícone dos outros sobre
 * uma imagem que o sistema ainda pode negar.
 */

function log(msg: string): void {
  console.log(`[camera] ${msg}`);
}

/** O que este módulo precisa da malha. */
export interface PortaDaMalhaDeCamera {
  definirVideoLocal(trilha: MediaStreamTrack): Promise<void>;
  removerVideoLocal(): Promise<void>;
}

export interface FabricaDeCameraLocal {
  /** A câmera escolhida, lida na hora. */
  capturar(): Promise<MediaStream>;
}

export interface EventosDaCamera {
  /** A câmera parou por fora: cabo puxado, outro programa, permissão retirada. */
  aoEncerrarNaFonte: () => void;
}

/**
 * Por que a câmera não ligou. Os nomes são os do navegador, e cada um pede uma coisa diferente:
 * autorizar, escolher outra, ou fechar o programa que a está usando.
 */
export function motivoDoErroDeCamera(e: unknown): string {
  const nome = (e as { name?: string } | null)?.name ?? "";
  if (nome === "NotAllowedError" || nome === "SecurityError") {
    return "O sistema não autorizou o acesso à câmera.";
  }
  if (nome === "NotFoundError") return "Não há câmera ligada a este computador.";
  if (nome === "OverconstrainedError") return "A câmera escolhida não está mais disponível.";
  if (nome === "NotReadableError" || nome === "AbortError") {
    return "A câmera está em uso por outro aplicativo.";
  }
  return "Não foi possível ligar a câmera.";
}

export class CameraDaChamada {
  readonly #malha: PortaDaMalhaDeCamera;
  readonly #captura: FabricaDeCameraLocal;
  readonly #eventos: EventosDaCamera;
  #stream: MediaStream | null = null;
  #track: MediaStreamTrack | null = null;
  #fila: Promise<unknown> = Promise.resolve();
  #geracao = 0;

  constructor(
    malha: PortaDaMalhaDeCamera,
    captura: FabricaDeCameraLocal,
    eventos: EventosDaCamera,
  ) {
    this.#malha = malha;
    this.#captura = captura;
    this.#eventos = eventos;
  }

  get ligada(): boolean {
    return this.#track !== null;
  }

  /** A imagem que esta máquina captura, para o próprio tile. `null` com a câmera desligada. */
  get stream(): MediaStream | null {
    return this.#stream;
  }

  /** Como o dispositivo se chama, dito pelo sistema. */
  get rotuloDaFonte(): string {
    return this.#track?.label ?? "";
  }

  /**
   * Liga a câmera e a põe na chamada. Com uma já ligada, é troca: a de antes desliga primeiro, senão a
   * luz dela ficaria acesa.
   *
   * Uma operação por vez. Desligar enquanto o sistema ainda pergunta se pode vale para a resposta que
   * vier: a imagem é solta assim que chega.
   */
  async ligar(): Promise<{ rotulo: string }> {
    return this.#enfileirar(() => this.#ligar());
  }

  async #ligar(): Promise<{ rotulo: string }> {
    const g = ++this.#geracao;
    if (this.#track !== null) await this.#desligar();
    const stream = await this.#captura.capturar();
    if (g !== this.#geracao) {
      for (const t of stream.getTracks()) t.stop();
      throw Object.assign(new Error("captura cancelada"), { name: "CapturaCanceladaError" });
    }
    const track = stream.getVideoTracks()[0] ?? null;
    if (track === null) {
      for (const t of stream.getTracks()) t.stop();
      throw Object.assign(new Error("captura sem trilha de vídeo"), { name: "NotFoundError" });
    }
    this.#stream = stream;
    this.#track = track;
    track.onended = () => {
      log("encerrada na fonte");
      this.#eventos.aoEncerrarNaFonte();
    };
    // Se a chamada não a aceita, a câmera não pode ficar acesa sob um botão que diz "Ligar câmera".
    try {
      await this.#malha.definirVideoLocal(track);
    } catch (e) {
      await this.#desligar();
      throw e;
    }
    if (g !== this.#geracao) {
      await this.#desligar();
      throw Object.assign(new Error("captura cancelada"), { name: "CapturaCanceladaError" });
    }
    log(`ligada · '${track.label}'`);
    return { rotulo: track.label };
  }

  /** Tira a imagem da chamada e solta o dispositivo: sem a segunda metade, a luz dele ficaria acesa. */
  async desligar(): Promise<void> {
    this.#geracao++;
    return this.#enfileirar(() => this.#desligar());
  }

  async #desligar(): Promise<void> {
    if (this.#track === null && this.#stream === null) return;
    if (this.#track !== null) this.#track.onended = null;
    await this.#malha.removerVideoLocal().catch(() => undefined);
    for (const t of this.#stream?.getTracks() ?? []) t.stop();
    this.#stream = null;
    this.#track = null;
    log("desligada");
  }

  #enfileirar<T>(op: () => Promise<T>): Promise<T> {
    const proxima = this.#fila.then(op, op);
    this.#fila = proxima.catch(() => undefined);
    return proxima;
  }
}
