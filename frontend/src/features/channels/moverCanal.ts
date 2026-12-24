import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarComunidade } from "../../live/sincronizacao";
import { motivoDaRecusa } from "../../live/recusas";
import { useToastStore } from "../../store/toastStore";
import { selectCategories, selectCategory, selectChannel, useCommunityStore } from "../../store/communityStore";
import type { DicaDeCategoria, DicaDePosicao } from "./ordemDosCanais";
import { cargosMudados, rascunhoDe } from "./sobrescritas";

/**
 * §10 3.4 (emenda de 2026-12-11) — o canal sincronizado que muda de categoria passa a seguir
 * as permissões da nova (`backend-v2.md` §9.6). Quando as duas listas diferem, isso muda o
 * que as pessoas podem fazer nele. `null` quando nada muda. A categoria que ainda não existe
 * nasce sem ajuste nenhum, e é assim que `destino` ausente entra na conta.
 */
function canalQueTrocaDePermissoes(channelId: string, categoryId: string): string | null {
  const state = useCommunityStore.getState();
  const canal = selectChannel(state, channelId);
  if (canal === undefined || canal.categoryId === categoryId || canal.permissionsSynced === false) return null;
  const origem = selectCategory(state, canal.categoryId);
  const destino = selectCategory(state, categoryId);
  if (cargosMudados(rascunhoDe(origem?.overwrites ?? []), rascunhoDe(destino?.overwrites ?? [])).length === 0) return null;
  return canal.type === "text" ? `#${canal.name}` : canal.name;
}

/** O aviso de depois do move. Lido ANTES dele: depois, a categoria de origem já não é a do canal. */
export function avisoDePermissoesAoMover(channelId: string, categoryId: string, nomeDoDestino?: string): string | null {
  const rotulo = canalQueTrocaDePermissoes(channelId, categoryId);
  const destino = nomeDoDestino ?? selectCategory(useCommunityStore.getState(), categoryId)?.name;
  return rotulo === null || destino === undefined ? null : `${rotulo} agora segue as permissões de ${destino}`;
}

/** A mesma consequência, dita antes de salvar. */
export function previaDePermissoesAoMover(channelId: string, categoryId: string): string | null {
  const rotulo = canalQueTrocaDePermissoes(channelId, categoryId);
  if (rotulo === null) return null;
  const destino = selectCategory(useCommunityStore.getState(), categoryId)?.name;
  return destino === undefined
    ? `${rotulo} deixa de seguir as permissões da categoria atual.`
    : `${rotulo} passa a seguir as permissões de ${destino}.`;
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

/**
 * §15 — categoria vazia sai direto, sem perguntar: nada se perde com ela. Vai pela forma de mover
 * (R-25 obriga a escolher uma), para o canal que outra pessoa criar ali no mesmo instante mudar
 * de categoria em vez de sumir.
 */
export async function excluirCategoriaVazia(communityId: string, categoryId: string): Promise<boolean> {
  const categorias = selectCategories(useCommunityStore.getState(), communityId);
  const outra = categorias.find((c) => c.id !== categoryId);
  const nome = categorias.find((c) => c.id === categoryId)?.name ?? "";
  const ok = await comRecusa(
    () =>
      api.categoryDelete(
        outra !== undefined
          ? { communityId, categoryId, moveChannelsTo: outra.id }
          : { communityId, categoryId, deleteChannels: true },
      ),
    communityId,
  );
  if (ok) useToastStore.getState().showToast(`A categoria ${nome} foi excluída`, "success");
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
