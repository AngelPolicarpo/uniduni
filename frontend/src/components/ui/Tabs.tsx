import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "../../lib/cn";

export interface TabItem {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Ação destrutiva no fim da lista, separada por divisor (§15). */
  danger?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  activeId: string;
  /** `origem` separa a seta do clique: no Mobile, só o clique troca para a tela do conteúdo. */
  onSelect: (id: string, origem: "clique" | "teclado") => void;
  /**
   * Base dos ids: cada aba vira `${idBase}-aba-${id}` e controla `${idBase}-painel`, que o
   * chamador põe no `role="tabpanel"` com `aria-labelledby` na aba ativa.
   */
  idBase?: string;
  /**
   * `vertical` é a coluna de ~180px das telas de configuração (§10, 3.1);
   * `horizontal` são as sub-abas de moderação (§10, 3.3).
   */
  orientation?: "vertical" | "horizontal";
  className?: string;
}

/**
 * Tabs (§6) — Configurações (Geral/Cargos/Moderação) e as sub-abas do log.
 *
 * `role="tablist"` com `aria-selected` de verdade: o item ativo não se
 * distingue só pelo fundo, que é a única pista visual.
 *
 * **Teclado (emenda de 2026-12-11, §19.4).** Uma parada de Tab na lista inteira (a aba ativa),
 * e as setas da orientação andam entre as abas e as ativam; Home e End vão às pontas. Antes
 * cada aba era uma parada de Tab e as setas não faziam nada.
 */
export function Tabs({
  items,
  activeId,
  onSelect,
  orientation = "vertical",
  className,
  idBase,
}: TabsProps) {
  const temAtiva = items.some((item) => item.id === activeId);
  const [antes, depois] = orientation === "vertical" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];

  function teclado(event: KeyboardEvent<HTMLDivElement>) {
    const atual = items.findIndex((item) => item.id === activeId);
    let proximo: number;
    if (event.key === depois) proximo = (atual + 1) % items.length;
    else if (event.key === antes) proximo = atual <= 0 ? items.length - 1 : atual - 1;
    else if (event.key === "Home") proximo = 0;
    else if (event.key === "End") proximo = items.length - 1;
    else return;
    event.preventDefault();
    const alvo = items[proximo];
    if (alvo === undefined) return;
    onSelect(alvo.id, "teclado");
    event.currentTarget
      .querySelectorAll<HTMLElement>('[role="tab"]')
      [proximo]?.focus();
  }

  return (
    <div
      role="tablist"
      aria-orientation={orientation}
      onKeyDown={teclado}
      className={cn(
        orientation === "vertical"
          ? "flex flex-col gap-0.5"
          : "flex items-center gap-1 border-b border-border-subtle",
        className,
      )}
    >
      {items.map((item, index) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active || (!temAtiva && index === 0) ? 0 : -1}
            {...(idBase !== undefined
              ? { id: `${idBase}-aba-${item.id}`, "aria-controls": `${idBase}-painel` }
              : {})}
            onClick={() => onSelect(item.id, "clique")}
            className={cn(
              "flex items-center gap-2 text-left [&_svg]:shrink-0",
              "transition-colors duration-(--duration-fast) ease-out",
              orientation === "vertical"
                ? "min-h-10 rounded-md px-2 py-2 text-body"
                : "-mb-px h-9 border-b-2 px-3 text-body-emphasis",
              orientation === "horizontal" &&
                (active
                  ? "border-accent-default text-text-primary"
                  : "border-transparent text-text-secondary hover:text-text-primary"),
              orientation === "vertical" &&
                (active
                  ? "bg-accent-muted-bg font-semibold text-text-primary [&_svg]:text-accent-readable"
                  : item.danger
                    ? "text-feedback-danger hover:bg-surface-primary"
                    : "text-text-secondary hover:bg-surface-primary hover:text-text-primary"),
            )}
          >
            {item.icon}
            <span className={orientation === "vertical" ? "min-w-0 text-balance" : "truncate"}>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
