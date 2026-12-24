import type { ReactNode } from "react";

export interface InicioDaConversaProps {
  /** O ícone do canal ou o avatar da pessoa. */
  marca: ReactNode;
  titulo: string;
  detalhe?: string | undefined;
}

/**
 * O topo do histórico lido até o começo (§9 2.1): quem rolou até aqui vê que não falta nada, e a
 * conversa curta, que encosta na base, não parece ter um buraco em cima.
 */
export function InicioDaConversa({ marca, titulo, detalhe }: InicioDaConversaProps) {
  return (
    <div className="flex flex-col items-start px-4 pt-12 pb-2">
      {marca}
      <h2 className="mt-4 max-w-2xl wrap-anywhere text-heading-1 text-text-primary">{titulo}</h2>
      {detalhe !== undefined && detalhe !== "" && (
        <p className="mt-1 max-w-2xl wrap-anywhere text-body text-text-secondary">{detalhe}</p>
      )}
    </div>
  );
}
