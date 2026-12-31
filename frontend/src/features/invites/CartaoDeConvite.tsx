import { Ticket, UsersRound } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { usePendingInviteStore } from "../../store/inviteStore";
import { useUiStore } from "../../store/uiStore";
import { useCommunityStore } from "../../store/communityStore";
import { normalizeInviteCode } from "../../mocks/dataset";

/** Leva à prévia de 0.3, por cima da conversa. Quem entra é o botão de lá (§3.5 regra 3). */
function abrirConvite(codigo: string) {
  const { pedirATela, openJoinCommunity } = useUiStore.getState();
  pedirATela(() => {
    usePendingInviteStore.getState().setPendingInvite(codigo);
    openJoinCommunity("mensagem");
  });
}

/**
 * Um convite dentro de uma mensagem, no canal, na thread e na conversa direta (§9 2.1).
 *
 * Usa apenas convites já conhecidos nesta instalação. Perguntar por um link recebido
 * revelaria o IP de quem lê ao destino antes de a pessoa decidir abrir a prévia.
 */
export function CartaoDeConvite({ codigo }: { codigo: string }) {
  const destino = useCommunityStore(s => {
    const convite = s.remote.invites.find(i => i.code && normalizeInviteCode(i.code) === codigo);
    return convite && s.remote.communities[convite.communityId];
  });
  const Icone = destino?.room ? UsersRound : Ticket;
  const titulo = destino ? destino.room ? "Convite para sala privada" : "Convite para comunidade" : "Convite do Uniduni";
  return (
    <div
      role="group"
      aria-label={titulo}
      className="mt-2 mb-1 flex max-w-sm flex-wrap items-center justify-end gap-x-3 gap-y-2 rounded-md border border-border-subtle bg-surface-sidebar p-3"
    >
      <Icone
        size={20}
        strokeWidth={2}
        aria-hidden="true"
        className="size-9 shrink-0 rounded-md bg-accent-muted-bg p-2 text-accent-readable"
      />
      <div className="min-w-0 flex-1 basis-24">
        {destino && <p className="text-meta text-text-tertiary">{titulo}</p>}
        <p className="truncate text-body-emphasis text-text-primary" title={destino?.name}>{destino?.name ?? titulo}</p>
      </div>
      <Button variant="secondary" size="sm" onClick={() => abrirConvite(codigo)}>
        Ver convite
      </Button>
    </div>
  );
}
