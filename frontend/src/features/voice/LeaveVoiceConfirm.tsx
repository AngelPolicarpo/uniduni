import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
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
    frases.push("Você está compartilhando sua tela. Sair também encerra o compartilhamento.");
  if (perde.gravacao)
    frases.push(
      "Você está gravando o áudio do canal. Sair descarta a gravação: o arquivo só é salvo quando você para de gravar.",
    );

  return (
    <Modal open onClose={guard.cancel} title="Sair da chamada?" size="sm">
      <div className="flex flex-col gap-4">
        {frases.map((frase) => (
          <p key={frase} className="text-body text-text-secondary">
            {frase}
          </p>
        ))}
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="secondary" onClick={guard.cancel}>
            Cancelar
          </Button>
          <Button variant="danger" onClick={guard.confirm}>
            {perde.compartilhamento ? "Sair e encerrar" : "Sair e descartar"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
