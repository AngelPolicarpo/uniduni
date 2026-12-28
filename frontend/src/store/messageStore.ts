import { useMemo } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type { Attachment, AttachmentKind, Message, Reaction, Thread } from "../domain/types";
import { codigoDoErro } from "../ipc/frames";
import type { BolhaDaFila } from "../live/adaptadores";
import { useIdentityStore } from "./identityStore";
import { explicarFalha } from "../live/recusas";
import { useToastStore } from "./toastStore";

/** Número do fio (§7.4.1) → token do domínio; a ordem É a de §13.6. */
const KINDS_DE_FIO: Record<number, AttachmentKind> = {
  0: "image",
  1: "video",
  2: "audio",
  3: "document",
  4: "other",
  5: "other",
};

/**
 * O anexo da PRÓPRIA bolha: nasce local (staging deste membro, §13.2) e já
 * disponibilizado como seed — progresso 100 é a verdade, não otimismo.
 */
function anexoDaBolha(attachment: { nome: string; tamanho: number; kind: number; hash: string }): Attachment {
  return {
    id: attachment.hash.slice(0, 32),
    name: attachment.nome,
    sizeBytes: attachment.tamanho,
    kind: KINDS_DE_FIO[attachment.kind] ?? "other",
    downloadProgress: 100,
  };
}

/**
 * Mensagens da sessão (§9, 2.1 · fluxos C9 e B4) sobre a fonte real.
 *
 * A base (`remoteMessages`/`remoteThreads`) vem do núcleo por `query.messages`/
 * `query.thread`. O que nasce aqui é só a **bolha otimista** do envio: ela existe
 * enquanto a op ainda não foi observada na réplica. O transporte NÃO mora nesta
 * store — quem o injeta é o sincronizador (`configurarEscrita`), porque este
 * módulo não pode conhecer IPC-R; sem canal configurado, enviar falha calado na
 * bolha em vez de fingir confirmação.
 *
 * A durabilidade é da outbox do núcleo (`manifest.db`, §11.2) — não desta store.
 * Por isso nada aqui sobrevive a um reload: ao reabrir, a fila é redesenhada a
 * partir de `query.outbox` (`aplicarFila`), cujo preview existe exatamente para
 * isso (F-16). Persistir bolha no localStorage seria um segundo dono de promessa
 * de entrega, e promessa duplicada é mentira.
 */

/** Id da bolha = `clientRef` que viaja na op e volta em todo desfecho de §15.5. */
function clientRef(): string {
  const buffer = new Uint8Array(8);
  crypto.getRandomValues(buffer);
  return `b-${Array.from(buffer, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * O canal de escrita injetado pelo sincronizador. Cada método devolve o `opId`
 * da op (§15.4 responde `{opId, state}`), ou `{ cancelado: true }`
 * quando o gesto do usuário abortou antes do quadro — cancelar não é falha.
 * Quem resolve `communityId` a partir do canal é o sincronizador; a store não
 * conhece o mapeamento nem o transporte.
 */
export interface CanalDeEscrita {
  enviar(entrada: {
    communityId: string;
    channelId: string;
    content: string;
    mentions: string[];
    replyToId?: string;
    threadId?: string;
    /** §13.7 — o fio recebe o ticketId e NADA mais do anexo. */
    attachment?: { ticketId: string };
    /** Id da bolha otimista; é o `clientRef` de §11.2/F-44. */
    clientRef: string;
  }): Promise<{ opId: string; cancelado?: boolean }>;
  /** §15.1 r. 7 / §11.3 — reenvia o MESMO envelope, mesmo `opId`. */
  reenviar(opId: string): Promise<void>;
  /** §11.7 `message.cancelQueued` — descarta o item na fila ou que falhou. */
  cancelar(opId: string): Promise<void>;
  editar(entrada: { channelId: string; messageId: string; content: string; clientRef: string }): Promise<{ opId: string }>;
  apagar(entrada: { channelId: string; messageId: string; clientRef: string }): Promise<{ opId: string }>;
  fixar(entrada: { channelId: string; messageId: string; pinned: boolean; clientRef: string }): Promise<{ opId: string }>;
  reagir(entrada: { channelId: string; messageId: string; emoji: string; present: boolean; clientRef: string }): Promise<{ opId: string }>;
  abrirThread(entrada: { channelId: string; rootMessageId: string; clientRef: string }): Promise<{ opId: string }>;
  /** §15.6 `query.reactors` (DR-47) — QUEM reagiu; o fio da lista só diz quantos. */
  observarReatores(channelId: string, messageId: string, emoji: string): void;
  /** Hidratação de thread (`query.thread` → respostas além da janela do canal, §15.6). */
  observarThread(communityId: string, threadId: string): void;
  /** §9, 2.2 / §6.15 — abrir o painel É ler: o núcleo zera o contador da thread. */
  marcarThreadLida(communityId: string, threadId: string): void;
}

export interface SendMessageInput {
  communityId: string;
  channelId: string;
  content: string;
  /** Ids de membros/cargos mencionados; `@everyone` usa o id `everyone` — formato do fio. */
  mentions: string[];
  replyToId?: string;
  /** Resposta dentro de uma thread (§9, 2.2). */
  threadId?: string;
  /**
   * Anexo já STAGED (§13.2/§13.7): ao fio vai só o `ticketId`; o resto descreve a
   * bolha otimista — quem descreve o blob para o log é o núcleo, a partir do que
   * ele mesmo escreveu.
   */
  attachment?: { ticketId: string; nome: string; tamanho: number; kind: number; hash: string };
}

const NENHUMA: Message[] = [];

/** Prefixo do id provisório de thread, até a projeção trazer o real (§8.x R-24). */
export const THREAD_TEMPORARIA_PREFIXO = "thr-temp-";

/** Chave de `reatoresPorChip`. O `\u0000` não aparece em id nem em emoji. */
export function chaveDoChip(messageId: string, emoji: string): string {
  return `${messageId}\u0000${emoji}`;
}

/**
 * §9 2.1 — o que se sabe da página do canal além das mensagens: a primeira leitura falhou
 * (`erro`), ou onde continua o histórico (`cursorAnterior`, `temMais`) e se a página anterior
 * está a caminho. Sem entrada = a primeira leitura não voltou ainda (carregando).
 */
export type PaginaDoCanal = { estado: "erro" } | HistoricoDoCanal;

interface HistoricoDoCanal {
  estado: "ok";
  cursorAnterior?: string;
  temMais: boolean;
  anteriores?: "carregando" | "falhou";
  /** O `seq` mais antigo da página nova: abaixo dele, o trecho que se carregou rolando. */
  inicioDaPaginaNova?: number;
  /**
   * O trecho na tela, em `seq`: de `desde` até antes de `ate`. O que a store guarda fora dele
   * está do outro lado de mensagens que ainda não vieram.
   */
  desde?: number;
  ate?: number;
  /** O trecho mais novo, à espera de a pessoa chegar ao fim do que está na tela. */
  adiante?: HistoricoDoCanal;
}

/** Só as mensagens seguidas: a lista não emenda dois trechos que não se encostam. */
export function trechoDaTela(mensagens: Message[], pagina: PaginaDoCanal | undefined): Message[] {
  if (pagina?.estado !== "ok") return mensagens;
  const { desde, ate } = pagina;
  if (desde === undefined && ate === undefined) return mensagens;
  // A bolha do que se acabou de escrever ainda não tem `seq`.
  return mensagens.filter(
    ({ seq }) => seq === undefined || (seq >= (desde ?? 0) && seq < (ate ?? Infinity)),
  );
}

interface MessageState {
  /** Base vinda do núcleo, por canal (§15.6 `query.messages`). */
  remoteMessages: Record<string, Message[]>;
  paginaPorCanal: Record<string, PaginaDoCanal>;
  marcarPagina: (channelId: string, pagina: PaginaDoCanal) => void;
  /** A tela passa ao trecho mais novo, que esperava em `adiante`. */
  irParaAPaginaNova: (channelId: string) => void;
  /** Threads vindas de `query.thread`, por id. */
  remoteThreads: Record<string, Thread>;
  /** Leituras de `query.thread` hidratadas sob demanda — o painel aberto. */
  threadLeituras: Record<string, { root?: Message; respostas: Message[]; total: number | null }>;
  /**
   * Não-lidas por thread (§9, 2.2) — o que `query.thread.unread` responde, **por
   * canal**. Só threads com contador acima de zero entram; ausência é lida.
   *
   * A chave por canal não é organização: o mapa era único e a resposta de CADA
   * canal o substituía inteiro. Trocar de canal depressa deixava a resposta lenta
   * do canal anterior chegar por último e apagar os badges do canal na tela —
   * eles só voltavam com a mensagem seguinte.
   */
  naoLidasPorThread: Record<string, Record<string, number>>;
  aplicarNaoLidasDeThreads: (channelId: string, porThread: Record<string, number>) => void;
  aplicarRemoto: (patch: { remoteMessages?: Record<string, Message[]>; remoteThreads?: Record<string, Thread> }) => void;
  /** Bolhas otimistas desta sessão, por canal. Sai delas só por desfecho. */
  sentByChannel: Record<string, Message[]>;
  /**
   * Bolhas derivadas de `query.outbox` ao reabrir (F-16), por canal. A origem
   * manda: cada sincronização SUBSTITUI o conjunto inteiro — o item que saiu da
   * fila some daqui, porque ou virou mensagem projetada ou saiu com motivo.
   */
  filaPorCanal: Record<string, Message[]>;
  /** O que se mandou fazer com uma mensagem e o núcleo ainda não disse se valeu, por id. */
  overrides: Record<string, Partial<Message>>;
  /** Threads abertas nesta sessão; as que vieram do log estão em `remoteThreads`. */
  createdThreads: Record<string, Thread>;
  /** Quem está digitando agora, por canal (§9, 2.1). */
  typingByChannel: Record<string, string[]>;
  /** Correlação da bolha com a op: `clientRef → opId` (§11.2 `client_ref`). */
  opIdPorRef: Record<string, string>;
  /** Desfecho feliz: `clientRef → messageId` observado na réplica (§11.6 passo 8). */
  aceitasRefs: Record<string, string>;
  /** Última recusa por bolha — o código nomeado de §20, para a linha mostrar. */
  errosPorRef: Record<string, string>;
  /**
   * Por comunidade, as mensagens minhas já gravadas aqui e que ainda não chegaram a ninguém
   * (`community.delivery`): não havia mais ninguém ligado quando as escrevi.
   */
  naoChegaram: Record<string, ReadonlySet<string>>;
  aplicarEntrega: (communityId: string, pendentes: readonly string[]) => void;
  /**
   * Por canal, as que chegaram agora e entraram antes de outras que já estavam na tela
   * (`messages.late`): quem as escreveu estava longe. Sem aviso, ninguém rolaria até elas.
   */
  atrasadasPorCanal: Record<string, readonly string[]>;
  avisarAtrasadas: (channelId: string, messageIds: readonly string[]) => void;
  /** Estas já foram vistas. */
  tirarAtrasadas: (channelId: string, messageIds: readonly string[]) => void;
  /**
   * Quem reagiu, por `messageId\u0000emoji` (§15.6 `query.reactors`).
   *
   * `Reaction.userIds` NÃO responde isso: o fio de §15.6.1 traz só
   * `{emoji, count, mine}`, e o adaptador põe ali no máximo a própria chave. O
   * tooltip que lia essa lista dizia " reagiu com 👍" — nome vazio — para toda
   * reação de outra pessoa.
   */
  reatoresPorChip: Record<string, { total: number; identityIds: string[] }>;
  /**
   * Como desfazer cada escrita de mensagem ainda não aceita, com o rótulo da
   * ação para o aviso. Entra no desfecho de falha e sai no de aceite — uma
   * recusa nunca fica aplicada em silêncio (lição de §58.11/§59).
   */
  undoPorRef: Record<string, { acao: string; desfazer: () => void }>;
  /**
   * Que mensagem — e que campos dela — cada escrita EM VOO sobre registro real
   * está sobrescrevendo otimisticamente. É o que dá fim ao override: aceito na
   * réplica (§11.6 passo 8), o campo volta a ser o da projeção. Sem isto o
   * override era eterno, e uma edição minha mascarava para sempre a edição — ou
   * o tombstone de moderação — que outra pessoa fizesse depois.
   */
  alvoPorRef: Record<string, { messageId: string; channelId: string; campos: ReadonlyArray<keyof Message> }>;
  /**
   * O pedido de envio que originou cada bolha, até o aceite.
   *
   * Sem `opId` — o comando foi recusado, ou a mensagem valeu e deixou de valer (`desfazerAceita`)
   * — não há nada na fila para `message.retry` repetir, e guardar o pedido é o que dá ao "Tentar
   * de novo" o único significado possível ali: enviar de novo.
   */
  envioPorRef: Record<string, SendMessageInput>;

  /** O transporte corrente; `null` é "sem núcleo". Injetado pelo sincronizador. */
  escrita: CanalDeEscrita | null;

  /** Injeção do transporte; `null` devolve ao estado sem núcleo. Idempotente. */
  configurarEscrita(canal: CanalDeEscrita | null): void;
  send: (input: SendMessageInput) => Promise<void>;
  /** Abre thread numa mensagem que ainda não tem — devolve o id (temporário até a projeção). */
  createThread: (rootMessage: Message) => string;
  retrySend: (ref: string) => void;
  /**
   * §11.7 — descarta a própria mensagem que não saiu (`queued`/`failed`). Com `opId`, pede ao
   * núcleo (`message.cancelQueued`); sem, a op nunca chegou à fila e só a bolha existe.
   */
  descartarEnvio: (ref: string) => void;
  /** Tira a bolha de `ref` da tela e esquece o que ela segurava. Idempotente. */
  tirarBolha: (ref: string) => void;
  toggleReaction: (message: Message, emoji: string, userId: string) => void;
  setPinned: (message: Message, pinned: boolean) => void;
  editMessage: (message: Message, content: string) => void;
  deleteMessage: (message: Message) => void;
  setTyping: (channelId: string, identityIds: string[]) => void;

  /* ─── Leitura sob demanda e reconciliação fina — chamadas por telas/sincronizador ─── */

  /** Pede ao sincronizador quem reagiu com um emoji (`query.reactors`). */
  hidratarReatores: (channelId: string, messageId: string, emoji: string) => void;
  /** Guarda o que `query.reactors` respondeu para um chip. */
  aplicarReatores: (messageId: string, emoji: string, reatores: { total: number; identityIds: string[] }) => void;
  /** Pede ao sincronizador a thread projetada (`query.thread`) — painel aberto. */
  hidratarThread: (communityId: string, threadId: string) => void;
  /** Guarda o que `query.thread` respondeu, para a vista mesclar com a página do canal. */
  aplicarThreadRemota: (threadId: string, leitura: { root?: Message; respostas: Message[]; total: number }) => void;
  /** A raiz projetou o `threadId` real: substitui o temporário da criação otimista. */
  assentarThreadReal: (rootMessageId: string, threadIdReal: string) => void;

  /* ─── Desfechos de §15.5 e fila de §15.6 — chamados pelo sincronizador ─── */

  /** `message.accepted` — casa pelo `clientRef` e assenta na posição de `seq`. */
  assentarAceita: (ref: string, messageId: string) => void;
  /** `message.failed` — a bolha fica visível COM o motivo. */
  marcarFalha: (ref: string, motivo: string) => void;
  /**
   * `op.undone` de uma mensagem — ela valia aqui, e a ordem de todos a recusou: quando a escrevi
   * longe dos outros, alguém já tinha excluído o canal ou tirado a minha permissão. A linha saiu
   * do canal, e o texto volta como o de qualquer mensagem que não saiu. `podeReenviar: false` é a
   * que levava um anexo, que teria de ser escolhido de novo.
   */
  desfazerAceita: (messageId: string, entrada: SendMessageInput, motivo: string, podeReenviar: boolean) => void;
  /**
   * Redesenho da fila a partir de `query.outbox`, que se lê uma comunidade por vez: troca o que
   * havia em `canais`, os dela, e não mexe nas pendentes das outras.
   */
  aplicarFila: (bolhas: readonly BolhaDaFila[], canais: ReadonlySet<string>) => void;
  /**
   * O desfecho que o evento não entregou, lido da fila (§11.6, emenda de 2026-09-06).
   *
   * `message.accepted`/`failed` são a via rápida, e ela tem buraco: um `evStale` (§15.1 r. 4)
   * ou um reinício do núcleo no instante errado descartam o quadro, e nada mais casava a bolha
   * com a linha real — ela ficava viva ao lado da mensagem já projetada, duplicada na tela para
   * sempre, ou presa em "enviando" contra uma op morta.
   *
   * `query.outbox` fecha isso sem heurística: a op **saiu** da fila ⇒ foi gravada ⇒ aceite. A op
   * está lá como `failed` ⇒ recusa, com o motivo.
   */
  reconciliarPelaFila: (a: {
    /** Refs que ainda esperam na resposta. */
    vivas: ReadonlySet<string>;
    /** Refs recusados, com o motivo a mostrar. */
    recusadas: ReadonlyArray<{ ref: string; motivo: string }>;
    /** Canais da comunidade consultada — o recorte do que esta resposta pode julgar. */
    canais: ReadonlySet<string>;
  }) => void;
  /**
   * Bolhas de canais que deixaram de existir na réplica local (§18) — devolve
   * quantas caíram, para quem chamou poder avisar em vez de sumir calado.
   */
  descartarCanal: (channelIds: string[]) => number;
  reset: () => void;
}

/**
 * Registra o alvo de uma escrita otimista sobre mensagem real, para o desfecho
 * saber quais campos aposentar. Anda SEMPRE junto de `withOverride` sobre um
 * `message.id` — override sem alvo é override que ninguém recolhe.
 */
function comAlvo(
  state: MessageState,
  ref: string,
  message: Message,
  campos: ReadonlyArray<keyof Message>,
): Pick<MessageState, "alvoPorRef"> {
  return {
    alvoPorRef: {
      ...state.alvoPorRef,
      [ref]: { messageId: message.id, channelId: message.channelId, campos },
    },
  };
}

/** Tira do mapa de alvos o `ref` cujo desfecho já chegou. */
function semAlvo(alvoPorRef: MessageState["alvoPorRef"], ref: string): MessageState["alvoPorRef"] {
  const resto = { ...alvoPorRef };
  delete resto[ref];
  return resto;
}

/**
 * B65 (emenda de 2026-12-01) — a recusa SÍNCRONA de uma escrita com fila só sai por
 * `E_STORAGE_FULL` quando o disco desta máquina não aceitou nem o enfileiramento; o texto do
 * núcleo é inglês ("disk is full") e não é frase para a linha. O resto segue como vinha.
 */
const FALHA_NOMEADA: Readonly<Record<string, string>> = {
  E_STORAGE_FULL: "sem espaço em disco neste computador",
};

function motivoDaFalha(e: unknown): string {
  const codigo = codigoDoErro(e);
  // A tela traduz o código (`explicarFalha`). O texto da exceção é inglês e fica no console.
  if (codigo === "E_INTERNAL") console.warn("[mensagens] falha sem nome:", e);
  return FALHA_NOMEADA[codigo] ?? codigo;
}

/** Remove campos de um override; a chave inteira sai quando não sobra nada. */
function semCampos(
  overrides: Record<string, Partial<Message>>,
  messageId: string,
  campos: ReadonlyArray<keyof Message>,
): Record<string, Partial<Message>> {
  const atual = overrides[messageId];
  if (atual === undefined) return overrides;
  const resto: Partial<Message> = { ...atual };
  for (const campo of campos) delete resto[campo];
  const proximo = { ...overrides };
  if (Object.keys(resto).length === 0) delete proximo[messageId];
  else proximo[messageId] = resto;
  return proximo;
}

/**
 * Uma escrita sobre a mensagem teve desfecho: os campos que ela segurava voltam a ser os do núcleo,
 * menos os que outra, ainda sem desfecho, também segura. Duas reações seguidas são duas escritas no
 * mesmo campo, e o aceite da primeira não pode tirar a segunda da tela.
 */
function soltarCampos(
  state: MessageState,
  ref: string,
  messageId: string,
  campos: ReadonlyArray<keyof Message>,
): Pick<MessageState, "overrides"> {
  const presos = new Set(
    Object.entries(state.alvoPorRef)
      .filter(([outra, alvo]) => outra !== ref && alvo.messageId === messageId)
      .flatMap(([, alvo]) => alvo.campos),
  );
  return { overrides: semCampos(state.overrides, messageId, campos.filter((c) => !presos.has(c))) };
}

/** Estado de entrega efetivo: o override manda sobre o da mensagem. */
function deliveryOf(state: MessageState, message: Message) {
  return state.overrides[message.id]?.deliveryState ?? message.deliveryState;
}

function withOverride(
  state: MessageState,
  id: string,
  patch: Partial<Message>,
): Pick<MessageState, "overrides"> {
  return {
    overrides: {
      ...state.overrides,
      [id]: { ...state.overrides[id], ...patch },
    },
  };
}

/**
 * Reação de um usuário entra ou sai; chip zerado some junto (§18).
 *
 * O contador anda de UM, e não vira `userIds.length`: §15.6.1 manda no fio só
 * `{emoji, count, mine}`, então `userIds` nunca tem quem mais reagiu — derivar o
 * contador dessa lista colapsaria as cinco reações de terceiros para a minha.
 */
function toggled(
  reactions: Reaction[],
  emoji: string,
  userId: string,
): Reaction[] {
  const current = reactions.find((reaction) => reaction.emoji === emoji);
  if (!current) {
    return [...reactions, { emoji, count: 1, userIds: [userId] }];
  }
  const mine = current.userIds.includes(userId);
  const userIds = mine
    ? current.userIds.filter((id) => id !== userId)
    : [...current.userIds, userId];

  return reactions
    .map((reaction) =>
      reaction.emoji === emoji
        ? { ...reaction, userIds, count: reaction.count + (mine ? -1 : 1) }
        : reaction,
    )
    .filter((reaction) => reaction.count > 0);
}

export const useMessageStore = create<MessageState>()((set, get) => {
  /**
   * Despacha uma escrita de mensagem pelo canal injetado. Falha de transporte
   * ou recusa futura do fold caem em `marcarFalha`, que é quem desfaz o
   * otimismo e avisa — o padrão é sempre o mesmo desfecho por evento (§11.1).
   */
  function despachar(
    ref: string,
    chamada: (canal: CanalDeEscrita) => Promise<{ opId: string }>,
  ): void {
    const canal = get().escrita;
    if (canal === null) {
      get().marcarFalha(ref, "E_NO_PORT");
      return;
    }
    chamada(canal)
      .then((r) => set((s) => ({ opIdPorRef: { ...s.opIdPorRef, [ref]: r.opId } })))
      .catch((e: unknown) => get().marcarFalha(ref, motivoDaFalha(e)));
  }

  /**
   * Escrita sobre uma mensagem que já existe: o resultado aparece na hora, e o desfecho dela
   * devolve os campos ao núcleo — com um aviso, se foi recusa.
   */
  function escreverSobre(
    message: Message,
    acao: string,
    mudanca: Partial<Message>,
    chamada: (canal: CanalDeEscrita, clientRef: string) => Promise<{ opId: string }>,
  ): void {
    const ref = clientRef();
    const campos = Object.keys(mudanca) as Array<keyof Message>;
    set((s) => ({
      ...withOverride(s, message.id, mudanca),
      ...comAlvo(s, ref, message, campos),
      undoPorRef: {
        ...s.undoPorRef,
        [ref]: { acao, desfazer: () => set((s2) => soltarCampos(s2, ref, message.id, campos)) },
      },
    }));
    despachar(ref, (canal) => chamada(canal, ref));
  }

  /**
   * O despacho do envio, separado para o "Tentar de novo" de uma bolha SEM
   * `opId` poder repeti-lo. Cancelamento apaga a bolha; falha a deixa visível
   * com o motivo, que é o desfecho de §11.1.
   */
  async function enviarPeloRef(ref: string, entrada: SendMessageInput): Promise<void> {
    const canal = get().escrita;
    if (canal === null) {
      set((state) => ({
        ...withOverride(state, ref, { deliveryState: "failed" }),
        errosPorRef: { ...state.errosPorRef, [ref]: "E_NO_PORT" },
      }));
      return;
    }
    try {
      const r = await canal.enviar({
        communityId: entrada.communityId,
        channelId: entrada.channelId,
        content: entrada.content,
        mentions: entrada.mentions,
        ...(entrada.replyToId !== undefined ? { replyToId: entrada.replyToId } : {}),
        ...(entrada.threadId !== undefined ? { threadId: entrada.threadId } : {}),
        ...(entrada.attachment !== undefined ? { attachment: { ticketId: entrada.attachment.ticketId } } : {}),
        clientRef: ref,
      });
      if (r.cancelado === true) {
        // O gesto abortou antes do quadro: a bolha nunca deveria ter existido.
        set((state) => {
          const envioPorRef = { ...state.envioPorRef };
          delete envioPorRef[ref];
          return {
            sentByChannel: {
              ...state.sentByChannel,
              [entrada.channelId]: (state.sentByChannel[entrada.channelId] ?? []).filter((m) => m.id !== ref),
            },
            envioPorRef,
          };
        });
        return;
      }
      // Com envelope na fila, o retry passa a ser o de §11.3 (o MESMO envelope).
      set((state) => ({ opIdPorRef: { ...state.opIdPorRef, [ref]: r.opId } }));
    } catch (e) {
      set((state) => ({
        ...withOverride(state, ref, { deliveryState: "failed" }),
        errosPorRef: { ...state.errosPorRef, [ref]: motivoDaFalha(e) },
      }));
    }
  }

  return {
  remoteMessages: {},
  paginaPorCanal: {},
  marcarPagina: (channelId, pagina) =>
    set((s) => ({ paginaPorCanal: { ...s.paginaPorCanal, [channelId]: pagina } })),
  irParaAPaginaNova: (channelId) => {
    const atual = get().paginaPorCanal[channelId];
    if (atual?.estado === "ok" && atual.adiante !== undefined) get().marcarPagina(channelId, atual.adiante);
  },
  remoteThreads: {},
  aplicarRemoto: (patch) =>
    set((state) => {
      if (patch.remoteMessages === undefined) return patch;
      // A bolha cuja linha real chegou à base cumpriu o papel dela. Só escondê-la não basta: quando
      // o trecho antigo do canal é esquecido, ela voltaria a aparecer no fim da conversa.
      const sentByChannel = { ...state.sentByChannel };
      const chegaram: string[] = [];
      for (const [channelId, base] of Object.entries(patch.remoteMessages)) {
        const bolhas = sentByChannel[channelId];
        if (bolhas === undefined || bolhas.length === 0 || base === state.remoteMessages[channelId]) continue;
        const presentes = new Set(base.map((m) => m.id));
        const restam = bolhas.filter((m) => !presentes.has(state.aceitasRefs[m.id] ?? ""));
        if (restam.length === bolhas.length) continue;
        sentByChannel[channelId] = restam;
        for (const { id } of bolhas) if (!restam.some((m) => m.id === id)) chegaram.push(id);
      }
      if (chegaram.length === 0) return patch;
      const overrides = { ...state.overrides };
      const opIdPorRef = { ...state.opIdPorRef };
      for (const ref of chegaram) {
        delete overrides[ref];
        delete opIdPorRef[ref];
      }
      return { ...patch, sentByChannel, overrides, opIdPorRef };
    }),
  threadLeituras: {},
  naoLidasPorThread: {},
  aplicarNaoLidasDeThreads(channelId, porThread) {
    set((state) => ({ naoLidasPorThread: { ...state.naoLidasPorThread, [channelId]: porThread } }));
  },
  sentByChannel: {},
  filaPorCanal: {},
  overrides: {},
  createdThreads: {},
  typingByChannel: {},
  opIdPorRef: {},
  aceitasRefs: {},
  errosPorRef: {},
  naoChegaram: {},
  aplicarEntrega: (communityId, pendentes) =>
    set((state) => {
      if (pendentes.length === 0 && state.naoChegaram[communityId] === undefined) return state;
      return { naoChegaram: { ...state.naoChegaram, [communityId]: new Set(pendentes) } };
    }),
  atrasadasPorCanal: {},
  avisarAtrasadas: (channelId, messageIds) =>
    set((state) => ({
      atrasadasPorCanal: {
        ...state.atrasadasPorCanal,
        [channelId]: [...new Set([...(state.atrasadasPorCanal[channelId] ?? []), ...messageIds])],
      },
    })),
  tirarAtrasadas: (channelId, messageIds) =>
    set((state) => {
      const { [channelId]: antes, ...atrasadasPorCanal } = state.atrasadasPorCanal;
      const restam = antes?.filter((id) => !messageIds.includes(id)) ?? [];
      if (restam.length === (antes?.length ?? 0)) return state;
      return { atrasadasPorCanal: restam.length === 0 ? atrasadasPorCanal : { ...atrasadasPorCanal, [channelId]: restam } };
    }),
  reatoresPorChip: {},
  undoPorRef: {},
  alvoPorRef: {},
  envioPorRef: {},

  escrita: null,
  configurarEscrita(canal) {
    set({ escrita: canal });
  },

  async send({ communityId, channelId, content, mentions, replyToId, threadId, attachment }) {
    const ref = clientRef();
    const eu = useIdentityStore.getState().identity;
    const message: Message = {
      id: ref,
      channelId,
      authorId: eu?.id ?? "",
      content,
      timestamp: new Date().toISOString(),
      edited: false,
      pinned: false,
      ...(replyToId !== undefined ? { replyToId } : {}),
      ...(threadId !== undefined ? { threadId } : {}),
      reactions: [],
      attachments: attachment !== undefined ? [anexoDaBolha(attachment)] : [],
      mentions,
      // Verdade provisória: a op ainda nem foi enfileirada. Os estados seguintes
      // vêm da outbox — nunca de um temporizador desta store.
      deliveryState: "sending",
    };

    set((state) => ({
      sentByChannel: {
        ...state.sentByChannel,
        [channelId]: [...(state.sentByChannel[channelId] ?? []), message],
      },
      // Sem `opId`, este pedido é a única forma de tentar de novo.
      envioPorRef: {
        ...state.envioPorRef,
        [ref]: { communityId, channelId, content, mentions, ...(replyToId !== undefined ? { replyToId } : {}), ...(threadId !== undefined ? { threadId } : {}), ...(attachment !== undefined ? { attachment } : {}) },
      },
    }));

    await enviarPeloRef(ref, { communityId, channelId, content, mentions, ...(replyToId !== undefined ? { replyToId } : {}), ...(threadId !== undefined ? { threadId } : {}), ...(attachment !== undefined ? { attachment } : {}) });
  },

  createThread: (rootMessage) => {
    // R-24 — uma thread por raiz; já existindo (real ou em criação), é ela.
    if (rootMessage.threadId !== undefined && !rootMessage.threadId.startsWith(THREAD_TEMPORARIA_PREFIXO)) {
      return rootMessage.threadId;
    }
    const tempId = `${THREAD_TEMPORARIA_PREFIXO}${crypto.randomUUID().slice(0, 8)}`;
    const ref = clientRef();
    set((state) => ({
      createdThreads: {
        ...state.createdThreads,
        [tempId]: {
          id: tempId,
          rootMessageId: rootMessage.id,
          channelId: rootMessage.channelId,
        },
      },
      overrides: {
        ...state.overrides,
        [rootMessage.id]: { ...state.overrides[rootMessage.id], threadId: tempId },
      },
      ...comAlvo(state, ref, rootMessage, ["threadId"]),
      undoPorRef: {
        ...state.undoPorRef,
        [ref]: {
          acao: "abrir a thread",
          desfazer: () =>
            useMessageStore.setState((s) => {
              const createdThreads = { ...s.createdThreads };
              delete createdThreads[tempId];
              let overrides = s.overrides;
              if (overrides[rootMessage.id]?.threadId === tempId) {
                const resto = { ...overrides[rootMessage.id] };
                delete resto.threadId;
                overrides = { ...overrides, [rootMessage.id]: resto };
              }
              return { createdThreads, overrides };
            }),
        },
      },
    }));
    despachar(ref, (canal) =>
      canal.abrirThread({ channelId: rootMessage.channelId, rootMessageId: rootMessage.id, clientRef: ref }),
    );
    return tempId;
  },

  retrySend: (ref) => {
    const state = get();
    const opId = state.opIdPorRef[ref];
    if (opId === undefined) {
      // Sem `opId` não há nada na fila para repetir: foi recusada na entrada. Aqui "tentar de
      // novo" só pode significar ENVIAR de novo.
      const entrada = state.envioPorRef[ref];
      if (entrada === undefined) return;
      set((s) => ({
        ...withOverride(s, ref, { deliveryState: "sending" }),
        errosPorRef: Object.fromEntries(Object.entries(s.errosPorRef).filter(([id]) => id !== ref)),
      }));
      void enviarPeloRef(ref, entrada);
      return;
    }
    set((s) => ({
      ...withOverride(s, ref, { deliveryState: "sending" }),
      errosPorRef: Object.fromEntries(Object.entries(s.errosPorRef).filter(([id]) => id !== ref)),
    }));
    void get()
      .escrita?.reenviar(opId)
      .catch((e: unknown) => {
        set((s) => ({
          ...withOverride(s, ref, { deliveryState: "failed" }),
          errosPorRef: { ...s.errosPorRef, [ref]: motivoDaFalha(e) },
        }));
      });
  },

  descartarEnvio: (ref) => {
    const state = get();
    const opId = state.opIdPorRef[ref];
    if (opId === undefined) {
      get().tirarBolha(ref);
      return;
    }
    const canal = state.escrita;
    if (canal === null) {
      useToastStore.getState().showToast(`Não foi possível descartar: ${explicarFalha("E_NO_PORT")}.`, "error");
      return;
    }
    canal
      .cancelar(opId)
      .then(() => get().tirarBolha(ref))
      .catch((e: unknown) => {
        const codigo = codigoDoErro(e);
        useToastStore
          .getState()
          .showToast(
            codigo === "E_NOT_FOUND"
              ? "A mensagem já saiu daqui e não pode mais ser descartada."
              : `Não foi possível descartar: ${explicarFalha(motivoDaFalha(e))}.`,
            "error",
          );
      });
  },

  tirarBolha: (ref) => {
    set((s) => {
      const sentByChannel: Record<string, Message[]> = {};
      for (const [canal, bolhas] of Object.entries(s.sentByChannel)) {
        sentByChannel[canal] = bolhas.filter((m) => m.id !== ref);
      }
      const filaPorCanal: Record<string, Message[]> = {};
      for (const [canal, bolhas] of Object.entries(s.filaPorCanal)) {
        filaPorCanal[canal] = bolhas.filter((m) => m.id !== ref);
      }
      const envioPorRef = { ...s.envioPorRef };
      delete envioPorRef[ref];
      const opIdPorRef = { ...s.opIdPorRef };
      delete opIdPorRef[ref];
      const errosPorRef = { ...s.errosPorRef };
      delete errosPorRef[ref];
      return { sentByChannel, filaPorCanal, envioPorRef, opIdPorRef, errosPorRef };
    });
  },

  toggleReaction: (message, emoji, userId) => {
    // A reação sem desfecho ainda manda sobre a que o núcleo mostrou.
    const base = get().overrides[message.id]?.reactions ?? message.reactions;
    const present = !(base.find((r) => r.emoji === emoji)?.userIds.includes(userId) ?? false);
    escreverSobre(message, "reagir à mensagem", { reactions: toggled(base, emoji, userId) }, (canal, clientRef) =>
      canal.reagir({ channelId: message.channelId, messageId: message.id, emoji, present, clientRef }),
    );
  },

  setPinned: (message, pinned) =>
    escreverSobre(message, pinned ? "fixar a mensagem" : "desafixar a mensagem", { pinned }, (canal, clientRef) =>
      canal.fixar({ channelId: message.channelId, messageId: message.id, pinned, clientRef }),
    ),

  editMessage: (message, content) =>
    escreverSobre(message, "editar a mensagem", { content, edited: true }, (canal, clientRef) =>
      canal.editar({ channelId: message.channelId, messageId: message.id, content, clientRef }),
    ),

  deleteMessage: (message) =>
    escreverSobre(message, "apagar a mensagem", { deleted: true }, (canal, clientRef) =>
      canal.apagar({ channelId: message.channelId, messageId: message.id, clientRef }),
    ),

  setTyping: (channelId, identityIds) =>
    set((state) => ({
      typingByChannel: { ...state.typingByChannel, [channelId]: identityIds },
    })),

  assentarAceita(ref, messageId) {
    const alvo = get().alvoPorRef[ref];
    set((state) => {
      // Aceite descarta o rollback: observado na réplica, não há o que desfazer.
      const undoPorRef = { ...state.undoPorRef };
      delete undoPorRef[ref];
      const base = {
        aceitasRefs: { ...state.aceitasRefs, [ref]: messageId },
        errosPorRef: Object.fromEntries(Object.entries(state.errosPorRef).filter(([id]) => id !== ref)),
        envioPorRef: Object.fromEntries(Object.entries(state.envioPorRef).filter(([id]) => id !== ref)),
        undoPorRef,
        alvoPorRef: semAlvo(state.alvoPorRef, ref),
      };
      if (alvo === undefined) {
        // `ref` de bolha própria: ela some quando a linha real entra na base, e até
        // lá o override de entrega é o que a mantém "sent" em vez de piscar.
        return { ...base, ...withOverride(state, ref, { deliveryState: "sent" }) };
      }
      // Escrita sobre mensagem real: o otimismo cumpriu o papel dele. Aposenta os
      // campos que ele segurava — daqui em diante manda a projeção, e é ela que
      // carrega a edição, o tombstone, a fixação ou a reação de QUALQUER pessoa (§11.6 passo 8).
      return { ...base, ...soltarCampos(state, ref, alvo.messageId, alvo.campos) };
    });
  },

  marcarFalha(ref, motivo) {
    const undo = get().undoPorRef[ref];
    set((state) => ({ alvoPorRef: semAlvo(state.alvoPorRef, ref) }));
    if (undo !== undefined) {
      // Escrita sobre mensagem real (editar/apagar/fixar/reagir/thread): a recusa
      // desfaz o otimismo e avisa nomeado — nunca fica aplicada em silêncio.
      undo.desfazer();
      useToastStore.getState().showToast(`Não foi possível ${undo.acao}: ${explicarFalha(motivo)}.`, "error");
      set((state) => {
        const undoPorRef = { ...state.undoPorRef };
        delete undoPorRef[ref];
        return { undoPorRef };
      });
      return;
    }
    set((state) => ({
      ...withOverride(state, ref, { deliveryState: "failed" }),
      errosPorRef: { ...state.errosPorRef, [ref]: motivo },
    }));
  },

  desfazerAceita(messageId, entrada, motivo, podeReenviar) {
    set((state) => {
      const { channelId } = entrada;
      const bolhas = state.sentByChannel[channelId] ?? [];
      // A que se escreveu nesta sessão pode ainda estar na lista; as outras voltam como bolha nova.
      const ref = bolhas.find((m) => state.aceitasRefs[m.id] === messageId)?.id ?? clientRef();
      const { [ref]: _aceita, ...aceitasRefs } = state.aceitasRefs;
      const { [ref]: _op, ...opIdPorRef } = state.opIdPorRef;
      const base = state.remoteMessages[channelId];
      const escrita = base?.find((m) => m.id === messageId);
      return {
        ...withOverride(state, ref, { deliveryState: "failed" }),
        aceitasRefs,
        opIdPorRef,
        errosPorRef: { ...state.errosPorRef, [ref]: motivo },
        envioPorRef: podeReenviar ? { ...state.envioPorRef, [ref]: entrada } : state.envioPorRef,
        ...(escrita === undefined
          ? {}
          : { remoteMessages: { ...state.remoteMessages, [channelId]: base!.filter((m) => m !== escrita) } }),
        ...(bolhas.some((m) => m.id === ref)
          ? {}
          : {
              sentByChannel: {
                ...state.sentByChannel,
                [channelId]: [
                  ...bolhas,
                  {
                    id: ref,
                    channelId,
                    authorId: useIdentityStore.getState().identity?.id ?? "",
                    content: entrada.content,
                    timestamp: escrita?.timestamp ?? new Date().toISOString(),
                    edited: false,
                    pinned: false,
                    ...(entrada.replyToId !== undefined ? { replyToId: entrada.replyToId } : {}),
                    ...(entrada.threadId !== undefined ? { threadId: entrada.threadId } : {}),
                    reactions: [],
                    attachments: [],
                    mentions: entrada.mentions,
                    deliveryState: "failed" as const,
                  },
                ],
              },
            }),
      };
    });
  },

  hidratarReatores(channelId, messageId, emoji) {
    get().escrita?.observarReatores(channelId, messageId, emoji);
  },

  aplicarReatores(messageId, emoji, reatores) {
    set((state) => ({ reatoresPorChip: { ...state.reatoresPorChip, [chaveDoChip(messageId, emoji)]: reatores } }));
  },

  hidratarThread(communityId, threadId) {
    get().escrita?.observarThread(communityId, threadId);
    // Abrir o painel É o ato de leitura (§6.15): o contador zera no núcleo e a
    // reconsulta que ele dispara tira o badge do chip.
    get().escrita?.marcarThreadLida(communityId, threadId);
  },

  aplicarThreadRemota(threadId, leitura) {
    set((state) => ({ threadLeituras: { ...state.threadLeituras, [threadId]: leitura } }));
  },

  assentarThreadReal(rootMessageId, threadIdReal) {
    set((state) => {
      const temp = Object.values(state.createdThreads).find(
        (t) => t.rootMessageId === rootMessageId && t.id.startsWith(THREAD_TEMPORARIA_PREFIXO),
      );
      if (temp === undefined || temp.id === threadIdReal) return {};
      const createdThreads = { ...state.createdThreads };
      delete createdThreads[temp.id];
      createdThreads[threadIdReal] = { ...temp, id: threadIdReal };
      let overrides = state.overrides;
      if (overrides[rootMessageId]?.threadId === temp.id) {
        overrides = { ...overrides, [rootMessageId]: { ...overrides[rootMessageId], threadId: threadIdReal } };
      }
      return { createdThreads, overrides };
    });
  },

  aplicarFila(bolhas, canais) {
    set((state) => {
      const filaPorCanal = { ...state.filaPorCanal };
      // A fila pode chegar antes da estrutura: o canal da bolha também é desta leitura.
      for (const channelId of [...canais, ...bolhas.map((b) => b.channelId)]) delete filaPorCanal[channelId];
      const opIdPorRef = { ...state.opIdPorRef };
      const errosPorRef = { ...state.errosPorRef };
      let overrides = state.overrides;
      for (const b of bolhas) {
        // Já observada na réplica: a linha real vem por `query.messages`.
        if (state.aceitasRefs[b.ref] !== undefined) continue;
        opIdPorRef[b.ref] = b.opId;
        // Quem sabe se ela espera ou foi recusada é a fila, e não o que a tela supunha.
        overrides = semCampos(overrides, b.ref, ["deliveryState"]);
        if (b.erro === undefined || b.deliveryState === "queued") delete errosPorRef[b.ref];
        else errosPorRef[b.ref] = b.erro;
        const lista = filaPorCanal[b.channelId] ?? [];
        filaPorCanal[b.channelId] = [
          ...lista,
          {
            id: b.ref,
            channelId: b.channelId,
            authorId: useIdentityStore.getState().identity?.id ?? "",
            content: b.content,
            // §15.6 `enqueuedAt` — o instante REAL do enfileiramento. A época zero
            // que ficava aqui punha a conversa reaberta sob um separador de 1970.
            timestamp: b.timestamp,
            edited: false,
            pinned: false,
            reactions: [],
            attachments: [],
            mentions: [],
            deliveryState: b.deliveryState,
          },
        ];
      }
      return { filaPorCanal, opIdPorRef, errosPorRef, overrides };
    });
  },

  reconciliarPelaFila({ vivas, recusadas, canais }) {
    /** A bolha ou o otimismo que este `ref` ainda segura na tela. */
    const temOtimismo = (ref: string): boolean => {
      const s = get();
      if (s.alvoPorRef[ref] !== undefined) return true;
      for (const channelId of canais) {
        const bolhas = [...(s.sentByChannel[channelId] ?? []), ...(s.filaPorCanal[channelId] ?? [])];
        if (bolhas.some((m) => m.id === ref)) return true;
      }
      return false;
    };

    for (const { ref, motivo } of recusadas) {
      const s = get();
      if (s.aceitasRefs[ref] !== undefined || s.errosPorRef[ref] !== undefined) continue;
      if (temOtimismo(ref)) get().marcarFalha(ref, motivo);
    }

    const s = get();
    const recusados = new Set(recusadas.map((r) => r.ref));
    /** Saiu da fila sem recusa: foi gravada. */
    const sumiu = (ref: string): boolean =>
      s.opIdPorRef[ref] !== undefined &&
      s.aceitasRefs[ref] === undefined &&
      !vivas.has(ref) &&
      !recusados.has(ref);

    // (a) escritas sobre mensagem real (editar/fixar/reagir/apagar/thread): o aceite
    // aposenta o override e o rollback, exatamente como faria `message.accepted`.
    for (const [ref, alvo] of Object.entries(s.alvoPorRef)) {
      if (!canais.has(alvo.channelId) || !sumiu(ref)) continue;
      get().assentarAceita(ref, alvo.messageId);
    }

    // (b) bolhas próprias: a linha real já está (ou estará, pelo `query.messages` do mesmo
    // resync) na base do canal. A bolha some — mantê-la era a duplicata.
    const orfas = new Set<string>();
    for (const channelId of canais) {
      for (const bolha of get().sentByChannel[channelId] ?? []) {
        if (sumiu(bolha.id)) orfas.add(bolha.id);
      }
    }
    if (orfas.size === 0) return;
    set((state) => {
      const sentByChannel: Record<string, Message[]> = { ...state.sentByChannel };
      for (const channelId of canais) {
        const lista = sentByChannel[channelId];
        if (lista === undefined) continue;
        const restante = lista.filter((m) => !orfas.has(m.id));
        if (restante.length === lista.length) continue;
        sentByChannel[channelId] = restante;
      }
      const overrides = { ...state.overrides };
      const envioPorRef = { ...state.envioPorRef };
      const opIdPorRef = { ...state.opIdPorRef };
      for (const ref of orfas) {
        delete overrides[ref];
        delete envioPorRef[ref];
        delete opIdPorRef[ref];
      }
      return {
        sentByChannel,
        overrides,
        envioPorRef,
        opIdPorRef,
        errosPorRef: Object.fromEntries(
          Object.entries(state.errosPorRef).filter(([id]) => !orfas.has(id)),
        ),
      };
    });
  },

  descartarCanal: (channelIds) => {
    if (channelIds.length === 0) return 0;
    const alvos = new Set(channelIds);
    // A que se escreveu nesta sessão está nas duas listas: conta-se o `ref`.
    const caidas = new Set<string>();
    set((state) => {
      const sentByChannel: Record<string, Message[]> = {};
      const filaPorCanal: Record<string, Message[]> = {};
      for (const [channelId, messages] of Object.entries(state.sentByChannel)) {
        if (alvos.has(channelId)) {
          for (const { id } of messages) caidas.add(id);
          continue;
        }
        sentByChannel[channelId] = messages;
      }
      for (const [channelId, messages] of Object.entries(state.filaPorCanal)) {
        if (alvos.has(channelId)) {
          for (const { id } of messages) caidas.add(id);
          continue;
        }
        filaPorCanal[channelId] = messages;
      }
      // O canal não existe mais: a fila dele nunca mais será julgada para estas escritas.
      const envioPorRef = Object.fromEntries(
        Object.entries(state.envioPorRef).filter(([, envio]) => !alvos.has(envio.channelId)),
      );
      // Quem exclui o canal já diz quantas não saíram: a leitura seguinte da fila não repete.
      const opIdPorRef = Object.fromEntries(Object.entries(state.opIdPorRef).filter(([ref]) => !caidas.has(ref)));
      const errosPorRef = Object.fromEntries(Object.entries(state.errosPorRef).filter(([ref]) => !caidas.has(ref)));
      return { sentByChannel, filaPorCanal, envioPorRef, opIdPorRef, errosPorRef };
    });
    return caidas.size;
  },

  reset: () =>
    set({
      sentByChannel: {},
      filaPorCanal: {},
      overrides: {},
      createdThreads: {},
      threadLeituras: {},
      naoLidasPorThread: {},
      typingByChannel: {},
      opIdPorRef: {},
      aceitasRefs: {},
      errosPorRef: {},
      naoChegaram: {},
      atrasadasPorCanal: {},
      reatoresPorChip: {},
      undoPorRef: {},
      alvoPorRef: {},
      envioPorRef: {},
    }),
  };
});

/* ─── Seletores ──────────────────────────────────────────────────── */

/** A linha que fica no lugar de uma mensagem apagada (§8.4.1): sem conteúdo, fixação, reação nem anexo. */
function comoApagada(message: Message): Message {
  return { ...message, deleted: true, content: "", pinned: false, reactions: [], attachments: [] };
}

/**
 * A mensagem como a tela a mostra, com o que se mandou fazer com ela e ainda não teve desfecho. A que
 * se mandou apagar fica marcada, como o núcleo a mostrará (B75): sumindo, a conversa fecharia um
 * buraco que os outros veem aberto.
 */
export function comEscritaEmVoo(message: Message, override: Partial<Message> | undefined): Message {
  if (override === undefined) return message;
  if (override.deleted === true) return comoApagada(message);
  return { ...message, ...override };
}

/**
 * Histórico do canal: base do núcleo, depois as bolhas derivadas da outbox e as
 * da sessão, com os overrides aplicados.
 *
 * Uma bolha cujo `clientRef` já tem `messageId` observado SOME quando a linha
 * real chega à base — é o assentamento de §11.6 passo 8 (casa pelo `clientRef`,
 * posiciona pela ordem do log). Antes disso ela continua visível como "sent",
 * para a mensagem não piscar entre o evento e a reconsulta.
 *
 * A composição fica num `useMemo` sobre referências estáveis, não dentro do
 * seletor: aplicar override cria objeto novo a cada chamada, e nem
 * `useShallow` salva disso — ele compara elemento a elemento por referência
 * (a mesma armadilha que derrubou o autocomplete de menção).
 */
/** Exportado para o teste exercitar a mescla sem renderizar (hooks exigem React). */
export function compose(
  channelIds: string[],
  sentByChannel: Record<string, Message[]>,
  filaPorCanal: Record<string, Message[]>,
  overrides: Record<string, Partial<Message>>,
  remoteMessages: Record<string, Message[]>,
  aceitasRefs: Record<string, string>,
): Message[] {
  const out: Message[] = [];

  for (const channelId of channelIds) {
    const base = remoteMessages[channelId] ?? NENHUMA;
    const presentes = new Set(base.map((m) => m.id));
    // As duas bolhas do MESMO `clientRef` são uma só linha: a da sessão nasceu no
    // envio (com instante, anexo e menções) e a da fila é o redesenho de
    // `query.outbox` sobre o mesmo item. Concatenar sem mesclar duplicava a
    // mensagem na tela — e com a mesma chave de lista — durante todo o tempo em
    // que o item ficasse enfileirado.
    const daFila = new Map((filaPorCanal[channelId] ?? []).map((m) => [m.id, m]));
    const bolhas: Message[] = [];
    for (const bolha of sentByChannel[channelId] ?? []) {
      const fila = daFila.get(bolha.id);
      daFila.delete(bolha.id);
      // A fila é quem sabe o estado de entrega (§11.3); o resto é da bolha viva.
      bolhas.push(fila === undefined ? bolha : { ...bolha, deliveryState: fila.deliveryState });
    }
    for (const restante of daFila.values()) bolhas.push(restante);
    // As que só a fila tem são de antes de reabrir: sem isto, a escrita agora ficava acima delas.
    bolhas.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

    const vivas = bolhas.filter((bolha) => {
      const aceitada = aceitasRefs[bolha.id];
      return aceitada === undefined || !presentes.has(aceitada);
    });
    for (const message of [...base, ...vivas]) out.push(comEscritaEmVoo(message, overrides[message.id]));
  }
  return out;
}

export function useChannelMessages(channelId: string): Message[] {
  // Só o deste canal: a mensagem que chega em outro não refaz esta lista.
  const enviadas = useMessageStore((state) => state.sentByChannel[channelId] ?? NENHUMA);
  const naFila = useMessageStore((state) => state.filaPorCanal[channelId] ?? NENHUMA);
  const base = useMessageStore((state) => state.remoteMessages[channelId] ?? NENHUMA);
  const overrides = useMessageStore((state) => state.overrides);
  const aceitasRefs = useMessageStore((state) => state.aceitasRefs);

  return useMemo(
    () => compose([channelId], { [channelId]: enviadas }, { [channelId]: naFila }, overrides, { [channelId]: base }, aceitasRefs),
    [channelId, enviadas, naFila, overrides, base, aceitasRefs],
  );
}

/**
 * Thread ancorada numa mensagem (§9, 2.2). As do log vivem em `remoteThreads`;
 * as abertas nesta sessão, em `createdThreads`. Procura nas duas.
 */
export function useThreadForRoot(
  rootMessageId: string | undefined,
): Thread | undefined {
  const created = useMessageStore((state) => state.createdThreads);
  const remotas = useMessageStore((state) => state.remoteThreads);
  return useMemo(() => {
    if (!rootMessageId) return undefined;
    const match = (thread: Thread): boolean => thread.rootMessageId === rootMessageId;
    return Object.values(created).find(match) ?? Object.values(remotas).find(match);
  }, [created, remotas, rootMessageId]);
}

/**
 * Mapa `threadId → rootMessageId`. O indicador "N respostas" só pode
 * aparecer sob a raiz: a resposta também carrega o `threadId`, e sem esta
 * distinção ela anunciaria uma thread que não ancora.
 */
export function useThreadRoots(): Map<string, string> {
  const created = useMessageStore((state) => state.createdThreads);
  const remotas = useMessageStore((state) => state.remoteThreads);
  return useMemo(
    () =>
      new Map(
        [...Object.values(remotas), ...Object.values(created)].map((thread) => [
          thread.id,
          thread.rootMessageId,
        ]),
      ),
    [created, remotas],
  );
}

const SEM_NAO_LIDAS: Record<string, number> = {};

/** §9, 2.2 — as não-lidas das threads DESTE canal; a referência só muda com o fio. */
export function useNaoLidasPorThread(channelId: string): Record<string, number> {
  return useMessageStore((state) => state.naoLidasPorThread[channelId] ?? SEM_NAO_LIDAS);
}

/** Respostas de uma thread, em ordem cronológica, sem a mensagem raiz. */
export function useThreadReplies(
  channelId: string,
  thread: Thread | undefined,
): Message[] {
  const messages = useChannelMessages(channelId);
  return useMemo(
    () =>
      thread
        ? messages.filter(
            (message) =>
              message.threadId === thread.id &&
              message.id !== thread.rootMessageId,
          )
        : [],
    [messages, thread],
  );
}

/** A leitura de `query.thread` de uma thread, quando já veio. */
export function useThreadLeitura(
  threadId: string | undefined,
): { root?: Message; respostas: Message[]; total: number | null } | undefined {
  return useMessageStore((state) =>
    threadId === undefined ? undefined : state.threadLeituras[threadId],
  );
}

/** Quem reagiu com um emoji, se `query.reactors` já respondeu por este chip. */
export function useReatores(
  messageId: string,
  emoji: string,
): { total: number; identityIds: string[] } | undefined {
  return useMessageStore((state) => state.reatoresPorChip[chaveDoChip(messageId, emoji)]);
}

export function useTypingIn(channelId: string): string[] {
  return useMessageStore(
    useShallow((state) => state.typingByChannel[channelId] ?? []),
  );
}

const NENHUM_ID: ReadonlySet<string> = new Set();

/** As mensagens minhas desta comunidade que ainda não chegaram a ninguém. */
export function useSoAqui(communityId: string): ReadonlySet<string> {
  return useMessageStore((state) => state.naoChegaram[communityId] ?? NENHUM_ID);
}

/** Quantas são. */
export function useNaoChegaram(communityId: string): number {
  return useMessageStore((state) => state.naoChegaram[communityId]?.size ?? 0);
}

/**
 * Onde dizer que ainda não chegaram: numa lista, só sob a última delas. São sempre as mais novas
 * que escrevi, e repetir a frase em cada uma encheria a conversa de quem escreve sem ninguém online.
 */
export function ultimaSoAqui(mensagens: readonly Message[], soAqui: ReadonlySet<string>): { id: string; quantas: number } | null {
  if (soAqui.size === 0) return null;
  const minhas = mensagens.filter((m) => soAqui.has(m.id) && m.deleted !== true);
  const ultima = minhas.at(-1);
  return ultima === undefined ? null : { id: ultima.id, quantas: minhas.length };
}

const NENHUMA_ATRASADA: readonly string[] = [];

/** As que entraram no meio deste canal e a pessoa ainda não foi ver. */
export function useAtrasadas(channelId: string): readonly string[] {
  return useMessageStore((state) => state.atrasadasPorCanal[channelId] ?? NENHUMA_ATRASADA);
}

/**
 * Quantas mensagens deste canal ainda não foram gravadas — a contagem honesta de fila: bolhas da
 * sessão e da outbox em `queued`/`sending`, exceto as já aceitas.
 */
export function contaPendentes(state: MessageState, channelId: string): number {
  // A que se escreveu nesta sessão está nas duas listas (ver `compose`): conta-se o `ref`.
  const refs = [...(state.sentByChannel[channelId] ?? []), ...(state.filaPorCanal[channelId] ?? [])]
    .filter(
      (message) =>
        state.aceitasRefs[message.id] === undefined &&
        (deliveryOf(state, message) === "queued" ||
          deliveryOf(state, message) === "sending"),
    )
    .map((message) => message.id);
  return new Set(refs).size;
}
