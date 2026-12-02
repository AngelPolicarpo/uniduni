import { formatFullTimestamp } from "../../lib/format";
import type { Message } from "../../domain/types";

/**
 * §6.7 (emenda de 2026-12-02, B15) — "a UI exibe `authorTs`; se `clockSkewed`, exibe `hostTs`
 * com o aviso". A marca acende quando o horário declarado por quem escreveu e o da chegada ao
 * host diferem mais que `CLOCK_SKEW_MS`, e isso tem duas causas que a linha não distingue: o
 * relógio de quem escreveu, ou a mensagem que esperou na fila com o host offline (`authorTs` é
 * o instante do envio). A segunda é comum, então o texto não culpa o relógio de ninguém.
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
      `Quem escreveu marcou ${declarado}. A mensagem pode ter esperado na fila até quem ` +
      "hospeda estar online, ou o relógio de quem escreveu estava errado.",
  };
}
