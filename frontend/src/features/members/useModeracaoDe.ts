import {
  selectCanModerate,
  selectCommunity,
  selectEscritaSuspensa,
  useCommunityStore,
  useFindMember,
  useHasPermission,
} from "../../store/communityStore";
import { useHostStatus } from "../../store/connectionStore";
import { dicaSemHost } from "../../live/recusas";

/**
 * Se ainda se escreve nesta comunidade. Encerrada, deixada para trás ou escrita por uma versão
 * mais nova, o núcleo recusa tudo, e a ação some. Com o host fora do ar é só questão de momento:
 * a ação fica, desligada, com o `motivo` (U-02).
 */
export function useEscritaNaComunidade(communityId: string): { acabou: boolean; motivo: string | null } {
  const acabou = useCommunityStore((state) => {
    const suspensa = selectEscritaSuspensa(state, communityId);
    return suspensa === "historico" || suspensa === "desatualizado";
  });
  const hostStatus = useHostStatus(useCommunityStore((state) => selectCommunity(state, communityId)));
  return { acabou, motivo: hostStatus === "online" ? null : dicaSemHost(hostStatus) };
}

/**
 * O que posso fazer com esta pessoa, para o cartão e o menu oferecerem o mesmo (§8, 1.4 · §15).
 *
 * `banivelDeFora`: quem já saiu ainda pode ser banido (`backend-v2.md` R-28), e quem responde se
 * eu alcanço essa pessoa é o núcleo.
 */
export function useModeracaoDe(communityId: string, identityId: string, banivelDeFora = false) {
  const eMembro = useFindMember()(communityId, identityId) !== undefined;
  const { acabou } = useEscritaNaComunidade(communityId);
  // Só dá para moderar quem está abaixo de mim, e nunca o Fundador nem quem hospeda (§10).
  const alcanco = useCommunityStore((state) => selectCanModerate(state, communityId, identityId));
  const cargos = useHasPermission(communityId, "manage_roles");
  const timeout = useHasPermission(communityId, "timeout_members");
  const expulsar = useHasPermission(communityId, "kick_members");
  const banir = useHasPermission(communityId, "ban_members");
  const posso = eMembro && !acabou && alcanco;
  return {
    cargos: posso && cargos,
    timeout: posso && timeout,
    expulsar: posso && expulsar,
    banir: (posso && banir) || (banivelDeFora && !acabou),
  };
}
