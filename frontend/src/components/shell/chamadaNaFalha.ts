import type { VoiceParticipant } from "../../domain/types";
import type { DmCallStore } from "../../store/dmCallStore";
import { useVoiceStore, type ActiveShare, type VoiceStage } from "../../store/voiceStore";
import { definirMudo, desligar } from "../../live/dmVoz";

/**
 * A chamada que continua de pé quando a tela quebra (`frontend.md` §12, emenda de
 * 2026-11-28).
 *
 * A malha de voz, a captura e os elementos de áudio moram FORA da árvore de componentes
 * (`live/voz.ts`, `live/dmVoz.ts`, o contêiner de `live/sons.ts` em `document.body`), e
 * nenhum componente sai da chamada ao desmontar. Então uma exceção de render no meio de
 * uma chamada derruba os controles e deixa a chamada inteira: microfone aberto, câmera e
 * tela transmitindo, sem botão nenhum na janela. É isto que a tela de falha precisa ler
 * para devolver o controle.
 */
export interface ChamadaNaFalha {
  /** De quem é a chamada — muda o caminho do mudo e o de sair, não o que a tela diz. */
  origem: "comunidade" | "conversa";
  mudo: boolean;
  camera: boolean;
  tela: boolean;
}

/** O recorte de `voiceStore` que a leitura usa — só leitura, então aceita `readonly`. */
interface Voz {
  readonly channelId: string | null;
  readonly stage: VoiceStage;
  readonly localId: string | null;
  readonly participants: readonly VoiceParticipant[];
  readonly selfMuted: boolean;
  readonly shares: readonly Pick<ActiveShare, "presenterId">[];
  readonly cameraPendente: boolean;
}
type Dm = Pick<DmCallStore, "estado" | "mudo" | "cameraLigada" | "telaLigada">;

/**
 * `null` quando não há o que devolver. `recebendo` fica de fora: é a chamada tocando, e
 * nada desta máquina foi capturado ainda. `failed` também: a malha já desistiu.
 * Uma conversa direta e uma comunidade não têm chamada ao mesmo tempo (§15.4).
 */
export function chamadaNaFalha(voz: Voz, dm: Dm): ChamadaNaFalha | null {
  if (dm.estado === "chamando" || dm.estado === "na-chamada") {
    return { origem: "conversa", mudo: dm.mudo, camera: dm.cameraLigada, tela: dm.telaLigada };
  }
  // Reconectando (B48): a malha fechou e nada desta máquina está capturado até a volta.
  if (voz.channelId === null || voz.stage === "failed" || voz.stage === "reconnecting") return null;
  const eu = voz.localId?.toLowerCase();
  const local = voz.participants.find((p) => p.identityId.toLowerCase() === eu);
  return {
    origem: "comunidade",
    // Mesma leitura de `toggleMute`: o participante publicado manda; sem ele, a preferência.
    mudo: local?.muted ?? voz.selfMuted,
    camera: local?.cameraOn === true || voz.cameraPendente,
    tela:
      eu !== undefined &&
      (voz.shares.some((s) => s.presenterId.toLowerCase() === eu) || local?.sharingScreen === true),
  };
}

/** O que a frase da tela de falha enumera, na ordem em que importa para quem está ali. */
export function oQueContinua(c: ChamadaNaFalha): string[] {
  const itens = [c.mudo ? "microfone mudo" : "microfone aberto"];
  if (c.camera) itens.push("câmera ligada");
  if (c.tela) itens.push("tela compartilhada");
  return itens;
}

/** O mudo pelo mesmo caminho do painel de cada chamada: estado, aviso ao host e trilha. */
export function alternarMicrofoneNaFalha(c: ChamadaNaFalha): void {
  if (c.origem === "conversa") definirMudo(!c.mudo);
  else useVoiceStore.getState().toggleMute();
}

/**
 * Sair da conversa direta. A da comunidade passa por `useLeaveVoiceGuard`, que pede a
 * confirmação de §11 C11 quando a tela está sendo compartilhada — a mesma regra dos dois
 * outros pontos de saída.
 */
export function desligarConversaNaFalha(): void {
  void desligar();
}
