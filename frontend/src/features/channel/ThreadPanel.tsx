import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { MessagesSquare } from "lucide-react";
import { SlidePanel } from "../../components/ui/SlidePanel";
import { mostrarMensagem, useStorageStore } from "../../store/storageStore";
import { useMeuTimeout } from "../../store/meuTimeout";
import { AvisoDeTimeout } from "./CaixaFechada";
import { Composer } from "./Composer";
import { MessageRow } from "./MessageRow";
import { useSetasNasMensagens } from "../mensagens/useSetasNasMensagens";
import { useHasChannelPermission } from "../../store/communityStore";
import {
  comEscritaEmVoo,
  ultimaSoAqui,
  useChannelMessages,
  THREAD_TEMPORARIA_PREFIXO,
  useThreadForRoot,
  useThreadReplies,
  useThreadLeitura,
  useMessageStore,
  useSoAqui,
} from "../../store/messageStore";
import type { Channel, Message } from "../../domain/types";

export interface ThreadPanelProps {
  channel: Channel;
  rootMessageId: string;
  readOnly: boolean;
  onClose: () => void;
}

/**
 * Painel de thread (§9, 2.2) — sub-conversa ancorada numa mensagem raiz, sem
 * poluir o canal principal. Raiz fixada no topo, respostas em ordem
 * cronológica, composer da thread na base.
 *
 * As respostas continuam aparecendo também no canal: é assim que a
 * transcrição de §2 as documenta (a resposta de Ana às 09:43 está no canal e
 * na thread de moderação), então a thread aqui é uma *vista* sobre as
 * mensagens do canal, não um compartimento separado. A leitura de `query.thread`
 * entra como segunda fonte: cobre as respostas fora da janela de 50 do canal —
 * inclusive as de outras instalações — e o total do fio.
 */
export function ThreadPanel({
  channel,
  rootMessageId,
  readOnly,
  onClose,
}: ThreadPanelProps) {
  const messages = useChannelMessages(channel.id);
  const visibilidade = useStorageStore();
  const thread = useThreadForRoot(rootMessageId);
  const doCanal = useThreadReplies(channel.id, thread);
  const leitura = useThreadLeitura(thread?.id);
  const soAqui = useSoAqui(channel.communityId);
  const hidratarThread = useMessageStore((state) => state.hidratarThread);
  const timeout = useMeuTimeout(channel.communityId);
  // §9 2.1 — sem `send_messages` no canal a caixa sai também daqui: a resposta seria recusada.
  const podeEnviar = useHasChannelPermission(channel.communityId, channel.id, "send_messages");
  // A leitura de `query.thread` vem direto do núcleo, sem passar por `compose`.
  const overrides = useMessageStore((state) => state.overrides);
  const root =
    messages.find((message) => message.id === rootMessageId) ??
    (leitura?.root && comEscritaEmVoo(leitura.root, overrides[leitura.root.id]));

  const threadIdReal = thread && !thread.id.startsWith(THREAD_TEMPORARIA_PREFIXO) ? thread.id : undefined;
  useEffect(() => {
    if (threadIdReal !== undefined) hidratarThread(channel.communityId, threadIdReal);
  }, [threadIdReal, channel.communityId, hidratarThread]);

  if (!root) {
    if (threadIdReal !== undefined && leitura === undefined) {
      return (
        <SlidePanel title="Thread" onClose={onClose} width={320}>
          <div className="flex flex-1 items-center justify-center p-8">
            <span className="text-body text-text-tertiary">Carregando thread…</span>
          </div>
        </SlidePanel>
      );
    }
    return null;
  }

  if (!mostrarMensagem(visibilidade, channel.id, root.id, Date.parse(root.timestamp))) {
    return <SlidePanel title="Thread" onClose={onClose} width={320}>
      <p className="p-4 text-meta text-text-secondary">A mensagem inicial está oculta em Armazenamento.</p>
    </SlidePanel>;
  }
  const respostas = mesclarRespostas(doCanal, leitura?.respostas, overrides).filter((m) =>
    mostrarMensagem(visibilidade, channel.id, m.id, Date.parse(m.timestamp)));
  const espera = ultimaSoAqui([root, ...respostas], soAqui);
  const esperaDe = (id: string) => (espera?.id === id ? espera.quantas : undefined);

  return (
    <SlidePanel title="Thread" onClose={onClose} width={320}>
      <MensagensDaThread>
        <div className="border-b border-border-subtle bg-accent-muted-bg/40 py-3">
          <h4 className="mb-2 flex items-center gap-2 px-4 text-meta font-semibold text-accent-readable">
            <MessagesSquare size={15} aria-hidden="true" /> Mensagem original
          </h4>
          <MessageRow
            message={root}
            communityId={channel.communityId}
            groupStart
            readOnly={readOnly}
            onReply={() => undefined}
            naThread
            soAqui={esperaDe(root.id)}
          />
        </div>

        {respostas.length > 0 && (
          <h4 className="flex items-center gap-2 px-4 pb-1 pt-4 text-meta font-semibold text-text-secondary">
            Respostas
            <span className="rounded-full bg-surface-elevated px-2 tabular-nums">{respostas.length}</span>
          </h4>
        )}
        {respostas.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <MessagesSquare
              size={28}
              strokeWidth={1.5}
              aria-hidden="true"
              className="text-text-tertiary"
            />
            <p className="text-body text-text-secondary">
              Nenhuma resposta ainda
            </p>
          </div>
        ) : (
          respostas.map((reply, index) => (
            <MessageRow
              key={reply.id}
              message={reply}
              communityId={channel.communityId}
              groupStart={
                index === 0 || respostas[index - 1].authorId !== reply.authorId
              }
              readOnly={readOnly}
              onReply={() => undefined}
              naThread
              soAqui={esperaDe(reply.id)}
            />
          ))
        )}
      </MensagensDaThread>

      {!readOnly && podeEnviar && thread && (
        root.deleted === true ? (
          // §9 2.2 regra 3 (emenda de 2026-11-30, B75): o `fold` recusa resposta a thread
          // de raiz apagada (R-8, §6.8). O composer que estava aqui era recusa certa.
          <p className="px-4 pb-4 text-meta text-text-tertiary">
            A mensagem que abriu esta thread foi apagada, e ela não recebe novas respostas.
          </p>
        ) : thread.id.startsWith(THREAD_TEMPORARIA_PREFIXO) ? (
          // A criação ainda não foi projetada: responder agora seria op com
          // threadId desconhecida do fold. "Abrindo a thread…" é a verdade.
          <p className="px-4 pb-4 text-meta text-text-tertiary">
            Abrindo a thread…
          </p>
        ) : timeout !== null ? (
          <AvisoDeTimeout timeout={timeout} />
        ) : (
          <Composer
            key={thread.id}
            channel={channel}
            threadId={thread.id}
            mensagensDaThread={[root, ...respostas]}
            placeholder="Responder na thread"
          />
        )
      )}
    </SlidePanel>
  );
}

/** O que rola no painel. À parte porque o painel abre antes de ter mensagens para mostrar. */
function MensagensDaThread({ children }: { children: ReactNode }) {
  const lista = useRef<HTMLDivElement>(null);
  const aoTeclar = useSetasNasMensagens(lista);
  return (
    <div ref={lista} onKeyDown={aoTeclar} className="min-h-0 flex-1 overflow-y-auto pb-4">
      {children}
    </div>
  );
}

/**
 * As duas fontes de respostas — a página do canal (ao vivo por
 * `messages.appended`) e a leitura de `query.thread` (janela completa) —
 * mescladas sem duplicar, na ordem em que o log as aplicou.
 *
 * O que vem de `query.thread` recebe aqui o MESMO tratamento que `compose` dá à página do canal.
 */
function mesclarRespostas(
  doCanal: Message[],
  daLeitura: Message[] | undefined,
  overrides: Record<string, Partial<Message>>,
): Message[] {
  if (daLeitura === undefined || daLeitura.length === 0) return doCanal;
  const porId = new Map(doCanal.map((m) => [m.id, m]));
  for (const m of daLeitura) if (!porId.has(m.id)) porId.set(m.id, comEscritaEmVoo(m, overrides[m.id]));
  // A ordem é a do núcleo; a bolha do que se acabou de escrever ainda não tem lugar nela.
  return [...porId.values()].sort((a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity) || a.timestamp.localeCompare(b.timestamp));
}
