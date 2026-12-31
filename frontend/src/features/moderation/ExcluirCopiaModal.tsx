import { useState } from "react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import { sincronizarComunidades } from "../../live/sincronizacao";
import { useToastStore } from "../../store/toastStore";
import type { Community } from "../../domain/types";
import { AcoesComMotivo } from "../channels/Recusa";
import { idSala, removerDaAgenda } from "../dm/agenda";

/** Apaga deste computador uma comunidade em que não se escreve mais, ou que não abriu. */
export function ExcluirCopiaModal({
  community,
  dias = null,
  onClose,
}: {
  community: Community;
  /** Em quantos dias ela sairia sozinha. */
  dias?: number | null;
  onClose: () => void;
}) {
  const [apagando, setApagando] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);
  const showToast = useToastStore((s) => s.showToast);

  async function apagar(): Promise<void> {
    setApagando(true);
    setRecusa(null);
    try {
      // `community.forget` é main-confirmed (§15.3): o diálogo nativo é a segunda barreira,
      // e o `Modal` aqui é a primeira — apagar a cópia não tem desfazer.
      await api.communityForget(community.id);
      if (community.room) removerDaAgenda(idSala(community.id));
      // Não existe evento de forget no fio: sem reler, a comunidade excluída continuava no
      // rail até o próximo boot.
      await sincronizarComunidades();
      showToast(`A cópia de ${community.name} foi excluída`, "success");
      onClose();
    } catch (e) {
      // §15.3 — cancelar o diálogo nativo é desfecho normal, não falha.
      if (codigoDoErro(e) !== "E_CANCELLED") setRecusa(motivoDaRecusa(codigoDoErro(e)));
    } finally {
      setApagando(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Excluir a cópia de ${community.name}?`}
      size="sm"
      guardClose={() => !apagando}
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-text-secondary">
          As mensagens e os arquivos baixados saem deste computador agora
          {dias !== null && ", sem esperar o prazo"}. Não pode ser desfeito.
        </p>
        <AcoesComMotivo recusa={recusa} className="mt-2">
          <Button variant="secondary" onClick={onClose} disabled={apagando} autoFocus>
            Cancelar
          </Button>
          <Button variant="danger" loading={apagando} onClick={() => void apagar()}>
            Excluir cópia
          </Button>
        </AcoesComMotivo>
      </div>
    </Modal>
  );
}
