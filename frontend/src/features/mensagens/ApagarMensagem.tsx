import type { ReactNode } from "react";
import { Button } from "../../components/ui/Button";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";

export interface ApagarMensagemProps {
  /** O que some, para quem, e o que fica no lugar. */
  children: ReactNode;
  /** Onde o conteúdo continua. */
  registro: "da comunidade" | "da conversa";
  aoConfirmar: () => void;
  aoFechar: () => void;
}

/** A confirmação de apagar (§15): o registro não se desfaz (A26), e o texto diz o que sobra (U-20). */
export function ApagarMensagem({ children, registro, aoConfirmar, aoFechar }: ApagarMensagemProps) {
  return (
    <Modal open onClose={aoFechar} title="Apagar mensagem?" size="sm">
      <div className="flex flex-col gap-4">
        <p className="text-body text-text-secondary">{children}</p>
        <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-tertiary">
          O conteúdo continua no registro {registro}: quem inspecionar uma cópia dele ainda o encontra.
        </p>
      </div>
      <AcoesDoModal className="mt-6">
        <Button variant="secondary" onClick={aoFechar}>
          Cancelar
        </Button>
        <Button
          variant="danger"
          onClick={() => {
            aoFechar();
            aoConfirmar();
          }}
        >
          Apagar mensagem
        </Button>
      </AcoesDoModal>
    </Modal>
  );
}
