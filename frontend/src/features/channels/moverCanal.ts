import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidade } from "../../live/sincronizacao";
import { motivoDaRecusa } from "../../live/recusas";
import { useToastStore } from "../../store/toastStore";
import { selectCategory, selectChannel, useCommunityStore } from "../../store/communityStore";
import type { DicaDeCategoria, DicaDePosicao } from "./ordemDosCanais";
import { cargosMudados, rascunhoDe } from "./sobrescritas";

/**
 * §10 3.4 (emenda de 2026-12-11) — o canal sincronizado que muda de categoria passa a seguir
 * as permissões da nova (`backend-v2.md` §9.6). Quando as duas listas diferem, isso muda o
 * que as pessoas podem fazer nele, e a tela avisa. Lido ANTES do move: depois dele a
 * categoria de origem já não é a do canal.
 */
export function avisoDePermissoesAoMover(channelId: string, categoryId: string): string | null {
  const state = useCommunityStore.getState();
  const canal = selectChannel(state, channelId);
  if (canal === undefined || canal.categoryId === categoryId || canal.permissionsSynced === false) return null;
  const origem = selectCategory(state, canal.categoryId);
  const destino = selectCategory(state, categoryId);
  if (destino === undefined) return null;
  const mudou = cargosMudados(rascunhoDe(origem?.overwrites ?? []), rascunhoDe(destino.overwrites ?? [])).length > 0;
  if (!mudou) return null;
  const rotulo = canal.type === "text" ? `#${canal.name}` : canal.name;
  return `${rotulo} agora segue as permissões de ${destino.name}`;
}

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
  const aviso = avisoDePermissoesAoMover(channelId, categoryId);
  const ok = await comRecusa(
    () => api.channelMove({ communityId, channelId, categoryId, ...dica }),
    communityId,
  );
  if (ok && aviso !== null) useToastStore.getState().showToast(aviso, "info");
  return ok;
}

/** `category.move` (§15.4, emenda de 2026-12-11) — o mesmo contrato, para categoria. */
export async function moverCategoria(
  communityId: string,
  categoryId: string,
  dica: DicaDeCategoria,
): Promise<boolean> {
  return await comRecusa(() => api.categoryMove({ communityId, categoryId, ...dica }), communityId);
}
