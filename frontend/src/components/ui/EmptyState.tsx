import type { LucideIcon } from "lucide-react";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  /** Só quando acrescenta algo ao título: o motivo, ou o que fazer. */
  children?: string;
}

/** Para listas já carregadas, inclusive depois de aplicar um filtro. */
export function EmptyState({ icon: Icon, title, children }: EmptyStateProps) {
  return (
    <div role="status" className="mx-auto flex max-w-sm flex-col items-center px-5 py-10 text-center wrap-anywhere">
      <div className="mb-4 grid size-14 place-items-center rounded-2xl border border-accent-readable/20 bg-accent-muted-bg text-accent-readable">
        <Icon size={25} strokeWidth={1.75} aria-hidden="true" />
      </div>
      <p className="text-heading-3 text-text-primary">{title}</p>
      {children && <p className="mt-1.5 text-body text-text-secondary">{children}</p>}
    </div>
  );
}
