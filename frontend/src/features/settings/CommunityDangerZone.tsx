import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { TextField } from "../../components/ui/TextField";
import { AcoesComMotivo } from "../channels/Recusa";
import { nomeParaConferir, palavraParaEncerrar } from "./nomeParaConferir";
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
  const [confirmando, setConfirmando] = useState<"sair" | "encerrar" | null>(null);

  return (
    <>
      <DangerZone>
        {community.isHostedByMe ? (
          <>
            <p className="text-body text-text-secondary">
              Você hospeda {community.name} neste computador. Quem hospeda não
              sai da própria comunidade: para deixá-la, precisa encerrá-la.
            </p>
            <Button
              variant="danger"
              size="sm"
              className="self-start"
              onClick={() => setConfirmando("encerrar")}
            >
              Encerrar comunidade
            </Button>
          </>
        ) : (
          <>
            <p className="text-body text-text-secondary">
              Sair tira {community.name} da sua lista de comunidades. Para
              voltar, você precisa de um convite novo.
            </p>
            <Button
              variant="danger"
              size="sm"
              className="self-start"
              onClick={() => setConfirmando("sair")}
            >
              Sair da comunidade
            </Button>
          </>
        )}
      </DangerZone>

      {confirmando === "sair" && (
        <SairDaComunidadeModal
          community={community}
          semHost={semHost}
          onClose={() => setConfirmando(null)}
          onSaiu={onClose}
        />
      )}
      {confirmando === "encerrar" && (
        <EncerrarComunidadeModal
          community={community}
          onClose={() => setConfirmando(null)}
          onEncerrou={onClose}
        />
      )}
    </>
  );
}

/**
 * A dupla confirmação de encerrar (§10, 3.1b): digitar o nome aqui, e depois o diálogo nativo do
 * main. Eram dois botões, um no lugar do outro, e um duplo clique passava pelos dois. O nome
 * também é o que separa duas comunidades hospedadas na mesma conta.
 */
function EncerrarComunidadeModal({
  community,
  onClose,
  onEncerrou,
}: {
  community: Community;
  onClose: () => void;
  onEncerrou: () => void;
}) {
  const leaveVoice = useVoiceStore((state) => state.leave);
  const voiceCommunityId = useVoiceStore((state) => state.communityId);
  const [digitado, setDigitado] = useState("");
  const [encerrando, setEncerrando] = useState(false);
  const [recusa, setRecusa] = useState<string | null>(null);

  const palavra = palavraParaEncerrar(community.name);
  const confere = nomeParaConferir(digitado) === nomeParaConferir(palavra);

  async function encerrar(event: FormEvent) {
    event.preventDefault();
    if (encerrando || !confere) return;
    setEncerrando(true);
    setRecusa(null);
    try {
      await api.communityEnd({ communityId: community.id });
      // Sair da comunidade que hospeda a chamada encerra a chamada junto.
      if (voiceCommunityId === community.id) leaveVoice();
      await sincronizarComunidades();
      onEncerrou();
    } catch (e) {
      // §15.3 — cancelar o diálogo nativo é desfecho normal, não falha: a pessoa desistiu
      // e a tela não a acusa por isso (mesma forma de sincronizacao.ts/Composer).
      if (codigoDoErro(e) !== "E_CANCELLED") {
        setRecusa(motivoDaRecusa(codigoDoErro(e)));
      }
    } finally {
      setEncerrando(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Encerrar ${community.name}?`}
      size="md"
      guardClose={() => !encerrando}
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => void encerrar(event)}>
        <p className="text-body text-text-secondary">
          Isso desconecta todos os membros permanentemente. Não pode ser desfeito.
        </p>
        <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-secondary">
          Ninguém mais escreve nem entra. O que cada pessoa já recebeu continua legível no
          computador dela.
        </p>
        <TextField
          label={`Digite “${palavra}” para confirmar`}
          value={digitado}
          onChange={setDigitado}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          disabled={encerrando}
        />
        <AcoesComMotivo recusa={recusa} className="mt-2">
          <Button variant="secondary" onClick={onClose} disabled={encerrando}>
            Cancelar
          </Button>
          <Button type="submit" variant="danger" loading={encerrando} disabled={!confere}>
            Encerrar comunidade
          </Button>
        </AcoesComMotivo>
      </form>
    </Modal>
  );
}
