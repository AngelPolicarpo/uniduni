import { useState } from "react";
import { Ban, MessageCircle, MicOff, Timer, TimerOff, User, UserMinus, Headphones } from "lucide-react";
import { gerenciarVoz, usePodeGerirVoz } from "../voice/moderacaoDeVoz";
import { Menu } from "../../components/ui/Menu";
import type { MenuItem, MenuProps, PontoDeMenu } from "../../components/ui/Menu";
import {
  useFindMember,
  useLocalMemberId,
  useMemberLabel,
} from "../../store/communityStore";
import { useVoiceStore } from "../../store/voiceStore";
import {
  ModerationDialog,
  type ModerationKind,
} from "../moderation/ModerationDialog";
import { removerTimeout } from "../moderation/removerTimeout";
import { useTimeoutDe } from "../../store/moderationStore";
import { formatAte } from "../../lib/format";
import {
  executarAcaoDeConversa,
  useAcaoDeConversaCom,
} from "../dm/conversaComPessoa";
import { useModeracaoDe } from "./useModeracaoDe";

const ICON = 16;

export interface MemberContextMenuProps {
  communityId: string;
  identityId: string;
  open: boolean;
  onClose: () => void;
  /**
   * Aberto de dentro de uma chamada em que os dois estão (§9, 2.3) — é o que
   * libera "silenciar nesta chamada" (§8, 1.4).
   */
  inCall?: boolean;
  voiceChannelId?: string;
  /** "Ver perfil" abre o popover de 1.4 — o gatilho continua sendo do chamador. */
  onOpenProfile: () => void;
  side?: MenuProps["side"];
  /** Botão direito / long-press: abre no ponto do gesto (§6). */
  ponto?: PontoDeMenu | null;
}

/**
 * §6 — menu de contexto de **membro**, o irmão do menu de canal.
 *
 * O popover de perfil (§8, 1.4) segue sendo a superfície completa: cargos,
 * data de entrada, atribuir cargo e o slider de volume, que não cabem numa
 * lista de itens. O menu é o atalho para as ações de um clique só, e por isso
 * abre com "Ver perfil" — que é também o caminho equivalente exigido por
 * §19.4, já disponível no clique esquerdo para quem não tem botão direito.
 *
 * Item que a permissão ou a hierarquia não autoriza **não aparece**, nunca
 * desabilitado (§15). Quem decide de fato é o fold: a tela só deixa de
 * oferecer o que já sabe que seria recusado.
 */
export function MemberContextMenu({
  communityId,
  identityId,
  open,
  onClose,
  inCall = false,
  voiceChannelId,
  onOpenProfile,
  side = "bottom",
  ponto = null,
}: MemberContextMenuProps) {
  const findMember = useFindMember();
  const member = findMember(communityId, identityId);
  const label = useMemberLabel(communityId, identityId);
  const localMemberId = useLocalMemberId(communityId);

  const posso = useModeracaoDe(communityId, identityId);
  const timeout = useTimeoutDe(communityId, identityId);
  // §9 2.1 (emenda de 2026-12-11) — silenciar outro é da sala da chamada (`backend-v2.md` §9.6).
  const salaDaChamada = useVoiceStore((state) => state.channelId);
  const origem = voiceChannelId ?? (inCall ? salaDaChamada : null);
  const canMuteOthers = usePodeGerirVoz(communityId, origem, identityId);

  const isSelf = identityId === localMemberId;
  const participantMuted = useVoiceStore((state) =>
    Boolean(state.participants.find((p) => p.identityId === identityId)?.muted),
  );
  const setParticipantMuted = useVoiceStore(
    (state) => state.setParticipantMuted,
  );

  const [moderation, setModeration] = useState<ModerationKind | null>(null);
  // U-33 (emenda de 2026-12-10) — falar com a pessoa, pelo estado da conversa com ela.
  const conversa = useAcaoDeConversaCom(identityId);

  const items: MenuItem[] = [
    {
      id: "profile",
      label: "Ver perfil",
      icon: <User size={ICON} strokeWidth={2} />,
      onSelect: onOpenProfile,
    },
  ];

  // Pedir conversa se confirma com os dados de membro; com quem saiu, só se abre a que já existe.
  if (conversa !== null && (member !== undefined || conversa.tipo === "abrir"))
    items.push({
      id: "conversa",
      label: conversa.rotulo,
      ...(conversa.tipo === "abrir" && conversa.descricao !== undefined
        ? { description: conversa.descricao }
        : {}),
      icon: <MessageCircle size={ICON} strokeWidth={2} />,
      onSelect: () => executarAcaoDeConversa(conversa, { peerKey: identityId, communityId }),
    });

  if (inCall && !isSelf && canMuteOthers && !participantMuted)
    items.push({
      id: "mute",
      label: "Silenciar nesta chamada",
      description: "Só a própria pessoa pode reativar o microfone.",
      icon: <MicOff size={ICON} strokeWidth={2} />,
      onSelect: () => setParticipantMuted(identityId, true),
    });

  if (origem && !isSelf && canMuteOthers)
    items.push({
      id: "voice-management",
      label: "Gerenciar na voz",
      icon: <Headphones size={ICON} />,
      onSelect: () => gerenciarVoz({ communityId, channelId: origem, identityKey: identityId }),
    });

  if (posso.timeout)
    items.push(
      timeout === undefined
        ? {
            id: "timeout",
            label: "Aplicar timeout",
            icon: <Timer size={ICON} strokeWidth={2} />,
            onSelect: () => setModeration("timeout"),
          }
        : {
            id: "timeout",
            label: "Remover timeout",
            description: `Vale até ${formatAte(new Date(timeout.until))}`,
            icon: <TimerOff size={ICON} strokeWidth={2} />,
            onSelect: () => void removerTimeout(communityId, identityId, label),
          },
    );
  if (posso.expulsar)
    items.push({
      id: "kick",
      label: "Expulsar",
      icon: <UserMinus size={ICON} strokeWidth={2} />,
      danger: true,
      onSelect: () => setModeration("kick"),
    });
  if (posso.banir)
    items.push({
      id: "ban",
      label: "Banir",
      icon: <Ban size={ICON} strokeWidth={2} />,
      danger: true,
      onSelect: () => setModeration("ban"),
    });

  return (
    <>
      <Menu
        open={open}
        onClose={onClose}
        items={items}
        side={side}
        ponto={ponto}
        label={`Ações de ${label || member?.displayName || "membro"}`}
      />

      {/* Fica fora do `Menu` de propósito: o menu fecha ao escolher o item, e
          o modal precisa continuar de pé depois disso. */}
      {moderation && member && (
        <ModerationDialog
          kind={moderation}
          communityId={communityId}
          targetId={identityId}
          targetLabel={label || member.displayName}
          byId={localMemberId}
          onClose={() => setModeration(null)}
        />
      )}
    </>
  );
}
