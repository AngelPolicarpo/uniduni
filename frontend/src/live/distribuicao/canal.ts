import type { Medicao } from "./banda";

export const PROTOCOLO = "tela/2";
export type Mensagem = string | ArrayBuffer;
/** SCTP ordenado. Cada mensagem binária é um fragmento de até 16 KiB. */
export const FRAGMENTO = 16 * 1024;
const MAX_TEXTO = 2048;

export class Canal {
  readonly #canal: RTCDataChannel;
  #antes?: { ms: number; bytes: number; voz: number; tela: number };
  #inicio = 0;
  #avisos = 0;
  #bytes = 0;

  constructor(canal: RTCDataChannel, receber: (dado: Mensagem) => void) {
    this.#canal = canal;
    canal.binaryType = "arraybuffer";
    canal.onmessage = ({ data }) => {
      const agora = performance.now();
      if (agora - this.#inicio >= 1000) {
        this.#inicio = agora;
        this.#avisos = this.#bytes = 0;
      }
      if (typeof data === "string") {
        if (data.length > MAX_TEXTO || ++this.#avisos > 100) return;
      } else {
        if (!(data instanceof ArrayBuffer) || data.byteLength > FRAGMENTO || (this.#bytes += data.byteLength) > 2_000_000) return;
      }
      receber(data);
    };
  }

  get aberto(): boolean { return this.#canal.readyState === "open"; }
  enviar(dado: Mensagem): boolean {
    const c = this.#canal;
    if (!this.aberto || c.bufferedAmount > 196608) return false;
    try {
      if (typeof dado === "string") c.send(dado);
      else c.send(dado);
      return true;
    } catch { return false; }
  }

  medir(r: RTCStatsReport, ms: number): Medicao | null {
    let bytes = 0, voz = 0, tela = 0, perda = 0, rtt = 0;
    r.forEach(s => {
      if (s.type === "transport") bytes += Number(s.bytesSent) || 0;
      if (s.type === "outbound-rtp" && s.kind === "audio") voz += Number(s.bytesSent) || 0;
      if (s.type === "outbound-rtp" && s.mid === "2") tela += Number(s.bytesSent) || 0;
      if (s.type === "remote-inbound-rtp") perda = Math.max(perda, Number(s.fractionLost) || 0);
      if (s.type === "candidate-pair" && s.nominated) rtt = Math.round((s.currentRoundTripTime || 0) * 1000);
    });
    const a = this.#antes;
    this.#antes = { ms, bytes, voz, tela };
    if (!a || ms <= a.ms || bytes < a.bytes) return null;
    const taxa = (n: number) => Math.max(0, n * 8 / (ms - a.ms));
    return { kbps: taxa(bytes - a.bytes), voz: taxa(voz - a.voz), tela: taxa(tela - a.tela), perda, rtt, fila: this.#canal.bufferedAmount };
  }
}
