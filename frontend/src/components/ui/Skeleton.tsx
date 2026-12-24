import { cn } from "../../lib/cn";

export interface SkeletonProps {
  className?: string;
}

/**
 * Skeleton loader (§6, §12) — sempre no formato do conteúdo real (linhas,
 * círculos de avatar), nunca um spinner genérico de tela cheia.
 */
export function Skeleton({ className }: SkeletonProps) {
  return (
    <span
      className={cn(
        "block animate-pulse bg-border-default",
        // O raio padrão sai quando o chamador traz o dele: com os dois na lista, quem vence é
        // a ordem da folha de estilo, e o círculo do avatar era desenhado quadrado.
        !className?.includes("rounded") && "rounded-sm",
        className,
      )}
      aria-hidden="true"
    />
  );
}
