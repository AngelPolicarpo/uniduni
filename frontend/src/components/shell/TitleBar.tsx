import { useEffect, useState } from "react";
import type { ComponentType, MouseEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowDownToLine, Copy, Minus, Square, X } from "lucide-react";
import { UniduniMark } from "../brand/UniduniMark";
import { useModalDoTopo, useSobreOModal } from "../ui/camadaModal";
import { Tooltip } from "../ui/Tooltip";
import { cn } from "../../lib/cn";
import { useSettingsStore } from "../../store/settingsStore";

/**
 * O topo da janela, que é `frameless`: uma faixa fina na cor do rail e sem linha embaixo, para os
 * dois lerem como uma moldura só, com o resto da tela encaixado dentro. A marca fica no canto,
 * alinhada aos ícones do rail; o escudo do cofre mora no pé dele (`IndicadorDoCofre`).
 *
 * - Arrasta a janela (`.app-drag-region`), e o duplo clique maximiza ou restaura.
 * - No Windows a moldura nativa cuida dos três controles e do encaixe. Em todas as
 *   plataformas a bandeja tem ação própria. Redirecionar o X para ela é opcional.
 *
 * Com um modal aberto, a barra aparece também por cima dele. `showModal()` cobre a janela
 * inteira e deixa o resto inerte: os botões ficavam borrados sob o véu, e clicar em Minimizar
 * fechava o modal.
 */
export function TitleBar() {
  const [isMaximized, setIsMaximized] = useState(false);
  const fecharNaBandeja = useSettingsStore(s => s.fecharNaBandeja);

  useEffect(() => {
    window.electron?.windowSetCloseToTray?.(fecharNaBandeja);
  }, [fecharNaBandeja]);

  useEffect(() => {
    if (!window.electron?.windowIsMaximized || window.electron.nativeWindowControls) return;

    void window.electron.windowIsMaximized().then((max) => {
      setIsMaximized(Boolean(max));
    });

    const handleMaximizedChange = (isMax: unknown) => {
      setIsMaximized(Boolean(isMax));
    };

    window.electron.on("window-maximized-change", handleMaximizedChange);

    return () => {
      window.electron?.off("window-maximized-change", handleMaximizedChange);
    };
  }, []);

  const modal = useModalDoTopo();

  return (
    <>
      <Barra isMaximized={isMaximized} />
      {modal !== null && createPortal(<BarraSobreOModal modal={modal} isMaximized={isMaximized} />, modal)}
    </>
  );
}

/**
 * A barra dentro do diálogo do topo, que é o único pedaço da página que ainda recebe clique.
 * É um `popover` para ir à camada de topo (`useSobreOModal`).
 *
 * Só para o mouse. O teclado e o leitor de tela ficam no diálogo, onde "Fechar" já é outra
 * coisa, e agem na janela pelos atalhos do sistema.
 */
function BarraSobreOModal({ modal, isMaximized }: { modal: HTMLElement; isMaximized: boolean }) {
  const ref = useSobreOModal(modal);

  return (
    <div
      ref={ref}
      popover="manual"
      aria-hidden="true"
      // O campo em que se escrevia no diálogo não perde o cursor para um botão da janela.
      onMouseDown={(event) => event.preventDefault()}
      className="fixed inset-x-0 top-0 bottom-auto m-0 w-full max-w-none overflow-visible border-0 bg-transparent p-0"
    >
      <Barra isMaximized={isMaximized} soMouse />
    </div>
  );
}

function Barra({ isMaximized, soMouse = false }: { isMaximized: boolean; soMouse?: boolean }) {
  const nativa = window.electron?.nativeWindowControls;
  const handleDoubleClick = (event: MouseEvent) => {
    // Evita ação se o duplo clique foi em um botão interativo
    if ((event.target as HTMLElement).closest(".app-no-drag")) return;
    void window.electron?.windowMaximize?.();
  };

  const botao = { tabIndex: soMouse ? -1 : undefined };

  return (
    <header
      role={soMouse ? undefined : "banner"}
      aria-label="Barra de título"
      onDoubleClick={nativa ? undefined : handleDoubleClick}
      style={nativa ? { width: "env(titlebar-area-width, calc(100% - 144px))" } : undefined}
      className={cn(
        "app-drag-region flex h-7 w-full shrink-0 select-none items-center",
        // Por cima do modal só os botões: a faixa de baixo escurece com o véu, como o resto.
        !soMouse && "bg-surface-app",
      )}
    >
      {!soMouse && (
        <div className="flex items-center gap-1.5 pl-3">
          <UniduniMark size={16} />
          <span className="text-meta font-semibold text-text-tertiary">Uniduni</span>
        </div>
      )}

      <div className="app-no-drag ml-auto flex h-full items-center">
        {window.electron?.windowToTray && (
          <BotaoDaJanela {...botao} rotulo="Enviar para a bandeja" icone={ArrowDownToLine} tamanho={15}
            aoClicar={() => window.electron?.windowToTray?.()} />
        )}
        {!nativa && (
          <>
            <BotaoDaJanela {...botao} rotulo="Minimizar" icone={Minus} aoClicar={() => void window.electron?.windowMinimize?.()} />
            <BotaoDaJanela
              {...botao}
              rotulo={isMaximized ? "Restaurar" : "Maximizar"}
              icone={isMaximized ? Copy : Square}
              tamanho={12}
              aoClicar={() => void window.electron?.windowMaximize?.()}
            />
            <BotaoDaJanela {...botao} rotulo="Fechar" icone={X} perigo aoClicar={() => void window.electron?.windowClose?.()} />
          </>
        )}
      </div>
    </header>
  );
}

function BotaoDaJanela({
  rotulo,
  icone: Icone,
  tamanho = 14,
  perigo = false,
  tabIndex,
  aoClicar,
}: {
  rotulo: string;
  icone: ComponentType<{ size: number; strokeWidth: number; "aria-hidden": "true" }>;
  tamanho?: number;
  perigo?: boolean;
  tabIndex?: number;
  aoClicar: () => void;
}) {
  return (
    <Tooltip label={rotulo} side="bottom" className="h-full">
      <button
        type="button"
        onClick={aoClicar}
        aria-label={rotulo}
        tabIndex={tabIndex}
        className={cn(
          "app-no-drag grid h-full w-10 place-items-center text-text-secondary",
          "transition-colors duration-(--duration-fast) ease-out",
          perigo
            ? "hover:bg-danger-action hover:text-white active:bg-danger-action/80"
            : "hover:bg-surface-elevated hover:text-text-primary active:bg-surface-elevated/70",
        )}
      >
        <Icone size={tamanho} strokeWidth={2} aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
