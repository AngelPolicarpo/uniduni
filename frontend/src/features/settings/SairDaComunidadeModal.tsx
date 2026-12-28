import { useState } from "react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidades } from "../../live/sincronizacao";
import { motivoDaRecusa } from "../../live/recusas";
import { soEu } from "../../components/shell/estadoDaComunidade";
import { useHasPermission } from "../../store/communityStore";
import { useVoiceStore } from "../../store/voiceStore";
import { AcoesComMotivo } from "../channels/Recusa";
import type { Community } from "../../domain/types";

/**
 * A confirmação de sair (§10, 3.1b), com uma porta na zona de perigo e outra no menu do ícone
 * do rail (§8 1.1, emenda de 2026-12-11).
 *
 * `community.leave` vale já neste computador, com ou sem alguém ligado (U-29). A recusa aparece
 * DENTRO do modal: atrás dele, na zona de perigo, ninguém a via.
 */
export function SairDaComunidadeModal({
  community,
  onClose,
  onSaiu,
}: {
  community: Community;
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
      // Sair da comunidade encerra a chamada em que se está nela.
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

  const { status } = community.connection;
  const sozinho = soEu(community);
  const noOutro = status === "elsewhere";
  const oQueAcontece = noOutro
    ? "Só a cópia deste computador é apagada. Esta conta continua na comunidade no outro."
    : sozinho
      ? "Só você está nesta comunidade. Ao sair, ela e tudo o que há nela se perdem."
      : "Para voltar, você vai precisar de um convite novo." +
        (podeTerConvites ? " Os convites que você criou param de valer." : "");
  const ressalvas: string[] = [];
  if (!noOutro && !sozinho) {
    if (community.isFounder)
      ressalvas.push(
        "Você criou esta comunidade. Ela continua sem você, nas mãos de quem tem cargo para cuidar dela, e ninguém mais poderá encerrá-la.",
      );
    // U-29 — texto obrigatório: a saída é local na hora, e a notícia vai quando der.
    if (status !== "connected")
      ressalvas.push(
        "Ninguém mais está online agora. Você sai já neste computador, e as outras pessoas ficam sabendo quando o seu Uniduni encontrar o de alguma delas.",
      );
  }
  const ressalva = ressalvas.length > 0 ? ressalvas.join(" ") : null;

  return (
    <Modal
      open
      onClose={onClose}
      title={`Sair de ${community.name}?`}
      size="sm"
      guardClose={() => !saindo}
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-text-secondary">{oQueAcontece}</p>
        {ressalva !== null && (
          <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-secondary">
            {ressalva}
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
