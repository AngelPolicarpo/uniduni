import { useState } from "react";
import { gravacaoEmCurso } from "../../live/gravacao";
import { useVoiceStore } from "../../store/voiceStore";

/** O que sair da chamada perde, e por isso pede confirmação. */
export interface PerdaAoSair {
  compartilhamento: boolean;
  gravacao: boolean;
}

export interface LeaveVoiceGuard {
  requestLeave: () => void;
  confirming: boolean;
  perde: PerdaAoSair | null;
  cancel: () => void;
  confirm: () => void;
}

/**
 * §11, C11 (exceções) — sair da chamada enquanto compartilha a tela pede
 * confirmação, porque encerra o compartilhamento junto; sem compartilhamento
 * ativo, sai direto, sem "tem certeza?" à toa (§15).
 *
 * Vive num hook porque os dois pontos de saída — barra persistente (2.3.1) e
 * grade expandida (2.3) — precisam da mesma regra.
 *
 * **Quem sabe do meu compartilhamento é `shares`**, em qualquer fase. O `sharingScreen` do
 * participante chega depois do gesto, e não existe enquanto a captura ainda não voltou.
 *
 * **A gravação local também conta.** Ela é do canal e não sobrevive à chamada (`backend-v2.md` §17.2
 * regra 5): sair joga fora o que foi gravado. O estado mora fora do React (`live/gravacao.ts`) e é
 * lido no gesto, que é quando importa.
 */
export function useLeaveVoiceGuard(): LeaveVoiceGuard {
  const sharing = useVoiceStore((state) => {
    const eu = state.localId?.toLowerCase();
    if (eu === undefined) return false;
    if (state.shares.some((s) => s.presenterId.toLowerCase() === eu)) return true;
    return Boolean(
      state.participants.find((p) => p.identityId.toLowerCase() === eu)?.sharingScreen,
    );
  });
  const leave = useVoiceStore((state) => state.leave);
  const [perde, setPerde] = useState<PerdaAoSair | null>(null);

  return {
    requestLeave: () => {
      const gravacao = gravacaoEmCurso();
      if (sharing || gravacao) setPerde({ compartilhamento: sharing, gravacao });
      else leave();
    },
    confirming: perde !== null,
    perde,
    cancel: () => setPerde(null),
    confirm: () => {
      setPerde(null);
      leave();
    },
  };
}
