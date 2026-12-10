import { useState } from "react";
import { GitFork } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { api } from "../../ipc/api";
import { motivoDaRecusa } from "../../live/recusas";
import { sincronizarComunidades } from "../../live/sincronizacao";
import { useToastStore } from "../../store/toastStore";
import type { Community } from "../../domain/types";
import { textosDaCopiaDivergente } from "./textosDaCopiaDivergente";

/**
 * §18.9 (emenda de 2026-12-02, B70) — o log desta comunidade bifurcou: a mesma identidade a
 * hospedou de dois computadores, e os dois escreveram. Não há merge, e a resolução é escolher
 * qual computador fica com ela.
 *
 * - Quem hospeda decide: neste computador, "Continuar hospedando aqui"; no outro, "Excluir
 *   esta cópia".
 * - O membro não escolhe ramo — quem escreve no log é o host. "Verificar de novo" volta a
 *   trocar o log com os pares: se a cópia for do ramo que ficou, o aviso some; se for do que
 *   ficou para trás, o primeiro par do outro ramo o traz de volta, e o caminho é excluir e
 *   pedir um convite novo.
 *
 * O que já está aqui continua legível nos dois casos: a cópia só sai quando a pessoa a exclui.
 */
export function CopiaDivergente({ community }: { community: Community }) {
  const [confirmando, setConfirmando] = useState<"manter" | "excluir" | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const showToast = useToastStore((s) => s.showToast);
  const textos = textosDaCopiaDivergente(community.name, community.isHostedByMe);

  async function manter(): Promise<void> {
    setOcupado(true);
    try {
      await api.communityKeepCopy(community.id);
      showToast(textos.aposManter, "success");
    } catch (e) {
      showToast(motivoDaRecusa((e as { code?: string }).code ?? "E_INTERNAL"), "error");
    } finally {
      setOcupado(false);
      setConfirmando(null);
    }
  }

  async function excluir(): Promise<void> {
    setOcupado(true);
    try {
      // `community.forget` é main-confirmed (§15.3): o diálogo nativo é a segunda barreira.
      await api.communityForget(community.id);
      // Não há evento de forget no fio: o rail é espelho, e sem reler a comunidade excluída
      // ficava na lista até o próximo boot (mesma razão de `ModoHistorico`).
      await sincronizarComunidades();
      showToast(`Cópia local de ${community.name} excluída.`, "success");
    } catch (e) {
      const code = (e as { code?: string }).code ?? "E_INTERNAL";
      if (code !== "E_CANCELLED") showToast(motivoDaRecusa(code), "error");
    } finally {
      setOcupado(false);
      setConfirmando(null);
    }
  }

  return (
    <>
      <div className="flex flex-col gap-3 border-b border-border-default bg-conn-failed/10 px-4 py-3">
        <div className="flex items-start gap-3">
          <GitFork
            size={18}
            strokeWidth={2}
            className="mt-0.5 shrink-0 text-conn-failed"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p className="text-body-emphasis text-text-primary">{textos.titulo}</p>
            <p className="mt-0.5 text-meta text-text-secondary">{textos.corpo}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={ocupado && confirmando === null}
            // O membro só volta a verificar — não há o que confirmar. Quem hospeda está
            // decidindo o destino de quem ficou com a outra cópia, e confirma antes.
            onClick={() => (community.isHostedByMe ? setConfirmando("manter") : void manter())}
          >
            {textos.botaoManter}
          </Button>
          <Button variant="danger" size="sm" onClick={() => setConfirmando("excluir")}>
            Excluir esta cópia
          </Button>
        </div>
      </div>

      {confirmando === "manter" && (
        <Modal open onClose={() => setConfirmando(null)} title={textos.confirmarManter.titulo}>
          <div className="flex flex-col gap-4">
            <p className="text-body text-text-secondary">{textos.confirmarManter.corpo}</p>
            <div className="mt-2 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirmando(null)}>
                Cancelar
              </Button>
              <Button loading={ocupado} onClick={() => void manter()}>
                {textos.botaoManter}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {confirmando === "excluir" && (
        <Modal open onClose={() => setConfirmando(null)} title={`Excluir esta cópia de ${community.name}?`}>
          <div className="flex flex-col gap-4">
            <p className="text-body text-text-secondary">{textos.confirmarExcluir}</p>
            <div className="mt-2 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirmando(null)}>
                Cancelar
              </Button>
              <Button variant="danger" loading={ocupado} onClick={() => void excluir()}>
                Excluir
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
