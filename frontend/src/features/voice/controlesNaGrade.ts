import { selectChannel, selectCommunity, useCommunityStore } from "../../store/communityStore";
import { useUiStore } from "../../store/uiStore";
import { useVoiceStore } from "../../store/voiceStore";

/**
 * A grade da chamada (§9, 2.3) está cobrindo a área de conteúdo: o que a pessoa vê é a sala, e não o
 * canal de texto que continua aberto atrás. São as condições em que o `AppShell` a monta e em que
 * ela tem o que desenhar.
 */
export function useGradeNaTela(): boolean {
  const naComunidade = useUiStore((s) => s.destino === "comunidade");
  const channelId = useVoiceStore((s) => (s.expanded && s.localId ? s.channelId : null));
  const communityId = useVoiceStore((s) => s.communityId);
  const desenhavel = useCommunityStore(
    (s) =>
      channelId !== null &&
      selectChannel(s, channelId) !== undefined &&
      selectCommunity(s, communityId) !== undefined &&
      selectCommunity(s, s.activeCommunityId) !== undefined,
  );
  return naComunidade && desenhavel;
}

/**
 * A grade está na tela com a barra de controles. É quando a barra de usuário tira os botões dela:
 * microfone, áudio e Configurações estariam duas vezes na tela. A chamada recusada ou encerrada
 * mostra a grade sem controles, e aí eles ficam: microfone sem botão nenhum é pior que repetido.
 */
export function useControlesNaGrade(): boolean {
  const haChamada = useVoiceStore((s) => s.semChamada === null);
  return useGradeNaTela() && haChamada;
}
