/**
 * Os `MediaStream` de tela vivos, fora da árvore do React. Um `MediaStream` não é estado de UI: no store,
 * cada render tocaria em `srcObject` e a imagem piscaria; num `useState`, ela se perderia na primeira
 * remontagem. O store guarda quem apresenta e como vai a transmissão; o pixel mora aqui.
 */

/** A tela que este computador captura e envia (§17.5). */
let minha: MediaStream | null = null;

/** As recebidas, pela chave de quem apresenta. */
const recebidas = new Map<string, MediaStream>();

export function guardarTelaDoApresentador(stream: MediaStream | null): void {
  minha = stream;
}

export function telaDoApresentador(): MediaStream | null {
  return minha;
}

export function guardarTelaRecebida(presenterHex: string, stream: MediaStream): void {
  recebidas.set(presenterHex.toLowerCase(), stream);
}

/**
 * A tela que está chegando daquela pessoa, ou `null`. Só entra aqui o que tem imagem de verdade: toda
 * ligação já nasce com o lugar da tela reservado (§17.2), e perguntar à malha diria "tem tela" sempre.
 */
export function telaRecebida(presenterHex: string): MediaStream | null {
  return recebidas.get(presenterHex.toLowerCase()) ?? null;
}

export function esquecerTelaRecebida(presenterHex: string): void {
  recebidas.delete(presenterHex.toLowerCase());
}
