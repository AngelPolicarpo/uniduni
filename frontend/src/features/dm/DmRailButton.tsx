import { MessagesSquare } from "lucide-react";

import { Badge } from "../../components/ui/Badge";
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { useDmStore } from "../../store/dmStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useUiStore } from "../../store/uiStore";
import { avisoNoRail } from "./dmRegras";

/**
 * A entrada da conversa direta no topo do rail (B63(a), decidido: é aqui que ela mora).
 *
 * A gramática do rail é a de §8 1.1 e não muda: barra vertical de 4px quando ativo, ícone
 * que "quadra" no ativo/hover, badge numérico `feedback-danger` no canto. O que ele conta está
 * em `avisoNoRail`.
 */
export function DmRailButton() {
  const conversas = useDmStore((s) => s.conversas);
  const mudas = useSettingsStore((s) => s.dmMutedByConversation);
  const notificacoesLigadas = useSettingsStore((s) => s.notificationsEnabled);
  const destino = useUiStore((s) => s.destino);
  const abrirDm = useUiStore((s) => s.abrirDm);

  const ativo = destino === "dm";
  const { numero, traco, partes } = avisoNoRail(conversas, mudas, notificacoesLigadas);

  return (
    <div className="relative flex w-full justify-center">
      <Tooltip label={partes.join(" · ")}>
        <button
          type="button"
          data-linha-da-lista
          onClick={abrirDm}
          aria-label={partes.join(", ")}
          aria-current={ativo ? "true" : undefined}
          className={cn(
            "relative grid size-12 place-items-center",
            "transition-all duration-(--duration-base) ease-out",
            ativo
              ? "rounded-lg bg-accent-default text-text-on-accent"
              : "rounded-full bg-surface-sidebar text-text-secondary hover:rounded-lg hover:bg-accent-default hover:text-text-on-accent",
          )}
        >
          <MessagesSquare size={24} strokeWidth={2} aria-hidden="true" />
        </button>
      </Tooltip>

      {/* Fora do <button> e escondido do leitor, como no `CommunityIcon`: o nome já diz quantas. */}
      {numero > 0 && (
        <span className="pointer-events-none absolute right-2 bottom-0 rounded-full ring-2 ring-surface-app" aria-hidden="true">
          <Badge count={numero} />
        </span>
      )}

      {/*
        A MESMA barra do `CommunityIcon`, e não uma parecida. Esta estava em
        `-left-2`: o wrapper ocupa a largura do rail, então −8px caía FORA dele e
        a barra de ativo da conversa direta nunca aparecia. E, quando aparecesse,
        estaria errada duas vezes — `h-6` onde a gramática de §8 1.1 dá `h-8` ao
        ativo, e `bg-text-primary`, que naquela gramática é a cor do NÃO-LIDO.
      */}
      <span
        className={cn(
          "absolute top-1/2 left-0 w-1 -translate-y-1/2 rounded-r-full",
          "transition-all duration-(--duration-base) ease-out",
          ativo
            ? "h-8 bg-accent-default opacity-100"
            : traco
              ? "h-2 bg-text-primary opacity-100"
              : "h-0 opacity-0",
        )}
        aria-hidden="true"
      />
    </div>
  );
}
