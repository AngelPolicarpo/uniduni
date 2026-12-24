import { ShieldOff } from "lucide-react";
import { SEM_COFRE } from "../../features/settings/chaveDeIdentidade";
import { cn } from "../../lib/cn";
import { useSessao } from "../../live/sessao";
import { useUiStore } from "../../store/uiStore";
import { Tooltip } from "../ui/Tooltip";

/**
 * §3.2 e §25.8 (L-2) — o indicador permanente de que a chave ficou sem o cofre do sistema. Mora
 * no pé do rail, que está em toda tela da conta e em todo tamanho de janela. É discreto porque é
 * estado, não alarme.
 */
export function IndicadorDoCofre() {
  const semCofre = useSessao((s) => s.status?.keystore === "insecure-fallback");
  const abrirConfiguracoes = useUiStore((s) => s.openAccountSettings);
  if (!semCofre) return null;

  return (
    <div className="flex w-18 shrink-0 justify-center bg-surface-app pb-4">
      <Tooltip label={SEM_COFRE} side="right">
        <button
          type="button"
          onClick={() => abrirConfiguracoes("privacidade")}
          aria-label={SEM_COFRE}
          aria-haspopup="dialog"
          className={cn(
            "grid size-8 place-items-center rounded-md text-text-secondary",
            "transition-colors duration-(--duration-fast) ease-out",
            "hover:bg-surface-primary hover:text-text-primary",
          )}
        >
          <ShieldOff size={18} strokeWidth={2} aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  );
}
