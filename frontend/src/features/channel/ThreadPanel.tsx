import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { MessagesSquare } from "lucide-react";
import { SlidePanel } from "../../components/ui/SlidePanel";
import { useMeuTimeout } from "../../store/meuTimeout";
import { AvisoDeTimeout } from "./CaixaFechada";
import { Composer } from "./Composer";
import { MessageRow } from "./MessageRow";
import { useSetasNasMensagens } from "../mensagens/useSetasNasMensagens";
import { useHasChannelPermission } from "../../store/communityStore";
import {
  comoApagada,
  useChannelMessages,
  THREAD_TEMPORARIA_PREFIXO,
  useThreadForRoot,
  useThreadReplies,
  useThreadLeitura,
  useMessageStore,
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
  const thread = useThreadForRoot(rootMessageId);
  const doCanal = useThreadReplies(channel.id, thread);
  const leitura = useThreadLeitura(thread?.id);
  const hidratarThread = useMessageStore((state) => state.hidratarThread);
  const timeout = useMeuTimeout(channel.communityId);
  // §9 2.1 — sem `send_messages` no canal a caixa sai também daqui: a resposta seria recusada.
  const podeEnviar = useHasChannelPermission(channel.communityId, channel.id, "send_messages");
  // A leitura de `query.thread` NÃO passa por `compose`: ela vem direto do núcleo.
  // Sem estes dois, a resposta antiga que a pessoa acabou de apagar reaparecia
  // inteira ao abrir a thread, e a editada voltava com o texto anterior.
  const overrides = useMessageStore((state) => state.overrides);
  const deletedIds = useMessageStore((state) => state.deletedIds);
  // A raiz de `query.thread` também não passou por `compose`: apagada nesta sessão, ela
  // precisa da mesma marca que o canal já mostra.
  const rootDaLeitura =
    leitura?.root !== undefined && deletedIds.includes(leitura.root.id) ? comoApagada(leitura.root) : leitura?.root;
  const root = messages.find((message) => message.id === rootMessageId) ?? rootDaLeitura;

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

  const respostas = mesclarRespostas(doCanal, leitura?.respostas, overrides, deletedIds);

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
              {readOnly || !podeEnviar || root.deleted || timeout !== null ? "Nenhuma resposta ainda" : "Escreva a primeira resposta"}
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
            />
          ))
        )}
      </MensagensDaThread>

      {!readOnly && podeEnviar && thread && (
        root.deleted === true ? (
          // §9 2.2 regra 3 (emenda de 2026-11-30, B75): o `fold` recusa resposta a thread
          // de raiz apagada (R-8, §6.8). O composer que estava aqui era recusa certa.
          <p className="px-4 pb-4 text-meta text-text-tertiary">
            A mensagem que abriu esta thread foi apagada. As respostas continuam
            aqui, mas a thread não recebe novas.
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
 * O que vem de `query.thread` recebe aqui o MESMO tratamento que `compose` dá à
 * página do canal: o apagado nesta sessão fica marcado (B75) e o override de
 * sessão manda. Ele não passa por
 * `compose` (é outra consulta, e as respostas antigas não estão na janela de 50),
 * então sem esta reconciliação a thread contradizia o canal.
 */
function mesclarRespostas(
  doCanal: Message[],
  daLeitura: Message[] | undefined,
  overrides: Record<string, Partial<Message>>,
  deletedIds: string[],
): Message[] {
  if (daLeitura === undefined || daLeitura.length === 0) return doCanal;
  const apagadas = new Set(deletedIds);
  const porId = new Map(doCanal.map((m) => [m.id, m]));
  for (const m of daLeitura) {
    if (porId.has(m.id)) continue;
    if (apagadas.has(m.id)) {
      porId.set(m.id, comoApagada(m));
      continue;
    }
    const override = overrides[m.id];
    porId.set(m.id, override ? { ...m, ...override } : m);
  }
  return [...porId.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}
