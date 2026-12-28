/**
 * Os `MediaStream` de câmera vivos, fora da árvore do React, pela mesma razão dos de tela
 * (`telaStreams.ts`). Ficam separados deles porque a mesma pessoa pode ter os dois, e um acaba sem o outro.
 */

/** A câmera que este computador captura e envia. */
let minha: MediaStream | null = null;

/** As recebidas, pela chave de quem transmite. */
const recebidas = new Map<string, MediaStream>();

export function guardarCameraLocal(stream: MediaStream | null): void {
  minha = stream;
}

export function cameraLocal(): MediaStream | null {
  return minha;
}

export function guardarCameraRecebida(peerHex: string, stream: MediaStream): void {
  recebidas.set(peerHex.toLowerCase(), stream);
}

export function cameraRecebida(peerHex: string): MediaStream | null {
  return recebidas.get(peerHex.toLowerCase()) ?? null;
}

export function esquecerCameraRecebida(peerHex: string): void {
  recebidas.delete(peerHex.toLowerCase());
}
