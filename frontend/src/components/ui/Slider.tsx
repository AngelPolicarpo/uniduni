import { cn } from "../../lib/cn";

export interface SliderProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Texto à direita do label — "80%", por exemplo. */
  valueLabel?: string;
  /** Na barra de voz, o nome é lido pelo leitor de tela e o valor fica ao lado da trilha. */
  compacto?: boolean;
  className?: string;
}

/**
 * Slider (§6) — usado para volume individual de um participante de voz no
 * popover de perfil durante a chamada (§9, 2.3) e, quando a Camada 3
 * existir, para volume de entrada/saída em Configurações (§10, 3.1).
 *
 * Em cima do `input[type=range]` nativo: teclado, foco e semântica de
 * `slider` vêm do navegador em vez de reimplementados.
 */
export function Slider({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  valueLabel,
  compacto = false,
  className,
}: SliderProps) {
  const percent = ((value - min) / (max - min)) * 100;

  // No intervalo percentual padrão o leitor já anuncia o valor nativo.
  const percentual = min === 0 && max === 100 && valueLabel === `${value}%`;

  return (
    <label className={cn("flex", compacto ? "min-w-0 items-center gap-2" : "flex-col gap-1", className)}>
      {/* Mesma linha de rótulo + valor do `TextField` com contador: `secondary`
          no rótulo, `tertiary` fica para o texto de apoio. */}
      <span className={compacto ? "sr-only" : "flex items-baseline justify-between gap-2"}>
        <span className="text-meta font-semibold text-text-secondary">
          {label}
        </span>
        {valueLabel && !compacto && (
          <span aria-hidden="true" className="rounded-md bg-accent-muted-bg px-2 py-0.5 text-meta tabular-nums text-accent-readable">
            {valueLabel}
          </span>
        )}
      </span>

      <input
        type="range"
        aria-valuetext={percentual ? undefined : valueLabel}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        style={{ "--slider-fill": `${percent}%` } as React.CSSProperties}
        className={cn(
          "h-6 w-full cursor-pointer appearance-none rounded-full bg-transparent",
          compacto && "min-w-0 flex-1",
          // A trilha é o próprio pseudo-elemento: preenchida até o valor, o resto em
          // `border-default`. Pintada no `input`, que tem 24px de alvo, ela saía recortada
          // por uma borda transparente e a ponta esquerda afinava.
          "[&::-webkit-slider-runnable-track]:rounded-full",
          compacto ? "[&::-webkit-slider-runnable-track]:h-1" : "[&::-webkit-slider-runnable-track]:h-1.5",
          "[&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,var(--color-accent-default)_var(--slider-fill),var(--color-border-default)_var(--slider-fill))]",
          "[&::-webkit-slider-thumb]:appearance-none",
          compacto ? "[&::-webkit-slider-thumb]:-mt-1 [&::-webkit-slider-thumb]:size-3" : "[&::-webkit-slider-thumb]:-mt-[5px] [&::-webkit-slider-thumb]:size-4",
          "[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-text-primary",
          "[&::-webkit-slider-thumb]:transition-[scale] [&::-webkit-slider-thumb]:duration-(--duration-fast)",
          "[&:hover::-webkit-slider-thumb]:scale-110 [&:active::-webkit-slider-thumb]:scale-110",
        )}
      />
      {compacto && valueLabel && (
        <span aria-hidden="true" className="w-10 shrink-0 text-right text-meta font-semibold text-text-secondary tabular-nums">
          {valueLabel}
        </span>
      )}
    </label>
  );
}
