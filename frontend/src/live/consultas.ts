interface Consulta {
  agora: Promise<void>;
  /** A que atende quem pediu enquanto a de agora ia e vinha: ela pode ter saído antes do que mudou. */
  depois: Promise<void> | null;
}
const consultas = new Map<string, Consulta>();

/**
 * Uma consulta por chave de cada vez. Quem pede durante uma ganha a seguinte — uma só, por muitos que
 * peçam —, e a promessa que recebe só se cumpre com uma leitura que começou depois do pedido. Uma chave
 * é sempre da mesma consulta: a que espera é a de quem pediu primeiro.
 */
export function comExclusao(chave: string, fn: () => Promise<void>): Promise<void> {
  const emCurso = consultas.get(chave);
  if (emCurso !== undefined) {
    return (emCurso.depois ??= emCurso.agora.catch(() => undefined).then(() => comExclusao(chave, fn)));
  }
  const agora = fn().finally(() => consultas.delete(chave));
  consultas.set(chave, { agora, depois: null });
  return agora;
}

/** A última leitura pedida desta chave, se alguma ainda não voltou. */
export function emConsulta(chave: string): Promise<void> | undefined {
  const emCurso = consultas.get(chave);
  return emCurso?.depois ?? emCurso?.agora;
}
