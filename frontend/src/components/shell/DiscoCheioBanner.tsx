import { useState } from "react";
import { HardDrive, RefreshCw } from "lucide-react";
import { useSessao } from "../../live/sessao";
import { cn } from "../../lib/cn";
import { Button } from "../ui/Button";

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
        "flex shrink-0 items-center gap-3 border-b px-4 py-1.5 text-meta text-text-primary",
        recuperando
          ? "border-conn-reconnecting/40 bg-conn-reconnecting/15"
          : "border-feedback-danger/40 bg-feedback-danger/15",
      )}
    >
      <HardDrive
        size={16}
        strokeWidth={2}
        aria-hidden="true"
        className={cn("shrink-0", recuperando ? "text-conn-reconnecting" : "text-feedback-danger")}
      />
      <p className="min-w-0 flex-1">
        {recuperando
          ? "Espaço liberado. O Uniduni está reabrindo o armazenamento."
          : "O disco deste computador está cheio e o Uniduni parou de gravar. Libere espaço: ele volta sozinho."}
        {aindaCheio && !recuperando && <strong className="font-semibold"> Ainda sem espaço.</strong>}
      </p>

      {!recuperando && (
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          leadingIcon={<RefreshCw size={16} strokeWidth={2} className={cn(conferindo && "animate-spin")} />}
          disabled={conferindo}
          onClick={() => void tentarAgora()}
        >
          {conferindo ? "Conferindo…" : "Tentar agora"}
        </Button>
      )}
    </aside>
  );
}
