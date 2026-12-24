import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "../../lib/cn";
import { movimentoReduzido } from "../../lib/movimentoReduzido";
import { empilharModal } from "./camadaModal";

/** Casado com `--duration-base` (§5.9) — animação de saída do modal. */
const EXIT_MS = 180;

/** O prazo de duplo clique padrão do Windows. */
const DUPLO_CLIQUE_MS = 500;

/**
 * 360px (confirmação) · 440px (0.3) · 480px (0.4) — §7 —, 720px (escolher o que
 * compartilhar) e 960px, a janela de configurações com tabs verticais (§10, 3.1/3.1b).
 */
export type ModalSize = "sm" | "md" | "lg" | "xl" | "wide";

const SIZE_CLASS: Record<ModalSize, string> = {
  sm: "tablet:w-[360px]",
  md: "tablet:w-[440px]",
  lg: "tablet:w-[480px]",
  xl: "tablet:w-[720px]",
  wide: "tablet:w-[960px]",
};

export interface ModalProps {
  open: boolean;
  /** Chamado depois da animação de saída, nunca durante. */
  onClose: () => void;
  title: string;
  size?: ModalSize;
  children: ReactNode;
  /**
   * Retorna `false` para bloquear o fechamento por `Esc`/scrim — usado por
   * formulário com dado não salvo, que pede confirmação de descarte (§15).
   * O botão explícito de fechar passa pelo mesmo caminho.
   */
  guardClose?: () => boolean;
  /** Oculta o cabeçalho quando a própria tela já se apresenta (0.3 passo 2). */
  hideHeader?: boolean;
  /** Substitui o padding padrão — telas com tabs desenham o próprio (§10). */
  bodyClassName?: string;
}

/**
 * Modal/Dialog (§6) sobre `<dialog>` nativo: foco preso, top layer e `Esc`
 * vêm do navegador em vez de reimplementados. Fecha com `Esc`, clique no
 * scrim ou botão explícito; em Mobile vira tela cheia sem cantos
 * arredondados (§7, 0.3/0.4).
 */
export function Modal({
  open,
  onClose,
  title,
  size = "md",
  children,
  guardClose,
  hideHeader = false,
  bodyClassName,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const exitTimer = useRef<number | undefined>(undefined);
  const abertoEm = useRef(0);
  const [closing, setClosing] = useState(false);

  // Lidos dentro de listeners nativos, que não enxergam o estado do render.
  // A escrita mora num efeito, e não no corpo do render: o React pode repetir ou
  // descartar um render, e então o ref guardaria um valor de uma UI que nunca foi
  // para a tela. Este efeito é declarado ANTES do que abre/fecha o `<dialog>` para
  // que os refs já estejam atualizados quando aquele chamar `close()`.
  const openRef = useRef(open);
  const closingRef = useRef(closing);
  useEffect(() => {
    openRef.current = open;
    closingRef.current = closing;
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      abertoEm.current = performance.now();
      // O autoFocus do React roda quando o diálogo ainda está fechado. Só depois
      // de showModal() o campo pode receber o cursor. Sem alvo, anunciar o título.
      const inicial = dialog.querySelector<HTMLElement>("[data-foco-inicial]:enabled, [autofocus]:enabled");
      if (!inicial) dialog.focus();
      else {
        // O StrictMode desmonta e remonta o diálogo na abertura. Focar antes dessa
        // passagem dispara um blur de validação sem a pessoa ter tocado no campo.
        let ativo = true;
        queueMicrotask(() => {
          // Sem rolar: o foco no botão de baixo abria o diálogo pelo fim da lista.
          if (ativo && dialog.open && inicial.isConnected) inicial.focus({ preventScroll: true });
        });
        return () => { ativo = false; };
      }
    } else if (!open && dialog.open) dialog.close();
  }, [open]);

  // Ao desmontar com o diálogo aberto, o navegador perde o elemento que o abriu.
  // Fechar antes de remover o nó devolve o foco também no botão interno e no Esc.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    return () => {
      openRef.current = false;
      if (dialog?.open) dialog.close();
    };
  }, []);

  // Fechando, o modal já cede o topo: o aviso de quem acabou de salvar nasce no lugar definitivo.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || closing || !dialog) return;
    return empilharModal(dialog);
  }, [open, closing]);

  /**
   * Rede de segurança: o close watcher do Chrome ignora `preventDefault` no
   * `cancel` quando não houve ativação do usuário na página, e fecha o
   * dialog mesmo assim. Sem isto o React continuaria achando que o modal
   * está aberto enquanto o DOM já o fechou — e ele nunca mais reapareceria.
   * Reabrir aqui, de forma síncrona, também preserva a ordem do top layer:
   * um modal de confirmação montado logo depois fica por cima, não por
   * baixo.
   */
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    function handleNativeClose() {
      if (openRef.current && !closingRef.current) dialog?.showModal();
    }

    dialog.addEventListener("close", handleNativeClose);
    return () => dialog.removeEventListener("close", handleNativeClose);
  }, []);

  useEffect(() => () => window.clearTimeout(exitTimer.current), []);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    if (guardClose && !guardClose()) return;
    setClosing(true);
    if (exitTimer.current !== undefined) {
      window.clearTimeout(exitTimer.current);
    }
    exitTimer.current = window.setTimeout(() => {
      setClosing(false);
      onClose();
    }, movimentoReduzido() ? 0 : EXIT_MS);
  }, [guardClose, onClose]);

  /**
   * `Esc` precisa de listener nativo: pelo `onCancel` sintético do React o
   * `preventDefault` não segura o `<dialog>`, que fecha na hora — sem
   * animação de saída e, pior, atropelando a guarda de descarte (§15).
   *
   * O clique no scrim vem junto, e também como listener nativo. Ele não é um
   * `onClick` no JSX porque `<dialog>` não é elemento interativo: pendurar ali
   * um manipulador de ponteiro anuncia uma interação que teclado e leitor de
   * tela não conseguem operar, e `<dialog>` não aceita `role="button"` sem
   * mentir sobre o que é. Fechar por scrim é atalho de mouse; quem usa teclado
   * fecha por `Esc` (acima) ou pelo botão "Fechar" do cabeçalho — os dois já
   * passam pelo mesmo `requestClose`, com a mesma guarda de descarte.
   */
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    function handleCancel(event: Event) {
      event.preventDefault();
      requestClose();
    }

    /** Clique no scrim: o alvo é o próprio `<dialog>`, não o conteúdo. */
    function handleClick(event: MouseEvent) {
      if (event.target !== dialog) return;
      // O segundo clique de um duplo clique no botão que abriu o modal cai aqui: o scrim já
      // cobre o botão, e o modal abria e fechava num piscar. `detail` é a contagem do sistema;
      // o prazo pega o duplo clique em que a mão andou, que chega como dois cliques.
      if (event.detail > 1 || performance.now() - abertoEm.current < DUPLO_CLIQUE_MS) return;
      requestClose();
    }

    dialog.addEventListener("cancel", handleCancel);
    dialog.addEventListener("click", handleClick);
    return () => {
      dialog.removeEventListener("cancel", handleCancel);
      dialog.removeEventListener("click", handleClick);
    };
  }, [requestClose]);

  return (
    <dialog
      ref={dialogRef}
      aria-label={title}
      // `-1` para o `dialog.focus()` acima ter alvo; sem ele o `<dialog>` não é
      // focável por programa e o foco continuaria caindo no "Fechar".
      tabIndex={-1}
      className={cn(
        // Coluna flex só aberto (fechado, `flex` venceria o `display: none` do navegador). É ela
        // que limita o corpo pela altura máxima: com `h-full` por dentro de um `h-fit`, quem
        // rolava era o diálogo inteiro, e o título e as ações iam embora com o conteúdo.
        "outline-none open:flex open:flex-col",
        "bg-surface-primary text-text-primary",
        "backdrop:bg-surface-overlay-scrim backdrop:backdrop-blur-[3px]",
        // Mobile: a tela toda abaixo da barra de título, sem cantos arredondados.
        "mx-0 mt-7 mb-0 h-[calc(100%-1.75rem)] max-h-none w-full max-w-none rounded-none border-0 p-0",
        // `h-fit` e não `h-auto`: o `<dialog>` nativo vem com `inset: 0`, e
        // altura automática entre top e bottom fixos estica para a viewport
        // inteira em vez de acompanhar o conteúdo.
        "tablet:m-auto tablet:max-w-[calc(100vw-32px)] tablet:max-h-[calc(100dvh-64px)]",
        // As telas grandes têm altura fixa: o conteúdo muda de tamanho a cada
        // aba, e um modal que pula a cada clique cansa.
        size === "wide" ? "tablet:h-[680px]" : size === "xl" ? "tablet:h-[600px]" : "tablet:h-fit",
        "tablet:rounded-2xl tablet:border tablet:border-border-default tablet:shadow-elevated",
        SIZE_CLASS[size],
        closing
          ? "animate-modal-out backdrop:animate-scrim-out"
          : "animate-modal-in backdrop:animate-scrim-in",
      )}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        {!hideHeader && (
          <header className="flex items-start justify-between gap-4 px-6 pt-6">
            <h2 className="min-w-0 wrap-anywhere text-heading-2 text-text-primary">{title}</h2>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Fechar"
              className={cn(
                "-mt-1 -mr-2 grid size-8 shrink-0 place-items-center rounded-md",
                "text-text-secondary transition-colors duration-(--duration-fast) ease-out",
                "hover:bg-surface-elevated hover:text-text-primary",
              )}
            >
              <X size={20} strokeWidth={2} />
            </button>
          </header>
        )}

        <div className={cn("min-h-0 flex-1", bodyClassName ?? "scroll-pb-24 overflow-y-auto p-6")}>
          {children}
        </div>
      </div>
    </dialog>
  );
}

/**
 * As ações do diálogo, à vista mesmo quando o conteúdo é mais alto que a janela: em 800×600 o
 * botão que decide ficava abaixo da dobra, sem pista de que havia mais. Vai no fim do corpo de
 * padding padrão (`p-6`); a margem de cima é de quem usa, porque depende da coluna.
 */
export function AcoesDoModal({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        // `-bottom-6`, e não `bottom-0`: o Chromium mede o `sticky` a partir da borda interna do
        // `p-6`, e com zero a barra parava 24px acima do fim, por cima do conteúdo.
        "sticky -bottom-6 z-10 -mx-6 -mb-6 flex justify-end gap-2 bg-surface-primary px-6 pb-6",
        // O conteúdo que passa por baixo se apaga em vez de ser cortado.
        "before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-6",
        "before:bg-linear-to-t before:from-surface-primary before:to-transparent",
        className,
      )}
    >
      {children}
    </div>
  );
}
