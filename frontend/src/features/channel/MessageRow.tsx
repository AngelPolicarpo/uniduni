import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Clock,
  CornerUpLeft,
  MessagesSquare,
  Pin,
} from "lucide-react";
import { destinoCanal, useTemRascunho } from "../../store/rascunhos";
import { cn } from "../../lib/cn";
import { Avatar } from "../../components/ui/Avatar";
import { AttachmentCard } from "./AttachmentCard";
import { MessageActions } from "./MessageActions";
import { MessageContent } from "./MessageContent";
import { MessageEditor } from "./MessageEditor";
import { ReactionBar } from "./ReactionBar";
import {
  formatClock,
  formatFullTimestamp,
  formatMessageTimestamp,
} from "../../lib/format";
import { corDoCargoComoTexto } from "../../lib/role";
import { selectCommunity, selectHighestRole, useCommunityStore, useFindMember, useHasPermission, useLocalMemberId } from "../../store/communityStore";
import { useIdentityStore } from "../../store/identityStore";
import { anexosDaMensagem, useMessageStore, useAnexoRemoto } from "../../store/messageStore";
import { useUiStore } from "../../store/uiStore";
import { ProfilePopover } from "../members/ProfilePopover";
import { MemberContextMenu } from "../members/MemberContextMenu";
import { MarcaDeNomeRepetido } from "../members/NomeDeMembro";
import { useVoiceStore } from "../../store/voiceStore";
import { Tooltip } from "../../components/ui/Tooltip";
import type { PontoDeMenu } from "../../components/ui/menuDeContexto";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import type { Message } from "../../domain/types";
import {
  citacaoDe,
  DETALHE_MENSAGEM_OCULTA,
  TEXTO_MENSAGEM_APAGADA,
  TEXTO_MENSAGEM_OCULTA,
  type Citacao,
} from "./citacao";
import { explicarFalha } from "../../live/recusas";
import { marcaDeHorario } from "./horario";


/** Nome de autor colorido pelo cargo mais alto do membro (§5.4, §9 2.1.1). */
function useAuthorLabel(communityId: string, identityId: string) {
  const findMember = useFindMember();
  const identity = useIdentityStore((state) => state.identity);
  const member = findMember(communityId, identityId);
  const highestRole = useCommunityStore((state) =>
    member ? selectHighestRole(state, member.roleIds) : undefined,
  );

  const isLocal = !member && identity?.id === identityId;

  return {
    name:
      member?.nickname ??
      member?.displayName ??
      (isLocal ? identity.displayName : "Membro desconhecido"),
    // §6.1 L-5 (b) — o nome repetido leva o `handle` à vista, junto do nome.
    nomeRepetido: member?.collision === true ? member.handle : null,
    avatarColor:
      member?.avatarColor ?? (isLocal ? identity.avatarColor : "role-neutral"),
    avatarRgb: member ? member.avatarRgb : isLocal ? identity.avatarRgb : undefined,
    avatarImageId: member ? member.avatarImageId : isLocal ? identity.avatarImageId : undefined,
    nameClass: highestRole
      ? corDoCargoComoTexto(highestRole).className
      : "text-text-primary",
    nameStyle: highestRole ? corDoCargoComoTexto(highestRole).style : undefined,
  };
}

/**
 * §6 — estados de entrega da linha de mensagem. "Enviando" é só opacidade
 * reduzida; fila offline e falha ganham uma linha explicando o que houve,
 * porque nenhum ícone sozinho diz "sua mensagem ainda não saiu daqui".
 */
function DeliveryStatus({
  message,
  communityId,
}: {
  message: Message;
  communityId: string;
}) {
  const retrySend = useMessageStore((state) => state.retrySend);
  const descartarEnvio = useMessageStore((state) => state.descartarEnvio);
  // §11.7 (emenda de 2026-12-10) — o que não saiu também se descarta daqui, sem abrir menu.
  const descartar = (
    <button
      type="button"
      onClick={() => descartarEnvio(message.id)}
      className="ml-1 text-text-tertiary underline underline-offset-2 hover:text-text-primary"
    >
      Descartar
    </button>
  );
  // O motivo nomeado de §11.3/§20 — recusa do fold ou descarte, não "erro".
  const erro = useMessageStore((state) => state.errosPorRef[message.id]);
  const communityName = useCommunityStore(
    (state) => selectCommunity(state, communityId)?.name ?? "o host",
  );
  const hospedadaAqui = useCommunityStore(
    (state) => selectCommunity(state, communityId)?.isHostedByMe === true,
  );
  const semEspaco = useMessageStore((state) => state.semEspacoPorRef[message.id] === true);

  // B65 (emenda de 2026-12-01) — o host recusou por disco cheio e a mensagem segue na fila
  // (§11.9). Vale para "queued" e para "sending": o estado da fila muda a cada retentativa,
  // o motivo não. Quando o host é esta máquina, a faixa do shell já diz o resto.
  if (semEspaco && (message.deliveryState === "queued" || message.deliveryState === "sending")) {
    return (
      <p className="mt-0.5 flex items-center gap-1 text-meta text-text-tertiary">
        <Clock size={12} strokeWidth={2} aria-hidden="true" />
        {hospedadaAqui
          ? "Pendente — o disco desta máquina está cheio"
          : `Pendente — ${communityName} está sem espaço em disco; será enviada quando houver espaço`}
        {message.deliveryState === "queued" && descartar}
      </p>
    );
  }

  if (message.deliveryState === "queued") {
    return (
      <p className="mt-0.5 flex items-center gap-1 text-meta text-text-tertiary">
        <Clock size={12} strokeWidth={2} aria-hidden="true" />
        Pendente — será enviada quando {communityName} voltar
        {descartar}
      </p>
    );
  }

  if (message.deliveryState === "failed") {
    return (
      <p className="mt-0.5 flex items-center gap-1 text-meta text-feedback-danger">
        <AlertTriangle size={12} strokeWidth={2} aria-hidden="true" />
        Não foi possível enviar
        {erro !== undefined && (
          <span className="text-text-tertiary">({explicarFalha(erro)})</span>
        )}
        <button
          type="button"
          onClick={() => retrySend(message.id)}
          className="ml-1 underline underline-offset-2 hover:text-text-primary"
        >
          Tentar novamente
        </button>
        {descartar}
      </p>
    );
  }

  return null;
}

function ReplyPreview({
  communityId,
  citacao,
}: {
  communityId: string;
  citacao: Citacao;
}) {
  const author = useAuthorLabel(communityId, citacao.authorId);

  return (
    <p className="mb-0.5 flex min-w-0 items-center gap-1 text-meta text-text-secondary">
      <CornerUpLeft
        size={12}
        strokeWidth={2}
        aria-hidden="true"
        className="shrink-0 text-text-tertiary"
      />
      <span className="shrink-0">respondendo a</span>
      <span className={cn("shrink-0 font-semibold", author.nameClass)} style={author.nameStyle}>
        {author.name}
      </span>
      {citacao.apagada ? (
        <span className="truncate text-text-tertiary italic">{TEXTO_MENSAGEM_APAGADA}</span>
      ) : citacao.oculta ? (
        <span className="truncate text-text-tertiary italic">{TEXTO_MENSAGEM_OCULTA}</span>
      ) : (
        <span className="truncate text-text-tertiary">{citacao.texto}</span>
      )}
    </p>
  );
}

export interface MessageRowProps {
  message: Message;
  communityId: string;
  /** Primeira mensagem do bloco — só ela repete avatar, nome e carimbo (§9, 2.1). */
  groupStart: boolean;
  /**
   * Mensagem respondida, quando esta é uma resposta inline e a citada está na tela. Fora
   * dela, a citação vem do `replyTo` projetado (`citacaoDe`).
   */
  repliedTo?: Message;
  /** Canal somente-leitura desliga responder, reagir e editar. */
  readOnly: boolean;
  onReply: (message: Message) => void;
  /** Respostas da thread ancorada nesta mensagem, se houver (§9, 2.2). */
  threadReplies?: number | undefined;
  /**
   * Não-lidas da thread (§9, 2.2, emenda de §15.6) — o que `query.thread.unread`
   * responde para a raiz. Presente só quando acima de zero; abre o painel limpa.
   */
  threadUnread?: number;
  /**
   * Dentro do painel de thread (§9, 2.2): a barra de ações e o menu existem — reagir é ação
   * da thread, e editar, apagar e fixar valem para qualquer mensagem (§6) —, mas sem
   * "Responder" e "Responder em thread", e sem o indicador de thread, que abririam uma
   * thread de dentro da própria thread.
   */
  naThread?: boolean;
}

/**
 * Linha de mensagem (§6).
 *
 * Mensagens consecutivas do mesmo autor dentro de 5 min não repetem avatar
 * nem nome; a hora aparece na medianiz no hover. Fixada ganha o rótulo
 * "Fixado" e uma superfície um degrau acima (§5.1 — hierarquia por
 * luminância). A barra de ações aparece no hover (Desktop), no botão direito
 * ou por long-press (toque, §9 2.1).
 */
export function MessageRow({
  message,
  communityId,
  groupStart,
  repliedTo,
  readOnly,
  onReply,
  threadReplies,
  threadUnread,
  naThread = false,
}: MessageRowProps) {
  const author = useAuthorLabel(communityId, message.authorId);
  const localMemberId = useLocalMemberId(communityId);
  const anexoRemoto = useAnexoRemoto(message.id);
  const timestamp = new Date(message.timestamp);
  const rascunhoNaThread = useTemRascunho(
    message.threadId && threadReplies !== undefined
      ? destinoCanal({ communityId, id: message.channelId }, message.threadId)
      : "",
  );
  const openThreadPanel = useUiStore((state) => state.openThreadPanel);
  // §9, 2.1 — destaque breve ao chegar por busca ou link.
  const highlighted = useUiStore(
    (state) => state.highlightedMessageId === message.id,
  );

  // O menu abre no ponto do gesto, ou sob o "⋯" quando é o botão que o abre (ponto nulo).
  // A seleção é lida no clique direito: é o texto que "Copiar" vai levar.
  const [menu, setMenu] = useState<{ ponto: PontoDeMenu | null; selecao: string } | null>(
    null,
  );
  const artigo = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState(false);
  const origemEdicao = useRef<HTMLElement | null>(null);

  function terminarEdicao() {
    setEditing(false);
    const origem = origemEdicao.current;
    origemEdicao.current = null;
    if (origem?.isConnected) origem.focus();
    else artigo.current?.focus({ preventScroll: true });
  }
  // ↑ no composer vazio pede a edição desta linha (§9 2.1, emenda de 2026-12-10).
  const edicaoPedida = useUiStore((state) => state.edicaoPedida === message.id);
  useEffect(() => {
    if (!edicaoPedida) return;
    useUiStore.getState().pedirEdicao(null);
    if (message.deleted === true || message.hiddenByBan === true) return;
    if (document.activeElement instanceof HTMLTextAreaElement) origemEdicao.current = document.activeElement;
    setEditing(true);
    artigo.current?.scrollIntoView?.({ block: "nearest" });
  }, [edicaoPedida, message.deleted, message.hiddenByBan]);
  const [profileAnchor, setProfileAnchor] = useState<DOMRect | null>(null);
  // §8 1.4 — o perfil do autor oferece volume, silenciar e fixar quando os dois estão na mesma
  // chamada, como o da grade e o do painel de membros já ofereciam.
  const naMesmaChamada = useVoiceStore((s) => {
    if (s.communityId !== communityId || s.localId === null) return false;
    const autor = message.authorId.toLowerCase();
    const eu = s.localId.toLowerCase();
    return (
      autor !== eu &&
      s.participants.some((p) => p.identityId.toLowerCase() === autor) &&
      s.participants.some((p) => p.identityId.toLowerCase() === eu)
    );
  });
  // O menu de MEMBRO, no botão direito do avatar ou do nome do autor (U-33, emenda de
  // 2026-12-10): é a pessoa que se aponta ali, não a mensagem. O gatilho mais interno vence
  // (`useGestoDeContexto` para a propagação), e o corpo continua com o menu da mensagem.
  const [menuDoAutor, setMenuDoAutor] = useState<PontoDeMenu | null>(null);
  // Montado no primeiro gesto e mantido: o modal de moderação que ele abre precisa
  // sobreviver ao menu fechar, e uma lista longa não paga um menu de membro por linha.
  const [autorMontado, setAutorMontado] = useState(false);

  const toggleReaction = useMessageStore((state) => state.toggleReaction);
  const editMessage = useMessageStore((state) => state.editMessage);
  const canReact = useHasPermission(communityId, "add_reactions") && !readOnly;
  // §9 2.1, emenda de 2026-11-30 (B75) — a linha apagada fica, marcada, e sem ação nenhuma:
  // o `fold` recusa toda escrita sobre ela (`E_MESSAGE_DELETED`, R-8).
  const apagada = message.deleted === true;
  // §18.2 (emenda de 2026-12-02, B15) — a oculta por ban só chega aqui quando ancora uma
  // thread com resposta à mostra. Fica como a apagada: marcada, sem conteúdo nem ação.
  const oculta = !apagada && message.hiddenByBan === true;
  const semAcao = apagada || oculta;
  const citacao = citacaoDe(message, repliedTo);
  const marcaHorario = marcaDeHorario(message);

  // Sem barra de ações não há menu para abrir: a linha apagada (R-8) e a em edição — o
  // menu só montaria ao sair dela, e abria do nada.
  const gesto = useGestoDeContexto(
    (ponto) => setMenu({ ponto, selecao: selecaoDentro(artigo.current) }),
    !semAcao && !editing,
  );
  // A oculta por ban (§18.2) não mostra o autor: não há pessoa a apontar.
  const gestoDoAutor = useGestoDeContexto((ponto) => {
    setAutorMontado(true);
    setMenuDoAutor(ponto);
  }, !oculta);

  return (
    <article
      id={`${naThread ? "thread" : "msg"}-${message.id}`}
      tabIndex={-1}
      ref={artigo}
      {...gesto}
      className={cn(
        "group relative flex gap-3 px-4 py-0.5",
        "transition-colors duration-(--duration-fast) ease-out",
        groupStart && "mt-4 first:mt-0",
        highlighted
          ? "bg-accent-muted-bg"
          : message.pinned
            ? "bg-surface-elevated/40"
            : "hover:bg-surface-elevated/30",
        // Enviando: opacidade reduzida até a confirmação (§6, §11 C9).
        message.deliveryState === "sending" && "opacity-60",
      )}
    >
      {!editing && !semAcao && (
        <MessageActions
          message={message}
          communityId={communityId}
          localMemberId={localMemberId}
          readOnly={readOnly}
          naThread={naThread}
          menuOpen={menu !== null}
          menuPonto={menu?.ponto ?? null}
          selecao={menu?.selecao ?? ""}
          onMenuOpenChange={(open) => setMenu(open ? { ponto: null, selecao: "" } : null)}
          onReply={() => onReply(message)}
          onStartEdit={() => setEditing(true)}
        />
      )}

      <div className="w-8 shrink-0">
        {groupStart ? (
          <button
            type="button"
            onClick={(event) =>
              setProfileAnchor(event.currentTarget.getBoundingClientRect())
            }
            {...gestoDoAutor}
            className="mt-0.5 rounded-full"
          >
            <Avatar
              name={author.name}
              color={author.avatarColor}
              rgb={author.avatarRgb}
              imageId={author.avatarImageId}
              size="md"
            />
            <span className="sr-only">Ver perfil de {author.name}</span>
          </button>
        ) : (
          <span
            className="hidden text-caption tabular-nums text-text-tertiary group-hover:block"
            title={formatFullTimestamp(timestamp)}
          >
            {formatClock(timestamp)}
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        {message.pinned && (
          <p className="flex items-center gap-1 text-caption text-text-tertiary">
            <Pin size={12} strokeWidth={2} aria-hidden="true" />
            Fixado
          </p>
        )}

        {citacao && <ReplyPreview communityId={communityId} citacao={citacao} />}

        {groupStart && (
          <p className="flex items-baseline gap-2">
            <button
              type="button"
              onClick={(event) =>
                setProfileAnchor(event.currentTarget.getBoundingClientRect())
              }
              {...gestoDoAutor}
              className={cn(
                "min-w-0 truncate text-body-emphasis hover:underline",
                author.nameClass,
              )}
              style={author.nameStyle}
            >
              {author.name}
            </button>
            {author.nomeRepetido !== null && <MarcaDeNomeRepetido handle={author.nomeRepetido} />}
            <span
              className="shrink-0 text-meta tabular-nums text-text-tertiary"
              title={formatFullTimestamp(timestamp)}
            >
              {formatMessageTimestamp(timestamp)}
            </span>
          </p>
        )}

        {apagada ? (
          <p className="text-body text-text-tertiary italic">{TEXTO_MENSAGEM_APAGADA}</p>
        ) : oculta ? (
          <p className="text-body text-text-tertiary italic" title={DETALHE_MENSAGEM_OCULTA}>
            {TEXTO_MENSAGEM_OCULTA}
          </p>
        ) : editing ? (
          <MessageEditor
            message={message}
            onCancel={terminarEdicao}
            onSave={(content) => {
              editMessage(message, content);
              terminarEdicao();
            }}
          />
        ) : (
          <MessageContent message={message} communityId={communityId} />
        )}

        {anexosDaMensagem(message, anexoRemoto).map((attachment) => (
          <AttachmentCard
            key={attachment.id}
            attachment={attachment}
            uploading={message.deliveryState === "sending"}
          />
        ))}

        {/* §6.7 — marcado, nunca corrigido e nunca escondido (a gramática da conversa direta). */}
        {marcaHorario !== null && !semAcao && (
          <p className="mt-0.5 flex">
            <Tooltip label={marcaHorario.detalhe}>
              <span className="rounded-sm bg-conn-degraded/15 px-1 py-px text-caption text-text-secondary">
                {marcaHorario.rotulo}
              </span>
            </Tooltip>
          </p>
        )}

        {!semAcao && (
          <ReactionBar
            message={message}
            communityId={communityId}
            localMemberId={localMemberId}
            canReact={canReact}
            onToggle={(emoji) => toggleReaction(message, emoji, localMemberId)}
          />
        )}

        {/* Indicador de thread sob a raiz, no canal principal (§9, 2.2). */}
        {!naThread && threadReplies !== undefined && (threadReplies > 0 || rascunhoNaThread) && (
          <button
            type="button"
            onClick={() => openThreadPanel(message.id, message.channelId, communityId)}
            className={cn(
              "mt-1 flex items-center gap-1.5 rounded-md px-1.5 py-0.5",
              "text-meta font-medium text-accent-readable",
              "transition-colors duration-(--duration-fast) ease-out",
              "hover:bg-accent-muted-bg",
            )}
          >
            <MessagesSquare size={14} strokeWidth={2} aria-hidden="true" />
            {threadReplies > 0 && `${threadReplies} ${threadReplies === 1 ? "resposta" : "respostas"}`}
            {rascunhoNaThread && <span>Continuar resposta</span>}
            {threadUnread !== undefined && (
              <span
                className={cn(
                  "ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1",
                  // `text-caption` em vez de `text-[10px] font-medium`: é o mesmo
                  // degrau que o `Badge` usa, e 500 já vem com o token.
                  "bg-feedback-danger text-caption tabular-nums text-surface-app",
                )}
              >
                {threadUnread}
                <span className="sr-only">não lidas nesta thread</span>
              </span>
            )}
          </button>
        )}

        <DeliveryStatus message={message} communityId={communityId} />
      </div>

      {autorMontado && (
        <MemberContextMenu
          communityId={communityId}
          identityId={message.authorId}
          open={menuDoAutor !== null}
          ponto={menuDoAutor}
          onClose={() => setMenuDoAutor(null)}
          inCall={naMesmaChamada}
          onOpenProfile={() =>
            menuDoAutor !== null &&
            setProfileAnchor(new DOMRect(menuDoAutor.x, menuDoAutor.y, 0, 0))
          }
        />
      )}

      {profileAnchor && (
        <ProfilePopover
          communityId={communityId}
          identityId={message.authorId}
          anchor={profileAnchor}
          onClose={() => setProfileAnchor(null)}
          inCall={naMesmaChamada}
        />
      )}
    </article>
  );
}

/** O texto selecionado dentro da linha, se a seleção começa e termina nela. */
function selecaoDentro(linha: HTMLElement | null): string {
  const selecao = window.getSelection();
  if (!linha || !selecao || selecao.isCollapsed) return "";
  if (!linha.contains(selecao.anchorNode) || !linha.contains(selecao.focusNode)) return "";
  return selecao.toString().trim();
}
