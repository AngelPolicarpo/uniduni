import { useRef } from "react";
import type { ReactNode } from "react";
import { Timer } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useReservaInferior } from "../../lib/reservaInferior";
import { textoDoTimeout } from "../../store/meuTimeout";
import type { MeuTimeout } from "../../store/meuTimeout";

/**
 * O que ocupa o lugar da caixa de escrever quando não dá para escrever (§9, 2.1): diz por quê, em
 * vez de um campo apagado ou de nada.
 */
export function CaixaFechada({ icone: Icone, children }: { icone: LucideIcon; children: ReactNode }) {
  // A pilha de toasts sobe acima do aviso, como sobe acima da caixa (§6).
  const raiz = useRef<HTMLDivElement>(null);
  useReservaInferior(raiz);
  return (
    <div ref={raiz} className="shrink-0 px-4 pb-4">
      {/*
        `surface-elevated`, não `sidebar`: este aviso ocupa exatamente o lugar do composer, que é
        elevado. Mais escuro que o conteúdo, o canal parecia ter perdido o composer num buraco em vez
        de ganhado uma explicação.
      */}
      <div className="flex items-start gap-2 rounded-md border border-border-default bg-surface-elevated px-4 py-3">
        <Icone size={16} strokeWidth={2} aria-hidden="true" className="mt-0.5 shrink-0 text-text-tertiary" />
        <div className="min-w-0 text-body wrap-anywhere text-text-tertiary">{children}</div>
      </div>
    </div>
  );
}

/** Em timeout, no canal e na thread: até quando, e o que quem aplicou escreveu. */
export function AvisoDeTimeout({ timeout }: { timeout: MeuTimeout }) {
  return (
    <CaixaFechada icone={Timer}>
      <div role="status">
        <p className="text-text-secondary">{textoDoTimeout(timeout)}</p>
        {timeout.motivo && <p className="text-meta">Motivo: {timeout.motivo}</p>}
      </div>
    </CaixaFechada>
  );
}
