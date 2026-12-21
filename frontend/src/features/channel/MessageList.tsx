import { useManterFimVisivel } from "../../lib/useManterFimVisivel";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AlertTriangle, Hash } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { carregarMensagensAnteriores, marcarCanalLido, sincronizarMensagens } from "../../live/sincronizacao";
import { MessageRow } from "./MessageRow";
import {
  MESSAGE_GROUP_WINDOW_MS,
  formatDaySeparator,
  isSameDay,
} from "../../lib/format";
import { useChannelMessages, useMessageStore, useNaoLidasPorThread, useThreadRoots } from "../../store/messageStore";
import { useToastStore } from "../../store/toastStore";
import { useUiStore } from "../../store/uiStore";
import type { Channel, Message } from "../../domain/types";

/** Separador de data — muda o dia (§6). */
function DaySeparator({ label }: { label: string }) {
  return (
    <div className="my-4 flex items-center gap-3 px-4" role="separator">
      <span className="h-px flex-1 bg-border-default" aria-hidden="true" />
      <span className="text-caption text-text-tertiary uppercase">{label}</span>
      <span className="h-px flex-1 bg-border-default" aria-hidden="true" />
    </div>
  );
}

/** Divisor "Novas mensagens" — onde a leitura parou (§6). */
function UnreadDivider() {
  return (
    <div className="mt-4 flex items-center px-4" role="separator">
      <span className="h-px flex-1 bg-feedback-danger" aria-hidden="true" />
      <span className="ml-2 rounded-sm bg-feedback-danger px-1.5 py-px text-caption text-surface-app">
        Novas mensagens
      </span>
    </div>
  );
}

/** §9, 2.1 — canal sem histórico nenhum. */
function ChannelEmptyState({ channel, readOnly }: { channel: Channel; readOnly: boolean }) {
  return (
    <div className="empty-conversation m-auto flex w-full max-w-xl flex-col items-center justify-center px-6 py-8 text-center">
      <span
        className="grid size-16 place-items-center rounded-2xl border border-accent-readable/20 bg-accent-muted-bg text-accent-readable"
        aria-hidden="true"
      >
        <Hash size={32} strokeWidth={1.5} />
      </span>
      <h2 className="mt-5 max-w-full wrap-anywhere text-balance text-heading-1 text-text-primary">
        Este é o início de #{channel.name}
      </h2>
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

/** §9 2.1 — "carregando histórico (skeleton)": linhas no formato da mensagem. */
function MessageSkeleton({ linhas, rotulo }: { linhas: number; rotulo: string }) {
  return (
    <div role="status" aria-label={rotulo} className="flex flex-col gap-5 px-4 py-4">
      {Array.from({ length: linhas }, (_, i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-2 pt-1">
            <Skeleton className="h-3 w-32" />
            <Skeleton className={i % 2 === 0 ? "h-3 w-3/4" : "h-3 w-1/2"} />
          </div>
        </div>
      ))}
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
  const messages = useChannelMessages(channel.id);
  const threadRoots = useThreadRoots();
  const naoLidasPorThread = useNaoLidasPorThread(channel.id);
  const highlightedId = useUiStore((state) => state.highlightedMessageId);
  const showToast = useToastStore((state) => state.showToast);
  const scrollRef = useRef<HTMLDivElement>(null);
  // §9 2.1 — a primeira leitura do canal: carregando (skeleton) ou falhou ("Tentar de novo").
  // Sem isto, o canal que não carregou dizia "Ninguém enviou mensagem neste canal ainda".
  const pagina = useMessageStore((state) => state.paginaPorCanal[channel.id]);
  const semPagina = useMessageStore((state) => state.remoteMessages[channel.id] === undefined);
  const [tentando, setTentando] = useState(false);
  const falhou = semPagina && pagina?.estado === "erro" && !tentando;
  const carregando = semPagina && !falhou;
  const historico = pagina?.estado === "ok" ? pagina : undefined;
  /** Perto do topo pede a página anterior (§9 2.1, "infinite scroll"). */
  const PERTO_DO_TOPO = 200;

  /**
   * Quantos pixels do fim ainda contam como "estou no fim". Uma linha e pouco:
   * o suficiente para o arredondamento do scroll e para quem parou de rolar em
   * cima da última mensagem.
   */
  const PERTO_DO_FIM = 80;
  /**
   * Se a leitura está no fim. Medido no gesto de ROLAR, não depois do render: um
   * efeito de layout já roda com a lista nova no DOM, e mediria a posição de
   * depois — sempre "não está no fim" — em vez da intenção de quem rolou.
   */
  const noFim = useRef(true);
  useManterFimVisivel(scrollRef, noFim);
  /**
   * Distância do fim no último quadro desenhado. Quando a página anterior entra por cima, o
   * que a pessoa lia não pode pular: a distância do fim é o que se preserva.
   */
  const distanciaDoFim = useRef(0);
  const primeiraId = useRef<string | undefined>(undefined);
  function aoRolar(event: React.UIEvent<HTMLDivElement>) {
    const node = event.currentTarget;
    noFim.current = node.scrollHeight - node.scrollTop - node.clientHeight <= PERTO_DO_FIM;
    distanciaDoFim.current = node.scrollHeight - node.scrollTop;
    if (noFim.current) lerSeNoFim();
    if (node.scrollTop <= PERTO_DO_TOPO && historico?.temMais === true && historico.anteriores === undefined) {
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
  useEffect(() => {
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
  }, [channel.communityId, channel.id, painelAberto]);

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

  // Trocar de canal sempre leva ao fim; dentro do canal, só quem já estava lá.
  const canalAnterior = useRef(channel.id);
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const trocouDeCanal = canalAnterior.current !== channel.id;
    canalAnterior.current = channel.id;
    // O efeito dispara a QUALQUER variação de tamanho — inclusive uma mensagem
    // apagada ou o redesenho da fila. Rolar incondicionalmente arrancava quem
    // estava lendo o histórico e o jogava no rodapé sem ter pedido nada.
    if (trocouDeCanal) noFim.current = true;
    const primeira = messages[0]?.id;
    const entrouPorCima =
      !trocouDeCanal &&
      primeiraId.current !== undefined &&
      primeira !== primeiraId.current &&
      messages.some((m) => m.id === primeiraId.current);
    primeiraId.current = primeira;
    if (noFim.current) node.scrollTop = node.scrollHeight;
    else if (entrouPorCima) node.scrollTop = node.scrollHeight - distanciaDoFim.current;
    distanciaDoFim.current = node.scrollHeight - node.scrollTop;
  }, [channel.id, messages]);

  // Chegando por busca ou por link, a mensagem alvo entra em vista (§11, C10 passo 4).
  //
  // O canal carrega a janela de 50 de §23.3; um resultado de busca ou um link de mensagem
  // (`comunidadep2p://m/…`, §3.5) pode apontar para fora dela. Antes, o `?.` engolia esse caso: a pessoa caía no
  // canal certo, sem destaque e sem explicação, achando que o link estava quebrado.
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
    // Enquanto a página não chegou não há o que afirmar; só depois dela.
    if (messages.length === 0) return;
    if (avisadoFora.current === highlightedId) return;
    avisadoFora.current = highlightedId;
    showToast(
      "Esta mensagem está fora do trecho carregado deste canal — role para cima para chegar nela",
      "warning",
    );
  }, [highlightedId, channel.id, messages, showToast]);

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

    if (newDay) {
      rows.push(
        <DaySeparator key={`day-${message.id}`} label={formatDaySeparator(date)} />,
      );
    }
    if (unreadHere) rows.push(<UnreadDivider key={`unread-${message.id}`} />);

    rows.push(
      <MessageRow
        key={message.id}
        message={message}
        communityId={channel.communityId}
        groupStart={startsNewGroup(message, previous, newDay || unreadHere)}
        repliedTo={message.replyToId ? byId.get(message.replyToId) : undefined}
        readOnly={readOnly}
        onReply={onReply}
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

  return (
    <div ref={scrollRef} onScroll={aoRolar} className="flex flex-1 flex-col overflow-y-auto pb-4">
      {messages.length === 0 && falhou ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 py-12 text-center">
          <AlertTriangle size={28} strokeWidth={1.5} aria-hidden="true" className="text-feedback-warning" />
          <p className="max-w-[420px] text-body text-text-secondary" role="alert">
            Não foi possível carregar as mensagens de #{channel.name}.
          </p>
          <Button variant="secondary" size="sm" onClick={() => void tentarDeNovo()}>
            Tentar de novo
          </Button>
        </div>
      ) : messages.length === 0 && carregando ? (
        <div className="mt-auto">
          <MessageSkeleton linhas={6} rotulo={`Carregando mensagens de #${channel.name}`} />
        </div>
      ) : messages.length === 0 ? (
        <ChannelEmptyState channel={channel} readOnly={readOnly || !canCompose} />
      ) : (
        // Histórico curto encosta na base, como em qualquer chat — é de lá
        // que a leitura começa e é lá que o composer vai encostar.
        <div className="mt-auto">
          {historico?.anteriores === "carregando" ? (
            <MessageSkeleton linhas={3} rotulo="Carregando mensagens anteriores" />
          ) : historico?.anteriores === "falhou" ? (
            <div className="flex items-center justify-center gap-2 py-3 text-meta text-text-secondary">
              Não foi possível carregar as mensagens anteriores.
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void carregarMensagensAnteriores(channel.communityId, channel.id)}
              >
                Tentar de novo
              </Button>
            </div>
          ) : historico?.temMais === true ? (
            // O caminho de teclado (§19.4) e o de quem tem página curta demais para rolar.
            <div className="flex justify-center py-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void carregarMensagensAnteriores(channel.communityId, channel.id)}
              >
                Carregar mensagens anteriores
              </Button>
            </div>
          ) : null}
          {rows}
        </div>
      )}
    </div>
  );
}
