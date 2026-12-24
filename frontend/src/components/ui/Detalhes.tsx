import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

/** Explicação sob demanda: o que decide fica na tela, e o porquê abre para quem quiser ler. */
export function Detalhes({ resumo, children }: { resumo: string; children: ReactNode }) {
  return (
    <details
      className="group"
      onToggle={(evento) => {
        // Aberto no fim de uma lista com rolagem, o texto nascia abaixo da dobra.
        if (evento.currentTarget.open) evento.currentTarget.scrollIntoView?.({ block: "nearest" });
      }}
    >
      <summary className="-ml-1 flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm py-1 pr-2 text-meta font-semibold text-text-secondary hover:text-text-primary [&::-webkit-details-marker]:hidden">
        <ChevronRight
          size={16}
          strokeWidth={2}
          aria-hidden="true"
          className="transition-transform duration-(--duration-fast) ease-out group-open:rotate-90"
        />
        {resumo}
      </summary>
      <div className="mt-1 flex flex-col gap-2 pl-4 text-meta text-text-secondary">{children}</div>
    </details>
  );
}
