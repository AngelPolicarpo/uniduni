import type { DragEvent } from "react";
import { create } from "zustand";
import type { Channel } from "../../domain/types";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { selectCanModerate, selectHasChannelPermission, useCommunityStore } from "../../store/communityStore";
import { useToastStore } from "../../store/toastStore";
import { useVoiceStore } from "../../store/voiceStore";

export type Alvo = { communityId: string; channelId: string; identityKey: string };
export type Pedido = Alvo & { action: "move" | "disconnect" | "mute"; destination?: string };
type Estado = ReturnType<typeof useCommunityStore.getState>;
const TIPO = "application/x-uniduni-voz";
export const gesto = create<{ pessoa: Alvo | null; sobre: string | null; painel: Alvo | null; confirmar: boolean }>(() => ({
  pessoa: null, sobre: null, painel: null, confirmar: false,
}));

function modera(s: Estado, grupo: string, canal: string) {
  return selectHasChannelPermission(s, grupo, canal, "voice_mute_others") &&
    selectHasChannelPermission(s, grupo, canal, "voice_speak");
}

export function usePodeGerirVoz(grupo: string, canal: string | null, pessoa: string) {
  return useCommunityStore((s) => !!canal && selectCanModerate(s, grupo, pessoa) && modera(s, grupo, canal));
}

export function aceitaDestino(s: Estado, p: Alvo, c: Channel) {
  return c.type === "voice" && c.communityId === p.communityId && c.id !== p.channelId &&
    selectCanModerate(s, p.communityId, p.identityKey) && modera(s, p.communityId, p.channelId) && modera(s, p.communityId, c.id);
}

export function gerenciarVoz(painel: Alvo, confirmar = false) {
  gesto.setState({ painel, confirmar, pessoa: null, sobre: null });
}

export async function aplicar(p: Pedido) {
  const avisar = useToastStore.getState().showToast;
  try {
    await api.voiceModerate(p);
    avisar(p.action === "move" ? "Pessoa movida com o microfone fechado." :
      p.action === "mute" ? "Microfone silenciado." : "Pessoa desconectada da voz.", "info");
  } catch (e) {
    const codigo = codigoDoErro(e);
    avisar(codigo === "E_CHANNEL_FULL" ? "O canal de destino está cheio." :
      codigo === "E_SESSION_GONE" ? "Essa pessoa já saiu do canal." :
      codigo === "E_PERMISSION_DENIED" ? "Confira os cargos e as permissões de voz nos canais." :
      "A pessoa não confirmou a ação. Verifique a conexão e a versão do Uniduni.", "error");
  }
}

function limpar() { gesto.setState({ pessoa: null, sobre: null }); }

export function arrastarPessoa(pessoa: Alvo) {
  return {
    draggable: true,
    onDragStart(e: DragEvent) {
      e.stopPropagation();
      e.dataTransfer.setData(TIPO, "voz");
      e.dataTransfer.effectAllowed = "move";
      gesto.setState({ pessoa, sobre: null });
    },
    onDragEnd: limpar,
  };
}

export function soltar(id: string, quando: (p: Alvo) => void) {
  return {
    onDragOver(e: DragEvent) {
      if (!gesto.getState().pessoa || !e.dataTransfer.types.includes(TIPO)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      if (gesto.getState().sobre !== id) gesto.setState({ sobre: id });
    },
    onDragLeave(e: DragEvent) {
      if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
      if (gesto.getState().sobre === id) gesto.setState({ sobre: null });
    },
    onDrop(e: DragEvent) {
      const p = gesto.getState().pessoa;
      if (!p || e.dataTransfer.getData(TIPO) !== "voz") return;
      e.preventDefault();
      e.stopPropagation();
      limpar();
      quando(p);
    },
  };
}

export function useDestinoDaVoz(c: Channel) {
  const p = gesto((s) => s.pessoa);
  const pode = useCommunityStore((s) => p !== null && aceitaDestino(s, p, c));
  const sobre = gesto((s) => s.sobre === c.id);
  return {
    classe: pode ? (sobre ? "rounded-md bg-accent-action/25 ring-2 ring-accent-action" : "rounded-md ring-1 ring-border-strong") : "",
    eventos: pode ? soltar(c.id, (pessoa) => void aplicar({ ...pessoa, action: "move", destination: c.id })) : {},
  };
}

export function useMudo(p: Alvo | null) {
  return useVoiceStore((s) => !!p && s.channelId === p.channelId && s.participants.some((x) => x.identityId === p.identityKey && x.muted));
}
