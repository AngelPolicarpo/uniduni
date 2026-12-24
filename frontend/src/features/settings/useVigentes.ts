import { useEffect, useState } from "react";
import type { TimeoutRecord } from "../../store/moderationStore";

/** O `setTimeout` do navegador não conta mais que 24,8 dias, e um timeout pode durar 30. */
const ESPERA_MAXIMA_MS = 3_600_000;

/**
 * Os timeouts que ainda valem agora. O núcleo só marca o vencimento quando chega registro novo no
 * log, e até lá a linha ficava parada em "0s restantes", com o botão de remover ligado.
 */
export function useVigentes(timeouts: TimeoutRecord[]): TimeoutRecord[] {
  const [agora, setAgora] = useState(() => Date.now());
  const vigentes = timeouts.filter((t) => t.until > agora);
  const proximo = vigentes.length === 0 ? null : Math.min(...vigentes.map((t) => t.until));
  useEffect(() => {
    if (proximo === null) return;
    const espera = Math.min(Math.max(0, proximo - Date.now()), ESPERA_MAXIMA_MS);
    const timer = window.setTimeout(() => setAgora(Date.now()), espera);
    return () => window.clearTimeout(timer);
  }, [proximo, agora]);
  return vigentes;
}
