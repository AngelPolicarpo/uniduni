import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import { sincronizarModeracao } from "../../live/sincronizacao";
import { useToastStore } from "../../store/toastStore";

/** Não pede confirmação (§15), e o resultado sai num aviso: o menu já fechou quando a resposta chega. */
export async function removerTimeout(communityId: string, identityId: string, nome: string): Promise<void> {
  const { showToast } = useToastStore.getState();
  try {
    await api.modRemoveTimeout({ communityId, targetKey: identityId });
    showToast(`Timeout de ${nome} removido`, "success");
    await sincronizarModeracao(communityId);
  } catch (e) {
    showToast(motivoDaRecusa(codigoDoErro(e)), "error");
  }
}
