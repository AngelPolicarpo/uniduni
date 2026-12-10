import { useFindMember, useMemberLabel } from "../../store/communityStore";
import { useDmStore } from "../../store/dmStore";
import { useUiStore } from "../../store/uiStore";
import { DmPedirConversaModal } from "./DmDialogs";
import {
  acaoAgoraCom,
  confirmarPedidoDeConversa,
  executarAcaoDeConversa,
  useAcaoDeConversaCom,
} from "./conversaComPessoa";

/**
 * U-33 (emenda de 2026-12-10) — o lugar onde a confirmação de pedir conversa a um membro
 * mora, montado uma vez no shell (`uiStore.pedidoDeConversa`).
 */
export function DmPedidoDeConversa() {
  const pedido = useUiStore((s) => s.pedidoDeConversa);
  if (pedido === null) return null;
  return <Confirmacao peerKey={pedido.peerKey} communityId={pedido.communityId} />;
}

function Confirmacao({ peerKey, communityId }: { peerKey: string; communityId: string }) {
  const fechar = useUiStore((s) => s.fecharPedidoDeConversa);
  const membro = useFindMember()(communityId, peerKey);
  const rotulo = useMemberLabel(communityId, peerKey);
  const contactPolicy = useDmStore((s) => s.contactPolicy);
  const acao = useAcaoDeConversaCom(peerKey);
  if (membro === undefined || acao === null) return null;

  return (
    <DmPedirConversaModal
      open
      retomar={acao.tipo === "retomar"}
      pessoa={{
        nome: rotulo || membro.displayName,
        handle: membro.handle,
        avatar: { color: membro.avatarColor, rgb: membro.avatarRgb, imageId: membro.avatarImageId },
      }}
      contactPolicy={contactPolicy}
      onClose={fechar}
      onConfirm={async () => {
        // A conversa pode ter mudado com o modal aberto. Se um pedido DELA chegou nesse
        // meio-tempo, `dm.open` o aceitaria (§31.9 regra 1): a ação relida no clique só leva
        // até ele.
        const agora = acaoAgoraCom(peerKey);
        if (agora === null) return;
        if (agora.tipo === "abrir") {
          executarAcaoDeConversa(agora, { peerKey, communityId });
          return;
        }
        await confirmarPedidoDeConversa(peerKey);
      }}
    />
  );
}
