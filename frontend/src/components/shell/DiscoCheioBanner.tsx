import { useState } from "react";
import { HardDrive, RefreshCw } from "lucide-react";
import { useSessao } from "../../live/sessao";
import { cn } from "../../lib/cn";

/**
 * B65 (emenda de 2026-12-01; `frontend.md` §9) — o disco desta máquina encheu.
 *
 * O armazenamento dos cores não volta sozinho depois de recusar uma escrita por falta de
 * espaço; quem o reabre é o reinício do núcleo (§15.2), que o próprio núcleo pede quando a
 * folga aparece. A faixa diz o que houve e o que a pessoa faz — liberar espaço —, e não tem
 * "dispensar": o estado é do disco, e ela some sozinha quando ele passa.
 *
 * A folga que o núcleo espera é configuração (§27.2) e não aparece aqui: a tela não anuncia
 * número que não mediu.
 */
export function DiscoCheioBanner() {
  const storage = useSessao((s) => s.status?.storage);
  const conferirEspaco = useSessao((s) => s.conferirEspaco);
  const [conferindo, setConferindo] = useState(false);
  const [aindaCheio, setAindaCheio] = useState(false);

  if (storage !== "full" && storage !== "recovering") return null;

  const recuperando = storage === "recovering";

  async function tentarAgora() {
    setConferindo(true);
    setAindaCheio(false);
    try {
      await conferirEspaco();
      setAindaCheio(useSessao.getState().status?.storage === "full");
    } catch {
      // O núcleo saindo para reabrir (`recovering`) derruba a resposta: o ciclo de §15.2
      // é quem continua daqui.
    } finally {
      setConferindo(false);
    }
  }

  return (
    <aside
      aria-label="Aviso de disco cheio"
      role="status"
      className={cn(
        "flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2 text-meta",
        recuperando
          ? "border-conn-reconnecting/40 bg-conn-reconnecting/15 text-text-primary"
          : "border-feedback-danger/40 bg-feedback-danger/15 text-text-primary",
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <HardDrive
          size={16}
          className={cn("shrink-0", recuperando ? "text-conn-reconnecting" : "text-feedback-danger")}
        />
        <span className="truncate">
          {recuperando
            ? "Espaço liberado. O Uniduni está reabrindo o armazenamento."
            : "O disco desta máquina está cheio e o Uniduni parou de gravar. Libere espaço: ele volta sozinho."}
        </span>
        {aindaCheio && !recuperando && <span className="shrink-0 text-text-tertiary">Ainda sem espaço.</span>}
      </div>

      {!recuperando && (
        <button
          type="button"
          onClick={() => void tentarAgora()}
          disabled={conferindo}
          className="flex shrink-0 items-center gap-1.5 rounded-sm bg-feedback-danger/20 px-2.5 py-1 text-body-emphasis text-text-primary hover:bg-feedback-danger/30 disabled:cursor-not-allowed disabled:text-text-disabled"
        >
          <RefreshCw size={12} className={cn(conferindo && "animate-spin")} />
          {conferindo ? "Conferindo..." : "Tentar agora"}
        </button>
      )}
    </aside>
  );
}
