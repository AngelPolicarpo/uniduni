import { useEffect, useRef, useState, type RefObject } from "react";

import { useUiStore } from "../../store/uiStore";

/**
 * A edição no lugar de uma linha, aberta pelo menu dela ou por ↑ no campo vazio (§9 2.1). Ao
 * terminar, o foco volta ao campo de onde veio o pedido ou, sem ele, à linha.
 */
export function useEdicaoNoLugar(linhaId: string, podeEditar: boolean, linha: RefObject<HTMLElement | null>) {
  const [editando, setEditando] = useState(false);
  const campo = useRef<HTMLElement | null>(null);

  const pedida = useUiStore((state) => state.edicaoPedida === linhaId);
  useEffect(() => {
    if (!pedida) return;
    useUiStore.getState().pedirEdicao(null);
    if (!podeEditar) return;
    if (document.activeElement instanceof HTMLTextAreaElement) campo.current = document.activeElement;
    setEditando(true);
  }, [pedida, podeEditar]);

  function terminar() {
    setEditando(false);
    const origem = campo.current;
    campo.current = null;
    if (origem?.isConnected) origem.focus();
    else linha.current?.focus({ preventScroll: true });
  }

  return { editando, editar: () => setEditando(true), terminar };
}
