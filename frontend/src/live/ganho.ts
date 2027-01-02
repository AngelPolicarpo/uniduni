import { pararTrilha } from "./audioPipeWire";

/** A voz e a saída geral continuam em 0–100. Só o áudio do sistema admite reforço. */
export const VOLUME_MAXIMO = 300;

export function limitarVolume(valor: number): number {
  return Number.isFinite(valor) ? Math.max(0, Math.min(VOLUME_MAXIMO, valor)) : 100;
}

/** Muda o nível em poucos milissegundos sem estalos ao arrastar o controle. */
export function ajustarGanho(no: GainNode, valor: number): void {
  if (typeof no.gain.setTargetAtTime !== "function") {
    no.gain.value = valor;
    return;
  }
  const agora = no.context.currentTime;
  no.gain.cancelAndHoldAtTime(agora);
  if (valor === 0) no.gain.setValueAtTime(0, agora);
  else no.gain.setTargetAtTime(valor, agora, 0.005);
}

// Abaixo de 85% de pico a resposta é linear. Acima disso, a curva arredonda só os
// picos. Ela não tem memória, então uma batida forte nunca abaixa a nota seguinte.
// O WaveShaper só aceita [-1, 1]. Reserve espaço para 3x de música mais 1x de voz.
const MARGEM = 1 + VOLUME_MAXIMO / 100;
const CURVA = Float32Array.from({ length: 8193 }, (_, i) => {
  const x = (i / 4096 - 1) * MARGEM;
  return Math.abs(x) <= 0.85 ? x : Math.sign(x) * (0.85 + 0.15 * Math.tanh((Math.abs(x) - 0.85) / 0.15));
});

export function protegerPicos(ctx: AudioContext, saida: AudioNode): AudioNode {
  if (typeof ctx.createWaveShaper !== "function") return saida;
  const entrada = ctx.createGain();
  entrada.gain.value = 1 / MARGEM;
  const picos = ctx.createWaveShaper();
  picos.curve = CURVA;
  entrada.connect(picos);
  picos.connect(saida);
  return entrada;
}

/**
 * O volume nativo do vídeo só chega a 100%. Acima disso substituímos apenas o
 * áudio na cópia local do fluxo. O mesmo vídeo continua responsável pela saída
 * escolhida, pelo mudo e pela reprodução. Nunca há um segundo alto-falante.
 */
export function amplificarTela(stream: MediaStream, volume: number) {
  if (typeof AudioContext !== "function" || !stream.getAudioTracks().length) return null;
  let ctx: AudioContext | undefined;
  try {
    ctx = new AudioContext({ sampleRate: 48_000 });
    const fonte = ctx.createMediaStreamSource(stream);
    const ganho = ctx.createGain();
    ganho.gain.value = volume / 100;
    const saida = ctx.createMediaStreamDestination();
    fonte.connect(ganho);
    ganho.connect(protegerPicos(ctx, saida));
    const audio = saida.stream.getAudioTracks()[0]!;
    audio.contentHint = "music";
    const local = new MediaStream([...stream.getVideoTracks(), audio]);
    const contexto = ctx;
    const acordar = () => {
      if (contexto.state === "suspended") void contexto.resume().catch(() => undefined);
    };
    contexto.onstatechange = acordar;
    acordar();
    return {
      stream: local,
      ajustar: (valor: number) => ajustarGanho(ganho, valor / 100),
      fechar() {
        contexto.onstatechange = null;
        fonte.disconnect();
        audio.stop();
        void contexto.close().catch(() => undefined);
      },
    };
  } catch (e) {
    void ctx?.close().catch(() => undefined);
    console.warn("[tela] sem amplificação, preservando o áudio recebido", e);
    return null;
  }
}

// A captura é a mesma para todos os espectadores. O controle pertence a ela
// e funciona mesmo que quem apresenta recolha a chamada ou troque de canal.
interface SomDoEnvio {
  readonly stream: MediaStream;
  readonly volume: number;
  ajustar(valor: number): void;
  fechar(): void;
}

const envios = new WeakMap<MediaStream, SomDoEnvio>();

export function prepararEnvio(captura: MediaStream): MediaStream {
  const som = amplificarTela(captura, 100);
  if (!som) return captura;
  let volume = 100;
  envios.set(captura, {
    ...som,
    get volume() { return volume; },
    ajustar(valor) {
      volume = limitarVolume(valor);
      som.ajustar(volume);
    },
  });
  return som.stream;
}

export function somEnviado(captura: MediaStream | null) {
  return captura ? envios.get(captura) : undefined;
}

export function encerrarEnvio(captura: MediaStream): void {
  envios.get(captura)?.fechar();
  envios.delete(captura);
  for (const t of captura.getTracks()) {
    t.onended = null;
    pararTrilha(t);
  }
}
