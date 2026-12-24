import { useState } from "react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidades } from "../../live/sincronizacao";
import { motivoDaRecusa } from "../../live/recusas";
import { useHasPermission } from "../../store/communityStore";
import { useVoiceStore } from "../../store/voiceStore";
import { AcoesComMotivo } from "../channels/Recusa";
import type { Community } from "../../domain/types";

/**
 * A confirmação de sair (§10, 3.1b), com uma porta na zona de perigo e outra no menu do ícone
 * do rail (§8 1.1, emenda de 2026-12-11).
 *
 * `community.leave` tem **efeito local imediato** e enfileira o `member.leave` (§15.4, L-22)
 * — é a exceção de §11.1, e é o que sustenta U-29: dá para sair com o host offline. A recusa
 * aparece DENTRO do modal: atrás dele, na zona de perigo, ninguém a via.
 */
export function SairDaComunidadeModal({
  community,
  semHost,
  onClose,
  onSaiu,
}: {
  community: Community;
  semHost: boolean;
  onClose: () => void;
  onSaiu: () => void;
}) {
  const leaveVoice = useVoiceStore((state) => state.leave);
  const voiceCommunityId = useVoiceStore((state) => state.communityId);
  // R-10 — a saída revoga os convites de quem sai; só importa a quem pode ter criado algum.
  const podeTerConvites = useHasPermission(community.id, "create_invite");
  const [saindo, setSaindo] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);

  async function sair() {
    if (saindo) return;
    setSaindo(true);
    setRecusa(null);
    try {
      await api.communityLeave(community.id);
      // Sair da comunidade que hospeda a chamada encerra a chamada junto.
      if (voiceCommunityId === community.id) leaveVoice();
      await sincronizarComunidades();
      onSaiu();
    } catch (e) {
      // §15.3 — cancelar o diálogo nativo é desfecho normal, não falha.
      if (codigoDoErro(e) !== "E_CANCELLED") setRecusa(motivoDaRecusa(codigoDoErro(e)));
    } finally {
      setSaindo(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Sair de ${community.name}?`}
      size="sm"
      guardClose={() => !saindo}
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-text-secondary">
          Você deixa de receber as mensagens de {community.name} e some da
          lista de membros. Voltar exige um convite novo.
          {podeTerConvites && " Os convites que você criou param de valer."}
        </p>
        {/* U-29 — texto obrigatório: a saída é local na hora, o aviso é assíncrono. O
            aplicativo desatualizado (§7.2 regra 5) também não entrega: o host só aceita a
            versão dele, e a saída fica pendente até a próxima abertura já atualizada
            (§11.1, emenda de 2026-11-30). */}
        {community.partialInterpretation === true ? (
          <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-secondary">
            Você vai sair agora neste computador. Como este aplicativo está
            desatualizado para esta comunidade, as outras pessoas só vão ver sua
            saída depois que você atualizar e abrir o aplicativo de novo.
          </p>
        ) : community.connectionHealth.hostStatus === "incompatible" ? (
          // §16.3 (emenda de 2026-12-02, B15) — o host está online, e dizer "offline" era
          // falso. `incompatible` só sai com o processo novo (`saidaPendente.ts`).
          <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-secondary">
            Você vai sair agora neste computador. Como este aplicativo e o de quem
            hospeda usam versões diferentes, as outras pessoas só vão ver sua saída
            quando as duas ficarem iguais e você abrir o aplicativo de novo.
          </p>
        ) : community.connectionHealth.hostStatus === "forked" ? (
          // §18.9 (emenda de 2026-12-02, B70) — a saída fica na fila do host bifurcado até a
          // escolha; com o host do outro ramo, ela pode entrar antes. "Podem" é o que se sabe.
          <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-secondary">
            Você vai sair agora neste computador. Como as cópias desta comunidade
            divergiram, as outras pessoas podem só ver sua saída depois que quem
            hospeda escolher a cópia que fica.
          </p>
        ) : semHost && (
          <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-secondary">
            Você vai sair agora neste computador. Como quem hospeda está
            offline, as outras pessoas só vão ver sua saída quando ela voltar.
          </p>
        )}
        <AcoesComMotivo recusa={recusa} className="mt-2">
          <Button variant="secondary" onClick={onClose} disabled={saindo} autoFocus>
            Cancelar
          </Button>
          <Button variant="danger" loading={saindo} onClick={() => void sair()}>
            Sair da comunidade
          </Button>
        </AcoesComMotivo>
      </div>
    </Modal>
  );
}
