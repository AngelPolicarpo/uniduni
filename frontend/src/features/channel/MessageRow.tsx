import { useRef, useState } from "react";
import {
  AlertTriangle,
  Clock,
  MessagesSquare,
  Pin,
} from "lucide-react";
import { destinoCanal, useTemRascunho } from "../../store/rascunhos";
import { cn } from "../../lib/cn";
import { AttachmentCard } from "./AttachmentCard";
import { MessageActions } from "./MessageActions";
import { MessageContent } from "./MessageContent";
import { MessageEditor } from "./MessageEditor";
import { ReactionBar } from "./ReactionBar";
import { corDoCargoComoTexto } from "../../lib/role";
import { rotuloDoMembro, selectCommunity, selectHighestRole, useCommunityStore, useFindMember, useHasChannelPermission, useLocalMemberId } from "../../store/communityStore";
import { useIdentityStore } from "../../store/identityStore";
import { textoDoTimeout, useMeuTimeout } from "../../store/meuTimeout";
import { anexosDaMensagem, useMessageStore, useAnexoRemoto } from "../../store/messageStore";
import { useUiStore } from "../../store/uiStore";
import { ProfilePopover } from "../members/ProfilePopover";
import { MemberContextMenu } from "../members/MemberContextMenu";
import { MarcaDeNomeRepetido } from "../members/NomeDeMembro";
import { useVoiceStore } from "../../store/voiceStore";
import { Tooltip } from "../../components/ui/Tooltip";
import type { PontoDeMenu } from "../../components/ui/menuDeContexto";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import { textoSemMarcacao } from "../../live/markdown";
import type { Message, PessoaDoFio } from "../../domain/types";
import {
  citacaoDe,
  DETALHE_MENSAGEM_OCULTA,
  TEXTO_MENSAGEM_APAGADA,
  TEXTO_MENSAGEM_OCULTA,
  type Citacao,
} from "./citacao";
import { explicarFalha } from "../../live/recusas";
import { marcaDeHorario } from "./horario";
import { LinhaDaMensagem } from "../mensagens/LinhaDaMensagem";
import { LinhaDeResposta } from "../mensagens/LinhaDeResposta";
import { useEdicaoNoLugar } from "../mensagens/useEdicaoNoLugar";

/**
 * Nome de autor colorido pelo cargo mais alto do membro (§5.4, §9 2.1.1). Quem saiu não está na
 * lista de membros, e o nome é o que veio com a mensagem.
 */
function useAuthorLabel(communityId: string, identityId: string, doFio: PessoaDoFio | undefined) {
  const findMember = useFindMember();
  const identity = useIdentityStore((state) => state.identity);
  const member = findMember(communityId, identityId);
  const highestRole = useCommunityStore((state) =>
    member ? selectHighestRole(state, member.roleIds) : undefined,
  );

  const pessoa = member ?? (identity?.id === identityId ? identity : doFio);

  return {
    name: pessoa === undefined ? "Membro desconhecido" : rotuloDoMembro(pessoa),
    // §6.1 L-5 (b) — o nome repetido leva o `handle` à vista, junto do nome.
    nomeRepetido: member?.collision === true ? member.handle : null,
    avatarColor: pessoa?.avatarColor ?? "role-neutral",
    avatarRgb: pessoa?.avatarRgb,
    avatarImageId: pessoa?.avatarImageId,
    nameClass: highestRole
      ? corDoCargoComoTexto(highestRole).className
      : "text-text-primary",
    nameStyle: highestRole ? corDoCargoComoTexto(highestRole).style : undefined,
  };
}

/** O texto quebra como texto; as ações vão ao lado ou, sem espaço, juntas para baixo. */
const LINHA_DE_ENTREGA = "mt-0.5 flex flex-wrap gap-x-2 text-meta";
const ICONE_DA_ENTREGA = "mr-1 inline align-[-1px]";

/**
 * §6 — estados de entrega da linha de mensagem. "Enviando" é só opacidade
 * reduzida; fila offline e falha ganham uma linha explicando o que houve,
 * porque nenhum ícone sozinho diz "sua mensagem ainda não saiu daqui".
 */
function DeliveryStatus({
  message,
  communityId,
  parado,
}: {
  message: Message;
  communityId: string;
  parado: string | undefined;
}) {
  const retrySend = useMessageStore((state) => state.retrySend);
  const descartarEnvio = useMessageStore((state) => state.descartarEnvio);
  // §11.7 (emenda de 2026-12-10) — o que não saiu também se descarta daqui, sem abrir menu.
  const descartar = (
    <button
      type="button"
      onClick={() => descartarEnvio(message.id)}
      className="text-text-tertiary underline underline-offset-2 hover:text-text-primary"
    >
      Descartar
    </button>
  );
  // Recuperada da fila e descartada pelo núcleo: dela só o texto voltou (§15.6 `preview`), e
  // mandá-lo de novo perderia calado a resposta, o anexo e as menções. "Copiar texto" está no menu.
  const daParaReenviar = useMessageStore(
    (state) => state.opIdPorRef[message.id] !== undefined || state.envioPorRef[message.id] !== undefined,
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
      <p className={`${LINHA_DE_ENTREGA} text-text-tertiary`}>
        <span>
          <Clock size={12} strokeWidth={2} aria-hidden="true" className={ICONE_DA_ENTREGA} />
          {hospedadaAqui
            ? "Pendente — o disco deste computador está cheio"
            : `Pendente — ${communityName} está sem espaço em disco; será enviada quando houver espaço`}
        </span>
        {message.deliveryState === "queued" && descartar}
      </p>
    );
  }

  if (message.deliveryState === "queued") {
    return (
      <p className={`${LINHA_DE_ENTREGA} text-text-tertiary`}>
        <span>
          <Clock size={12} strokeWidth={2} aria-hidden="true" className={ICONE_DA_ENTREGA} />
          Pendente — será enviada quando {communityName} voltar
        </span>
        {descartar}
      </p>
    );
  }

  if (message.deliveryState === "failed") {
    return (
      <p className={`${LINHA_DE_ENTREGA} text-feedback-danger`}>
        <span>
          <AlertTriangle size={12} strokeWidth={2} aria-hidden="true" className={ICONE_DA_ENTREGA} />
          Não foi possível enviar
          {erro !== undefined && <span className="text-text-tertiary"> ({explicarFalha(erro)})</span>}
        </span>
        {daParaReenviar && (
          <button
            type="button"
            onClick={() => retrySend(message.id)}
            disabled={parado !== undefined}
            title={parado}
            className={cn(
              "underline underline-offset-2",
              parado === undefined ? "hover:text-text-primary" : "cursor-not-allowed text-text-disabled",
            )}
          >
            Tentar novamente
          </button>
        )}
        {descartar}
      </p>
    );
  }

  return null;
}

function ReplyPreview({
  communityId,
  citacao,
  aoIr,
  indo,
}: {
  communityId: string;
  citacao: Citacao;
  aoIr: (() => void) | undefined;
  indo: boolean;
}) {
  const author = useAuthorLabel(communityId, citacao.authorId, citacao.autor);

  return (
    <LinhaDeResposta
      autor={author.name}
      classeDoAutor={author.nameClass}
      estiloDoAutor={author.nameStyle}
      texto={
        citacao.apagada
          ? TEXTO_MENSAGEM_APAGADA
          : citacao.oculta
            ? TEXTO_MENSAGEM_OCULTA
            : textoSemMarcacao(citacao.texto ?? "").slice(0, 200)
      }
      nota={citacao.apagada || citacao.oculta}
      aoIr={citacao.apagada || citacao.oculta ? undefined : aoIr}
      indo={indo}
    />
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
  /**
   * Leva à mensagem citada. A ida é da lista, e não da linha: trazer as páginas até ela pode tirar
   * da tela a linha em que se clicou, e a ida acabava junto.
   */
  aoIrAteCitada?: (messageId: string) => void;
  /** A mensagem a caminho da tela, enquanto as páginas até ela chegam. */
  indoPara?: string | null;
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
  aoIrAteCitada,
  indoPara,
}: MessageRowProps) {
  const author = useAuthorLabel(communityId, message.authorId, message.autor);
  const localMemberId = useLocalMemberId(communityId);
  const anexoRemoto = useAnexoRemoto(message.id);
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
  // Do canal, como na barra de ações: pela comunidade, o "+" aparecia onde a reação seria recusada.
  const canReact = useHasChannelPermission(communityId, message.channelId, "add_reactions") && !readOnly;
  const timeout = useMeuTimeout(communityId);
  const parado = timeout === null ? undefined : textoDoTimeout(timeout);
  // §9 2.1, emenda de 2026-11-30 (B75) — a linha apagada fica, marcada, e sem ação nenhuma:
  // o `fold` recusa toda escrita sobre ela (`E_MESSAGE_DELETED`, R-8).
  const apagada = message.deleted === true;
  // §18.2 (emenda de 2026-12-02, B15) — a oculta por ban só chega aqui quando ancora uma
  // thread com resposta à mostra. Fica como a apagada: marcada, sem conteúdo nem ação.
  const oculta = !apagada && message.hiddenByBan === true;
  const semAcao = apagada || oculta;
  const linhaId = `${naThread ? "thread" : "msg"}-${message.id}`;
  const { editando, editar, terminar: terminarEdicao } = useEdicaoNoLugar(linhaId, !semAcao, artigo);
  const citacao = citacaoDe(message, repliedTo);
  const citadaId = message.replyToId;
  const marcaHorario = marcaDeHorario(message);

  // Sem barra de ações não há menu para abrir: a linha apagada (R-8) e a em edição — o
  // menu só montaria ao sair dela, e abria do nada.
  const gesto = useGestoDeContexto(
    (ponto) => setMenu({ ponto, selecao: selecaoDentro(artigo.current) }),
    !semAcao && !editando,
  );
  // A oculta por ban (§18.2) não mostra o autor: não há pessoa a apontar.
  const gestoDoAutor = useGestoDeContexto((ponto) => {
    setAutorMontado(true);
    setMenuDoAutor(ponto);
  }, !oculta);

  return (
    <LinhaDaMensagem
      id={linhaId}
      mensagemId={message.id}
      autor={{
        nome: author.name,
        avatar: { color: author.avatarColor, rgb: author.avatarRgb, imageId: author.avatarImageId },
        classe: author.nameClass,
        estilo: author.nameStyle,
        aoAbrir: setProfileAnchor,
        rotuloDoAvatar: `Ver perfil de ${author.name}`,
        gesto: gestoDoAutor,
        marca: author.nomeRepetido !== null && <MarcaDeNomeRepetido handle={author.nomeRepetido} />,
      }}
      enviadaEm={new Date(message.timestamp)}
      inicioDeGrupo={groupStart}
      destacada={highlighted}
      fundo={message.pinned ? "bg-surface-elevated/40" : undefined}
      // Enviando: opacidade reduzida até a confirmação (§6, §11 C9).
      className={message.deliveryState === "sending" && "opacity-60"}
      ref={artigo}
      gesto={gesto}
      acima={
        <>
          {message.pinned && (
            <p className="flex items-center gap-1 text-caption text-text-tertiary">
              <Pin size={12} strokeWidth={2} aria-hidden="true" />
              Fixado
            </p>
          )}
          {citacao && citadaId !== undefined && (
            <ReplyPreview
              communityId={communityId}
              citacao={citacao}
              // Na thread não há para onde ir: a citada está no canal ao lado, que o painel pode cobrir.
              aoIr={aoIrAteCitada && (() => aoIrAteCitada(citadaId))}
              indo={indoPara === citadaId}
            />
          )}
        </>
      }
      acoes={
        !editando &&
        !semAcao && (
          <MessageActions
            message={message}
            communityId={communityId}
            localMemberId={localMemberId}
            readOnly={readOnly}
            parado={parado}
            naThread={naThread}
            menuOpen={menu !== null}
            menuPonto={menu?.ponto ?? null}
            selecao={menu?.selecao ?? ""}
            onMenuOpenChange={(open) => setMenu(open ? { ponto: null, selecao: "" } : null)}
            onReply={() => onReply(message)}
            onStartEdit={editar}
          />
        )
      }
    >
      {apagada ? (
        <p className="text-body text-text-tertiary italic">{TEXTO_MENSAGEM_APAGADA}</p>
      ) : oculta ? (
        <p className="text-body text-text-tertiary italic" title={DETALHE_MENSAGEM_OCULTA}>
          {TEXTO_MENSAGEM_OCULTA}
        </p>
      ) : editando ? (
        <MessageEditor
          message={message}
          parado={parado}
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
          own={message.authorId === localMemberId}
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
          parado={parado}
          onToggle={(emoji) => toggleReaction(message, emoji, localMemberId)}
        />
      )}

      {/* Indicador de thread sob a raiz, no canal principal (§9, 2.2). */}
      {!naThread && threadReplies !== undefined && (threadReplies > 0 || rascunhoNaThread) && (
        <button
          type="button"
          onClick={() => openThreadPanel(message.id, message.channelId, communityId)}
          className={cn(
            "mt-1 flex min-h-6 items-center gap-1.5 rounded-md px-1.5",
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
              <span className="sr-only">
                {threadUnread === 1 ? " não lida nesta thread" : " não lidas nesta thread"}
              </span>
            </span>
          )}
        </button>
      )}

      <DeliveryStatus message={message} communityId={communityId} parado={parado} />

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
    </LinhaDaMensagem>
  );
}

/** O texto selecionado dentro da linha, se a seleção começa e termina nela. */
function selecaoDentro(linha: HTMLElement | null): string {
  const selecao = window.getSelection();
  if (!linha || !selecao || selecao.isCollapsed) return "";
  if (!linha.contains(selecao.anchorNode) || !linha.contains(selecao.focusNode)) return "";
  return selecao.toString().trim();
}
