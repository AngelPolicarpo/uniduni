import { perfilDeVideo } from "./banda";

/** Adaptadores para o MediaStreamTrack do Chromium. Nunca transferir a captura original. */
interface Fluxos {
  MediaStreamTrackProcessor?: new (p: { track: MediaStreamTrack; maxBufferSize: number }) => { readable: ReadableStream<VideoFrame> };
  MediaStreamTrackGenerator?: new (p: { kind: "video" }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> };
}
const fluxos = globalThis as Fluxos;
export function temCodec(): boolean {
  return !!(globalThis.crypto?.subtle && fluxos.MediaStreamTrackProcessor && fluxos.MediaStreamTrackGenerator &&
    typeof VideoDecoder !== "undefined" && typeof VideoEncoder !== "undefined");
}

/** Um codificador para todas as saídas cooperativas. Nunca se recodifica no meio. */
export class Codificador {
  readonly #codec: VideoEncoder;
  readonly #leitor: ReadableStreamDefaultReader<VideoFrame>;
  readonly #falha: () => void;
  readonly #relogio: ReturnType<typeof setInterval>;
  #config = "";
  #ultima?: VideoFrame;
  #kbps = 0;
  #taxa = 0;
  #amostra = 0;
  #desde = performance.now();
  #demanda = 0;
  #enviado = -Infinity;
  #chave = -Infinity;
  #forcar = true;
  #fechado = false;

  constructor(trilha: MediaStreamTrack, emitir: (b: ArrayBuffer, completa: boolean) => void, falha: () => void) {
    this.#falha = falha;
    this.#codec = new VideoEncoder({
      output: c => {
        if (this.#fechado) return;
        this.#medir(c.byteLength);
        const b = new ArrayBuffer(c.byteLength);
        c.copyTo(b);
        emitir(b, c.type === "key");
      },
      error: falha,
    });
    this.#leitor = new fluxos.MediaStreamTrackProcessor!({ track: trilha, maxBufferSize: 1 }).readable.getReader();
    // Uma janela imóvel pode não gerar quadros novos. Mantém a recuperação e a prova
    // de entrega ativas sem pedir outra captura ao sistema.
    this.#relogio = setInterval(() => {
      if (this.#ultima && performance.now() - this.#enviado >= 950) this.#enviar(this.#ultima);
    }, 500);
    void this.#ler().catch(() => { if (!this.#fechado) falha(); });
  }

  // A tela pode trocar de conteúdo sem outra captura. Se a produção de quadros
  // ultrapassar o alvo inicial por uma janela inteira, rever a estimativa.
  #medir(bytes: number): void {
    this.#amostra += bytes;
    const agora = performance.now();
    const ms = agora - this.#desde;
    if (ms < 3000) return;
    const taxa = this.#amostra * 8 / ms;
    if (taxa > this.#taxa * 1.1) this.#demanda = Math.min(this.#kbps, taxa);
    else if (taxa < this.#taxa * 0.55) this.#demanda = 0;
    this.#amostra = 0;
    this.#desde = agora;
  }

  teto(kbps: number, referencia: number, perfil: number): void {
    this.#kbps = Math.min(kbps, perfil);
    this.#taxa = Math.min(kbps, Math.max(150, referencia * 1.35, this.#demanda));
  }
  pedirChave(): void { this.#forcar = true; }

  async #ler(): Promise<void> {
    while (!this.#fechado) {
      const { value, done } = await this.#leitor.read();
      if (done || this.#fechado) {
        value?.close();
        if (!this.#fechado) this.#falha();
        return;
      }
      this.#ultima?.close();
      this.#ultima = value;
      this.#enviar(value);
    }
  }

  #enviar(f: VideoFrame): void {
    if (this.#fechado || this.#kbps < 100 || this.#codec.encodeQueueSize > 1) return;
    const agora = performance.now();
    const perfil = perfilDeVideo(this.#kbps, f.displayHeight);
    const fps = Math.min(30, perfil.maxFramerate);
    if (agora - this.#enviado < 950 / fps || (this.#forcar && agora - this.#chave < 200)) return;
    const escala = Math.max(perfil.scaleResolutionDownBy, f.displayWidth / 1920, f.displayHeight / 1080);
    const width = Math.max(2, 2 * Math.floor(f.displayWidth / escala / 2));
    const height = Math.max(2, 2 * Math.floor(f.displayHeight / escala / 2));
    const bitrate = Math.floor(this.#taxa * 0.84 / 25) * 25_000;
    const config = [width, height, bitrate, fps].join("-");
    const quadro = new VideoFrame(f, { timestamp: Math.floor(agora * 1000) });
    try {
      if (config !== this.#config) {
        this.#config = config;
        this.#codec.configure({ codec: "vp09.00.40.08", width, height, framerate: fps, bitrate,
          bitrateMode: "constant", latencyMode: "realtime" });
        this.#forcar = true;
      }
      const keyFrame = this.#forcar || agora - this.#chave > 1800;
      this.#codec.encode(quadro, { keyFrame });
      this.#enviado = agora;
      if (keyFrame) this.#chave = agora;
      this.#forcar = false;
    } catch {
      this.#falha();
    } finally { quadro.close(); }
  }

  fechar(): void {
    this.#fechado = true;
    clearInterval(this.#relogio);
    void this.#leitor.cancel().catch(() => undefined);
    this.#ultima?.close();
    if (this.#codec.state !== "closed") this.#codec.close();
  }
}

export class Reprodutor {
  readonly #gerador = new fluxos.MediaStreamTrackGenerator!({ kind: "video" });
  readonly #saida = this.#gerador.writable.getWriter();
  readonly #codec: VideoDecoder;
  readonly #sequencias = new Map<number, number>();
  #precisaChave = true;
  #fechado = false;

  constructor(exibir: (trilha: MediaStreamTrack, n: number) => void, falha: () => void) {
    this.#codec = new VideoDecoder({
      output: quadro => {
        const n = this.#sequencias.get(quadro.timestamp);
        this.#sequencias.delete(quadro.timestamp);
        if (this.#fechado || !n || (this.#saida.desiredSize ?? 0) <= 0 || quadro.displayWidth > 1920 || quadro.displayHeight > 1080) {
          quadro.close();
          return;
        }
        void this.#saida.write(quadro).then(() => {
          if (!this.#fechado) exibir(this.#gerador, n);
        }).catch(() => { if (!this.#fechado) falha(); }).finally(() => quadro.close());
      },
      error: falha,
    });
    this.#codec.configure({ codec: "vp09.00.40.08", optimizeForLatency: true });
  }

  receber(b: ArrayBuffer, completo: boolean, lacuna: boolean, n: number): void {
    if (this.#fechado) return;
    if (this.#codec.decodeQueueSize >= 4) { this.#precisaChave = true; return; }
    if (lacuna) this.#precisaChave = true;
    if (this.#precisaChave && !completo) return;
    this.#precisaChave = false;
    // O decodificador pode descartar quadros. Só confirmar aquele que saiu.
    const timestamp = Math.floor(performance.now() * 1000);
    if (this.#sequencias.size >= 12) this.#sequencias.delete(this.#sequencias.keys().next().value!);
    this.#sequencias.set(timestamp, n);
    this.#codec.decode(new EncodedVideoChunk({ data: b, type: completo ? "key" : "delta", timestamp }));
  }

  fechar(): void {
    this.#fechado = true;
    if (this.#codec.state !== "closed") this.#codec.close();
    void this.#saida.close().catch(() => undefined);
    this.#gerador.stop();
  }
}
