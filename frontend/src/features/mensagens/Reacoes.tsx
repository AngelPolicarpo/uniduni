import { useState, type ReactNode } from "react";
import { SmilePlus } from "lucide-react";
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { EmojiPicker } from "../channel/EmojiPicker";

export interface ChipDeReacaoProps {
  emoji: string;
  contagem: number;
  minha: boolean;
  /** Quem reagiu, por extenso (`quemReagiu`). */
  rotulo: string;
  podeReagir: boolean;
  aoAlternar: () => void;
  /** O ponteiro ou o foco chegou ao chip: é a hora de buscar os nomes. */
  aoApontar?: () => void;
}

/** Uma reação (§6): emoji e contagem, destacada quando é minha. O emoji "salta" ao mudar (§17). */
export function ChipDeReacao({
  emoji,
  contagem,
  minha,
  rotulo,
  podeReagir,
  aoAlternar,
  aoApontar,
}: ChipDeReacaoProps) {
  return (
    <Tooltip label={rotulo} side="top">
      <button
        type="button"
        disabled={!podeReagir}
        onPointerEnter={aoApontar}
        onFocus={aoApontar}
        onClick={aoAlternar}
        aria-pressed={minha}
        className={cn(
          "flex h-6 items-center gap-1 rounded-full border px-2",
          "text-meta tabular-nums",
          "transition-colors duration-(--duration-fast) ease-out",
          minha
            ? "border-accent-default bg-accent-muted-bg text-accent-readable"
            : "border-border-default bg-surface-elevated text-text-secondary",
          podeReagir && !minha && "hover:border-border-strong",
        )}
      >
        <span key={contagem} className="animate-reaction-pop">
          {emoji}
        </span>
        {contagem}
        <span className="sr-only">{`, ${rotulo}`}</span>
      </button>
    </Tooltip>
  );
}

export interface BarraDeReacoesProps {
  /** Os chips; sem nenhum, a barra não existe (§18: o chip que zera some). */
  children: ReactNode;
  podeReagir: boolean;
  /** Por que não dá para reagir agora: o botão fica, desligado, com o motivo. */
  parado?: string | undefined;
  aoReagir: (emoji: string) => void;
}

/** As reações de uma mensagem e o botão de acrescentar outra (§9 2.1). */
export function BarraDeReacoes({ children, podeReagir, parado, aoReagir }: BarraDeReacoesProps) {
  const [escolhendo, setEscolhendo] = useState(false);
  return (
    <div className="relative mt-1 flex flex-wrap items-center gap-1">
      {children}
      {podeReagir && (
        <>
          <Tooltip label={parado ?? "Adicionar reação"} side="top">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={escolhendo}
              aria-disabled={parado !== undefined || undefined}
              onClick={() => parado === undefined && setEscolhendo((aberto) => !aberto)}
              aria-label={parado === undefined ? "Adicionar reação" : `Adicionar reação. ${parado}`}
              className={cn(
                "grid size-6 place-items-center rounded-full border border-border-default bg-surface-elevated",
                "transition-colors duration-(--duration-fast) ease-out",
                parado === undefined
                  ? "text-text-secondary hover:border-border-strong hover:text-text-primary"
                  : "cursor-not-allowed text-text-disabled",
              )}
            >
              <SmilePlus size={14} strokeWidth={2} aria-hidden="true" />
            </button>
          </Tooltip>
          {escolhendo && (
            <EmojiPicker align="start" onPick={aoReagir} onClose={() => setEscolhendo(false)} />
          )}
        </>
      )}
    </div>
  );
}
