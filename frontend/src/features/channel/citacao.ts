import type { Message, PessoaDoFio } from "../../domain/types";

/** O texto da linha apagada e da citação de uma apagada — o mesmo da conversa direta (B75). */
export const TEXTO_MENSAGEM_APAGADA = "Mensagem apagada";

/**
 * §18.2 (emenda de 2026-12-02, B15) — a linha e a citação de uma mensagem oculta por ban. Não
 * é "apagada": revogar o ban a traz de volta.
 */
export const TEXTO_MENSAGEM_OCULTA = "Mensagem oculta";
export const DETALHE_MENSAGEM_OCULTA =
  "Quem escreveu foi banido desta comunidade. A mensagem volta se o banimento for revogado.";

export interface Citacao {
  authorId: string;
  autor?: PessoaDoFio | undefined;
  /** O trecho citado; `null` quando a citada foi apagada ou está oculta. */
  texto: string | null;
  apagada: boolean;
  oculta: boolean;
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
    const oculta = !apagada && citada.hiddenByBan === true;
    return {
      authorId: citada.authorId,
      autor: citada.autor,
      texto: apagada || oculta ? null : citada.content,
      apagada,
      oculta,
    };
  }
  const projetada = message.replyTo;
  if (projetada === undefined) return undefined;
  const oculta = !projetada.deleted && projetada.hiddenByBan === true;
  return {
    authorId: projetada.authorId,
    autor: projetada.autor,
    texto: projetada.deleted || oculta ? null : projetada.excerpt,
    apagada: projetada.deleted,
    oculta,
  };
}
