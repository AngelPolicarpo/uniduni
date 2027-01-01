import { useEffect, type RefObject } from "react";

/** Um mesmo participante pode aparecer na grade e no painel do karaokê. */
const quadros = new Map<HTMLVideoElement, { id: string; visivel: boolean }>();
export function useVisibilidade(ref: RefObject<HTMLVideoElement | null>, id: string | null) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !id) return;
    const item = { id, visivel: true };
    quadros.set(el, item);
    const observador = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(entradas => {
      for (const e of entradas) item.visivel = e.isIntersecting && e.intersectionRatio > 0;
    }) : null;
    observador?.observe(el);
    return () => { observador?.disconnect(); quadros.delete(el); };
  }, [ref, id]);
}

export function destaque(id: string): number {
  if (typeof document !== "undefined" && document.hidden) return 0;
  if (typeof window !== "undefined" && window.electron?.windowIsVisible?.() === false) return 0;
  let maior = 0;
  for (const [el, item] of quadros) {
    if (item.id === id && item.visivel && el.clientWidth && el.clientHeight) {
      maior = Math.max(maior, el.clientWidth < 220 ? 1 : 2);
    }
  }
  return maior;
}
