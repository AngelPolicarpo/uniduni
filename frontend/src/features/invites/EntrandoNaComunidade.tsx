import { useState } from "react";
import { Button } from "../../components/ui/Button";
import { Spinner } from "../../components/ui/Spinner";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import { sincronizarComunidades } from "../../live/sincronizacao";
import { useToastStore } from "../../store/toastStore";
import type { Community } from "../../domain/types";

/**
 * O pedido de entrada está guardado, ou a conta voltou de um backup: falta alguém de lá responder.
 * Pode levar um instante ou dias, e não depende desta tela.
 */
export function EntrandoNaComunidade({ community }: { community: Community }) {
  const [desistindo, setDesistindo] = useState(false);
  const showToast = useToastStore((s) => s.showToast);

  async function desistir(): Promise<void> {
    setDesistindo(true);
    try {
      await api.communityLeave(community.id);
      await sincronizarComunidades();
    } catch (e) {
      showToast(motivoDaRecusa(codigoDoErro(e)), "error");
      setDesistindo(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-y-auto">
      <div role="status" className="m-auto flex w-full max-w-xl flex-col items-center px-6 py-8 text-center">
        <Spinner className="size-8 text-accent-readable" label="" />
        <h2 className="mt-5 text-heading-1 text-balance text-text-primary">Entrando em {community.name}…</h2>
        <p className="mt-2 max-w-[440px] text-body text-pretty text-text-secondary">
          Você entra assim que alguém de lá estiver com o Uniduni aberto. Seu pedido fica guardado: pode
          fechar o app, que ele continua quando você voltar.
        </p>
        <p className="mt-2 max-w-[440px] text-meta text-pretty text-text-tertiary">
          Se demorar, peça para quem convidou você abrir o Uniduni.
        </p>
        <Button className="mt-5" variant="secondary" loading={desistindo} onClick={() => void desistir()}>
          Desistir
        </Button>
      </div>
    </div>
  );
}
