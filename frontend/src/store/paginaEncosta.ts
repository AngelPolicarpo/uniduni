interface ComId {
  readonly id: string;
}

/**
 * A página mais nova encosta no que já está na tela? Quando chega mais que uma página de uma vez,
 * as duas não têm mensagem em comum, e juntá-las esconderia, sem aviso, o que ficou no meio. Vale
 * para o canal e para a conversa direta.
 */
export function paginaEncosta(naTela: readonly ComId[], pagina: readonly ComId[], temMais: boolean): boolean {
  if (!temMais) return true;
  const presentes = new Set(naTela.map((m) => m.id));
  return pagina.some((m) => presentes.has(m.id));
}
