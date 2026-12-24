import { formatDaySeparator } from "../../lib/format";

/** Separador de data — muda o dia (§6). O respiro de baixo é o da mensagem, que sempre abre um bloco. */
export function SeparadorDeDia({ data }: { data: Date }) {
  return (
    <div className="mt-4 flex items-center gap-3 px-4" role="separator">
      <span className="h-px flex-1 bg-border-default" aria-hidden="true" />
      <span className="text-caption text-text-tertiary uppercase">{formatDaySeparator(data)}</span>
      <span className="h-px flex-1 bg-border-default" aria-hidden="true" />
    </div>
  );
}

/** Divisor "Novas mensagens" — onde a leitura parou (§6). */
export function DivisorDeNovas() {
  return (
    <div className="mt-4 flex items-center px-4" role="separator">
      <span className="h-px flex-1 bg-feedback-danger" aria-hidden="true" />
      <span className="ml-2 rounded-sm bg-feedback-danger px-1.5 py-px text-caption text-surface-app">
        Novas mensagens
      </span>
    </div>
  );
}
