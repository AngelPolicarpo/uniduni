import { selectFirstTextChannelId, useCommunityStore } from "../../store/communityStore";
import { useDmStore } from "../../store/dmStore";
import { useUiStore } from "../../store/uiStore";
import { useVoiceStore } from "../../store/voiceStore";
import { useDmCallStore } from "../../store/dmCallStore";
import { useToastStore } from "../../store/toastStore";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import { sincronizarComunidade } from "../../live/sincronizacao";
import type { Channel } from "../../domain/types";

export function erroDaSala(e: unknown) {
  const code = codigoDoErro(e);
  return code === "E_LIMIT_EXCEEDED" ? "O limite da sala foi atingido." : motivoDaRecusa(code);
}

export function abrirSala(id: string, canal?: string) {
  const state = useCommunityStore.getState();
  const canalId = canal ?? selectFirstTextChannelId(state, id);
  useDmStore.setState({ filtro: "todas", notasAbertas: false });
  state.setActiveCommunity(id);
  if (canalId) state.setActiveChannel(id, canalId);
  useUiStore.setState({ destino: "comunidade", mobilePane: "content", rightPanel: null, searchScope: null, canalParaEscrever: canalId ?? null });
}

export function useVozDaSala(id: string): Channel | undefined {
  return useCommunityStore(s => Object.values(s.remote.channels).find(ch => ch.communityId === id && ch.type === "voice"));
}

export async function ligarSala(id: string) {
  const voz = useVoiceStore.getState();
  if (useDmCallStore.getState().conversationId !== null || (voz.channelId && voz.communityId !== id)) {
    useToastStore.getState().showToast("Desligue a chamada atual antes de entrar nesta sala.", "info");
    return;
  }
  abrirSala(id);
  if (voz.communityId === id && voz.channelId && !voz.semChamada) { voz.setExpanded(true); return; }
  await sincronizarComunidade(id);
  const { remote } = useCommunityStore.getState();
  const canal = Object.values(remote.channels).find(c => c.communityId === id && c.type === "voice");
  const sala = remote.communities[id];
  if (!remote.euId || !canal || !sala?.room || sala.endedAt || sala.removedReason) {
    useToastStore.getState().showToast("A chamada ainda não está disponível.", "info");
    return;
  }
  const atual = useVoiceStore.getState();
  if (useDmCallStore.getState().conversationId !== null || (atual.channelId && !(atual.semChamada && atual.channelId === canal.id))) return;
  voz.join(canal, remote.euId);
}
