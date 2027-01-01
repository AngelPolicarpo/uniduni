import { selectChannel, selectCommunity, useCommunityStore } from "../../store/communityStore";
import { useVoiceStore } from "../../store/voiceStore";

/**
 * O conteúdo pode ser uma DM, uma sala privada ou um canal de outra comunidade.
 * Só esconda os controles compactos se a chamada tiver o que exibir por cima dele.
 */
export function useGradeNaTela(): boolean {
  const channelId = useVoiceStore((s) => (s.expanded && s.localId ? s.channelId : null));
  const communityId = useVoiceStore((s) => s.communityId);
  return useCommunityStore(
    (s) =>
      channelId !== null &&
      selectChannel(s, channelId) !== undefined &&
      selectCommunity(s, communityId) !== undefined,
  );
}
