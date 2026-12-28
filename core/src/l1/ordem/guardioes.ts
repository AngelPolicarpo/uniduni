// Escolha automática dos guardiões. Função pura: todos os computadores chegam à mesma lista.
//
// Guardião só confirma a ordem. Não recebe chave nem permissão, e ninguém precisa nomeá-lo.

export const DIA = 24 * 60 * 60 * 1000;

export type Candidato = {
  readonly writer: string;
  /** Dias distintos em que apareceu, na janela de `JANELA_DIAS`. */
  readonly dias: number;
  /** Última vez em que apareceu, pela hora oficial. */
  readonly visto: number;
  readonly criador: boolean;
  /** Já gravou algo no próprio registro. Quem nunca escreveu pode nem ter aberto o app. */
  readonly escreveu: boolean;
  readonly guardiao: boolean;
  /** Guardião que já gravou algo depois de promovido. */
  readonly assumiu: boolean;
  /** Ver `confiaveis`. Os demais são novatos. */
  readonly confiavel: boolean;
};

export type Regra = {
  /** Quantos guardiões, no máximo. */
  readonly maximo: number;
  /** Ausência a partir da qual um guardião pode ser trocado. */
  readonly ausenciaMs: number;
  /** Quem não apareceu neste prazo não é promovido. */
  readonly recenteMs: number;
  /**
   * Quantos novatos cabem numa lista de `n`. Sem limite, contas falsas sempre ligadas ganham de gente
   * de verdade, porque a escolha favorece quem mais aparece.
   */
  readonly novatos: (n: number) => number;
  /** Ausência a partir da qual os que restam podem recomeçar sem um guardião. */
  readonly sumidoMs: number;
};

export const maioria = (n: number): number => (n >> 1) + 1;
export const JANELA_DIAS = 14;
export const REGRA_PADRAO: Regra = { maximo: 5, ausenciaMs: 2 * DIA, recenteMs: DIA, novatos: (n) => maioria(n) - 1, sumidoMs: 7 * DIA };

/** Quantos dos primeiros a entrar contam como confiáveis, e depois de quanta ausência cedem a vez. */
export const PRIMEIROS = 4;
export const CEDE_MS = 14 * DIA;

/**
 * Quem pode formar a maioria dos guardiões: quem criou, quem modera, e os quatro primeiros a entrar.
 * O lugar de um dos primeiros que sumiu passa ao próximo; o de quem criou, não.
 */
export function confiaveis(gente: readonly { id: string; ordem: number; visto: number; criador: boolean; modera: boolean }[], agora: number): Set<string> {
  const v = new Set(gente.filter((p) => p.criador || p.modera).map((p) => p.id));
  const primeiros = gente.filter((p) => p.criador || agora - p.visto <= CEDE_MS).sort((a, b) => a.ordem - b.ordem);
  for (const p of primeiros.slice(0, PRIMEIROS)) v.add(p.id);
  return v;
}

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
 *   1. só entra quem já escreveu: quem nunca apareceu não confirma nada, e a lista poderia ficar
 *      vazia, o que derruba o app;
 *   2. o antigo só sai depois que o novo assumiu;
 *   3. fora de uma troca, a quantidade é ímpar: com 2 os dois são necessários, com 4 são 3.
 *
 * E uma quarta, contra contas falsas: novatos nunca chegam à maioria, nem no meio de uma troca.
 */
export function proximaTroca(cands: readonly Candidato[], agora: number, regra: Regra): Troca {
  const atuais = cands.filter((c) => c.guardiao);
  // Um passo de cada vez: enquanto alguém não assumiu, espera (ou desiste de quem sumiu).
  const pendente = atuais.find((g) => !g.assumiu);
  const ausente = (g: Candidato): boolean => agora - g.visto > regra.ausenciaMs;
  const assumidos = atuais.filter((g) => g.assumiu);
  if (pendente !== undefined) return ausente(pendente) && assumidos.length > 0 ? { entram: [], saem: [pendente.writer] } : NADA;

  const novatos = atuais.filter((c) => !c.confiavel).length;
  /** Cabem `x` novatos numa lista de `n`? */
  const cabe = (x: number, tamanho: number): boolean => x <= regra.novatos(tamanho);
  const alvo = quantos(cands.length, regra.maximo);
  const recentes = cands.filter((c) => !c.guardiao && c.escreveu && agora - c.visto <= regra.recenteMs).sort(melhorPrimeiro);
  const piores = [...atuais].sort((a, b) => Number(ausente(b)) - Number(ausente(a)) || (ausente(a) ? a.visto - b.visto : 0) || melhorPrimeiro(b, a));
  const pior = piores[0];
  const n = atuais.length;
  if (n === 0) return NADA;
  /** Tirar `g` deixa a maioria com novatos? */
  const podeSair = (g: Candidato): boolean => n > 1 && cabe(novatos - (g.confiavel ? 0 : 1), n - 1);
  const saida = piores.find(podeSair);
  // Os `k` melhores que podem entrar sem que os novatos cheguem à maioria.
  const entrada = (k: number): string[] => {
    const v: Candidato[] = [];
    for (const c of recentes) if (v.length < k && (c.confiavel || cabe(novatos + v.filter((x) => !x.confiavel).length + 1, n + k))) v.push(c);
    return v.length === k ? v.map((c) => c.writer) : [];
  };
  if (n > alvo) return saida === undefined ? NADA : { entram: [], saem: [saida.writer] };
  if (n % 2 === 0) {
    // Falta um para ser ímpar: entra alguém, ou sai o mais ausente.
    const um = entrada(1);
    return um.length > 0 ? { entram: um, saem: [] } : saida === undefined ? NADA : { entram: [], saem: [saida.writer] };
  }
  if (n < alvo) { const dois = entrada(2); if (dois.length > 0) return { entram: dois, saem: [] }; }
  // Quem sumiu é trocado: entra o novo agora; com a quantidade par, o antigo sai no passo seguinte.
  if (pior !== undefined && ausente(pior)) {
    const um = entrada(1);
    // Só vale se o antigo puder sair depois: senão a lista ficaria par.
    const novato = um.length > 0 && !cands.find((c) => c.writer === um[0])!.confiavel;
    if (um.length > 0 && cabe(novatos + (novato ? 1 : 0) - (pior.confiavel ? 0 : 1), n)) return { entram: um, saem: [] };
  }
  return NADA;
}

/**
 * A lista de um recomeço, tirada só de quem está presente. A mesma regra: novatos nunca são a
 * maioria. Sem ninguém confiável presente, devolve vazio, e o recomeço espera.
 */
export function listaNova(presentes: readonly Candidato[], membros: number, regra: Regra): string[] {
  const v = presentes.filter((c) => c.escreveu).sort(melhorPrimeiro);
  for (let n = quantos(membros, regra.maximo); n > 0; n -= 2) {
    const lista: Candidato[] = [];
    let novatos = 0;
    for (const c of v) if (lista.length < n && (c.confiavel || novatos < regra.novatos(n))) { lista.push(c); if (!c.confiavel) novatos++; }
    if (lista.length === n) return lista.map((c) => c.writer);
  }
  return [];
}
