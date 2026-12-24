import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { cn } from "../../lib/cn";
import { movimentoReduzido } from "../../lib/movimentoReduzido";
import { useModalDoTopo, useSobreOModal } from "./camadaModal";
import {
  TOAST_DURATION_MS,
  useToastStore,
  type Toast as ToastData,
  type ToastVariant,
} from "../../store/toastStore";

/** Duração de `toast-in` e de `toast-out`. */
const EXIT_MS = 180;

const ICON: Record<ToastVariant, typeof Info> = {
  success: CheckCircle2,
  info: Info,
  warning: AlertTriangle,
  error: XCircle,
};

const ICON_CLASS: Record<ToastVariant, string> = {
  success: "text-feedback-success",
  info: "text-feedback-info",
  warning: "text-feedback-warning",
  error: "text-feedback-danger",
};

function ToastItem({ toast }: { toast: ToastData }) {
  const dismissToast = useToastStore((state) => state.dismissToast);
  const adiarToast = useToastStore((state) => state.adiarToast);
  const [leaving, setLeaving] = useState(false);
  // O modal que abre ou fecha redesenha a pilha: o aviso que já estava à vista não entra de novo.
  const [chegando] = useState(() => toast.venceEm - Date.now() > TOAST_DURATION_MS - EXIT_MS);
  const [hover, setHover] = useState(false);
  const [foco, setFoco] = useState(false);
  const Icon = ICON[toast.variant];

  useEffect(() => {
    // Erro fica até ser dispensado manualmente (§15).
    if (toast.variant === "error" || leaving) return;
    if (hover || foco) return () => adiarToast(toast.id);
    const timer = window.setTimeout(() => setLeaving(true), Math.max(0, toast.venceEm - Date.now()));
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.variant, toast.venceEm, hover, foco, leaving, adiarToast]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => dismissToast(toast.id), movimentoReduzido() ? 0 : EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, dismissToast, toast.id]);

  return (
    /*
      Sem `role="status"` aqui: a pilha abaixo já é `aria-live="polite"`, e região
      viva dentro de região viva faz parte dos leitores de tela anunciarem a mesma
      mensagem duas vezes. Quem precisa existir antes da mensagem é o contêiner —
      um live region criado junto com o conteúdo costuma não ser anunciado.
    */
    <div
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocusCapture={() => setFoco(true)}
      onBlurCapture={() => setFoco(false)}
      className={cn(
        "pointer-events-auto flex w-[352px] max-w-[calc(100vw-32px)] items-center gap-3",
        "rounded-xl border border-border-default bg-surface-elevated p-3 shadow-elevated",
        leaving ? "animate-toast-out" : chegando && "animate-toast-in",
      )}
    >
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg bg-current/10", ICON_CLASS[toast.variant])}>
        <Icon size={20} strokeWidth={2} aria-hidden="true" />
      </span>
      <p className="min-w-0 flex-1 wrap-anywhere text-body text-text-primary">
        {toast.message}
      </p>
      <button
        type="button"
        onClick={() => setLeaving(true)}
        aria-label="Dispensar"
        className={cn(
          "-mr-1 grid size-8 shrink-0 place-items-center rounded-md",
          "text-text-tertiary transition-colors duration-(--duration-fast) ease-out",
          "hover:bg-surface-primary hover:text-text-primary",
        )}
      >
        <X size={16} strokeWidth={2} />
      </button>
    </div>
  );
}

/**
 * Pilha de toasts no canto inferior direito (§6, §15). Fica montada uma vez
 * na raiz do app; qualquer tela publica através de `useToastStore`.
 *
 * Com um modal aberto, a pilha é desenhada dentro dele. Fora, ela ficava borrada atrás do
 * véu e inerte: em Configurações, nem "Chave copiada" nem "Não foi possível salvar" se liam.
 * Ali ela vai para o alto da janela: embaixo ficam os botões que decidem, e em 800×600 o aviso
 * da recusa cobria justamente o de tentar de novo.
 */
export function ToastViewport() {
  const toasts = useToastStore((state) => state.toasts);
  const modal = useModalDoTopo();
  const ref = useSobreOModal(modal);

  const pilha = (
    <div
      ref={ref}
      popover={modal === null ? undefined : "manual"}
      className={cn(
        "pointer-events-none fixed z-50 flex-col gap-2",
        modal === null
          ? "right-4 flex items-end"
          : // Abaixo da barra de título. O resto desfaz o que o navegador dá a um `popover`.
            "inset-x-0 top-10 bottom-auto m-0 w-full max-w-none items-center overflow-visible border-0 bg-transparent p-0 open:flex",
      )}
      // Acima do compositor, quando há um (`useReservaInferior`); senão, a 16px da base.
      style={modal === null ? { bottom: "calc(var(--reserva-inferior, 0px) + 1rem)" } : undefined}
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );

  return modal === null ? pilha : createPortal(pilha, modal);
}
