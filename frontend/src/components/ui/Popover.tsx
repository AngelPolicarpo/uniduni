import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { cn } from "../../lib/cn";
import { useReservaInferior } from "../../lib/reservaInferior";
import { BARRA_DE_TITULO } from "./menuDeContexto";

/** Distância entre o gatilho e o popover, e margem mínima da viewport. */
const GAP = 8;
const EDGE = 12;

export interface PopoverProps {
  /** Retângulo do elemento que abriu o popover, em coordenadas de viewport. */
  anchor: DOMRect | HTMLElement;
  onClose: () => void;
  label: string;
  children: ReactNode;
  width?: number;
  /**
   * `side` (padrão) abre ao lado do gatilho — perfil de membro (§8, 1.4).
   * `below` abre logo abaixo dele — badge de topologia (§9, 2.4.2).
   * `above-end` alinha pela direita e sobe a partir de uma barra inferior.
   */
  placement?: "side" | "below" | "above-end";
}

/**
 * Popover ancorado (§6) — abre ao lado do gatilho e não vaza da viewport:
 * tenta a direita, cai para a esquerda se não couber, e o topo é grampeado
 * nas bordas. Em Mobile vira bottom sheet (§8, 1.4).
 *
 * Fecha com `Esc` ou clique fora; é estritamente contextual e nunca navega.
 */
export function Popover({
  anchor,
  onClose,
  label,
  children,
  width = 320,
  placement = "side",
}: PopoverProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(
    null,
  );
  // A pilha de avisos já desvia da barra da chamada. Com os ajustes abertos
  // precisa desviar também do painel ancorado nela.
  useReservaInferior(placement === "above-end" && position ? ref : null);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Um diálogo de confirmação aberto no perfil recebe o próprio evento cancel.
      const aberto = ref.current;
      if (!aberto || aberto.querySelector("dialog[open]")) return;
      if (document.querySelector("dialog:modal") && !aberto.closest("dialog:modal")) return;
      event.preventDefault();
      onClose();
    }
    function handlePointerDown(event: PointerEvent) {
      const alvo = event.target instanceof Element ? event.target : null;
      if (alvo && ref.current?.contains(alvo)) return;
      // O gatilho aberto decide no próprio clique, como no Menu: fechar aqui fazia o clique
      // seguinte reabrir, e o nome da conversa nunca fechava o cartão que tinha aberto.
      if (alvo?.closest('[aria-haspopup="dialog"][aria-expanded="true"]')) return;
      onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [onClose]);

  // `show()` e não `showModal()`: o popover é contextual e convive com a tela
  // atrás dele (§6) — nada de top layer, scrim ou inert. Declarado ANTES do
  // efeito que mede: um `<dialog>` fechado é `display: none` e mede zero.
  // O foco volta ao gatilho no desmonte, que o `show()` sozinho não faz.
  useLayoutEffect(() => {
    const dialogo = ref.current;
    const gatilho = document.activeElement;
    dialogo?.show();
    return () => {
      // Aberto, o segundo `show()` do StrictMode não faria nada, nem levaria o foco.
      dialogo?.close();
      if (gatilho instanceof HTMLElement && gatilho.isConnected) gatilho.focus();
    };
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    function posicionar() {
      if (!el) return;
      const alvo = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
      const direita = alvo.right + GAP;
      const lateral = direita + width + EDGE > window.innerWidth
        ? alvo.left - GAP - width
        : direita;
      const x = placement === "above-end" ? alvo.right - el.offsetWidth : placement === "below" ? alvo.left : lateral;
      const y = placement === "above-end" ? alvo.top - GAP - el.offsetHeight : placement === "below" ? alvo.bottom + GAP : alvo.top;
      const left = Math.max(EDGE, Math.min(x, window.innerWidth - el.offsetWidth - EDGE));
      const top = Math.max(BARRA_DE_TITULO + EDGE, Math.min(y, window.innerHeight - el.offsetHeight - EDGE));
      setPosition((atual) => atual?.left === left && atual.top === top ? atual : { left, top });
    }

    posicionar();
    // O conteúdo cresce ao atribuir cargos ou exibir uma recusa.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(posicionar);
    observer?.observe(el);
    if (anchor instanceof HTMLElement) observer?.observe(anchor);
    window.addEventListener("resize", posicionar);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", posicionar);
    };
  }, [anchor, width, placement]);

  const style = {
    "--popover-x": `${position?.left ?? 0}px`,
    "--popover-y": `${position?.top ?? 0}px`,
    "--popover-w": `${width}px`,
  } as CSSProperties;

  return (
    <dialog
      ref={ref}
      aria-label={label}
      style={style}
      className={cn(
        "fixed z-50 overflow-x-hidden overflow-y-auto overscroll-contain border border-border-default",
        "bg-surface-elevated text-text-primary shadow-elevated",
        // Zera o estilo de agente de usuário do `<dialog>` (caixa centrada com
        // margem, padding e largura `fit-content`), como em `Modal`.
        "m-0 w-auto max-h-[calc(100dvh-56px)] max-w-none p-0",
        // Mobile: bottom sheet colado na base, largura total (§8, 1.4).
        "inset-x-0 top-auto bottom-0 rounded-t-xl",
        // Tablet+: popover ancorado no gatilho.
        "tablet:inset-x-auto tablet:bottom-auto tablet:rounded-xl",
        "tablet:left-(--popover-x) tablet:top-(--popover-y) tablet:w-(--popover-w)",
        // Só aparece depois de medido, para não piscar no canto. Transparente, e não `invisible`:
        // o `show()` leva o foco ao primeiro controle, e o invisível não o recebe. A entrada espera
        // a medida: a opacidade da animação vence a da classe, e o cartão surgia no canto.
        position === null ? "tablet:opacity-0" : "animate-modal-in",
      )}
    >
      {children}
    </dialog>
  );
}
