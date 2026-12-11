import { useState } from "react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { SairDaComunidadeModal } from "./SairDaComunidadeModal";
import { DangerZone } from "./SettingsLayout";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidades } from "../../live/sincronizacao";
import { motivoDaRecusa } from "../../live/recusas";
import { useVoiceStore } from "../../store/voiceStore";
import type { Community } from "../../domain/types";

/**
 * Sair e encerrar (§10, 3.1b) — coisas diferentes no fio. Sair é `SairDaComunidadeModal`;
 * `community.end` é main-confirmed e só o host corrente pode; o `reqConfirmado` cuida do
 * diálogo nativo.
 */
export function CommunityDangerZone({
  community,
  semHost,
  onClose,
}: {
  community: Community;
  semHost: boolean;
  onClose: () => void;
}) {
  const leaveVoice = useVoiceStore((state) => state.leave);
  const voiceCommunityId = useVoiceStore((state) => state.communityId);

  const [confirmingLeave, setConfirmingLeave] = useState(false);
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  const [endStep, setEndStep] = useState(1);
  const [saindo, setSaindo] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);

  async function encerrar() {
    if (saindo) return;
    setSaindo(true);
    setRecusa(null);
    try {
      await api.communityEnd({ communityId: community.id });
      // Sair da comunidade que hospeda a chamada encerra a chamada junto.
      if (voiceCommunityId === community.id) leaveVoice();
      await sincronizarComunidades();
      onClose();
    } catch (e) {
      // §15.3 — cancelar o diálogo nativo é desfecho normal, não falha: a pessoa desistiu
      // e a tela não a acusa por isso (mesma forma de sincronizacao.ts/Composer).
      if (codigoDoErro(e) !== "E_CANCELLED") {
        setRecusa(motivoDaRecusa(codigoDoErro(e)));
      }
    } finally {
      setSaindo(false);
    }
  }

  return (
    <>
      <DangerZone>
        {community.isHostedByMe ? (
          <>
            <p className="text-body text-text-secondary">
              Você hospeda {community.name} neste dispositivo. Quem é host
              não sai da própria comunidade — precisa encerrá-la.
            </p>
            <Button
              variant="danger"
              size="sm"
              className="self-start"
              onClick={() => {
                setEndStep(1);
                setRecusa(null);
                setConfirmingEnd(true);
              }}
            >
              Encerrar comunidade
            </Button>
          </>
        ) : (
          <>
            <p className="text-body text-text-secondary">
              Sair remove {community.name} do seu rail. Para voltar você
              precisa de um convite novo.
            </p>
            <Button
              variant="danger"
              size="sm"
              className="self-start"
              onClick={() => setConfirmingLeave(true)}
            >
              Sair da comunidade
            </Button>
          </>
        )}
      </DangerZone>

      {confirmingLeave && (
        <SairDaComunidadeModal
          community={community}
          semHost={semHost}
          onClose={() => setConfirmingLeave(false)}
          onSaiu={onClose}
        />
      )}

      {/* Dupla confirmação: encerrar desconecta todo mundo (§10, 3.1b). */}
      {confirmingEnd && (
        <Modal
          open
          onClose={() => setConfirmingEnd(false)}
          title={`Encerrar ${community.name}?`}
          size="sm"
        >
          <div className="flex flex-col gap-4">
            <p className="text-body text-text-secondary">
              {endStep === 1
                ? "Isso desconecta todos os membros permanentemente. Não pode ser desfeito."
                : `Confirme mais uma vez: ${community.memberCount} ${
                    community.memberCount === 1 ? "pessoa perde" : "pessoas perdem"
                  } o acesso a todo o histórico assim que a comunidade for encerrada.`}
            </p>
            {/* A recusa dentro do modal: atrás dele, na zona de perigo, ninguém a via. */}
            {recusa !== null && (
              <p role="alert" className="rounded-md border border-feedback-danger/40 bg-surface-primary p-3 text-meta text-feedback-danger">
                {recusa}
              </p>
            )}
            <div className="mt-2 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirmingEnd(false)}>
                Cancelar
              </Button>
              <Button
                variant="danger"
                loading={saindo}
                onClick={() =>
                  endStep === 1 ? setEndStep(2) : void encerrar()
                }
              >
                {endStep === 1 ? "Continuar" : "Encerrar para sempre"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
