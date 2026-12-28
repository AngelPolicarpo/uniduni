import { useLayoutEffect, useRef, type RefObject } from "react";
import { ArrowUp, X } from "lucide-react";
import { Tooltip } from "../../components/ui/Tooltip";
import { janelaNaFrente } from "./useLeitura";

export interface ChegaramNoMeioProps {
  lista: RefObject<HTMLDivElement | null>;
  /** O que a conversa tem na tela, na ordem dela. */
  mensagens: readonly { readonly id: string }[];
  /** As que ainda não se viram. */
  atrasadas: readonly string[];
  /** Estas já se viram, ou não importam. */
  tirar: (messageIds: readonly string[]) => void;
  aoIr: (messageId: string) => void;
}

/** A linha desta mensagem está à vista de quem olha para a janela. */
function estaAVista(lista: HTMLElement, messageId: string): boolean {
  if (!janelaNaFrente()) return false;
  const linha = document.getElementById(`msg-${messageId}`);
  if (linha === null || !lista.contains(linha)) return false;
  const { top, bottom } = linha.getBoundingClientRect();
  const area = lista.getBoundingClientRect();
  return top < area.bottom && bottom > area.top;
}

/**
 * §9 2.1 — quem escreveu longe dos outros tem as mensagens postas no lugar delas, antes de outras que
 * já se leram aqui. Quem está no fim da conversa não as veria: a faixa conta quantas chegaram e leva
 * até a primeira. As que estão à vista não precisam de aviso.
 */
export function ChegaramNoMeio({ lista, mensagens, atrasadas, tirar, aoIr }: ChegaramNoMeioProps) {
  const tirarAgora = useRef(tirar);
  tirarAgora.current = tirar;
  // Antes da pintura: a que entrou à vista de quem lê não chega a acender a faixa.
  useLayoutEffect(() => {
    const node = lista.current;
    if (node === null || atrasadas.length === 0) return;
    function conferir() {
      const vistas = atrasadas.filter((id) => estaAVista(node!, id));
      if (vistas.length > 0) tirarAgora.current(vistas);
    }
    conferir();
    node.addEventListener("scroll", conferir, { passive: true });
    window.addEventListener("focus", conferir);
    return () => {
      node.removeEventListener("scroll", conferir);
      window.removeEventListener("focus", conferir);
    };
  }, [lista, atrasadas, mensagens]);

  if (atrasadas.length === 0) return null;

  function ver() {
    // A que não está carregada é mais antiga que tudo o que está.
    const lugar = (id: string) => mensagens.findIndex((m) => m.id === id);
    const primeira = [...atrasadas].sort((a, b) => lugar(a) - lugar(b))[0]!;
    tirar(atrasadas);
    aoIr(primeira);
  }

  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-4">
      <div className="pointer-events-auto flex h-9 max-w-full animate-scrim-in items-center rounded-full border border-border-strong bg-surface-elevated text-body text-text-primary shadow-md">
        <button
          type="button"
          onClick={ver}
          className="flex h-full min-w-0 items-center gap-2 rounded-l-full pl-4 pr-2 transition-colors duration-(--duration-fast) ease-out hover:text-accent-readable"
        >
          <ArrowUp size={16} strokeWidth={2} aria-hidden="true" className="shrink-0" />
          <span className="truncate">
            {atrasadas.length === 1
              ? "Chegou 1 mensagem mais antiga"
              : `Chegaram ${atrasadas.length} mensagens mais antigas`}
          </span>
          <span className="text-body-emphasis text-accent-readable">Ver</span>
        </button>
        <Tooltip label="Dispensar" side="bottom">
          <button
            type="button"
            aria-label="Dispensar"
            onClick={() => tirar(atrasadas)}
            className="grid size-9 place-items-center rounded-r-full text-text-tertiary transition-colors duration-(--duration-fast) ease-out hover:text-text-primary"
          >
            <X size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}
