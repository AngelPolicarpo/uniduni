import { useEffect, useRef } from "react";
import { destinoCanal, useCampoRascunho } from "../../store/rascunhos";
import { idDaOpcao, MentionAutocomplete } from "./MentionAutocomplete";
import { useComposerMentions } from "./composerMentions";
import { useAttachmentStaging } from "./composerAttachment";
import { CaixaDeMensagem } from "./CaixaDeMensagem";
import { TypingIndicator } from "./TypingIndicator";
import { conteudoDaMensagem } from "./edicaoDoCampo";
import { TEXTO_MENSAGEM_APAGADA, TEXTO_MENSAGEM_OCULTA } from "./citacao";
import {
  selectHighestRole,
  rotuloDoMembro,
  useCommunityStore,
  useFindMember,
  useHasChannelPermission,
  useLocalMemberId,
} from "../../store/communityStore";
import { trechoDaTela, useChannelMessages, useMessageStore } from "../../store/messageStore";
import { useUiStore } from "../../store/uiStore";
import { textoSemMarcacao } from "../../live/markdown";
import { avisarQueEstouDigitando } from "../../live/sincronizacao";
import { corDoCargoComoTexto } from "../../lib/role";
import type { Channel, Message } from "../../domain/types";

type Respondida = Pick<Message, "id" | "authorId" | "autor">;

/** O nome de quem se responde, na cor do cargo, como na lista. */
function NomeDaRespondida({ communityId, respondida }: { communityId: string; respondida: Respondida }) {
  const member = useFindMember()(communityId, respondida.authorId);
  const quem = member ?? respondida.autor;
  const cargo = useCommunityStore((state) =>
    member ? selectHighestRole(state, member.roleIds) : undefined,
  );
  const cor = cargo ? corDoCargoComoTexto(cargo) : undefined;
  return (
    <span className={cor?.className} style={cor?.style}>
      {quem ? rotuloDoMembro(quem) : "quem já saiu"}
    </span>
  );
}

function trechoDe(citada: Message | undefined) {
  if (citada === undefined) return null;
  if (citada.deleted) return <em>{TEXTO_MENSAGEM_APAGADA}</em>;
  if (citada.hiddenByBan) return <em>{TEXTO_MENSAGEM_OCULTA}</em>;
  return textoSemMarcacao(citada.content).slice(0, 200);
}

export interface ComposerProps {
  channel: Channel;
  replyTo?: Respondida | null;
  onCancelReply?: () => void;
  /** Composer da thread (§9, 2.2) — a mensagem nasce dentro dela. */
  threadId?: string;
  /** As que o painel da thread mostra. A página do canal pode já não ter as antigas. */
  mensagensDaThread?: Message[];
  placeholder?: string;
}

/**
 * Composer do canal de texto e da thread (§6 · §9, 2.1 e 2.2 · fluxo C9): o que a
 * `CaixaDeMensagem` não sabe, que são as regras de comunidade. Menção, permissão de anexar,
 * resposta, fila de envio.
 *
 * Markdown é digitado, não renderizado aqui — §11 (C9) é explícito em não
 * ter preview WYSIWYG; o texto só vira formatação depois de enviado.
 *
 * Cada destino tem o próprio campo: desfazer, cursor e menção em aberto não atravessam canais.
 */
export function Composer(props: ComposerProps) {
  return <ComposerDoDestino key={destinoCanal(props.channel, props.threadId)} {...props} />;
}

function ComposerDoDestino({
  channel,
  replyTo,
  onCancelReply,
  threadId,
  mensagensDaThread,
  placeholder = `Conversar em #${channel.name}`,
}: ComposerProps) {
  const send = useMessageStore((state) => state.send);
  const destino = destinoCanal(channel, threadId);
  const [value, setValue] = useCampoRascunho(destino, "texto");
  const campo = useRef<HTMLTextAreaElement>(null);

  const mention = useComposerMentions({
    destino,
    communityId: channel.communityId,
    channelId: channel.id,
    value,
    campo,
  });
  const { anexo, anexar, limpar: limparAnexo } = useAttachmentStaging(channel.communityId, destino);
  const doCanal = useChannelMessages(channel.id);
  const euId = useLocalMemberId(channel.communityId).toLowerCase();
  // §9 2.1 (emenda de 2026-12-11) — sem `attach_files` no canal, anexar some (§15).
  const podeAnexar = useHasChannelPermission(channel.communityId, channel.id, "attach_files");

  // §9 2.1 — "Responder" leva ao campo: a barra "respondendo a" aparece e o cursor já está
  // onde se escreve a resposta. A resposta que já estava no rascunho não puxa o foco: a caixa
  // também reaparece sozinha, quando um timeout acaba.
  const respondida = useRef(replyTo);
  useEffect(() => {
    if (respondida.current === replyTo) return;
    respondida.current = replyTo;
    if (replyTo && !useUiStore.getState().highlightedMessageId) campo.current?.focus();
  }, [replyTo]);

  const content = conteudoDaMensagem(value);

  function handleSend() {
    // A bolha otimista e o transporte são da store; quem decide entre envio
    // imediato e fila é a outbox do núcleo (§11.1), nunca a tela.
    void send({
      communityId: channel.communityId,
      channelId: channel.id,
      content,
      mentions: mention.mentionIdsIn(content),
      replyToId: replyTo?.id,
      threadId,
      ...(anexo?.fase === "pronto"
        ? {
            attachment: {
              ticketId: anexo.ticketId,
              nome: anexo.nome,
              tamanho: anexo.tamanho,
              kind: anexo.guardado.kind,
              hash: anexo.guardado.hash,
            },
          }
        : {}),
    });

    setValue("");
    mention.reset();
    limparAnexo();
    onCancelReply?.();
  }

  /** A que o log já projetou (a bolha não tem o que editar) e que não foi apagada. */
  function minhaUltima() {
    // Só as que estão na tela: numa que espera em “Novas mensagens”, o editor abria depois, sozinho.
    const naTela = mensagensDaThread ?? trechoDaTela(doCanal, useMessageStore.getState().paginaPorCanal[channel.id]);
    const ultima = naTela.findLast(
      (m) =>
        m.authorId.toLowerCase() === euId &&
        m.seq !== undefined &&
        m.deleted !== true &&
        m.hiddenByBan !== true,
    );
    return ultima && `${threadId === undefined ? "msg" : "thread"}-${ultima.id}`;
  }

  return (
    <CaixaDeMensagem
      campo={campo}
      rotulo={placeholder}
      valor={value}
      onMudar={(texto, cursor) => {
        setValue(texto);
        mention.syncQuery(texto, cursor);
        // §17.6 — "digitando…" é publicado por quem digita. O teto de 1 / 2 s é
        // aplicado do lado de lá; aqui só o gesto. Campo esvaziado não publica:
        // apagar o rascunho não é digitar.
        if (texto.length > 0) avisarQueEstouDigitando(channel.communityId, channel.id);
      }}
      onCursor={mention.syncQuery}
      onSair={mention.fechar}
      lista={
        mention.selecionado && {
          id: mention.listaId,
          marcada: idDaOpcao(mention.listaId, mention.selecionado),
        }
      }
      onTecla={mention.handleKeyDown}
      minhaUltima={minhaUltima}
      realces={mention.segments}
      onEnviar={handleSend}
      podeEnviar={content !== ""}
      resposta={
        replyTo && {
          nome: <NomeDaRespondida communityId={channel.communityId} respondida={replyTo} />,
          trecho: trechoDe((mensagensDaThread ?? doCanal).find((m) => m.id === replyTo.id)),
        }
      }
      onCancelarResposta={onCancelReply}
      anexo={anexo}
      // §8.6 — o texto é obrigatório (1–4000), com ou sem anexo. Sem esta frase o botão ficava
      // apagado sem motivo.
      faltaNoAnexo={content === "" ? "escreva algo para enviar" : undefined}
      onAnexar={podeAnexar ? () => void anexar() : undefined}
      onRemoverAnexo={limparAnexo}
      sugestoes={
        mention.query && (
          <MentionAutocomplete
            id={mention.listaId}
            candidates={mention.visible}
            selecionado={mention.selecionado}
            query={mention.query.text}
            onSelect={mention.applyMention}
            onHover={mention.selecionar}
          />
        )
      }
    >
      {/* `typing.changed` diz só o canal: na thread, seria dizer que a pessoa escreve ali. */}
      {threadId === undefined && <TypingIndicator channelId={channel.id} communityId={channel.communityId} />}
    </CaixaDeMensagem>
  );
}
