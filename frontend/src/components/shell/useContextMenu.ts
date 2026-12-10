import { useState } from "react";
import type { PontoDeMenu } from "../ui/menuDeContexto";

/**
 * Estado de abertura de um menu de contexto (§8, 1.1.1 · §10, 3.4) —
 * compartilhado pelo clique direito e pelo botão "⋯", que precisam chegar ao
 * mesmo menu (§19.4 exige caminho equivalente ao que depende de hover).
 *
 * O gesto abre **no ponto** (`abrirNoPonto`, ligado a `useGestoDeContexto`); o "⋯"
 * alterna sem ponto, e o menu ancora no botão.
 */
export function useContextMenu() {
  const [estado, setEstado] = useState<{ ponto: PontoDeMenu | null } | null>(null);
  return {
    open: estado !== null,
    ponto: estado?.ponto ?? null,
    abrirNoPonto: (ponto: PontoDeMenu) => setEstado({ ponto }),
    close: () => setEstado(null),
    toggle: () => setEstado((atual) => (atual ? null : { ponto: null })),
  };
}
