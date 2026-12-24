/** Quantos nomes a dica da reação lista antes de agregar o resto (§9, 2.1). */
const NOMES_A_MOSTRA = 6;

const lista = new Intl.ListFormat("pt-BR");

/** "Bia e você reagiram com 👍". Sem os nomes ainda, diz o que se sabe: a contagem. */
export function quemReagiu(emoji: string, contagem: number, nomes: readonly string[] = []): string {
  if (nomes.length === 0) {
    return `${contagem} ${contagem === 1 ? "pessoa reagiu" : "pessoas reagiram"} com ${emoji}`;
  }
  const mostrados = nomes.slice(0, NOMES_A_MOSTRA);
  const restantes = contagem - mostrados.length;
  const quem = lista.format(restantes > 0 ? [...mostrados, `mais ${restantes}`] : mostrados);
  return `${quem} ${mostrados.length + Math.max(0, restantes) === 1 ? "reagiu" : "reagiram"} com ${emoji}`;
}
