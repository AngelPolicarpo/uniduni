import { UserPlus } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { usePendingInviteStore } from "../../store/inviteStore";
import { useUiStore } from "../../store/uiStore";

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
 * **Ele não diz de qual comunidade é.** Saber exige perguntar a quem a hospeda, e perguntar ao
 * desenhar a mensagem mostraria o IP de todo mundo que a lê a um computador escolhido por quem
 * mandou o link. O nome aparece na prévia, depois do clique.
 */
export function CartaoDeConvite({ codigo }: { codigo: string }) {
  return (
    <div
      role="group"
      aria-label="Convite para uma comunidade"
      className="mt-2 mb-1 flex max-w-md flex-wrap items-center justify-end gap-x-3 gap-y-2 rounded-md border border-border-default bg-surface-sidebar p-3"
    >
      <UserPlus
        size={20}
        strokeWidth={2}
        aria-hidden="true"
        className="size-9 shrink-0 rounded-md bg-accent-muted-bg p-2 text-accent-readable"
      />
      <div className="min-w-0 flex-1 basis-24">
        <p className="text-body-emphasis text-text-primary">Convite para uma comunidade</p>
        <p className="text-meta text-text-tertiary">Você vê qual é antes de entrar.</p>
      </div>
      <Button size="sm" className="px-3" onClick={() => abrirConvite(codigo)}>
        Entrar
      </Button>
    </div>
  );
}
