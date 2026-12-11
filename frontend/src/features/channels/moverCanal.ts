import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidade } from "../../live/sincronizacao";
import { motivoDaRecusa } from "../../live/recusas";
import { useToastStore } from "../../store/toastStore";
import type { DicaDePosicao } from "./ordemDosCanais";

/**
 * Um `channel.move` (`backend-v2.md` §15.4) e a reconsulta. Estrutura é confirma-depois-
 * desenha (A25, U-02): o canal só troca de lugar na tela quando volta do log. A recusa vira
 * toast de erro com o motivo e devolve `false`; quem chamou não tem mais nada a desfazer,
 * porque nada mudou de lugar antes.
 */
export async function moverCanal(
  communityId: string,
  channelId: string,
  categoryId: string,
  dica: DicaDePosicao,
): Promise<boolean> {
  try {
    await api.channelMove({ communityId, channelId, categoryId, ...dica });
    await sincronizarComunidade(communityId);
    return true;
  } catch (e) {
    useToastStore.getState().showToast(motivoDaRecusa(codigoDoErro(e)), "error");
    return false;
  }
}
