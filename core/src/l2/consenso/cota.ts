// Quanto cada computador aceita do registro de cada pessoa. Contra quem grava sem parar.
//
// Cada pessoa tem uma folga, que enche devagar. Acabou a folga, o resto do registro dela fica por
// baixar: ela fica lenta para os outros, e só ela. Não é decisão do grupo, é de cada computador, e
// por isso não pode atrasar ninguém honesto: o que já está confirmado, e o que alguém de confiança já
// aceitou e citou, não paga. Sem isso, quem voltasse de viagem levaria horas para alcançar os outros.
import type { Ponta } from '../../l1/ordem/index.ts';

export type Cota = {
  /** Bytes por minuto que voltam para a folga. */
  readonly porMinuto: number;
  readonly folga: number;
  /** O que cada registro custa além do conteúdo. Pesa pelo processador: muitos pequenos travam mais que poucos grandes. */
  readonly porRegistro: number;
  /** O que custa a quem cita um registro que ninguém aqui conhece: abri-lo ocupa memória e disco. */
  readonly porDesconhecido: number;
  /** Nada que o app grava chega perto disto. Um bloco maior encerra o registro da pessoa. */
  readonly maiorBloco: number;
};
export const COTA: Cota = { porMinuto: 64 * 1024, folga: 1024 * 1024, porRegistro: 1024, porDesconhecido: 32 * 1024, maiorBloco: 96 * 1024 };

export class Medidor {
  readonly cota: Cota;
  readonly #folgas = new Map<string, { resta: number; em: number }>();
  readonly #isento = new Map<string, number>();
  readonly #fechados = new Set<string>();
  /** Um registro que ninguém conhece, citado por alguém, sai da folga de quem citou. */
  readonly #quemPaga = new Map<string, string>();
  constructor(cota: Cota) { this.cota = cota; }

  cobraDe(w: string, quem: string): void {
    if (this.#quemPaga.has(w)) return;
    this.#quemPaga.set(w, this.#quemPaga.get(quem) ?? quem);
    if (this.isento(w) === 0) this.#folga(w).resta -= this.cota.porDesconhecido;
  }
  /** Passou a ser de alguém da comunidade: tem a própria folga. */
  conhece(w: string): void { this.#quemPaga.delete(w); }
  #folga(w: string): { resta: number; em: number } {
    const quem = this.#quemPaga.get(w) ?? w;
    let c = this.#folgas.get(quem);
    if (c === undefined) { c = { resta: this.cota.folga, em: performance.now() }; this.#folgas.set(quem, c); }
    const agora = performance.now();
    c.resta = Math.min(this.cota.folga, c.resta + ((agora - c.em) / 60_000) * this.cota.porMinuto);
    c.em = agora;
    return c;
  }
  isento(w: string): number { return this.#isento.get(w) ?? 0; }
  /** `true` se passou a aceitar mais. */
  isenta(w: string, ate: number): boolean {
    if (ate <= this.isento(w)) return false;
    this.#isento.set(w, ate);
    return true;
  }
  /** Até onde convém baixar: o tamanho dos blocos só se sabe depois, então vale a média do registro. */
  ate(w: string, daqui: number, fim: number, media: number): number {
    if (daqui < this.isento(w)) return Math.min(fim, this.isento(w));
    const { resta } = this.#folga(w);
    return this.#fechados.has(w) || resta <= 0 ? daqui : Math.min(fim, daqui + Math.ceil(resta / (this.cota.porRegistro + media)));
  }
  /** `false`: grande demais, e o registro termina aqui. */
  paga(w: string, i: number, bytes: number): boolean {
    if (i < this.isento(w)) return true;
    if (bytes > this.cota.maiorBloco) { this.#fechados.add(w); return false; }
    this.#folga(w).resta -= bytes + this.cota.porRegistro;
    return true;
  }
  /** O que estes citam não paga: quem é de confiança já aceitou. */
  cita(deps: readonly Ponta[]): string[] { return deps.filter(([w, n]) => this.isenta(w, n)).map(([w]) => w); }
}
