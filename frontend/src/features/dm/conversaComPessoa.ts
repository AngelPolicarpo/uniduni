import { abrirConversa, abrirConversaCom } from "../../live/dm";
import { useDmStore } from "../../store/dmStore";
import { useIdentityStore } from "../../store/identityStore";
import { useUiStore } from "../../store/uiStore";
import { acaoDeConversaCom, type AcaoComPessoa } from "./dmRegras";
import type { DmConvState } from "../../ipc/dto";

/**
 * U-33 (emenda de 2026-12-10) — falar com alguém a partir da comunidade. A ação depende do
 * estado da conversa que já existe com aquela chave (`acaoDeConversaCom`), e é a mesma no
 * menu de membro e no popover de perfil.
 */
export function useAcaoDeConversaCom(identityId: string): AcaoComPessoa | null {
  const euHex = useIdentityStore((s) => s.identity?.publicKey ?? null);
  const chave = identityId.toLowerCase();
  // Primitivo de propósito: a lista de conversas muda a cada sincronização, e quem mostra a
  // ação só precisa mudar quando a conversa COM ESTA PESSOA muda de estado.
  const conversa = useDmStore((s) => {
    const c = s.conversas.find((x) => x.peer.key.toLowerCase() === chave);
    return c === undefined ? null : `${c.state} ${c.conversationId}`;
  });
  const [state, conversationId] = conversa === null ? [] : conversa.split(" ");
  return acaoDeConversaCom(chave, {
    euHex,
    conversas:
      state === undefined || conversationId === undefined
        ? []
        : [{ state: state as DmConvState, conversationId, peer: { key: chave } }],
  });
}

/** A mesma ação, lida das stores agora — para quem decide no clique, e não no render. */
export function acaoAgoraCom(identityId: string): AcaoComPessoa | null {
  return acaoDeConversaCom(identityId, {
    euHex: useIdentityStore.getState().identity?.publicKey ?? null,
    conversas: useDmStore.getState().conversas,
  });
}

/** Troca para o destino de conversas com esta aberta — no Mobile, já no conteúdo (§16). */
function irParaAsConversas(): void {
  const ui = useUiStore.getState();
  ui.abrirDm();
  ui.setMobilePane("content");
}

/**
 * `abrir` vai direto; `pedir` e `retomar` abrem a confirmação, porque `dm.open` escreve o
 * `dm.hello` e a pessoa do outro lado recebe o pedido.
 */
export function executarAcaoDeConversa(
  acao: AcaoComPessoa,
  pessoa: { readonly peerKey: string; readonly communityId: string },
): void {
  if (acao.tipo === "abrir") {
    irParaAsConversas();
    void abrirConversa(acao.conversationId);
    return;
  }
  useUiStore.getState().pedirConversa(pessoa);
}

/**
 * O "Mandar pedido" da confirmação. A tela só troca de destino depois que `dm.open`
 * respondeu: falhou, e quem pediu continua onde estava, com o motivo no toast.
 */
export async function confirmarPedidoDeConversa(peerKey: string): Promise<boolean> {
  const id = await abrirConversaCom(peerKey);
  if (id === null) return false;
  irParaAsConversas();
  return true;
}
