import type { KeyboardEvent, RefObject } from "react";
import { andarPelasSetas, useParadaUnica } from "../../lib/andarPelasSetas";

const MENSAGENS = "[data-mensagem]";
/** O que se aciona numa mensagem. O menu, o emoji e os diálogos dela têm o próprio teclado. */
const ACOES = `${MENSAGENS} :is(button, a[href], textarea):not(dialog *, [role="menu"] *)`;

/** A mensagem mais alta que a lista se lê rolando: a seta só passa adiante depois da borda dela. */
function aindaRola({ key, target, currentTarget }: KeyboardEvent<HTMLElement>): boolean {
  const mensagem = (target as HTMLElement).closest(MENSAGENS)?.getBoundingClientRect();
  const lista = currentTarget.getBoundingClientRect();
  if (mensagem === undefined || mensagem.height <= lista.height) return false;
  return key === "ArrowDown" ? mensagem.bottom > lista.bottom + 1 : key === "ArrowUp" && mensagem.top < lista.top - 1;
}

/**
 * Uma lista de mensagens é uma parada de Tab só (§6, emenda de 2026-12-23): a última mensagem
 * focada ou, sem ela, a mais nova. Devolve o `onKeyDown` da lista.
 */
export function useSetasNasMensagens(lista: RefObject<HTMLElement | null>) {
  useParadaUnica(lista, MENSAGENS, ACOES, true);
  return (evento: KeyboardEvent<HTMLElement>) => {
    if (!aindaRola(evento)) andarPelasSetas(evento, MENSAGENS, ACOES);
  };
}
