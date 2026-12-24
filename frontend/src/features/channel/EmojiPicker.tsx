import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";

import { FilterField } from "../../components/ui/FilterField";
import { normalize } from "../../lib/normalize";

const COLUNAS = 6;
const EMOJIS = [
  ["👍", "Positivo"], ["❤️", "Coração"], ["😂", "Rindo muito"],
  ["🎉", "Festa"], ["🚀", "Foguete"], ["👀", "Olhos"],
  ["🔥", "Fogo"], ["✅", "Confirmado"], ["🙏", "Agradecimento"],
  ["💡", "Ideia"], ["😅", "Riso nervoso"], ["😮", "Surpresa"],
  ["😢", "Tristeza"], ["🤔", "Pensando"], ["👏", "Palmas"],
  ["💯", "Cem pontos"], ["🐛", "Bug"], ["🛠️", "Ferramentas"],
  ["📌", "Alfinete"], ["⚡", "Raio"], ["🥳", "Comemoração"],
  ["🤝", "Aperto de mãos"], ["☕", "Café"], ["🌙", "Lua"],
] as const;

/** A caixa que recorta o seletor: o ancestral que rola, ou a janela. */
function limitesVisiveis(no: HTMLElement): { top: number; bottom: number } {
  for (let el = no.parentElement; el !== null; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if (overflowY === "auto" || overflowY === "scroll" || overflowY === "hidden") {
      const r = el.getBoundingClientRect();
      return { top: Math.max(r.top, 0), bottom: Math.min(r.bottom, window.innerHeight) };
    }
  }
  return { top: 0, bottom: window.innerHeight };
}

export interface EmojiPickerProps {
  onPick: (emoji: string) => void;
  onClose: () => void;
  /**
   * O lado preferido: para cima quando o gatilho está na base da tela (composer). Sem espaço
   * desse lado dentro do que rola, ele vira — a última mensagem do canal abria o seletor por
   * baixo da lista, cortado.
   */
  side?: "top" | "bottom";
  align?: "start" | "end";
}

export function EmojiPicker({
  onPick,
  onClose,
  side = "bottom",
  align = "end",
}: EmojiPickerProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [filtro, setFiltro] = useState("");
  const termo = normalize(filtro.trim());
  const emojis = EMOJIS.filter(([emoji, nome]) => normalize(emoji + nome).includes(termo));
  const [lado, setLado] = useState(side);

  // `show()` e não `showModal()`: o seletor é contextual, ancorado no gatilho,
  // e não tranca a tela atrás dele. O `<dialog>` dá a semântica ao leitor de
  // tela; a devolução do foco ao gatilho no desmonte é nossa.
  useLayoutEffect(() => {
    const gatilho = document.activeElement;
    ref.current?.show();
    ref.current?.querySelector("input")?.focus({ preventScroll: true });
    return () => {
      if (gatilho instanceof HTMLElement && gatilho.isConnected) gatilho.focus();
    };
  }, []);

  // Mede depois de aberto, antes de pintar: o lado que cabe.
  useLayoutEffect(() => {
    const dialogo = ref.current;
    // Quem posiciona o seletor, que nem sempre é o pai: na thread é a caixa inteira.
    const ancora = dialogo?.offsetParent ?? dialogo?.parentElement;
    if (!dialogo || !ancora) return;
    const altura = dialogo.getBoundingClientRect().height + 8;
    const a = ancora.getBoundingClientRect();
    const { top, bottom } = limitesVisiveis(dialogo);
    const abaixo = bottom - a.bottom;
    const acima = a.top - top;
    dialogo.style.maxHeight = `${Math.max(80, Math.max(acima, abaixo) - 12)}px`;
    if (side === "bottom" && abaixo < altura && acima > abaixo) setLado("top");
    else if (side === "top" && acima < altura && abaixo > acima) setLado("bottom");
    else setLado(side);
  }, [side]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    function handlePointerDown(event: PointerEvent) {
      const alvo = event.target as Node;
      if (ref.current?.contains(alvo)) return;
      // O botão que abriu o seletor alterna no clique: fechar aqui faria esse clique reabri-lo.
      const gatilho = ref.current?.parentElement?.querySelector('[aria-expanded="true"]');
      if (!gatilho?.contains(alvo)) onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      aria-label="Escolher emoji"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        const botoes = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-emoji]"));
        const alvo = event.target;
        if (alvo instanceof HTMLInputElement) {
          if (event.key !== "ArrowDown" && event.key !== "Enter") return;
          event.preventDefault();
          if (event.key === "Enter") botoes[0]?.click();
          else botoes[0]?.focus();
          return;
        }
        if (!(alvo instanceof HTMLButtonElement) || !alvo.hasAttribute("data-emoji")) return;
        const passo: Record<string, number> = {
          ArrowDown: COLUNAS, ArrowUp: -COLUNAS, ArrowRight: 1, ArrowLeft: -1,
        };
        const delta = passo[event.key];
        if (delta === undefined) return;
        event.preventDefault();
        const proximo = botoes.indexOf(alvo) + delta;
        if (proximo < 0) event.currentTarget.querySelector("input")?.focus();
        else botoes[Math.min(proximo, botoes.length - 1)]?.focus();
      }}
      className={cn(
        "absolute z-40 w-60 overflow-y-auto rounded-xl border border-border-default",
        "bg-surface-elevated text-text-primary p-2 shadow-elevated animate-modal-in",
        // Zera o estilo de agente de usuário do `<dialog>`, como em `Modal`.
        // `inset-x-auto` porque o `<dialog>` nativo vem com `left: 0; right: 0`,
        // e isso vence o `right-0` do alinhamento à direita.
        "m-0 inset-x-auto max-h-none max-w-none",
        lado === "top" ? "bottom-[calc(100%+8px)]" : "top-[calc(100%+8px)]",
        align === "end" ? "right-0" : "left-0",
      )}
    >
      <FilterField label="Buscar emoji" value={filtro} onChange={setFiltro} />
      {emojis.length === 0 && (
        <p role="status" className="py-4 text-center text-meta text-text-secondary">Nenhum emoji encontrado.</p>
      )}
      <div className="mt-2 grid gap-1" style={{ gridTemplateColumns: `repeat(${COLUNAS}, minmax(0, 1fr))` }}>
        {emojis.map(([emoji, nome]) => (
          <button
            key={emoji}
            data-emoji={emoji}
            title={nome}
            aria-label={nome}
            type="button"
            onClick={() => {
              onPick(emoji);
              onClose();
            }}
            className={cn(
              "grid h-8 place-items-center rounded-md text-[20px]",
              "transition-colors duration-(--duration-fast) ease-out",
              "hover:bg-accent-muted-bg focus-visible:bg-accent-muted-bg",
            )}
          >
            <span aria-hidden="true">{emoji}</span>
          </button>
        ))}
      </div>
    </dialog>
  );
}
