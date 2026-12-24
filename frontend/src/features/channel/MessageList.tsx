import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AlertTriangle, Hash } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { carregarMensagensAnteriores, marcarCanalLido, sincronizarMensagens } from "../../live/sincronizacao";
import { DivisorDeNovas, SeparadorDeDia } from "../mensagens/Divisores";
import { EsqueletoDeMensagens } from "../mensagens/EsqueletoDeMensagens";
import { InicioDaConversa } from "../mensagens/InicioDaConversa";
import { TopoDoHistorico } from "../mensagens/TopoDoHistorico";
import { VoltarAoFim } from "../mensagens/VoltarAoFim";
import { PERTO_DO_TOPO, useRolagemDaConversa } from "../mensagens/useRolagemDaConversa";
import { useSetasNasMensagens } from "../mensagens/useSetasNasMensagens";
import { MessageRow } from "./MessageRow";
import { MESSAGE_GROUP_WINDOW_MS, isSameDay } from "../../lib/format";
import {
  trechoDaTela,
  useChannelMessages,
  useMessageStore,
  useNaoLidasPorThread,
  useThreadRoots,
} from "../../store/messageStore";
import { cn } from "../../lib/cn";
import { useLocalMemberId } from "../../store/communityStore";
import { useIrAteMensagem } from "../../live/irAteMensagem";
import { useToastStore } from "../../store/toastStore";
import { useUiStore } from "../../store/uiStore";
import type { Channel, Message } from "../../domain/types";

const MARCA_DO_CANAL = (
  <span
    className="grid size-16 place-items-center rounded-2xl border border-accent-readable/20 bg-accent-muted-bg text-accent-readable"
    aria-hidden="true"
  >
    <Hash size={32} strokeWidth={1.5} />
  </span>
);

/** §9, 2.1 — canal sem histórico nenhum. */
function ChannelEmptyState({ channel, readOnly }: { channel: Channel; readOnly: boolean }) {
  return (
    <div className="empty-conversation m-auto flex w-full max-w-xl flex-col items-center justify-center px-6 py-8 text-center">
      {MARCA_DO_CANAL}
      <h2 className="mt-5 max-w-full wrap-anywhere text-balance text-heading-1 text-text-primary">
        Este é o início de #{channel.name}
      </h2>
      {channel.topic && (
        <p className="mt-2 max-w-[420px] wrap-anywhere text-body text-text-secondary">{channel.topic}</p>
      )}
      <p className="mt-2 max-w-[420px] text-body text-text-secondary">
        Ninguém enviou mensagem neste canal ainda.
      </p>
      {!readOnly && (
        <Button
          className="mt-5"
          variant="secondary"
          onClick={(event) => event.currentTarget.closest("section")?.querySelector<HTMLTextAreaElement>("textarea[data-compositor]")?.focus()}
        >
          Escrever a primeira mensagem
        </Button>
      )}
    </div>
  );
}

/**
 * Uma mensagem começa um bloco novo quando muda o autor, passam 5 min,
 * vira o dia, ela responde outra mensagem, ou um divisor a separa da
 * anterior (§9, 2.1). Mensagem fixada também fica sozinha: a superfície
 * dela é outra, e agrupar misturaria dois fundos no mesmo bloco.
 */
function startsNewGroup(
  message: Message,
  previous: Message | undefined,
  dividerBetween: boolean,
): boolean {
  if (!previous || dividerBetween) return true;
  if (previous.authorId !== message.authorId) return true;
  if (message.replyToId !== undefined) return true;
  if (message.pinned || previous.pinned) return true;

  const gap =
    new Date(message.timestamp).getTime() -
    new Date(previous.timestamp).getTime();
  return gap >= MESSAGE_GROUP_WINDOW_MS;
}

export interface MessageListProps {
  canCompose?: boolean;
  channel: Channel;
  readOnly: boolean;
  onReply: (message: Message) => void;
}

/**
 * Lista de mensagens em modo leitura (§9, 2.1) — scroll cronológico, com
 * scroll-to-bottom ao entrar no canal. Composer, reações, toolbar de hover e
 * thread entram com o restante de 2.1/2.2.
 */
export function MessageList({ canCompose = true, channel, readOnly, onReply }: MessageListProps) {
  // §11, D12 passo 3: banir remove as mensagens da pessoa do canal. Quem tira é a página de
  // `query.messages` (§18.2, emenda de 2026-12-02, B15): aqui o filtro era pela lista de
  // `query.bans`, que só responde a quem modera — o membro comum continuava vendo tudo.
  const guardadas = useChannelMessages(channel.id);
  const threadRoots = useThreadRoots();
  const naoLidasPorThread = useNaoLidasPorThread(channel.id);
  const highlightedId = useUiStore((state) => state.highlightedMessageId);
  const showToast = useToastStore((state) => state.showToast);
  const euId = useLocalMemberId(channel.communityId);
  // §9 2.1 — a primeira leitura do canal: carregando (skeleton) ou falhou ("Tentar de novo").
  // Sem isto, o canal que não carregou dizia "Ninguém enviou mensagem neste canal ainda".
  const pagina = useMessageStore((state) => state.paginaPorCanal[channel.id]);
  const semPagina = useMessageStore((state) => state.remoteMessages[channel.id] === undefined);
  const [tentando, setTentando] = useState(false);
  const falhou = semPagina && pagina?.estado === "erro" && !tentando;
  const carregando = semPagina && !falhou;
  const historico = pagina?.estado === "ok" ? pagina : undefined;
  const messages = useMemo(() => trechoDaTela(guardadas, pagina), [guardadas, pagina]);

  // A bolha do que acabei de escrever entra no fim da lista: enviar leva até ela. A resposta
  // de thread não conta, porque quem escreve no painel está lendo o canal em outro ponto.
  const ultima = messages.at(-1);
  const enviada =
    ultima !== undefined &&
    ultima.threadId === undefined &&
    ultima.authorId === euId &&
    (ultima.deliveryState === "sending" || ultima.deliveryState === "queued")
      ? ultima.id
      : undefined;
  const rolagem = useRolagemDaConversa({ conversa: channel.id, enviada });
  const { noFim } = rolagem;
  const aoTeclar = useSetasNasMensagens(rolagem.lista);

  /**
   * Chegaram mais mensagens de uma vez do que cabe numa página, e a nova não encosta no trecho
   * da tela. Quem está no fim passa para ela; quem lê mais acima não perde o que está lendo.
   */
  const temAdiante = historico?.adiante !== undefined;
  const irParaAPaginaNova = useMessageStore((state) => state.irParaAPaginaNova);
  function seguirParaAPaginaNova() {
    if (temAdiante && noFim.current) irParaAPaginaNova(channel.id);
  }
  useLayoutEffect(seguirParaAPaginaNova);

  function aoRolar(event: React.UIEvent<HTMLDivElement>) {
    rolagem.aoRolar();
    seguirParaAPaginaNova();
    if (noFim.current) lerSeNoFim();
    if (
      event.currentTarget.scrollTop <= PERTO_DO_TOPO &&
      historico?.temMais === true &&
      historico.anteriores === undefined
    ) {
      void carregarMensagensAnteriores(channel.communityId, channel.id);
    }
  }

  /**
   * §6.15 — o canal aberto, rolado até o fim e com a janela à vista está lido: é o que
   * avança `lastReadSeq` no núcleo. Janela atrás de outra não lê nada — a mensagem que chega
   * aí continua não lida até a pessoa voltar.
   */
  const temNaoLidas = channel.unreadCount > 0 || channel.pendingMentions > 0;
  /** Esta abertura do canal já marcou como lido — ver o corte do divisor, abaixo. */
  const jaLeu = useRef(false);
  function lerSeNoFim() {
    if (semPagina || !noFim.current || !temNaoLidas) return;
    if (document.visibilityState !== "visible" || !document.hasFocus()) return;
    jaLeu.current = true;
    marcarCanalLido(channel.communityId, channel.id);
  }
  const lerRef = useRef(lerSeNoFim);
  lerRef.current = lerSeNoFim;
  // Antes da pintura: a mensagem que chega no canal que se está lendo passa por "não lida"
  // entre o evento e esta leitura, e num efeito comum a lista de canais piscava a cada uma.
  useLayoutEffect(() => {
    lerRef.current();
  }, [channel.id, channel.unreadCount, channel.pendingMentions, semPagina, messages.length]);
  useEffect(() => {
    const aoVoltar = () => lerRef.current();
    window.addEventListener("focus", aoVoltar);
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      window.removeEventListener("focus", aoVoltar);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, []);

  // §8 1.1 / §19.4 — `Esc` com o canal aberto e rolado até o fim marca como lido. Uma camada
  // por `Esc`: com menu, diálogo, autocomplete ou painel aberto, o `Esc` é deles.
  const painelAberto = useUiStore((state) => state.rightPanel !== null);
  useEffect(() => {
    function aoTeclar(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || painelAberto) return;
      if (document.querySelector('[role="dialog"], dialog[open], [role="menu"], [role="listbox"]')) return;
      if (!noFim.current) return;
      marcarCanalLido(channel.communityId, channel.id);
    }
    document.addEventListener("keydown", aoTeclar);
    return () => document.removeEventListener("keydown", aoTeclar);
  }, [channel.communityId, channel.id, painelAberto, noFim]);

  /**
   * O divisor "Novas mensagens" fica onde a leitura parou AO ABRIR o canal: marcar como lido
   * logo em seguida tira o `firstUnreadSeq` do núcleo, e um divisor que o seguisse sumia no
   * mesmo quadro em que apareceu (o mesmo corte congelado da conversa direta, U-33).
   */
  const [corte, setCorte] = useState<{ canal: string; seq: number | undefined }>({
    canal: channel.id,
    seq: channel.firstUnreadSeq,
  });
  if (corte.canal !== channel.id) {
    jaLeu.current = false;
    setCorte({ canal: channel.id, seq: channel.firstUnreadSeq });
  } else if (
    corte.seq === undefined &&
    channel.firstUnreadSeq !== undefined &&
    // A contagem que chegou depois da abertura vale; a mensagem que chega enquanto a pessoa
    // lê no fim, não — ela é lida na hora, e um divisor acima dela seria ruído.
    (!jaLeu.current || !noFim.current)
  ) {
    setCorte({ canal: channel.id, seq: channel.firstUnreadSeq });
  }

  async function tentarDeNovo() {
    setTentando(true);
    try {
      await sincronizarMensagens(channel.communityId, channel.id);
    } finally {
      setTentando(false);
    }
  }

  // Chegando por busca, link ou citação, a mensagem alvo entra em vista (§11, C10 passo 4).
  //
  // Quem traz as páginas até ela é `irAteMensagem`. Se mesmo assim ela não está aqui, isto diz por
  // quê: cair no canal certo sem destaque e sem aviso fazia o link parecer quebrado.
  const paginaFalhou = historico?.anteriores === "falhou";
  const avisadoFora = useRef<string | null>(null);
  const destacado = useRef<string | null>(null);
  useEffect(() => {
    if (!highlightedId) {
      destacado.current = null;
      avisadoFora.current = null;
      return;
    }
    if (destacado.current === highlightedId) return;
    const alvo = document.getElementById(`msg-${highlightedId}`);
    if (alvo !== null) {
      destacado.current = highlightedId;
      alvo.scrollIntoView({ block: "center" });
      alvo.focus({ preventScroll: true });
      avisadoFora.current = null;
      return;
    }
    // Ela pode estar na página nova, que entra aqui: é para lá que a pessoa pediu para ir.
    if (temAdiante) return irParaAPaginaNova(channel.id);
    // Enquanto a página não chegou não há o que afirmar; só depois dela.
    if (messages.length === 0) return;
    if (avisadoFora.current === highlightedId) return;
    avisadoFora.current = highlightedId;
    if (paginaFalhou) showToast("Não foi possível ir até a mensagem. Tente de novo.", "error");
    else showToast("A mensagem é antiga demais para abrir direto. Role para cima até chegar nela.", "warning");
  }, [highlightedId, channel.id, messages, temAdiante, irParaAPaginaNova, paginaFalhou, showToast]);

  const { indoPara, ir } = useIrAteMensagem();
  const irAteCitada = (messageId: string) => ir({ communityId: channel.communityId, channelId: channel.id, messageId });

  const byId = new Map(messages.map((message) => [message.id, message]));
  // Quantas mensagens cada thread tem; a raiz é uma delas (§9, 2.2).
  const threadSizes = new Map<string, number>();
  for (const message of messages) {
    if (!message.threadId) continue;
    threadSizes.set(
      message.threadId,
      (threadSizes.get(message.threadId) ?? 0) + 1,
    );
  }

  const rows: ReactNode[] = [];
  let previous: Message | undefined;

  for (const message of messages) {
    const date = new Date(message.timestamp);
    const newDay =
      previous === undefined || !isSameDay(date, new Date(previous.timestamp));
    // §15.6 `firstUnreadSeq` — o divisor ancora na POSIÇÃO do log, não num id: o id da
    // primeira não lida não existe antes de a página chegar, e o campo de id que estava aqui
    // não tinha escritor nenhum — o divisor nunca aparecia.
    const unreadHere = corte.seq !== undefined && message.seq === corte.seq;

    if (newDay) rows.push(<SeparadorDeDia key={`day-${message.id}`} data={date} />);
    if (unreadHere) rows.push(<DivisorDeNovas key={`unread-${message.id}`} />);

    rows.push(
      <MessageRow
        key={message.id}
        message={message}
        communityId={channel.communityId}
        groupStart={startsNewGroup(message, previous, newDay || unreadHere)}
        repliedTo={message.replyToId ? byId.get(message.replyToId) : undefined}
        readOnly={readOnly}
        onReply={onReply}
        aoIrAteCitada={irAteCitada}
        indoPara={indoPara}
        threadReplies={
          message.threadId &&
          threadRoots.get(message.threadId) === message.id
            ? // §15.6.1 — o total do fio vale sobre a janela carregada: respostas de
              // outras instalações contam mesmo fora da página. Sem campo (bolha
              // otimista), a contagem derivada da lista é o vizinho honesto.
              (message.threadReplyCount ?? (threadSizes.get(message.threadId) ?? 1) - 1)
            : undefined
        }
        threadUnread={
          message.threadId && threadRoots.get(message.threadId) === message.id
            ? naoLidasPorThread[message.threadId]
            : undefined
        }
      />,
    );

    previous = message;
  }

  const vazia = messages.length === 0;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={rolagem.lista}
        onScroll={aoRolar}
        onKeyDown={aoTeclar}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {/* Histórico curto encosta na base, como em qualquer chat — é de lá que a leitura começa e
            é lá que o composer vai encostar. */}
        <div
          ref={rolagem.conteudo}
          className={cn("flex flex-col pb-4", vazia && !carregando ? "flex-1" : "mt-auto")}
        >
          {vazia && falhou ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 py-12 text-center">
              <AlertTriangle size={28} strokeWidth={1.5} aria-hidden="true" className="text-feedback-warning" />
              <p className="max-w-[420px] text-body text-text-secondary" role="alert">
                Não foi possível carregar as mensagens de #{channel.name}.
              </p>
              <Button variant="secondary" size="sm" onClick={() => void tentarDeNovo()}>
                Tentar de novo
              </Button>
            </div>
          ) : vazia && carregando ? (
            <EsqueletoDeMensagens linhas={6} rotulo={`Carregando mensagens de #${channel.name}`} />
          ) : vazia ? (
            <ChannelEmptyState channel={channel} readOnly={readOnly || !canCompose} />
          ) : (
            <>
              {historico !== undefined && (
                <TopoDoHistorico
                  temMais={historico.temMais}
                  anteriores={historico.anteriores}
                  aoCarregar={() => void carregarMensagensAnteriores(channel.communityId, channel.id)}
                >
                  <InicioDaConversa
                    marca={MARCA_DO_CANAL}
                    titulo={`Este é o início de #${channel.name}`}
                    detalhe={channel.topic}
                  />
                </TopoDoHistorico>
              )}
              {rows}
            </>
          )}
        </div>
      </div>

      <VoltarAoFim
        key={channel.id}
        lista={rolagem.lista}
        mensagens={guardadas}
        ultimaDeOutros={guardadas.findLast((m) => m.authorId !== euId)?.id}
        irAoFim={rolagem.irAoFim}
      />
    </div>
  );
}
