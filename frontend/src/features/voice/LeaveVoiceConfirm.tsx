import { Button } from "../../components/ui/Button";
import { AcoesDoModal, Modal } from "../../components/ui/Modal";
import type { LeaveVoiceGuard } from "./leaveGuard";

/**
 * Confirmação de saída com compartilhamento ativo (§11, C11 — exceções). A
 * regra de quando ela aparece está em `useLeaveVoiceGuard`; aqui só o modal,
 * que nomeia a consequência exata em vez de perguntar "tem certeza?" (§15).
 */
export function LeaveVoiceConfirm({ guard }: { guard: LeaveVoiceGuard }) {
  const perde = guard.perde;
  if (!guard.confirming || perde === null) return null;
  const frases: string[] = [];
  if (perde.compartilhamento)
    frases.push("O compartilhamento da sua tela também será encerrado.");
  if (perde.gravacao)
    frases.push(
      "A gravação em andamento será descartada. Para salvar o arquivo, pare de gravar antes de sair.",
    );

  return (
    <Modal open onClose={guard.cancel} title="Sair da chamada?" size="sm">
      <div className="flex flex-col gap-4">
        {frases.map((frase) => (
          <p key={frase} className="text-body text-text-secondary">
            {frase}
          </p>
        ))}
      </div>
      <AcoesDoModal className="mt-6">
        <Button variant="secondary" onClick={guard.cancel}>
          Cancelar
        </Button>
        <Button variant="danger" onClick={guard.confirm}>
          {perde.compartilhamento ? "Sair e encerrar" : "Sair e descartar"}
        </Button>
      </AcoesDoModal>
    </Modal>
  );
}
