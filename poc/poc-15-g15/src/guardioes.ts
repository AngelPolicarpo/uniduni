// Escolha automática dos guardiões. Função pura: todos os computadores chegam à mesma lista.
//
// Guardião só confirma a ordem. Não recebe chave nem permissão.

export const DIA = 24 * 60 * 60 * 1000;

export type Candidato = {
  readonly writer: string;
  /** Dias distintos em que apareceu, na janela de `JANELA_DIAS`. */
  readonly dias: number;
  /** Última vez em que apareceu, pela hora oficial. */
  readonly visto: number;
  readonly criador: boolean;
  /** Já gravou algo no próprio registro. Antes disso o Autobase não o conta como guardião. */
  readonly escreveu: boolean;
  readonly guardiao: boolean;
  /** Guardião que já gravou algo depois de promovido. */
  readonly assumiu: boolean;
};

export type Regra = {
  /** Quantos guardiões, no máximo. */
  readonly maximo: number;
  /** Ausência a partir da qual um guardião pode ser trocado. */
  readonly ausenciaMs: number;
  /** Quem não apareceu neste prazo não é promovido. */
  readonly recenteMs: number;
};

export const JANELA_DIAS = 14;
export const REGRA_PADRAO: Regra = { maximo: 5, ausenciaMs: 2 * DIA, recenteMs: DIA };

export type Troca = { readonly entram: readonly string[]; readonly saem: readonly string[] };
const NADA: Troca = { entram: [], saem: [] };

/** 1 até duas pessoas, 3 até quatro, 5 dali em diante (limitado por `maximo`). */
export function quantos(membros: number, maximo: number): number {
  const n = membros < 3 ? 1 : membros < 5 ? 3 : 5;
  return Math.min(n, maximo);
}

function melhorPrimeiro(a: Candidato, b: Candidato): number {
  if (a.criador !== b.criador) return a.criador ? -1 : 1;
  return b.dias - a.dias || b.visto - a.visto || (a.writer < b.writer ? -1 : 1);
}

/**
 * O próximo passo da lista de guardiões. Três regras, e nenhuma pode ser quebrada:
 *
 *   1. só entra quem já escreveu: antes disso o Autobase o deixa à espera, e a lista poderia ficar
 *      vazia, o que derruba o app;
 *   2. o antigo só sai depois que o novo assumiu;
 *   3. fora de uma troca, a quantidade é ímpar: com 2 os dois são necessários, com 4 são 3.
 */
export function proximaTroca(cands: readonly Candidato[], agora: number, regra: Regra): Troca {
  const atuais = cands.filter((c) => c.guardiao);
  // Um passo de cada vez: enquanto alguém não assumiu, espera (ou desiste de quem sumiu).
  const pendente = atuais.find((g) => !g.assumiu);
  const ausente = (g: Candidato): boolean => agora - g.visto > regra.ausenciaMs;
  const assumidos = atuais.filter((g) => g.assumiu);
  if (pendente !== undefined) return ausente(pendente) && assumidos.length > 0 ? { entram: [], saem: [pendente.writer] } : NADA;

  const alvo = quantos(cands.length, regra.maximo);
  const recentes = cands.filter((c) => !c.guardiao && c.escreveu && agora - c.visto <= regra.recenteMs).sort(melhorPrimeiro);
  const piores = [...atuais].sort((a, b) => Number(ausente(b)) - Number(ausente(a)) || (ausente(a) ? a.visto - b.visto : 0) || melhorPrimeiro(b, a));
  const pior = piores[0];
  const n = atuais.length;
  if (n === 0) return NADA;
  if (n > alvo) return { entram: [], saem: [pior!.writer] };
  if (n % 2 === 0) {
    // Falta um para ser ímpar: entra alguém, ou sai o mais ausente.
    return recentes[0] !== undefined ? { entram: [recentes[0].writer], saem: [] } : { entram: [], saem: [pior!.writer] };
  }
  if (n < alvo && recentes.length >= 2) return { entram: [recentes[0]!.writer, recentes[1]!.writer], saem: [] };
  // Quem sumiu é trocado: entra o novo agora; com a quantidade par, o antigo sai no passo seguinte.
  if (pior !== undefined && ausente(pior) && recentes[0] !== undefined) return { entram: [recentes[0].writer], saem: [] };
  return NADA;
}
