import type { ReactNode } from "react";
import { Button } from "../../components/ui/Button";
import { EsqueletoDeMensagens } from "./EsqueletoDeMensagens";

export interface TopoDoHistoricoProps {
  /** Há mensagens mais antigas a pedir. */
  temMais: boolean;
  /** O último pedido de mensagens anteriores: em voo, ou falhou. */
  anteriores: "carregando" | "falhou" | undefined;
  aoCarregar: () => void;
  /** O que fica no alto quando não falta nada (`InicioDaConversa`). */
  children: ReactNode;
}

/** O alto da lista (§9 2.1): o que ainda falta carregar, ou o começo da conversa. */
export function TopoDoHistorico({ temMais, anteriores, aoCarregar, children }: TopoDoHistoricoProps) {
  function pedir({ currentTarget, detail }: React.MouseEvent<HTMLButtonElement>) {
    // O botão some ao ser usado. Pelo teclado (sem `detail`), o foco segue na mensagem mais antiga,
    // de onde a ↑ continua.
    const conteudo = currentTarget.parentElement?.parentElement;
    if (detail === 0) conteudo?.querySelector<HTMLElement>("[data-mensagem]")?.focus({ preventScroll: true });
    aoCarregar();
  }
  if (anteriores === "carregando") {
    return <EsqueletoDeMensagens linhas={3} rotulo="Carregando mensagens anteriores" />;
  }
  if (anteriores === "falhou") {
    return (
      <div
        role="alert"
        className="flex items-center justify-center gap-2 px-4 py-3 text-meta text-text-secondary"
      >
        Não foi possível carregar as mensagens anteriores.
        <Button variant="ghost" size="sm" onClick={pedir}>
          Tentar de novo
        </Button>
      </div>
    );
  }
  if (!temMais) return children;
  // Rolar até perto do topo já pede; o botão é o caminho do teclado (§19.4) e o de quem tem página
  // curta demais para rolar.
  return (
    <div className="flex justify-center py-2">
      <Button variant="ghost" size="sm" onClick={pedir}>
        Carregar mensagens anteriores
      </Button>
    </div>
  );
}
