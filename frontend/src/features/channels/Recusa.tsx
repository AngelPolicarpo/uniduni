import type { ReactNode } from "react";
import { AcoesDoModal } from "../../components/ui/Modal";

/** A recusa do núcleo dentro do modal que a pediu, com o motivo (§15). */
export function Recusa({ texto }: { texto: string | null }) {
  if (texto === null) return null;
  return (
    <p role="alert" className="rounded-md border border-feedback-danger/40 bg-surface-primary p-3 text-meta text-feedback-danger">
      {texto}
    </p>
  );
}

/**
 * As ações do diálogo com o que as impede por cima: a recusa do núcleo, ou por que o botão está
 * desligado. Fica na barra que não rola: no meio do formulário, em 800×600, a recusa aparecia
 * fora da vista e o botão parecia não ter feito nada.
 */
export function AcoesComMotivo({
  recusa = null,
  motivo = null,
  className,
  children,
}: {
  recusa?: string | null;
  motivo?: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <AcoesDoModal className={`flex-wrap ${className ?? ""}`}>
      {recusa !== null ? (
        <div className="w-full pb-1">
          <Recusa texto={recusa} />
        </div>
      ) : motivo !== null ? (
        <p className="w-full pb-1 text-meta text-text-secondary">{motivo}</p>
      ) : null}
      {children}
    </AcoesDoModal>
  );
}
