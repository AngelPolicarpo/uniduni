import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
} from "react";
import { Check } from "lucide-react";
import { cn } from "../../lib/cn";
import {
  posicaoNaAncora,
  posicaoNoPonto,
  type LadoDoMenu,
  type PontoDeMenu,
} from "./menuDeContexto";

export type { PontoDeMenu } from "./menuDeContexto";

export interface MenuItem {
  id: string;
  label: string;
  description?: string;
  icon?: ReactNode;
  /** Ação destrutiva: vai por último, separada por divisor (§15). */
  danger?: boolean;
  /**
   * Item de escolha única (`menuitemradio`): `true` no escolhido, `false` nos outros do grupo.
   * Ausente, o item é ação comum.
   */
  marcado?: boolean;
  /** Divisor antes deste item, para separar um grupo de escolha das ações. */
  divisorAntes?: boolean;
  /**
   * Por que o item está desligado agora (um timeout, a conta em uso em outro computador): ele fica à vista, sem
   * agir, e o menu diz o motivo uma vez, no topo. Falta de permissão não é isto: aí o item não vem.
   */
  parado?: string | undefined;
  onSelect: () => void;
}

const ITENS = '[role="menuitem"], [role="menuitemradio"]';

export interface MenuProps {
  open: boolean;
  onClose: () => void;
  items: MenuItem[];
  /** Ancoragem relativa ao contêiner do gatilho; o rail abre à direita do botão. */
  side?: LadoDoMenu;
  /**
   * Menu de contexto (botão direito, long-press): abre **no ponto do gesto**, em
   * coordenadas de viewport, e ignora `side`. Sem ponto, ancora no contêiner.
   */
  ponto?: PontoDeMenu | null;
  /** Nome acessível do menu ("Ações da mensagem"). */
  label?: string;
  /** Informações sobre o alvo, sem acrescentar uma opção à navegação por setas. */
  cabecalho?: ReactNode;
  className?: string;
}

/**
 * Menu (§6) — de contexto ou de botão. Item que a permissão não autoriza não é passado:
 * nunca aparece desabilitado (§15). O que só o momento impede fica, desligado (`parado`).
 *
 * **Teclado** (§19.4): abre com o foco no primeiro item; ↑/↓ circulam, Home/End vão às
 * pontas; Tab e Esc fecham e devolvem o foco a quem o tinha antes de abrir. Escolher um item
 * também devolve o foco **antes** de executar a ação — o modal que o item abre guarda o
 * gatilho como foco anterior e volta a ele ao fechar, em vez de largar o foco no `body`.
 *
 * **Camadas:** o `Esc` é ouvido na captura da `window` e não segue adiante. O painel, a
 * busca e o modal por baixo também ouvem `Esc`, e fechavam junto com o menu.
 *
 * **Sem portal, de propósito:** o menu é `fixed` no lugar onde é montado. Um portal para o
 * `body` o tiraria de dentro do `<dialog>` modal (o filtro de Moderação, em Configurações),
 * e tudo fora do diálogo modal fica atrás da camada dele e inerte.
 */
export function Menu({
  open,
  onClose,
  items,
  side = "right",
  ponto = null,
  label,
  cabecalho,
  className,
}: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const idDoMotivo = useId();
  const motivo = items.find((item) => item.parado !== undefined)?.parado;
  const [position, setPosition] = useState<{ left: number; top: number } | null>(
    null,
  );
  // Rolar a lista move o gatilho; o menu ancorado nele acompanha.
  const [rolagem, setRolagem] = useState(0);
  const focoAnterior = useRef<HTMLElement | null>(null);
  // O ponto chega como literal do pai: as dependências são os números, não o objeto.
  const px = ponto?.x;
  const py = ponto?.y;
  const comPonto = px !== undefined && py !== undefined;

  // Quem tinha o foco antes de abrir: é para lá que ele volta.
  useLayoutEffect(() => {
    if (!open) return;
    const ativo = document.activeElement;
    focoAnterior.current =
      ativo instanceof HTMLElement && ativo !== document.body ? ativo : null;
  }, [open]);

  function devolverFoco() {
    const alvo = focoAnterior.current;
    focoAnterior.current = null;
    if (alvo?.isConnected) alvo.focus({ preventScroll: true });
  }

  /**
   * `onClose` chega como literal do pai e muda de identidade a cada redesenho.
   * Como evento de efeito, ele nunca é dependência: os listeners entram uma vez
   * por abertura, em vez de serem trocados a cada render do pai.
   */
  const fechar = useEffectEvent(() => {
    onClose();
  });
  const fecharDevolvendoFoco = useEffectEvent(() => {
    devolverFoco();
    onClose();
  });

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      // Uma camada por `Esc`: o menu é a de cima.
      event.preventDefault();
      event.stopPropagation();
      fecharDevolvendoFoco();
    }
    function handlePointerDown(event: PointerEvent) {
      const alvo = event.target instanceof Element ? event.target : null;
      if (alvo && ref.current?.contains(alvo)) return;
      // O gatilho aberto decide no próprio clique, que alterna. Fechar aqui fazia o clique
      // seguinte reabrir: o "⋯" nunca fechava o menu que tinha aberto.
      if (alvo?.closest('[aria-haspopup="menu"][aria-expanded="true"]')) return;
      fechar();
    }
    function handleResize() {
      fechar();
    }
    function handleScroll(event: Event) {
      if (event.target === ref.current) return;
      setRolagem((n) => n + 1);
    }

    window.addEventListener("keydown", handleKeyDown, true);
    // `capture` para fechar antes de o clique virar ação em outro lugar.
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("resize", handleResize);
    window.addEventListener("blur", handleResize);
    if (!comPonto) window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("blur", handleResize);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [open, comPonto]);

  /**
   * Posição em coordenadas de viewport. Com ponto, a do gesto; sem ele, a do
   * contêiner que monta o menu (o mesmo elemento `relative` que o `absolute` usava).
   *
   * `fixed` em vez de `absolute` é o que tira o menu do recorte: ancorado dentro
   * da lista de canais, um menu aberto no último canal perdia 111px na borda do
   * `<nav>` rolável. Medido, não suposto.
   */
  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const el = ref.current;
    if (!el) return;
    // Tamanho de layout, não `getBoundingClientRect`: na primeira medida o menu está no
    // começo do `modal-in` (`scale(0.98)`, `translateY(8px)`), e o retângulo sai menor que o
    // menu. Medido na tela: o menu virado para cima passava 6px do ponto do clique.
    const menu = { width: el.offsetWidth, height: el.offsetHeight };
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    if (px !== undefined && py !== undefined) {
      setPosition(posicaoNoPonto({ x: px, y: py }, menu, viewport));
      return;
    }
    const anchor = el.parentElement;
    if (!anchor) return;
    setPosition(posicaoNaAncora(side, anchor.getBoundingClientRect(), menu, viewport));
  }, [open, side, items.length, motivo, px, py, rolagem]);

  const visivel = open && position !== null;

  // O foco entra só depois de medido: antes disso o menu é `invisible`, e um elemento
  // invisível não recebe foco.
  useEffect(() => {
    if (!visivel) return;
    if (ref.current?.contains(document.activeElement)) return;
    ref.current
      ?.querySelector<HTMLElement>(ITENS)
      ?.focus({ preventScroll: true });
  }, [visivel]);

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const itens = Array.from(
      ref.current?.querySelectorAll<HTMLElement>(ITENS) ?? [],
    );
    if (itens.length === 0) return;
    const atual = itens.indexOf(document.activeElement as HTMLElement);
    let proximo: HTMLElement | undefined;
    switch (event.key) {
      case "ArrowDown":
        proximo = itens[(atual + 1) % itens.length];
        break;
      case "ArrowUp":
        proximo = itens[atual <= 0 ? itens.length - 1 : atual - 1];
        break;
      case "Home":
        proximo = itens[0];
        break;
      case "End":
        proximo = itens[itens.length - 1];
        break;
      case "Tab":
        event.preventDefault();
        devolverFoco();
        onClose();
        return;
      default:
        return;
    }
    event.preventDefault();
    proximo?.focus({ preventScroll: true });
    proximo?.scrollIntoView?.({ block: "nearest" });
  }

  if (!open || items.length === 0) return null;

  const style = {
    "--menu-x": `${position?.left ?? 0}px`,
    "--menu-y": `${position?.top ?? 0}px`,
  } as CSSProperties;

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      aria-orientation="vertical"
      style={style}
      onKeyDown={handleMenuKeyDown}
      className={cn(
        // Largura pelo conteúdo, entre 224 e 320px: "Copiar link da mensagem" quebrava em
        // duas linhas nos 224px fixos.
        "fixed z-40 w-max max-h-[calc(100dvh-48px)] max-w-[min(20rem,100vw-16px)] min-w-[min(14rem,100vw-16px)] overflow-y-auto overscroll-contain rounded-xl border border-border-default",
        "bg-surface-elevated p-1.5 shadow-elevated",
        "animate-modal-in",
        "left-(--menu-x) top-(--menu-y)",
        // Só aparece depois de medido, para não piscar no canto da tela.
        position === null && "invisible",
        className,
      )}
    >
      {cabecalho && (
        <div role="presentation" className="mb-1 border-b border-border-subtle px-3 pt-1.5 pb-2.5">
          {cabecalho}
        </div>
      )}
      {motivo !== undefined && (
        // Fora da árvore de acessibilidade, onde um menu só tem itens: cada desligado aponta para cá.
        <p id={idDoMotivo} aria-hidden="true" className="px-3 pt-1.5 pb-2 text-meta text-text-secondary">
          {motivo}
        </p>
      )}
      {items.map((item, index) => (
        <div key={item.id} role="none">
          {/* Divisor antes do primeiro item destrutivo (§15). */}
          {index > 0 && (item.divisorAntes || (item.danger && !items[index - 1]?.danger)) && (
            <hr className="my-1 border-t border-border-subtle" />
          )}
          <button
            type="button"
            role={item.marcado === undefined ? "menuitem" : "menuitemradio"}
            aria-checked={item.marcado}
            aria-disabled={item.parado !== undefined || undefined}
            aria-describedby={item.parado !== undefined ? idDoMotivo : undefined}
            tabIndex={-1}
            onClick={() => {
              if (item.parado !== undefined) return;
              devolverFoco();
              onClose();
              item.onSelect();
            }}
            className={cn(
              "flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left wrap-anywhere",
              "transition-colors duration-(--duration-fast) ease-out",
              "focus-visible:outline-none",
              item.parado !== undefined
                ? "cursor-not-allowed focus-visible:bg-accent-muted-bg"
                : item.danger
                  ? "hover:bg-feedback-danger/10 focus-visible:bg-feedback-danger/10"
                  : "hover:bg-accent-muted-bg focus-visible:bg-accent-muted-bg",
            )}
          >
            {item.icon && (
              <span
                className={cn(
                  "mt-px shrink-0",
                  item.parado !== undefined
                    ? "text-text-disabled"
                    : item.danger
                      ? "text-feedback-danger"
                      : "text-text-secondary",
                )}
              >
                {item.icon}
              </span>
            )}
            <span className="min-w-0">
              <span
                className={cn(
                  "block text-body-emphasis",
                  item.parado !== undefined
                    ? "text-text-disabled"
                    : item.danger
                      ? "text-feedback-danger"
                      : "text-text-primary",
                )}
              >
                {item.label}
              </span>
              {item.description && (
                <span className="block text-meta text-text-tertiary">
                  {item.description}
                </span>
              )}
            </span>
            {item.marcado === true && (
              <Check size={16} strokeWidth={2} className="mt-0.5 ml-auto shrink-0 text-accent-readable" aria-hidden="true" />
            )}
          </button>
        </div>
      ))}
    </div>
  );
}
