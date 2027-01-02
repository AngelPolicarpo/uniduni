import { MonitorPlay, Network } from "lucide-react";
import { useUiStore } from "../../store/uiStore";
import { cn } from "../../lib/cn";
import { rotuloOuChave, useFindMember } from "../../store/communityStore";
import { useVoiceStore } from "../../store/voiceStore";

/** O anúncio não ocupa o palco nem tira o foco de quem está no chat. */
export function TelasDisponiveis({ compacto = false }: { compacto?: boolean }) {
  const comunidade = useVoiceStore(s => s.communityId);
  const telas = useVoiceStore(s => s.shares).filter(t => t.oculto);
  const assistir = useVoiceStore(s => s.alternarVideoRecebido);
  const voltarParaChamada = useUiStore((state) => state.voltarParaChamada);
  const membro = useFindMember();
  if (telas.length === 0 || !comunidade) return null;
  return (
    <div role="group" aria-label="Telas disponíveis" className={cn(
      "flex min-w-0 shrink-0 gap-1.5",
      compacto ? "max-h-24 flex-col overflow-y-auto" : "overflow-x-auto",
    )}>
      {telas.map(t => {
        const nome = rotuloOuChave(membro(comunidade, t.presenterId), t.presenterId);
        const acao = t.chegou ? "Mostrar vídeo" : "Assistir";
        return (
          <button type="button" key={t.sessionId} onClick={() => {
            if (compacto) voltarParaChamada();
            assistir(t.sessionId);
          }}
            title={t.repassando ? `Retransmitindo a tela de ${nome} para ${t.repassando}` : `${acao} · Tela de ${nome}`} aria-label={`${acao} · Tela de ${nome}`}
            className={cn("flex h-9 shrink-0 items-center gap-2 rounded-md bg-accent-muted-bg px-3 text-meta text-accent-readable transition-colors hover:bg-accent-default/25",
              compacto ? "w-full" : "max-w-full tablet:max-w-80")}>
            <MonitorPlay size={16} aria-hidden className="shrink-0" />
            <span className="truncate text-text-primary">{nome}</span>
            {!!t.repassando && <Network size={14} className="shrink-0" aria-label="Retransmitindo" />}
            <span className="ml-auto shrink-0 font-semibold">{acao}</span>
          </button>
        );
      })}
    </div>
  );
}
