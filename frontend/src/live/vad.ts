/** Um pedaço de sílaba: 11 ms a 48 kHz. */
const TRECHO = 512;

/**
 * O volume que passa por `medidor`, de 0 a 1: o do trecho mais alto entre os que ele guarda. A média de todos cairia com as
 * pausas entre as palavras. `amostras` é de quem mede, para não criar uma por leitura.
 */
export function nivelDe(medidor: AnalyserNode, amostras: Uint8Array<ArrayBuffer>): number {
  medidor.getByteTimeDomainData(amostras);
  let maior = 0;
  for (let i = 0; i < amostras.length; i += TRECHO) {
    const trecho = amostras.subarray(i, i + TRECHO);
    let soma = 0;
    for (const x of trecho) soma += ((x - 128) / 128) ** 2;
    maior = Math.max(maior, soma / trecho.length);
  }
  return Math.sqrt(maior);
}

/**
 * Se a pessoa está falando (§17.6), pelo nível do microfone (`Som.nivel`). A fala começa acima do limiar e
 * só termina bem abaixo dele: sem essa folga, um nível perto do limiar piscaria o anel, e cada virada é um
 * aviso aos outros.
 */
export function estaFalando(nivel: number, threshold: number, falandoAntes: boolean): boolean {
  if (falandoAntes) return nivel > threshold * 0.6;
  return nivel > threshold;
}
