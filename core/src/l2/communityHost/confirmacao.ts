// §5.5 (emenda de 2026-12-25) — quando o host que restaurou o backup pode voltar a escrever.
//
// O backup não leva o log: ele volta dos membros, e o primeiro que responde pode ter parado de
// receber antes dos outros. Escrever a partir dele põe um registro novo num `seq` que outro
// membro já tem com outro conteúdo, e a comunidade bifurca (§18.9). O host é o único escritor,
// então ninguém mais pode evitar isso: ele espera saber até onde os membros vão.
//
// Aqui só a decisão. Quem lê o core e chama os membros é a composição.

import type { ParDoLog } from '../../l0/corestore/index.ts';

export type ObservacaoDoLog = {
  readonly comprimento: number;
  /** O log está inteiro aqui e interpretado até a cabeça. */
  readonly naCabeca: boolean;
  /** Os pares conectados agora que já disseram até onde têm o log. */
  readonly pares: readonly ParDoLog[];
  /** Os outros membros ativos, pelo log que voltou até agora. */
  readonly membros: readonly string[];
};

export class ConfirmacaoDoLog {
  readonly #agora: () => number;
  readonly #esperaMs: number;
  readonly #ouvidos = new Set<string>();
  /** Quem anunciou mais do que chegou: até onde disse ter, e desde quando o log não avança. */
  readonly #devendo = new Map<string, { ate: number; desde: number }>();
  /** Anunciou e não entregou no prazo. Não segura mais a comunidade. */
  readonly #semCredito = new Set<string>();
  #comprimento = -1;
  /** Desde quando não há notícia de nada mais novo. */
  #quietoDesde: number | null = null;
  #confirmado = false;

  constructor(opts: { readonly agora: () => number; readonly esperaMs: number }) {
    this.#agora = opts.agora;
    this.#esperaMs = opts.esperaMs;
  }

  get confirmado(): boolean {
    return this.#confirmado;
  }

  /** Este membro já disse até onde vai, e o que ele tem está aqui. */
  ouviu(keyHex: string): boolean {
    return this.#ouvidos.has(keyHex);
  }

  /**
   * Confirma de um de dois jeitos: todos os outros membros ativos já disseram até onde vão, ou
   * passou o prazo sem notícia de nada mais novo. O segundo não é prova: quem está desligado
   * pode ter mais. Sem ele, um membro que nunca volta deixaria a comunidade parada para sempre.
   */
  observar(o: ObservacaoDoLog): boolean {
    if (this.#confirmado) return true;
    const agora = this.#agora();
    if (o.comprimento !== this.#comprimento) {
      this.#comprimento = o.comprimento;
      this.#quietoDesde = null;
      for (const d of this.#devendo.values()) d.desde = agora;
    }
    for (const par of o.pares) {
      if (par.length <= o.comprimento) this.#ouvidos.add(par.keyHex);
      else if (!this.#semCredito.has(par.keyHex)) {
        const desde = this.#devendo.get(par.keyHex)?.desde ?? agora;
        this.#devendo.set(par.keyHex, { ate: par.length, desde });
      }
    }
    // O que um par diz ter não é provado até os registros chegarem. Quem caiu no meio continua
    // devendo — há algo mais novo, e agora se sabe disso —, mas só até o prazo: sem ele, um
    // membro que mentisse um número alto impediria a comunidade de escrever.
    for (const [keyHex, d] of this.#devendo) {
      if (d.ate > o.comprimento && agora - d.desde < this.#esperaMs) continue;
      if (d.ate > o.comprimento) this.#semCredito.add(keyHex);
      this.#ouvidos.add(keyHex);
      this.#devendo.delete(keyHex);
    }

    const semResposta = this.#ouvidos.size === 0 && o.membros.length > 0;
    if (o.comprimento === 0 || !o.naCabeca || this.#devendo.size > 0 || semResposta) {
      this.#quietoDesde = null;
      return false;
    }
    this.#quietoDesde ??= agora;
    const todos = o.membros.length > 0 && o.membros.every((m) => this.#ouvidos.has(m));
    this.#confirmado = todos || agora - this.#quietoDesde >= this.#esperaMs;
    return this.#confirmado;
  }
}
