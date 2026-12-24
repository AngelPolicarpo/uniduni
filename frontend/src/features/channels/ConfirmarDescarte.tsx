import type { ReactNode } from "react";
import { Button } from "../../components/ui/Button";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";

export interface DescarteProps {
  titulo: string;
  texto: ReactNode;
  acao?: string;
  onContinuar: () => void;
  onDescartar: () => void;
}

/** §6, §15 — fechar com algo por salvar pergunta antes; a escolha segura fica com o foco. */
export function ConfirmarDescarte({
  titulo,
  texto,
  acao = "Descartar",
  onContinuar,
  onDescartar,
}: DescarteProps) {
  return (
    <Modal open onClose={onContinuar} title={titulo} size="sm">
      <p className="text-body text-text-secondary">{texto}</p>
      <AcoesDoModal className="mt-6">
        <Button variant="secondary" onClick={onContinuar} autoFocus>
          Continuar editando
        </Button>
        <Button variant="danger" onClick={onDescartar}>
          {acao}
        </Button>
      </AcoesDoModal>
    </Modal>
  );
}
