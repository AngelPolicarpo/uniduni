import { CircleAlert, RefreshCw, TriangleAlert, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/**
 * Banner de status (§6) — full-width no topo da área de conteúdo, cores da
 * família `conn-*`. Não é modal e não bloqueia o que já carregou: em P2P o
 * estado da conexão é informação de primeira classe (§1, princípio 2), não
 * um erro que interrompe a leitura.
 */
export type StatusBannerTone =
  "offline" | "reconnecting" | "degraded" | "failed";

const TONE = {
  offline: {
    Icon: WifiOff,
    bg: "bg-conn-offline/15",
    color: "text-text-secondary",
  },
  reconnecting: {
    Icon: RefreshCw,
    bg: "bg-conn-reconnecting/15",
    color: "text-conn-reconnecting motion-safe:animate-conn-pulse",
  },
  degraded: {
    Icon: TriangleAlert,
    bg: "bg-conn-degraded/15",
    color: "text-conn-degraded",
  },
  failed: {
    Icon: CircleAlert,
    bg: "bg-conn-failed/15",
    color: "text-conn-failed",
  },
};

export interface StatusBannerProps {
  tone: StatusBannerTone;
  /**
   * Como o banner encosta no que está em volta.
   *
   * `bleed` (padrão) é a faixa de borda a borda logo abaixo de um header — o
   * canal offline, a busca incompleta. A linha de baixo é o que a separa do
   * conteúdo que vem em seguida.
   *
   * `inset` é o mesmo banner dentro de uma área com padding, onde os vizinhos
   * são cards arredondados: a grade da chamada, o palco do compartilhamento,
   * as abas do painel do canal. Ali a versão full-bleed destoa — cantos retos
   * ao lado de tiles arredondados, e uma linha de baixo que não chega a
   * borda nenhuma, separando o banner de nada. Vira card: cantos e borda
   * inteira, na mesma linguagem dos tiles ao lado.
   */
  inset?: boolean;
  children: ReactNode;
}

export function StatusBanner({
  tone,
  inset = false,
  children,
}: StatusBannerProps) {
  const style = TONE[tone];

  return (
    <div
      role="status"
      className={cn(
        "flex shrink-0 items-center gap-3 px-4 py-2.5 text-meta text-text-primary",
        inset
          ? "rounded-lg border border-border-subtle"
          : "border-b border-border-subtle",
        style.bg,
      )}
    >
      <style.Icon size={17} className={cn("shrink-0", style.color)} aria-hidden="true" />
      <div className="min-w-0 flex-1 wrap-anywhere">{children}</div>
    </div>
  );
}
