import { Search, X } from "lucide-react";
import { useRef } from "react";

interface FilterFieldProps {
  label: string;
  role?: "searchbox" | "textbox";
  value: string;
  onChange: (value: string) => void;
}

export function FilterField({ label, value, onChange, role = "searchbox" }: FilterFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    // `label`, para a lupa e a margem também focarem o campo.
    <label className="flex h-9 shrink-0 cursor-text items-center gap-2 rounded-lg border border-border-default bg-surface-app pl-3 pr-1 text-text-tertiary focus-within:border-accent-readable focus-within:ring-1 focus-within:ring-accent-readable">
      <Search size={15} aria-hidden="true" />
      <input
        ref={input}
        role={role}
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        // Da altura do campo inteiro: o alvo era só a linha do texto, com 20px.
        className="min-w-0 flex-1 self-stretch bg-transparent text-body text-text-primary placeholder:text-text-tertiary focus-visible:outline-none"
      />
      {value && (
        <button
          type="button"
          aria-label="Limpar busca"
          className="grid size-7 place-items-center rounded-md hover:bg-surface-elevated hover:text-text-primary"
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
        >
          <X size={15} aria-hidden="true" />
        </button>
      )}
    </label>
  );
}
