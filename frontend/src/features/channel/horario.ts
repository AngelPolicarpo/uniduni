import { formatFullTimestamp } from "../../lib/format";
import type { Message } from "../../domain/types";

/**
 * §6.7 — o horário mostrado é o de quem escreveu. Quando ele e o da chegada diferem mais que
 * `CLOCK_SKEW_MS`, vale o da chegada, com o aviso. Há duas causas, e a linha não sabe qual foi: a
 * mensagem foi escrita sem conexão, ou o relógio de quem escreveu estava errado. A primeira é comum,
 * então o texto não culpa o relógio de ninguém.
 *
 * Como na conversa direta (§31.6, RD-5): marcado, nunca corrigido e nunca escondido.
 */
export function marcaDeHorario(
  message: Pick<Message, "horarioDeclarado">,
): { rotulo: string; detalhe: string } | null {
  if (message.horarioDeclarado === undefined) return null;
  const declarado = formatFullTimestamp(new Date(message.horarioDeclarado));
  return {
    rotulo: "horário de chegada",
    detalhe:
      `Quem escreveu marcou ${declarado}. A mensagem pode ter sido escrita sem conexão, ou o ` +
      "relógio de quem escreveu estava errado.",
  };
}
