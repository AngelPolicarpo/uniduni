import { useEffect, useRef, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Checkbox } from "../../components/ui/Checkbox";
import { codigoDoErro } from "../../ipc/frames";
import { motivoDaRecusa } from "../../live/recusas";
import { useSessao } from "../../live/sessao";

/**
 * §3.2 L-2 — o aceite do modo inseguro, pedido pela criação e pela restauração.
 *
 * Só o Linux chega aqui: sem um chaveiro do sistema, a chave fica legível para quem alcança os
 * arquivos. O texto diz isso, e que ativar um chaveiro depois resolve sozinho (regra 3 de L-2:
 * `insecure-fallback → secure` acontece no boot, sem perguntar).
 */
export function PortaoDoCofre({
  acao,
  aceitando,
  onAceitando,
  onVoltar,
  onAceito,
}: {
  acao: "criar" | "restaurar";
  /** O aceite está sendo registrado. É da tela, que também tem uma porta de saída para fechar. */
  aceitando: boolean;
  onAceitando: (aceitando: boolean) => void;
  onVoltar: () => void;
  /** O aceite já está registrado: quem pediu refaz a ação. */
  onAceito: () => void;
}) {
  const caixa = useRef<HTMLDivElement>(null);
  const [aceite, setAceite] = useState(false);
  const [erro, setErro] = useState<string | undefined>();

  // O formulário some com o botão que tinha o foco: sem isto, o teclado recomeça do topo e o
  // leitor de tela não anuncia a decisão.
  useEffect(() => caixa.current?.focus(), []);

  async function aceitar() {
    setErro(undefined);
    onAceitando(true);
    try {
      await useSessao.getState().aceitarCofreInseguro();
    } catch (e) {
      setErro(motivoDaRecusa(codigoDoErro(e)));
      return;
    } finally {
      onAceitando(false);
    }
    onAceito();
  }

  return (
    <div
      ref={caixa}
      tabIndex={-1}
      role="group"
      aria-labelledby="portao-do-cofre"
      className="mt-6 flex flex-col gap-3 rounded-lg border border-border-default bg-surface-sidebar p-4 outline-none"
    >
      <h2 id="portao-do-cofre" className="flex items-start gap-2 text-body-emphasis text-text-primary">
        <ShieldAlert size={20} strokeWidth={2} className="shrink-0 text-conn-degraded" aria-hidden="true" />
        Este sistema não tem um cofre de chaves
      </h2>
      <p className="text-meta text-text-secondary">
        É nele que o Uniduni guarda sua identidade. Sem o cofre, quem tiver acesso aos arquivos deste
        computador consegue copiá-la e se passar por você.
      </p>
      <p className="text-meta text-text-secondary">
        No Linux, ele costuma ser o GNOME Keyring ou o KWallet. Se você ativar um depois, o Uniduni
        passa a usá-lo sozinho.
      </p>
      <Checkbox
        checked={aceite}
        onChange={setAceite}
        label={
          acao === "restaurar"
            ? "Entendo os riscos e quero restaurar a identidade assim mesmo."
            : "Entendo os riscos e quero criar a identidade assim mesmo."
        }
      />
      {erro !== undefined && (
        <p role="alert" className="text-meta text-feedback-danger">
          {erro}
        </p>
      )}
      <div className="mt-1 flex justify-end gap-2">
        <Button variant="secondary" size="sm" disabled={aceitando} onClick={onVoltar}>
          Voltar
        </Button>
        <Button variant="danger" size="sm" disabled={!aceite} loading={aceitando} onClick={() => void aceitar()}>
          Aceitar e continuar
        </Button>
      </div>
    </div>
  );
}
