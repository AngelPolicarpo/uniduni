import { useId } from "react";
import { cn } from "../../lib/cn";

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}

/**
 * Toggle (§6) — usado nos switches de notificação e no "Mencionável" de um
 * cargo (§10, 3.1/3.2).
 *
 * `role="switch"` sobre um botão de verdade: o estado vai em `aria-checked`,
 * não só na posição do círculo, que é a única pista para quem enxerga.
 */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: ToggleProps) {
  const hintId = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-body text-text-primary">{label}</p>
        {description && (
          <p id={hintId} className="text-meta text-text-tertiary">{description}</p>
        )}
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-describedby={description ? hintId : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative h-6 w-11 shrink-0 rounded-full",
          "transition-colors duration-(--duration-fast) ease-out",
          checked ? "bg-accent-default" : "bg-border-strong",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "absolute top-1 left-1 size-4 rounded-full",
            "transition-[translate,background-color] duration-(--duration-fast) ease-out",
            checked ? "translate-x-5 bg-text-on-accent" : "bg-text-primary",
          )}
        />
      </button>
    </div>
  );
}
