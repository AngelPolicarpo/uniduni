import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * Os modais abertos, do mais antigo ao mais novo.
 *
 * `showModal()` põe o diálogo acima da página inteira e deixa o resto inerte. O que precisa
 * ser visto e clicado com um modal aberto (os avisos de §6) tem de ser desenhado dentro do
 * diálogo de cima: `z-index` nenhum alcança essa camada.
 */
const abertos: HTMLElement[] = [];
const ouvintes = new Set<() => void>();

function avisar() {
  for (const ouvinte of ouvintes) ouvinte();
}

export function empilharModal(dialogo: HTMLElement): () => void {
  abertos.push(dialogo);
  avisar();
  return () => {
    const indice = abertos.indexOf(dialogo);
    if (indice !== -1) abertos.splice(indice, 1);
    avisar();
  };
}

function assinar(ouvinte: () => void): () => void {
  ouvintes.add(ouvinte);
  return () => ouvintes.delete(ouvinte);
}

/** O modal que está por cima de tudo, ou `null` quando não há nenhum. */
export function useModalDoTopo(): HTMLElement | null {
  return useSyncExternalStore(assinar, () => abertos.at(-1) ?? null);
}

/**
 * Para o que se desenha dentro do modal do topo com `popover="manual"`: na camada de topo, `fixed`
 * mede pela janela, e não pelo diálogo, que se move enquanto abre.
 */
export function useSobreOModal(modal: HTMLElement | null) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (modal === null) return;
    // Quem entra por último na camada fica por cima. O `Modal` se reabre quando o navegador o
    // fecha à revelia, e aí é preciso entrar de novo.
    const porCima = () => {
      ref.current?.hidePopover?.();
      ref.current?.showPopover?.();
    };
    porCima();
    modal.addEventListener("close", porCima);
    return () => modal.removeEventListener("close", porCima);
  }, [modal]);

  return ref;
}
