import { useEffect, useState } from "react";
import {
  Ban,
  Copy,
  Link2,
  MessagesSquare,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react";
import type { MenuItem, PontoDeMenu } from "../../components/ui/Menu";
import { ApagarMensagem } from "../mensagens/ApagarMensagem";
import { BarraDeAcoes } from "../mensagens/BarraDeAcoes";
import { TEXTO_MENSAGEM_APAGADA } from "./citacao";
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
  /** Em timeout: o que escreve fica à vista, desligado, com este motivo. O resto segue. */
  parado?: string | undefined;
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
 * O que se pode fazer com uma mensagem do canal: a barra comum (`BarraDeAcoes`) com os itens que a
 * permissão autoriza. Item sem permissão não é passado ao menu: nunca aparece desabilitado (§15).
 *
 * "Responder em thread" entra junto com o painel de thread (2.2) — abrir um
 * destino que não existe seria pior que não oferecer a ação.
 */
export function MessageActions({
  message,
  communityId,
  localMemberId,
  readOnly,
  parado,
  naThread = false,
  menuOpen,
  menuPonto = null,
  selecao = "",
  onMenuOpenChange,
  onReply,
  onStartEdit,
}: MessageActionsProps) {
  const findMember = useFindMember();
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
  const autor = findMember(communityId, message.authorId) ?? message.autor;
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
  if (canSend && !naThread) {
    items.push({
      id: "thread",
      label: thread ? "Ver thread" : "Responder em thread",
      icon: <MessagesSquare size={ICON} strokeWidth={2} />,
      // Ver a que já existe não escreve nada.
      parado: thread ? undefined : parado,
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
      parado,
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
      parado,
      onSelect: onStartEdit,
    });
  }
  if (!isOwn && canBan && canModerateAuthor) {
    items.push({
      id: "ban",
      label: `Banir ${authorName}`,
      icon: <Ban size={ICON} strokeWidth={2} />,
      danger: true,
      parado,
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
      label: "Apagar mensagem",
      icon: <Trash2 size={ICON} strokeWidth={2} />,
      danger: true,
      parado,
      // §15, emenda de 2026-11-30 (B75) — a própria também passa pelo modal. Ela era
      // dispensada por ser "reversível dentro da sessão", o que só valia no mock: a op
      // entra no log e não se desfaz (A26).
      onSelect: () => setConfirmingDelete(true),
    });
  }

  return (
    <>
      <BarraDeAcoes
        aoReagir={canReact ? (emoji) => toggleReaction(message, emoji, localMemberId) : undefined}
        aoResponder={canSend && !naThread ? onReply : undefined}
        parado={parado}
        itens={items}
        menuAberto={menuOpen}
        ponto={menuPonto}
        aoMudarMenu={onMenuOpenChange}
      />

      {/* Montado só quando pedido: um `<dialog>` oculto por linha de mensagem
          encheria o DOM e a árvore de acessibilidade de confirmações que
          ninguém pediu. */}
      {confirmingDelete && (
        <ApagarMensagem
          registro="da comunidade"
          aoConfirmar={() => deleteMessage(message)}
          aoFechar={() => setConfirmingDelete(false)}
        >
          {/* U-20 (emenda de 2026-11-30): some o conteúdo, a linha fica marcada. */}
          {isOwn ? "Sua mensagem" : `A mensagem de ${authorName}`} some da interface de todo mundo ao
          sincronizar. No lugar dela fica “{TEXTO_MENSAGEM_APAGADA}”. Não pode ser desfeito.
        </ApagarMensagem>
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
