import { useState } from "react";
import { MoreHorizontal, Reply, SmilePlus, type LucideIcon } from "lucide-react";
import { Menu } from "../../components/ui/Menu";
import type { MenuItem, PontoDeMenu } from "../../components/ui/Menu";
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { EmojiPicker } from "../channel/EmojiPicker";

const ICONE = 16;

export interface BarraDeAcoesProps {
  /** Ausente: aqui não se reage. */
  aoReagir?: ((emoji: string) => void) | undefined;
  /** Ausente: aqui não se responde. */
  aoResponder?: (() => void) | undefined;
  /** Por que não dá para reagir nem responder agora: os dois ficam, desligados, com o motivo. */
  parado?: string | undefined;
  /** O resto do menu; reagir e responder entram sozinhos, na frente. */
  itens: readonly MenuItem[];
  menuAberto: boolean;
  /** Botão direito ou toque longo: o menu abre no ponto do gesto; sem ponto, sob o "⋯". */
  ponto: PontoDeMenu | null;
  aoMudarMenu: (aberto: boolean) => void;
}

/**
 * Barra de ações da mensagem (§6, §9 2.1) e seu menu "⋯" (§15).
 *
 * Aparece no hover e no foco sem deslocar o texto (§17, §19.4) e continua visível enquanto o
 * menu ou o seletor de emoji estiverem abertos — senão o próprio movimento do mouse até o menu
 * o fecharia. Ação que a permissão não autoriza não chega aqui: nunca aparece desabilitada (§15).
 */
export function BarraDeAcoes({
  aoReagir,
  aoResponder,
  parado,
  itens,
  menuAberto,
  ponto,
  aoMudarMenu,
}: BarraDeAcoesProps) {
  const [escolhendoEmoji, setEscolhendoEmoji] = useState(false);

  const menu: MenuItem[] = [...itens];
  if (aoResponder) {
    menu.unshift({
      id: "reply",
      label: "Responder",
      icon: <Reply size={ICONE} strokeWidth={2} />,
      parado,
      onSelect: aoResponder,
    });
  }
  if (aoReagir) {
    menu.unshift({
      id: "react",
      label: "Adicionar reação",
      icon: <SmilePlus size={ICONE} strokeWidth={2} />,
      parado,
      onSelect: () => setEscolhendoEmoji(true),
    });
  }
  if (menu.length === 0) return null;

  return (
    <div
      className={cn(
        "message-actions absolute -top-3 right-4 z-20 flex items-center gap-0.5",
        "rounded-md border border-border-default bg-surface-elevated p-0.5",
        "transition-opacity duration-(--duration-fast) ease-out",
        // Foco do teclado, e não qualquer foco: o clique também foca a mensagem, e a barra ficava
        // presa nela enquanto o ponteiro abria a de outra.
        menuAberto || escolhendoEmoji
          ? "opacity-100"
          : cn(
              "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100",
              "group-focus-visible:pointer-events-auto group-focus-visible:opacity-100",
              "group-has-focus-visible:pointer-events-auto group-has-focus-visible:opacity-100",
            ),
      )}
    >
      {aoReagir && (
        <BotaoDaBarra
          icone={SmilePlus}
          rotulo="Reagir"
          parado={parado}
          aria-haspopup="dialog"
          aria-expanded={escolhendoEmoji}
          onClick={() => setEscolhendoEmoji((aberto) => !aberto)}
        />
      )}
      {aoResponder && (
        <BotaoDaBarra icone={Reply} rotulo="Responder" parado={parado} onClick={aoResponder} />
      )}
      <div className="relative flex">
        <BotaoDaBarra
          icone={MoreHorizontal}
          rotulo="Mais opções"
          aria-haspopup="menu"
          aria-expanded={menuAberto}
          onClick={() => aoMudarMenu(!menuAberto)}
        />
        <Menu
          open={menuAberto}
          onClose={() => aoMudarMenu(false)}
          items={menu}
          side="bottom-end"
          ponto={ponto}
          label="Ações da mensagem"
        />
      </div>
      {escolhendoEmoji && aoReagir && (
        <EmojiPicker onPick={aoReagir} onClose={() => setEscolhendoEmoji(false)} />
      )}
    </div>
  );
}

function BotaoDaBarra({
  icone: Icone,
  rotulo,
  parado,
  onClick,
  ...props
}: { icone: LucideIcon; rotulo: string; parado?: string | undefined } & React.ComponentProps<"button">) {
  return (
    <Tooltip label={parado ?? rotulo} side="top">
      {/* `aria-disabled`, e não `disabled`: o motivo está no balão, que precisa do ponteiro e do foco. */}
      <button
        type="button"
        aria-label={parado === undefined ? rotulo : `${rotulo}. ${parado}`}
        aria-disabled={parado !== undefined || undefined}
        onClick={parado === undefined ? onClick : undefined}
        className={cn(
          "grid size-7 place-items-center rounded-sm",
          parado === undefined
            ? "text-text-secondary hover:bg-surface-primary hover:text-text-primary"
            : "cursor-not-allowed text-text-disabled",
        )}
        {...props}
      >
        <Icone size={ICONE} strokeWidth={2} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
