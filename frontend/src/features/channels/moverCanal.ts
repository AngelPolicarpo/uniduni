import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidade } from "../../live/sincronizacao";
import { motivoDaRecusa } from "../../live/recusas";
import { useToastStore } from "../../store/toastStore";
import type { DicaDeCategoria, DicaDePosicao } from "./ordemDosCanais";

/** A recusa vira toast de erro com o motivo; quem chamou recebe `false`. */
async function comRecusa(acao: () => Promise<unknown>, communityId: string): Promise<boolean> {
  try {
    await acao();
    await sincronizarComunidade(communityId);
    return true;
  } catch (e) {
    useToastStore.getState().showToast(motivoDaRecusa(codigoDoErro(e)), "error");
    return false;
  }
}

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
  return await comRecusa(
    () => api.channelMove({ communityId, channelId, categoryId, ...dica }),
    communityId,
  );
}

/** `category.move` (§15.4, emenda de 2026-12-11) — o mesmo contrato, para categoria. */
export async function moverCategoria(
  communityId: string,
  categoryId: string,
  dica: DicaDeCategoria,
): Promise<boolean> {
  return await comRecusa(() => api.categoryMove({ communityId, categoryId, ...dica }), communityId);
}
