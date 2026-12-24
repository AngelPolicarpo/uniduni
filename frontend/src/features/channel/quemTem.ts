import type { Attachment } from "../../domain/types";

/**
 * Quem tem o arquivo agora (§13.4 passo 4), ou `null` quando não se sabe de ninguém. O host,
 * quando tem, já vem contado nos pares.
 */
export function quemTem({ availablePeers, hostAvailable }: Attachment): string | null {
  const outras = hostAvailable ? availablePeers - 1 : availablePeers;
  if (outras <= 0) return hostAvailable ? "host conectado" : null;
  const pessoas = `${outras} ${outras === 1 ? "pessoa conectada" : "pessoas conectadas"}`;
  return hostAvailable ? `quem hospeda e mais ${pessoas}` : pessoas;
}
