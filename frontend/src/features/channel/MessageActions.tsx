import { useEffect, useState } from "react";
import {
  Ban,
  Copy,
  Link2,
  MessagesSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Reply,
  SmilePlus,
  Trash2,
} from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import type { MenuItem, PontoDeMenu } from "../../components/ui/Menu";
import { Modal } from "../../components/ui/Modal";
import { EmojiPicker } from "./EmojiPicker";
import { ModerationDialog } from "../moderation/ModerationDialog";
import { selectCanModerate, selectEscritaSuspensa, useCommunityStore, useFindMember, useHasChannelPermission, useHasPermission, rotuloDoMembro } from "../../store/communityStore";
import { useMessageStore, useThreadForRoot } from "../../store/messageStore";
import { useToastStore } from "../../store/toastStore";
import { useUiStore } from "../../store/uiStore";
import { linkDeMensagem } from "../../lib/messageLink";
import { copiarTexto } from "../../lib/copiar";
import type { Message } from "../../domain/types";

const ICON = 16;

export interface MessageActionsProps {
  message: Message;
  communityId: string;
  /** Id da identidade local dentro desta comunidade. */
  localMemberId: string;
  /** Canal somente-leitura desliga responder e reagir. */
  readOnly: boolean;
  /** No painel de thread (§9, 2.2): sem "Responder" nem "Responder em thread". */
  naThread?: boolean;
  menuOpen: boolean;
  /** Botão direito / long-press: o menu abre no ponto do gesto; sem ponto, sob o "⋯". */
  menuPonto?: PontoDeMenu | null;
  /** Texto selecionado na linha quando o menu abriu — o que "Copiar seleção" leva. */
  selecao?: string;
  onMenuOpenChange: (open: boolean) => void;
  onReply: () => void;
  onStartEdit: () => void;
}

/**
 * Barra de ações da mensagem (§6, §9 2.1) e seu menu "⋯" (§15).
 *
 * Aparece no hover sem deslocar o texto (§17) e continua visível enquanto o
 * menu ou o seletor de emoji estiverem abertos — senão o próprio movimento
 * do mouse até o menu o fecharia. Item que a permissão não autoriza não é
 * passado ao menu: nunca aparece desabilitado (§15).
 *
 * "Responder em thread" entra junto com o painel de thread (2.2) — abrir um
 * destino que não existe seria pior que não oferecer a ação.
 */
export function MessageActions({
  message,
  communityId,
  localMemberId,
  readOnly,
  naThread = false,
  menuOpen,
  menuPonto = null,
  selecao = "",
  onMenuOpenChange,
  onReply,
  onStartEdit,
}: MessageActionsProps) {
  const findMember = useFindMember();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const toggleReaction = useMessageStore((state) => state.toggleReaction);
  const setPinned = useMessageStore((state) => state.setPinned);
  const deleteMessage = useMessageStore((state) => state.deleteMessage);
  const descartarEnvio = useMessageStore((state) => state.descartarEnvio);
  const createThread = useMessageStore((state) => state.createThread);
  // §15.6.1 — reações não viajam na lista; a barra hidrata por demanda.
  const hidratarReacoes = useMessageStore((state) => state.hidratarReacoes);
  const showToast = useToastStore((state) => state.showToast);
  const openThreadPanel = useUiStore((state) => state.openThreadPanel);
  const thread = useThreadForRoot(message.id);

  useEffect(() => {
    hidratarReacoes(message.channelId, message.id);
  }, [hidratarReacoes, message.channelId, message.id]);

  // Modo histórico ou versão mais nova (B72): o núcleo recusa toda escrita, de qualquer cargo.
  // Sobra no menu só o que não escreve — copiar o link.
  const suspensa = useCommunityStore((state) => selectEscritaSuspensa(state, communityId)) !== null;
  // A bolha que o log ainda não projetou (enviando, na fila, falhou) não tem `seq`: o id dela
  // é o `clientRef`, que nenhuma op conhece. Reagir, responder, fixar, editar ou apagar
  // nela era oferecer uma recusa certa (R-8). Sobra copiar o texto.
  const projetada = message.seq !== undefined;
  const escreve = !suspensa && projetada;
  // §9 2.1 (emenda de 2026-12-11) — as quatro são do canal da mensagem (`backend-v2.md` §9.6).
  const canReact = useHasChannelPermission(communityId, message.channelId, "add_reactions") && !readOnly && escreve;
  const canSend = useHasChannelPermission(communityId, message.channelId, "send_messages") && !readOnly && escreve;
  const canPin = useHasChannelPermission(communityId, message.channelId, "pin_messages") && escreve;
  const canManage = useHasChannelPermission(communityId, message.channelId, "manage_messages") && escreve;
  // §11, D12: banir do próprio menu da mensagem, com permissão e hierarquia.
  const canBan = useHasPermission(communityId, "ban_members") && escreve;
  const canModerateAuthor = useCommunityStore((state) =>
    selectCanModerate(state, communityId, message.authorId),
  );
  const [banning, setBanning] = useState(false);

  const isOwn = message.authorId === localMemberId;
  const autor = findMember(communityId, message.authorId);
  const authorName = autor ? rotuloDoMembro(autor) : "este membro";

  async function handleCopyLink(ref: string) {
    // §3.5 — o MSGREF é do núcleo: `communityId ‖ opId`, sem nome de canal nem conteúdo, e só
    // quem é membro o resolve (§15.6, `not-member` não revela nada).
    const link = linkDeMensagem(ref);
    if (await copiarTexto(link)) showToast("Link copiado", "success");
    else showToast("Não foi possível copiar o link", "error");
  }

  async function handleCopyText(texto: string) {
    if (await copiarTexto(texto)) showToast("Texto copiado", "success");
    else showToast("Não foi possível copiar o texto", "error");
  }

  const items: MenuItem[] = [];
  if (canReact) {
    items.push({
      id: "react",
      label: "Adicionar reação",
      icon: <SmilePlus size={ICON} strokeWidth={2} />,
      onSelect: () => setPickerOpen(true),
    });
  }
  if (canSend && !naThread) {
    items.push({
      id: "reply",
      label: "Responder",
      icon: <Reply size={ICON} strokeWidth={2} />,
      onSelect: onReply,
    });
    items.push({
      id: "thread",
      label: thread ? "Ver thread" : "Responder em thread",
      icon: <MessagesSquare size={ICON} strokeWidth={2} />,
      onSelect: () => {
        // Mensagem sem thread ganha uma na hora; com thread, só abre.
        if (!thread) createThread(message);
        openThreadPanel(message.id, message.channelId, communityId);
      },
    });
  }
  if (canPin) {
    items.push({
      id: "pin",
      label: message.pinned ? "Desafixar mensagem" : "Fixar mensagem",
      icon: message.pinned ? (
        <PinOff size={ICON} strokeWidth={2} />
      ) : (
        <Pin size={ICON} strokeWidth={2} />
      ),
      onSelect: () => setPinned(message, !message.pinned),
    });
  }
  // O Electron não tem menu de edição sobre a mensagem: o clique direito é deste menu, e
  // sem este item não havia como copiar o que se acabou de selecionar.
  const textoParaCopiar = selecao !== "" ? selecao : message.content.trim();
  if (textoParaCopiar !== "") {
    items.push({
      id: "copy-text",
      label: selecao !== "" ? "Copiar seleção" : "Copiar texto",
      icon: <Copy size={ICON} strokeWidth={2} />,
      onSelect: () => void handleCopyText(textoParaCopiar),
    });
  }
  // A bolha que ainda não foi observada no log não tem MSGREF: não há op a que o link aponte.
  const ref = message.ref;
  if (ref !== undefined) {
    items.push({
      id: "copy",
      label: "Copiar link da mensagem",
      icon: <Link2 size={ICON} strokeWidth={2} />,
      onSelect: () => void handleCopyLink(ref),
    });
  }
  if (isOwn && canSend) {
    items.push({
      id: "edit",
      label: "Editar mensagem",
      icon: <Pencil size={ICON} strokeWidth={2} />,
      onSelect: onStartEdit,
    });
  }
  if (!isOwn && canBan && canModerateAuthor) {
    items.push({
      id: "ban",
      label: `Banir ${authorName}`,
      icon: <Ban size={ICON} strokeWidth={2} />,
      danger: true,
      onSelect: () => setBanning(true),
    });
  }
  // §11.7 (emenda de 2026-12-10) — a própria mensagem que não saiu (na fila ou falhou) se
  // descarta: `message.cancelQueued`. Nada chegou ao registro, então não há modal; "enviando"
  // não se oferece, porque o núcleo responde `E_ALREADY_SENT`.
  if (
    isOwn &&
    !projetada &&
    (message.deliveryState === "queued" || message.deliveryState === "failed")
  ) {
    items.push({
      id: "discard",
      label: "Descartar mensagem",
      description: "Ela ainda não saiu daqui",
      icon: <Trash2 size={ICON} strokeWidth={2} />,
      danger: true,
      onSelect: () => descartarEnvio(message.id),
    });
  }
  if ((isOwn && escreve) || canManage) {
    items.push({
      id: "delete",
      label: "Deletar mensagem",
      icon: <Trash2 size={ICON} strokeWidth={2} />,
      danger: true,
      // §15, emenda de 2026-11-30 (B75) — a própria também passa pelo modal. Ela era
      // dispensada por ser "reversível dentro da sessão", o que só valia no mock: a op
      // entra no log e não se desfaz (A26).
      onSelect: () => setConfirmingDelete(true),
    });
  }

  const forcedOpen = menuOpen || pickerOpen;

  return (
    <>
      <div
        className={cn(
          "message-actions absolute -top-3 right-4 z-20 flex items-center gap-0.5",
          "rounded-md border border-border-default bg-surface-elevated p-0.5",
          "transition-opacity duration-(--duration-fast) ease-out",
          forcedOpen
            ? "opacity-100"
            : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100",
        )}
      >
        {canReact && (
          <button
            type="button"
            onClick={() => setPickerOpen((open) => !open)}
            className="grid size-7 place-items-center rounded-sm text-text-secondary hover:bg-surface-primary hover:text-text-primary"
          >
            <SmilePlus size={ICON} strokeWidth={2} aria-hidden="true" />
            <span className="sr-only">Reagir</span>
          </button>
        )}

        {canSend && !naThread && (
          <button
            type="button"
            onClick={onReply}
            className="grid size-7 place-items-center rounded-sm text-text-secondary hover:bg-surface-primary hover:text-text-primary"
          >
            <Reply size={ICON} strokeWidth={2} aria-hidden="true" />
            <span className="sr-only">Responder</span>
          </button>
        )}

        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => onMenuOpenChange(!menuOpen)}
            className="grid size-7 place-items-center rounded-sm text-text-secondary hover:bg-surface-primary hover:text-text-primary"
          >
            <MoreHorizontal size={ICON} strokeWidth={2} aria-hidden="true" />
            <span className="sr-only">Mais opções</span>
          </button>

          <Menu
            open={menuOpen}
            onClose={() => onMenuOpenChange(false)}
            items={items}
            side="bottom-end"
            ponto={menuPonto}
            label="Ações da mensagem"
          />
        </div>

        {pickerOpen && (
          <EmojiPicker
            onPick={(emoji) => toggleReaction(message, emoji, localMemberId)}
            onClose={() => setPickerOpen(false)}
          />
        )}
      </div>

      {/* Montado só quando pedido: um `<dialog>` oculto por linha de mensagem
          encheria o DOM e a árvore de acessibilidade de confirmações que
          ninguém pediu. */}
      {confirmingDelete && (
      <Modal
        open
        onClose={() => setConfirmingDelete(false)}
        title="Deletar mensagem"
        size="sm"
      >
        <div className="flex flex-col gap-4">
          {/* U-20 (emenda de 2026-11-30): some o conteúdo, a linha fica marcada. */}
          <p className="text-body text-text-secondary">
            {isOwn ? "Sua mensagem" : `A mensagem de ${authorName}`} some da
            interface de todo mundo ao sincronizar — no lugar dela fica
            "Mensagem apagada". Não pode ser desfeito.
          </p>
          {/* Nota de honestidade de U-20 e A26, no formato da exclusão de canal. */}
          <p className="rounded-md border border-border-default bg-surface-sidebar p-3 text-meta text-text-tertiary">
            Os bytes continuam no registro da comunidade: quem inspecionar uma
            cópia dele ainda os encontra.
          </p>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirmingDelete(false)}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              deleteMessage(message);
              setConfirmingDelete(false);
            }}
          >
            Deletar mensagem
          </Button>
        </div>
      </Modal>
      )}

      {/* §11, D12 passo 3: banir remove as mensagens do canal junto. */}
      {banning && (
        <ModerationDialog
          kind="ban"
          communityId={communityId}
          targetId={message.authorId}
          targetLabel={authorName}
          byId={localMemberId}
          onClose={() => setBanning(false)}
        />
      )}
    </>
  );
}
