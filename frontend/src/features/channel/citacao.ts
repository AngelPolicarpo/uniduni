import type { Message } from "../../domain/types";

/** O texto da linha apagada e da citação de uma apagada — o mesmo da conversa direta (B75). */
export const TEXTO_MENSAGEM_APAGADA = "Mensagem apagada";

export interface Citacao {
  authorId: string;
  /** O trecho citado; `null` quando a citada foi apagada. */
  texto: string | null;
  apagada: boolean;
}

/**
 * O que a linha cita, se cita (§15.6.1, emenda de 2026-11-30).
 *
 * A citada **na tela** manda: ela carrega o que esta sessão fez (apagar, editar) antes de a
 * projeção saber. Fora da tela, quem diz é o `replyTo` projetado — antes dele, a resposta a
 * uma mensagem fora do trecho carregado não citava nada, e a resposta a uma apagada citava a
 * nota de U-20 crua, com os sublinhados do markdown.
 */
export function citacaoDe(message: Message, citada: Message | undefined): Citacao | undefined {
  if (message.replyToId === undefined) return undefined;
  if (citada !== undefined) {
    const apagada = citada.deleted === true;
    return { authorId: citada.authorId, texto: apagada ? null : citada.content, apagada };
  }
  const projetada = message.replyTo;
  if (projetada === undefined) return undefined;
  return {
    authorId: projetada.authorId,
    texto: projetada.deleted ? null : projetada.excerpt,
    apagada: projetada.deleted,
  };
}
