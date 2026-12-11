import { Bell, BellOff, Check, Link2, Pencil, Trash2 } from "lucide-react";
import { Menu } from "../ui/Menu";
import type { MenuItem, PontoDeMenu } from "../ui/Menu";
import { copiarTexto } from "../../lib/copiar";
import { alvoDoLinkDoCanal, linkDeMensagem } from "../../lib/messageLink";
import {
  useChannelCount,
  useCommunityStore,
} from "../../store/communityStore";
import { useChannelMessages } from "../../store/messageStore";
import { useToastStore } from "../../store/toastStore";
import { useUiStore } from "../../store/uiStore";
import { marcarCanalLido } from "../../live/sincronizacao";
import type { Channel } from "../../domain/types";

const ICON = 16;

export interface ChannelContextMenuProps {
  channel: Channel;
  /** §10, 3.4 — os itens de gestão só existem com `gerenciar canais`. */
  canManage: boolean;
  /** Estrutura de canal só muda com o host conectado (§10, 3.4). */
  hostOnline: boolean;
  open: boolean;
  onClose: () => void;
  /** Botão direito / long-press: abre no ponto do gesto; sem ele, sob a linha do canal. */
  ponto?: PontoDeMenu | null;
}

/**
 * §8, 1.1.1 — menu de contexto do canal.
 *
 * Silenciar e marcar como lido são de **todo membro**: são preferências de
 * quem lê, não propriedade da comunidade. Os itens de gestão (§10, 3.4) se
 * somam depois do divisor, e só para quem tem permissão — nunca aparecem
 * desabilitados (§15).
 */
export function ChannelContextMenu({
  channel,
  canManage,
  hostOnline,
  open,
  onClose,
  ponto = null,
}: ChannelContextMenuProps) {
  const toggleChannelMuted = useCommunityStore(
    (state) => state.toggleChannelMuted,
  );
  const openChannelDialog = useUiStore((state) => state.openChannelDialog);
  const showToast = useToastStore((state) => state.showToast);
  const channelCount = useChannelCount(channel.communityId);
  const messages = useChannelMessages(channel.id);

  const isText = channel.type === "text";
  const alvoDoLink = alvoDoLinkDoCanal(messages, channel.firstUnreadSeq);
  const hasUnread = channel.unreadCount > 0 || channel.pendingMentions > 0;

  const items: MenuItem[] = [];

  // Canal de voz não tem histórico para marcar como lido.
  if (isText && hasUnread)
    items.push({
      id: "read",
      label: "Marcar como lido",
      icon: <Check size={ICON} strokeWidth={2} />,
      onSelect: () => marcarCanalLido(channel.communityId, channel.id),
    });

  items.push({
    id: "mute",
    label: channel.muted ? "Reativar notificações" : "Silenciar canal",
    description: channel.muted
      ? undefined
      : "Menções diretas continuam avisando",
    icon: channel.muted ? (
      <Bell size={ICON} strokeWidth={2} />
    ) : (
      <BellOff size={ICON} strokeWidth={2} />
    ),
    onSelect: () => toggleChannelMuted(channel.id),
  });

  // §8, 1.1.1 — "Copiar link do canal" só aparece pra canal de texto e copia o link de
  // §3.5 da primeira mensagem não lida (ou da mais recente). Sem alvo com link, o item some.
  const ref = alvoDoLink?.ref;
  if (isText && ref !== undefined) {
    items.push({
      id: "copy-link",
      label: "Copiar link do canal",
      icon: <Link2 size={ICON} strokeWidth={2} />,
      onSelect: () => {
        const link = linkDeMensagem(ref);
        void copiarTexto(link).then((ok) =>
          showToast(ok ? "Link copiado" : "Não foi possível copiar o link", ok ? "success" : "error"),
        );
      },
    });
  }

  if (canManage && hostOnline) {
    items.push({
      id: "edit",
      label: "Editar canal",
      icon: <Pencil size={ICON} strokeWidth={2} />,
      onSelect: () =>
        openChannelDialog({ kind: "edit-channel", channelId: channel.id }),
    });

    // Regra do último canal: a comunidade nunca fica sem nenhum (§7, 0.4).
    if (channelCount > 1)
      items.push({
        id: "delete",
        label: "Excluir canal",
        icon: <Trash2 size={ICON} strokeWidth={2} />,
        danger: true,
        onSelect: () =>
          openChannelDialog({ kind: "delete-channel", channelId: channel.id }),
      });
  }

  return (
    <Menu
      open={open}
      onClose={onClose}
      items={items}
      side="bottom"
      ponto={ponto}
      label={`Ações do canal ${channel.name}`}
    />
  );
}
