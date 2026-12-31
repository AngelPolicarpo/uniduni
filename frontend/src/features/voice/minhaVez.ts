import type { useVoiceStore } from "../../store/voiceStore";

type Fila = ReturnType<typeof useVoiceStore.getState>["fila"];

/**
 * §16.4 — onde ESTA pessoa está na fila do karaokê, e a frase que diz isso. `null` fora dela.
 *
 * `semVoz`: tem a vez e nada sai daqui, porque o microfone está fechado e não há música tocando.
 * Dizer só “o palco é seu” deixava a pessoa cantando para ninguém.
 */
export function minhaVez(fila: Fila, localId: string | null, semVoz: boolean): { vez: boolean; texto: string } | null {
  if (fila === null || localId === null) return null;
  if (fila.turn?.keyHex === localId) {
    if (fila.turn.pausedRemainingMs !== undefined) return { vez: true, texto: "Sua vez está em pausa." };
    return { vez: true, texto: semVoz ? "É a sua vez. Ative o microfone para cantar." : "É a sua vez" };
  }
  const lugar = fila.items.findIndex((i) => i.keyHex === localId);
  return lugar < 0 ? null : { vez: false, texto: `Você é o nº ${lugar + 1} da fila` };
}
