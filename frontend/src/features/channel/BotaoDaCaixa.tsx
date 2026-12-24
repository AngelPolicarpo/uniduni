import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "../../lib/cn";
import { Tooltip } from "../../components/ui/Tooltip";

export interface BotaoDaCaixaProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  rotulo: string;
  /** O balão, quando diz mais que o nome: o atalho, ou por que o botão está desligado. */
  dica?: string;
  children: ReactNode;
}

/**
 * Botão de ícone dentro da caixa de mensagem. Não é o `Button` `icon`: o hover dele é
 * `surface-elevated`, o fundo da própria caixa, e passar o mouse não mudava nada.
 */
export function BotaoDaCaixa({ rotulo, dica = rotulo, className, children, ...resto }: BotaoDaCaixaProps) {
  return (
    <Tooltip label={dica} side="top" className="shrink-0">
      <button
        type="button"
        aria-label={rotulo}
        className={cn(
          "grid place-items-center rounded-md text-text-secondary",
          "transition-colors duration-(--duration-fast) ease-out",
          "enabled:hover:bg-surface-primary enabled:hover:text-text-primary",
          "disabled:cursor-not-allowed disabled:text-text-disabled",
          className ?? "size-9",
        )}
        {...resto}
      >
        {children}
      </button>
    </Tooltip>
  );
}
