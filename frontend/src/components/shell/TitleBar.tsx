import { useEffect, useState } from "react";
import type { ComponentType, MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Copy, Minus, Square, X } from "lucide-react";
import { UniduniMark } from "../brand/UniduniMark";
import { useModalDoTopo, useSobreOModal } from "../ui/camadaModal";
import { Spinner } from "../ui/Spinner";
import { Tooltip } from "../ui/Tooltip";
import { useImpactoDoNucleo } from "../../features/host/hostExit";
import { cn } from "../../lib/cn";

/**
 * O topo da janela, que é `frameless`: uma faixa fina na cor do rail e sem linha embaixo, para os
 * dois lerem como uma moldura só, com o resto da tela encaixado dentro. A marca fica no canto,
 * alinhada aos ícones do rail; o escudo do cofre mora no pé dele (`IndicadorDoCofre`).
 *
 * - Arrasta a janela (`.app-drag-region`), e o duplo clique maximiza ou restaura.
 * - Minimizar, maximizar e fechar, que passa pelo ciclo gracioso do main (`close` -> `exit-impact`).
 *
 * Com um modal aberto, a barra aparece também por cima dele. `showModal()` cobre a janela
 * inteira e deixa o resto inerte: os botões ficavam borrados sob o véu, e clicar em Minimizar
 * fechava o modal.
 */
export function TitleBar() {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!window.electron?.windowIsMaximized) return;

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
  const handleDoubleClick = (event: MouseEvent) => {
    // Evita ação se o duplo clique foi em um botão interativo
    if ((event.target as HTMLElement).closest(".app-no-drag")) return;
    void window.electron?.windowMaximize?.();
  };

  const botao = { tabIndex: soMouse ? -1 : undefined };
  const conferindo = useImpactoDoNucleo((s) => s.conferindoSaida);

  return (
    <header
      role={soMouse ? undefined : "banner"}
      aria-label="Barra de título"
      onDoubleClick={handleDoubleClick}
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
        <BotaoDaJanela {...botao} rotulo="Minimizar" icone={Minus} aoClicar={() => void window.electron?.windowMinimize?.()} />
        <BotaoDaJanela
          {...botao}
          rotulo={isMaximized ? "Restaurar" : "Maximizar"}
          icone={isMaximized ? Copy : Square}
          tamanho={12}
          aoClicar={() => void window.electron?.windowMaximize?.()}
        />
        <BotaoDaJanela
          {...botao}
          rotulo="Fechar"
          icone={X}
          perigo
          esperando={conferindo}
          aoClicar={(event) => {
            // Outro pedido chega ao main como "insistiu em fechar", e ele fecha sem mostrar a quem
            // hospeda o que ainda não foi enviado (§18.7). Vale para o segundo clique de um duplo
            // clique e para qualquer um antes de a pergunta estar na tela.
            if (event.detail > 1 || conferindo) return;
            void window.electron?.windowClose?.();
          }}
        />
      </div>
    </header>
  );
}

function BotaoDaJanela({
  rotulo,
  icone: Icone,
  tamanho = 14,
  perigo = false,
  esperando = false,
  tabIndex,
  aoClicar,
}: {
  rotulo: string;
  icone: ComponentType<{ size: number; strokeWidth: number; "aria-hidden": "true" }>;
  tamanho?: number;
  perigo?: boolean;
  /** O clique foi ouvido e a resposta demora: sem isto, parecia que não, e a pessoa insistia. */
  esperando?: boolean;
  tabIndex?: number;
  aoClicar: (event: MouseEvent) => void;
}) {
  return (
    <Tooltip label={rotulo} side="bottom" className="h-full">
      <button
        type="button"
        onClick={aoClicar}
        aria-label={rotulo}
        aria-busy={esperando || undefined}
        tabIndex={tabIndex}
        className={cn(
          "app-no-drag relative grid h-full w-10 place-items-center text-text-secondary",
          "transition-colors duration-(--duration-fast) ease-out",
          perigo
            ? "hover:bg-danger-action hover:text-white active:bg-danger-action/80"
            : "hover:bg-surface-elevated hover:text-text-primary active:bg-surface-elevated/70",
        )}
      >
        <Icone size={tamanho} strokeWidth={2} aria-hidden="true" />
        {esperando && (
          <span className="absolute inset-0 grid place-items-center bg-surface-elevated text-text-primary animate-se-demorar">
            <Spinner className="size-3.5" label="Conferindo antes de fechar" />
          </span>
        )}
      </button>
    </Tooltip>
  );
}
