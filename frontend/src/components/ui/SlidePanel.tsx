import { useEffect, useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { ChevronLeft, X } from "lucide-react";
import { cn } from "../../lib/cn";

/**
 * Painel deslizante do slot direito (§6) — membros e thread dividem este
 * espaço, e abrir um fecha o outro (quem garante isso é o `rightPanel` do
 * `uiStore`, que é um valor só).
 *
 * Layout por breakpoint (§16): **Desktop** coluna fixa no fluxo, do lado do
 * conteúdo; **Tablet** overlay flutuante ancorado à direita com scrim leve,
 * que fecha ao clicar fora; **Mobile** tela cheia com "voltar".
 *
 * O overlay é `absolute` no shell, não `fixed` na janela: abaixo de 1280px ele cobria a barra
 * de título, e minimizar, maximizar e fechar sumiam enquanto o painel estivesse aberto.
 *
 * Divergência registrada da spec: §17 diz que no Desktop o painel lateral
 * *sobrepõe* o conteúdo para não causar reflow do texto em leitura, mas §5.6
 * (tabela do grid) e §16 (tabela de breakpoints) descrevem o painel direito
 * como coluna fixa de 280px. Duas seções contra uma linha — vale a coluna, e
 * a divergência fica anotada aqui e no status de implementação.
 */
export interface SlidePanelProps {
  title: string;
  onClose: () => void;
  /** Largura da coluna no Desktop; cada tela declara a sua (§5.6, §9 2.2). */
  width?: number;
  /** Ação extra no cabeçalho, à esquerda do fechar. */
  headerAction?: ReactNode;
  children: ReactNode;
}

export function SlidePanel({
  title,
  onClose,
  width = 280,
  headerAction,
  children,
}: SlidePanelProps) {
  const ref = useRef<HTMLElement>(null);

  // O painel abria e o foco ficava no gatilho: pelo teclado, o conteúdo dele estava a dezenas
  // de Tabs. Ele vai para o painel — a menos que algo lá dentro já o tenha pegado (o composer
  // da thread) — e volta ao gatilho no fechamento (emenda de 2026-12-11, §19.4).
  useLayoutEffect(() => {
    const painel = ref.current;
    const gatilho = document.activeElement;
    if (painel && !painel.contains(document.activeElement)) painel.focus({ preventScroll: true });
    return () => {
      const foco = document.activeElement;
      const perdido = foco === null || foco === document.body || painel?.contains(foco) === true;
      if (perdido && gatilho instanceof HTMLElement && gatilho.isConnected) gatilho.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      // Já usado lá dentro: fechar a lista de menções ou cancelar uma edição não fecha o painel.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      /**
       * Uma camada por `Esc`, de cima para baixo. Popover (1.4) e modal
       * ficam *sobre* o painel, então respondem primeiro; sem esta guarda o
       * painel fechava por baixo deles — e o popover, que já tinha perdido
       * seu listener no re-render, exigia um segundo `Esc`.
       */
      if (document.querySelector('[role="dialog"], dialog[open]')) return;
      onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <>
      {/* Scrim leve só no Tablet, onde o painel flutua sobre o conteúdo. */}
      <button
        type="button"
        aria-label="Fechar painel"
        onClick={onClose}
        className="absolute inset-0 z-30 hidden bg-surface-overlay-scrim/60 tablet:block desktop:hidden"
      />

      <aside
        ref={ref}
        tabIndex={-1}
        aria-label={title}
        style={{ ["--panel-w" as string]: `${width}px` }}
        className={cn(
          "flex flex-col bg-surface-sidebar animate-panel-in focus:outline-none",
          // Mobile: tela cheia por cima da pilha de §16.
          "absolute inset-0 z-40",
          // Tablet: overlay flutuante à direita.
          "tablet:inset-y-0 tablet:right-0 tablet:left-auto tablet:w-[340px]",
          "tablet:border-l tablet:border-border-default tablet:shadow-elevated",
          // Desktop: coluna fixa no fluxo, sem sombra nem scrim.
          "desktop:static desktop:z-auto desktop:w-(--panel-w) desktop:shrink-0",
          "desktop:border-l desktop:border-border-default desktop:shadow-none",
        )}
      >
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border-subtle px-4">
          <button
            type="button"
            onClick={onClose}
            className={cn(
              "-ml-2 grid size-9 shrink-0 place-items-center rounded-md",
              "text-text-secondary hover:bg-surface-primary hover:text-text-primary",
              "transition-colors duration-(--duration-fast) ease-out",
              "tablet:hidden",
            )}
          >
            <ChevronLeft size={20} strokeWidth={2} aria-hidden="true" />
            <span className="sr-only">Voltar</span>
          </button>

          <h2 className="min-w-0 flex-1 truncate text-heading-3 text-text-primary">
            {title}
          </h2>

          {headerAction}

          <button
            type="button"
            onClick={onClose}
            className={cn(
              "hidden size-8 shrink-0 place-items-center rounded-md",
              "text-text-secondary hover:bg-surface-primary hover:text-text-primary",
              "transition-colors duration-(--duration-fast) ease-out",
              "tablet:grid",
            )}
          >
            <X size={20} strokeWidth={2} aria-hidden="true" />
            <span className="sr-only">Fechar {title}</span>
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </aside>
    </>
  );
}
