// O que a ordem pede a quem guarda o resultado dela para ser lido: o banco do app (`l1/projector`).
//
// O banco segue a ordem: o que está confirmado e, por cima, o que ainda é provisório. Quando algo entra no
// meio, ele desfaz o fim e refaz. De tempos em tempos salva um ponto, sempre no fim de um corte: é dali que se
// continua ao abrir, sem interpretar tudo de novo.
import type { FoldResult } from '../fold/index.ts';
import type { Estado } from './passo.ts';

/** O estado logo depois do corte `h`, com `n` registros interpretados. */
export type Ponto = { readonly h: number; readonly topo: string; readonly n: number; readonly rol: Buffer; readonly e: Estado };
/** Um lugar da ordem, como o banco o vê. */
export type Lugar = { readonly res: FoldResult | null; readonly rol: Buffer };

export interface Banco {
  /** Desfaz o que passava do ponto salvo e o devolve. `null`: não há nenhum que sirva. */
  abre(): Ponto | null;
  /** Apaga o que há desta comunidade. A ordem vem do começo. `total`: quantos registros ela tem. */
  zera(total: number): void;
  /**
   * Põe o banco em dia. `itens`: tudo o que vem depois da posição `desde`, que já estava confirmada aqui. Os
   * primeiros `firmes` estão confirmados agora, e `ponto` é o estado depois deles.
   */
  sincroniza(x: { readonly desde: number; readonly itens: readonly Lugar[]; readonly firmes: number; readonly ponto: Ponto }): void;
  /** O que estava confirmado depois da posição `n` deixou de estar. `false`: o banco não consegue voltar tanto. */
  volta(n: number): boolean;
}
