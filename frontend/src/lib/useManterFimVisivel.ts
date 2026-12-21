import { useLayoutEffect, type RefObject } from "react";

/** O campo de escrita cresce sem mudar a lista de mensagens. Acompanhe a
 * última mensagem só se a pessoa já estava no fim antes de a lista encolher. */
export function useManterFimVisivel(
  lista: RefObject<HTMLDivElement | null>,
  noFim: RefObject<boolean>,
) {
  useLayoutEffect(() => {
    const node = lista.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    let altura = node.clientHeight;
    const observer = new ResizeObserver(() => {
      const anterior = altura;
      altura = node.clientHeight;
      if (altura !== anterior && noFim.current) node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [lista, noFim]);
}
