import { useLayoutEffect, useRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Spinner } from "./Spinner";

/** §6 — variantes obrigatórias do botão. */
export type ButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "danger"
  | "icon";

export type ButtonSize = "sm" | "md" | "lg";

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: cn(
    "bg-accent-action text-text-on-accent enabled:inset-ring enabled:inset-ring-border-default",
    "enabled:hover:bg-accent-action-hover enabled:active:bg-accent-action-pressed",
  ),
  secondary: cn(
    "bg-surface-elevated text-text-primary border border-border-default",
    "hover:border-border-strong hover:bg-border-default",
    "active:bg-surface-primary",
  ),
  ghost: cn(
    "bg-transparent text-text-secondary",
    "hover:bg-surface-elevated hover:text-text-primary",
    "active:bg-surface-primary",
  ),
  danger: cn(
    "bg-danger-action text-white",
    "enabled:hover:brightness-110 enabled:active:brightness-95",
  ),
  icon: cn(
    "bg-transparent text-text-secondary",
    "hover:bg-surface-elevated hover:text-text-primary",
    "active:bg-surface-primary",
  ),
};

/**
 * Desabilitado: perde a cor semântica, mas **mantém a moldura** nas variantes que
 * já tinham uma.
 *
 * A regra anterior era só `border-subtle` + `bg-surface-elevated` para todo mundo,
 * e num modal — cujo fundo é exatamente `surface-elevated` — o primário
 * desabilitado ficava sem fundo e quase sem borda: "Criar canal" virava texto solto
 * ao lado de um "Cancelar" secundário com contorno nítido, e a fileira inteira lia
 * o botão neutro como o principal.
 *
 * `ghost` e `icon` são transparentes por definição, então continuam sem moldura:
 * dá-la só no desabilitado faria o botão CRESCER uma caixa ao ficar inativo, e
 * deixaria o enviar desabilitado da DM diferente do enviar desabilitado do canal.
 */
const DISABLED_CLASS: Record<ButtonVariant, string> = {
  primary: "disabled:border disabled:border-accent-default/20 disabled:bg-accent-muted-bg disabled:hover:bg-accent-muted-bg",
  secondary: "disabled:border-border-default disabled:bg-surface-elevated disabled:hover:bg-surface-elevated",
  danger: "disabled:border disabled:border-border-default disabled:bg-surface-elevated disabled:hover:bg-surface-elevated",
  ghost: "disabled:bg-transparent disabled:hover:bg-transparent",
  icon: "disabled:bg-transparent disabled:hover:bg-transparent",
};

const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: "h-8 px-2 gap-1 text-body-emphasis rounded-md",
  md: "h-9 px-3 gap-2 text-body-emphasis rounded-md",
  lg: "h-11 px-4 gap-2 text-body-emphasis rounded-md",
};

const ICON_SIZE_CLASS: Record<ButtonSize, string> = {
  sm: "size-8 rounded-md",
  md: "size-9 rounded-md",
  lg: "size-11 rounded-md",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Spinner substitui o label sem mudar a largura do botão (§17). */
  loading?: boolean;
  fullWidth?: boolean;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  fullWidth = false,
  leadingIcon,
  trailingIcon,
  disabled,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  const isInert = disabled === true || loading;

  // O navegador tira o foco de um botão que fica `disabled`, e quem confirma pelo teclado e
  // recebe uma recusa recomeçava do topo. Ao terminar, ele volta, se ninguém o pegou antes.
  const botao = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const el = botao.current;
    if (!loading || el === null || document.activeElement !== el) return;
    return () =>
      queueMicrotask(() => {
        const ativo = document.activeElement;
        const perdido = ativo === null || ativo === document.body || ativo instanceof HTMLDialogElement;
        if (perdido && el.isConnected && !el.disabled) el.focus({ preventScroll: true });
      });
  }, [loading]);

  return (
    <button
      ref={botao}
      type={type}
      disabled={isInert}
      aria-busy={loading || undefined}
      className={cn(
        "relative inline-flex items-center justify-center",
        // Rótulo nunca quebra linha: a altura do botão é fixa (h-8/h-9/h-11),
        // então uma segunda linha não cabe — ela transbordava por cima do
        // padding e o botão aparecia sem respiro nenhum, como no aviso de
        // saída do host, onde "Avisar quem está online" quebrava em duas.
        "whitespace-nowrap",
        "transition-[background-color,border-color,color,filter,scale] duration-(--duration-fast) ease-out motion-safe:enabled:active:scale-[0.98]",
        variant === "icon" ? ICON_SIZE_CLASS[size] : SIZE_CLASS[size],
        VARIANT_CLASS[variant],
        // Ocupado não é desligado: o clique valeu, e o botão mantém a cor enquanto trabalha.
        loading
          ? "pointer-events-none"
          : cn("disabled:cursor-not-allowed disabled:text-text-disabled", DISABLED_CLASS[variant]),
        fullWidth && "w-full",
        className,
      )}
      data-foco-inicial={rest.autoFocus || undefined}
      {...rest}
    >
      <span
        className={cn(
          "inline-flex items-center justify-center gap-2",
          loading && "opacity-0",
        )}
      >
        {leadingIcon}
        {children}
        {trailingIcon}
      </span>

      {loading && (
        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
          <Spinner />
        </span>
      )}
    </button>
  );
}
