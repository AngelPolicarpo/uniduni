import { ajustarGanho } from "./ganho";

export type AlvoReverb = "voz" | "musica" | "ambas";
export type Reverb = { ligado: boolean; alvo: AlvoReverb; intensidade: number };
export const SEM_REVERB: Reverb = { ligado: false, alvo: "voz", intensidade: 25 };

/** Resposta de uma sala curta, com pré-atraso para preservar a articulação. */
function sala(ctx: AudioContext) {
  const taxa = ctx.sampleRate;
  const resposta = ctx.createBuffer(2, Math.ceil(taxa * 1.6), taxa);
  for (let c = 0; c < 2; c++) {
    const amostras = resposta.getChannelData(c);
    let reflexao = 0;
    const inicio = Math.round(taxa * (0.021 + c * 0.002));
    for (let i = inicio; i < amostras.length; i++) {
      reflexao = 0.62 * reflexao + 0.38 * (Math.random() * 2 - 1);
      amostras[i] = reflexao * Math.exp(-4.7 * (i - inicio) / taxa);
    }
  }
  return resposta;
}

/** Em paralelo com o som direto. Um único convolutor para as duas entradas. */
export class ReverbDaSala {
  #impulso?: AudioBuffer;
  #efeito?: { fontes: AudioNode[]; sala: ConvolverNode; nivel: GainNode };

  ligar(ctx: AudioContext, fontes: AudioNode[], saida: AudioNode, intensidade: number) {
    if (!fontes.length || !intensidade || !ctx.createConvolver) return this.desligar();
    const atual = this.#efeito;
    if (!atual || atual.fontes.length !== fontes.length || fontes.some((no, i) => atual.fontes[i] !== no)) {
      this.desligar();
      const efeito = ctx.createConvolver();
      efeito.buffer = this.#impulso ??= sala(ctx);
      const nivel = ctx.createGain();
      nivel.gain.value = 0;
      for (const fonte of fontes) fonte.connect(efeito);
      efeito.connect(nivel);
      nivel.connect(saida);
      this.#efeito = { fontes, sala: efeito, nivel };
    }
    ajustarGanho(this.#efeito!.nivel, intensidade / 100);
  }

  desligar() {
    const efeito = this.#efeito;
    if (!efeito) return;
    for (const fonte of efeito.fontes) fonte.disconnect(efeito.sala);
    efeito.sala.disconnect();
    efeito.nivel.disconnect();
    this.#efeito = undefined;
  }
}
