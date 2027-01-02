// Mesmo se o Electron entregar uma trilha bruta, nunca a misturar à chamada.
// A única fonte permitida no Linux é a porta autorizada pelo processo principal.
export async function inserirAudioIsolado(stream: MediaStream, pedido: boolean): Promise<void> {
  for (const original of stream.getAudioTracks()) {
    original.stop();
    stream.removeTrack(original);
  }
  if (!pedido) return;
  const som = await audioPipeWire().catch(() => null);
  if (som) stream.addTrack(som);
}

// O Chromium do Electron aceita PCM via WebCodecs. A trilha gerada entra na
// mesma mistura, volume e envio WebRTC que o som nativo do Windows.
type Gerador = MediaStreamTrack & { writable: WritableStream<AudioData> };
declare const MediaStreamTrackGenerator: new (tipo: "audio") => Gerador;

const capturas = new WeakMap<MediaStreamTrack, () => void>();

// stop() local não dispara "ended". Fechar a porta também quando a pessoa
// cancela a captura antes de conectá-la à chamada.
export function pararTrilha(trilha: MediaStreamTrack): void {
  capturas.get(trilha)?.();
  trilha.stop();
}

async function audioPipeWire(): Promise<MediaStreamTrack | null> {
  if (typeof MediaStreamTrackGenerator !== "function" || typeof AudioData !== "function") return null;
  const trilha = new MediaStreamTrackGenerator("audio");
  const envio = trilha.writable.getWriter();
  const { port1: porta, port2 } = new MessageChannel();
  return new Promise((resolve) => {
    let ativo = true;
    let tempo = 0;
    const prazo = setTimeout(fechar, 3_000);
    function fechar() {
      if (!ativo) return;
      ativo = false;
      clearTimeout(prazo);
      capturas.delete(trilha);
      porta.postMessage("parar");
      porta.close();
      void envio.close().catch(() => undefined);
      resolve(null);
    }
    capturas.set(trilha, fechar);
    porta.onmessageerror = fechar;
    porta.onmessage = ({ data }) => {
      if (data === "pronto") {
        clearTimeout(prazo);
        resolve(trilha);
        return;
      }
      // 10 ms por pacote. O relógio da trilha é o das amostras, independente
      // de quão ocupada está a interface no momento em que a mensagem chega.
      if (!(data instanceof Uint8Array) || data.byteLength !== 1920 || trilha.readyState === "ended") {
        fechar();
        return;
      }
      const bloco = new AudioData({
        format: "s16", sampleRate: 48_000, numberOfChannels: 2, numberOfFrames: 480,
        timestamp: tempo, data: new Uint8Array(data),
      });
      tempo += 10_000;
      void envio.write(bloco).then(() => porta.postMessage("recebido"), fechar).finally(() => bloco.close());
    };
    window.postMessage("audio-pipewire", "*", [port2]);
  });
}
