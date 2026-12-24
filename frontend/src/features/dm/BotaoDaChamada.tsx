import type { ReactNode } from "react";

import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";

/**
 * Os botões só com ícone da barra da chamada. O ícone mostra o ESTADO (câmera cortada = câmera
 * desligada) e o nome diz a ação, como nos controles da chamada de comunidade (§9, 2.3).
 */
export function BotaoDaChamada({
  rotulo,
  ligado,
  alerta = false,
  onClick,
  children,
}: {
  rotulo: string;
  ligado: boolean;
  /** Microfone cortado: precisa chamar atenção, não só mudar de ícone. */
  alerta?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip label={rotulo} side="bottom">
      <button
        type="button"
        onClick={onClick}
        aria-label={rotulo}
        aria-pressed={ligado}
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-md",
          "transition-colors duration-(--duration-fast) ease-out",
          alerta
            ? "bg-feedback-danger/15 text-feedback-danger hover:bg-feedback-danger/25"
            : ligado
              ? "bg-accent-muted-bg text-accent-readable"
              : "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}
