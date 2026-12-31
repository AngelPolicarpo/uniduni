import { useEffect } from "react";
import type { RefObject } from "react";

/**
 * Quanto da base da janela um compositor ocupa — a "reserva inferior" que a pilha de toasts
 * (§6) respeita para continuar no canto inferior direito sem cobrir o compositor.
 *
 * Medido, não fixo: o compositor cresce com o texto, com a resposta citada e com o anexo, e o
 * da thread (2.2) fica na mesma coluna. Antes o toast de erro, que não some sozinho, ficava
 * em cima dos botões de enviar e de emoji até ser dispensado.
 *
 * A reserva é a maior distância entre o topo de um compositor montado e a base da janela,
 * publicada em `--reserva-inferior` no `<html>`; sem compositor, zero.
 */
const montados = new Set<HTMLElement>();
let observador: ResizeObserver | null = null;

function publicar() {
  let reserva = 0;
  for (const el of montados) {
    reserva = Math.max(reserva, window.innerHeight - el.getBoundingClientRect().top);
  }
  document.documentElement.style.setProperty(
    "--reserva-inferior",
    `${Math.max(0, Math.round(reserva))}px`,
  );
}

export function useReservaInferior(ref: RefObject<HTMLElement | null> | null) {
  useEffect(() => {
    const el = ref?.current;
    if (!el) return;
    montados.add(el);
    if (typeof ResizeObserver !== "undefined") {
      observador ??= new ResizeObserver(publicar);
      observador.observe(el);
    }
    window.addEventListener("resize", publicar);
    publicar();
    return () => {
      montados.delete(el);
      observador?.unobserve(el);
      window.removeEventListener("resize", publicar);
      publicar();
    };
  }, [ref]);
}
