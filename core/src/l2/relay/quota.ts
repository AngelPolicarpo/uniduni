// Quanto este computador passa pelos outros (§17.7): um tanto por dia, e um número de pessoas ao mesmo tempo. Os dois
// valores são desta instalação (§27.2). O dia começa no primeiro byte: passadas 24 horas, a conta volta a zero.

const DIA_MS = 24 * 60 * 60_000;

export class Cota {
  readonly #bytesPorDia: number;
  readonly #pessoas: number;
  /** De cada pessoa, quantas ligações passam por aqui. */
  readonly #ligacoes = new Map<string, number>();
  #desde: number | null = null;
  #bytes = 0;

  constructor(o: { readonly bytesPorDia: number; readonly pessoas: number }) { this.#bytesPorDia = o.bytesPorDia; this.#pessoas = o.pessoas; }

  get pessoas(): number { return this.#ligacoes.size; }
  /** Já passou o que se dá por dia? */
  acabou(agora: number): boolean {
    if (this.#desde !== null && agora - this.#desde >= DIA_MS) { this.#desde = null; this.#bytes = 0; }
    return this.#bytes >= this.#bytesPorDia;
  }
  passou(bytes: number, agora: number): void {
    if (this.acabou(agora) || !(bytes > 0)) return;
    this.#desde ??= agora;
    this.#bytes += bytes;
  }
  /** Mais uma ligação desta pessoa. Falso: não há vaga para mais ninguém, ou o dia acabou. */
  entra(id: string, agora: number): boolean {
    const n = this.#ligacoes.get(id) ?? 0;
    if (this.acabou(agora) || (n === 0 && this.#ligacoes.size >= this.#pessoas)) return false;
    this.#ligacoes.set(id, n + 1);
    return true;
  }
  sai(id: string): void {
    const n = this.#ligacoes.get(id) ?? 0;
    if (n > 1) this.#ligacoes.set(id, n - 1); else this.#ligacoes.delete(id);
  }
}
