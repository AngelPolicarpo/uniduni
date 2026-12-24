import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowDown } from "lucide-react";
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { PERTO_DO_FIM, distanciaDoFim } from "./useRolagemDaConversa";

type Mensagens = readonly { readonly id: string }[];

/** A página antiga que chega em cima e a última que alguém apaga também trocam a última: não são novas. */
function veioDepois(id: string | undefined, mensagens: Mensagens, vistas: Mensagens): boolean {
  if (id === undefined || mensagens === vistas) return false;
  const jaVistas = new Set(vistas.map((m) => m.id));
  if (jaVistas.has(id)) return false;
  return mensagens.slice(0, mensagens.findIndex((m) => m.id === id)).some((m) => jaVistas.has(m.id));
}

const IR_PARA_O_FIM = "Ir para o fim da conversa";

export interface VoltarAoFimProps {
  lista: RefObject<HTMLDivElement | null>;
  /** O que a conversa tem carregado, na ordem da tela. */
  mensagens: Mensagens;
  /** A última de outra pessoa: se ela veio depois do que já se tinha visto no fim, há novidade. */
  ultimaDeOutros: string | undefined;
  /** A lista está sendo refeita: o fim dela, por um instante, não é o da conversa. */
  suspensa?: boolean;
  irAoFim: () => void;
}

/**
 * §9 2.1, "scroll fora do fim": o botão flutuante "Novas mensagens". Sem mensagem nova ele é só a
 * seta, e só depois de uma tela inteira acima do fim. Mora fora da lista e guarda o próprio estado
 * para a rolagem não redesenhar as mensagens.
 */
export function VoltarAoFim({ lista, mensagens, ultimaDeOutros, suspensa = false, irAoFim }: VoltarAoFimProps) {
  const [onde, setOnde] = useState<"fim" | "perto" | "longe">("fim");
  const [vistas, setVistas] = useState(mensagens);

  const agora = useRef(mensagens);
  agora.current = mensagens;
  useEffect(() => {
    const node = lista.current;
    if (node === null || suspensa) return;
    function medir() {
      const distancia = distanciaDoFim(node!);
      setOnde(distancia <= PERTO_DO_FIM ? "fim" : distancia <= node!.clientHeight ? "perto" : "longe");
      if (distancia <= PERTO_DO_FIM) setVistas(agora.current);
    }
    medir();
    node.addEventListener("scroll", medir, { passive: true });
    return () => node.removeEventListener("scroll", medir);
  }, [lista, mensagens, suspensa]);

  const novas = useMemo(() => veioDepois(ultimaDeOutros, mensagens, vistas), [ultimaDeOutros, mensagens, vistas]);
  if (onde === "fim" || (onde === "perto" && !novas)) return null;

  function voltar(event: React.MouseEvent<HTMLButtonElement>) {
    const botao = event.currentTarget;
    irAoFim();
    // O botão some ao chegar: o foco segue para o campo de escrever, o primeiro depois da lista.
    Array.from(document.querySelectorAll("textarea"))
      .find((campo) => botao.compareDocumentPosition(campo) & Node.DOCUMENT_POSITION_FOLLOWING)
      ?.focus({ preventScroll: true });
  }

  const botao = (
    <button
      type="button"
      onClick={voltar}
      aria-label={novas ? undefined : IR_PARA_O_FIM}
      className={cn(
        "pointer-events-auto flex h-9 animate-scrim-in items-center justify-center gap-2 rounded-full border shadow-md",
        "transition-colors duration-(--duration-fast) ease-out",
        novas
          ? "border-transparent bg-accent-action px-4 text-body-emphasis text-text-on-accent hover:bg-accent-action-hover active:bg-accent-action-pressed"
          : "w-9 border-border-strong bg-surface-elevated text-text-secondary hover:text-text-primary",
      )}
    >
      <ArrowDown size={16} strokeWidth={2} aria-hidden="true" />
      {novas && "Novas mensagens"}
    </button>
  );
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center">
      {novas ? (
        botao
      ) : (
        <Tooltip label={IR_PARA_O_FIM} side="top">
          {botao}
        </Tooltip>
      )}
    </div>
  );
}
