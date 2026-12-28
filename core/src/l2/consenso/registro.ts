// O registro de uma pessoa, visto deste computador: o que já foi lido dele e o que ainda falta.
import type Hypercore from 'hypercore';
import type { Entrada } from '../../l1/ordem/index.ts';

export class Registro {
  readonly w: string;
  core: Hypercore;
  /** Até onde já está confirmado: dali para trás não é preciso guardar nada. */
  inicio: number;
  nos: Entrada[] = [];
  /** Até onde tudo o que ele cita também já chegou. */
  pronto: number;
  /** Até onde algum vizinho diz ter. */
  conhecido = 0;
  /** Até onde um corte precisa: isso não paga cota. */
  alvo = 0;
  /** Muda quando o registro é trocado por outra versão: quem estava lendo a antiga para. */
  vez = 0;
  /** Desconhecido, aberto só porque este outro o citou. */
  por = '';
  baixa: { fim: number; faixa: { destroy(): void } } | null = null;
  /** O registro desde o começo, pedido à parte: a leitura normal começa do que já está confirmado. */
  tudo: { core: Hypercore; ate: number; faixa: { destroy(): void } } | null = null;
  pedidoEm = 0;
  /** Quando chegou algo dele pela última vez, enquanto falta. */
  andou = { n: -1, em: 0, religou: 0 };
  /** A versão que um corte pede e desde quando é esperada. */
  falta = '';
  faltaDesde = 0;
  acertando = false;
  resumo: { n: number; r: string } | null = null;
  #acorda: (() => void) | null = null;

  constructor(w: string, core: Hypercore, inicio: number) { this.w = w; this.core = core; this.inicio = inicio; this.pronto = inicio; }
  get lidos(): number { return this.inicio + this.nos.length; }
  /** Há quanto tempo falta algo dele e nada chega. Conta o que chega, e não a espera: internet lenta não é registro parado. */
  get paradoHa(): number { return this.andou.em === 0 ? 0 : performance.now() - this.andou.em; }
  acorda(): void { const f = this.#acorda; this.#acorda = null; f?.(); }
  espera(ms: number): Promise<void> {
    return new Promise((r) => {
      const t = ms > 0 ? setTimeout(() => this.acorda(), ms) : null;
      this.#acorda = (): void => { if (t !== null) clearTimeout(t); r(); };
    });
  }
  /** Outra versão entrou no lugar: começa a ler dela, do que já está confirmado. */
  recomeca(core: Hypercore): void {
    this.core = core;
    this.nos = []; this.resumo = null; this.pronto = this.inicio; this.falta = ''; this.faltaDesde = 0; this.pedidoEm = 0;
    this.andou = { n: -1, em: 0, religou: 0 };
  }
}
