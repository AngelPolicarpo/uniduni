/**
 * Esquemas de resposta de `backend-v2.md` §15.6, transcritos.
 *
 * Regra deste arquivo: **nenhum campo que a tabela não declare**. Onde a tela precisaria de
 * algo que a tabela fechada não tem, o campo fica ausente e a falta vira pendência
 * registrada — precedente de §46–§57. Estes tipos NÃO são os de `src/domain/types.ts`: lá
 * está o modelo que as telas consomem, com nomes e enums próprios (`position` em vez de
 * `rank`, cor por token). A tradução é de `live/adaptadores.ts`.
 */

export type Key = string;
export type Ms = number;
export type Cursor = string;
export type Rank = string;

export interface UserRef {
  key: Key;
  displayName: string;
  handle: string;
  avatarColor: string;
  /**
   * §6.4.2 (emenda de 2026-12-08) — cor livre `0x00RRGGBB`; presente, vale no lugar de
   * `avatarColor`. E o id da foto, cujos bytes vêm de `query.avatarImage`.
   */
  avatarRgb?: number;
  avatarImageId?: string;
  nickname?: string;
  /** §6.1 L-5 — marcada pelo `fold` desde §57. */
  collision: boolean;
}

/**
 * §15.6 — como está a ligação com as outras pessoas de uma comunidade. Não há computador de
 * quem os outros dependam: a pergunta é se há **alguém** ligado.
 *
 * - `joining`: pedi para entrar, e ninguém que possa me aceitar respondeu ainda;
 * - `opening`: lendo o que está no disco;
 * - `searching`: procurando alguém;
 * - `connected`: há gente ligada;
 * - `alone`: ninguém mais está ligado agora. Dá para ler e escrever: chega quando alguém voltar;
 * - `elsewhere`: esta conta passou a escrever em outro computador;
 * - `incompatible`: quem está ligado usa uma versão mais nova do app, e as duas não se entendem;
 * - `ended`: a comunidade foi encerrada;
 * - `removed`: não faço mais parte dela;
 * - `failed`: o que está no disco não abriu.
 */
export type ConnectionStatus =
  | "joining"
  | "opening"
  | "searching"
  | "connected"
  | "alone"
  | "elsewhere"
  | "incompatible"
  | "ended"
  | "removed"
  | "failed";

export interface ConnectionDto {
  status: ConnectionStatus;
  /** Com quantas pessoas se fala direto agora. */
  peers: number;
  /** Só enquanto alcança o que os outros já têm. */
  syncing?: { done: number; total: number };
  /** Alguém usa uma versão mais antiga: o que se escreve aqui não chega a essa pessoa. */
  outdatedPeers?: number;
  /** Só em `failed`: o código do que aconteceu. */
  reason?: string;
}

/** `query.connection` — a ligação, até onde a ordem já não muda, e o que só existe aqui. */
export interface ConnectionDetail extends ConnectionDto {
  seq: number;
  confirmedSeq: number;
  /** Mensagens minhas que ainda não chegaram a ninguém. */
  undelivered: string[];
}

export type CorePhase =
  | "boot"
  | "awaiting-identity"
  | "opening"
  | "ready"
  | "draining"
  | "stopped";

export interface CoreStatus {
  phase: CorePhase;
  epoch: number;
  coreVersion: string;
  opVersion: number;
  manifestSchemaVersion: number;
  viewSchemaVersion: number;
  keystore: "secure" | "insecure-fallback";
  buildChannel: "prod" | "dev";
  /**
   * §15.6 (emenda de 2026-12-01, B65) — `full`: uma escrita falhou por falta de espaço e o
   * núcleo parou de gravar até o disco ter folga; `recovering`: a folga voltou e o núcleo está
   * saindo para reabrir o armazenamento (§15.2). Ausente em núcleo anterior à emenda.
   */
  storage?: EstadoDoEspaco;
}

export type EstadoDoEspaco = "ok" | "full" | "recovering";

/** §6.1 — `offline` NUNCA é publicado; ausência é que significa offline. */
export type Presence = "online" | "idle" | "dnd" | "invisible";

export interface IdentityDto {
  key: Key;
  displayName: string;
  handle: string;
  avatarColor: string;
  avatarRgb?: number;
  avatarImageId?: string;
  presence: Presence;
  createdAt: Ms;
}

export interface UnreadDto {
  count: number;
  mentions: number;
}

export interface CommunityListItem {
  room?: { leader: string; activity: number; mutedVoice: string[]; mutedText: string[] };
  id: string;
  name: string;
  iconEmoji?: string;
  iconColor: number;
  /** §6.4.2 (emenda de 2026-12-24) — a imagem; os bytes vêm de `query.avatarImage`. */
  iconImageId?: string;
  memberCount: number;
  /** Fui eu quem criou: é um cargo, e o único que pode encerrar a comunidade. */
  isFounder: boolean;
  connection: ConnectionDto;
  unread: UnreadDto;
  notificationLevel: string;
  endedAt?: Ms;
  /**
   * §18.4 passo 5 — por que esta réplica é histórica. Presente = modo somente leitura, e a
   * comunidade continua no rail justamente para poder dizê-lo. `by`/`reason` ficam em
   * `query.selfModeration`, que é onde a auditoria mora.
   */
  removedReason?: "banned" | "kicked" | "unauthorized" | "left";
  /** §18.4 passo 6 — quando a cópia local sai sozinha (`REMOVED_RETENTION_DAYS`). */
  retainUntil?: Ms;
  /**
   * §11.4 — quanto o relógio deste computador está adiantado (positivo) ou atrasado (negativo) em
   * relação ao dos outros. Só vem quando a diferença é grande o bastante para avisar.
   */
  clockSkewMs?: Ms;
}

/** `query.community` — a ficha. As não lidas e o nível de aviso são da lista, e não daqui. */
export interface CommunityDetail {
  id: string;
  name: string;
  iconEmoji?: string;
  iconColor: number;
  iconImageId?: string;
  /** §6.2 — ausente quando a comunidade nunca teve descrição. */
  description?: string;
  createdAt: Ms;
  memberCount: number;
  endedAt?: Ms;
  /** Quem criou. */
  founder: UserRef;
  isFounder: boolean;
  myPermissions: string[];
  myRoleIds: string[];
  myTopRank: Rank;
  connection: ConnectionDto;
}

export interface ChannelDto {
  id: string;
  name: string;
  type: number;
  topic?: string;
  rank: Rank;
  /** §6.7 — JÁ RESOLVIDO para quem perguntou: é a regra do núcleo, não um palpite da tela. */
  readOnly: boolean;
  /**
   * §15.6 (emenda de 2026-09-06) — os cargos silenciados, crus. Existe para a tela de
   * edição do canal reabrir a escolha de quem pode postar; NÃO é a fonte do gate de UI,
   * que é `readOnly`.
   */
  readOnlyForRoleIds: string[];
  muted: boolean;
  unread: UnreadDto;
  firstUnreadSeq?: number;
  /** Quem está na sala agora: quantas pessoas, e as cinco primeiras. */
  voice?: { count: number; firstKeys: Key[] };
  /** §6.6 (emenda de 2026-08-28) — o core já aplica os defaults de §6.6. */
  speechMode: number;
  queueTurnSeconds: number;
  /** §6.6 (emenda de 2026-12-01, B38) — limite de participantes; ausente = sem limite. */
  maxParticipants?: number;
  /**
   * §15.6 (emenda de 2026-12-11, §9.6). Opcionais aqui porque um núcleo anterior à emenda não
   * os manda; ausentes, o canal é tratado como sincronizado e o gate cai na união dos cargos.
   */
  permissionsSynced?: boolean;
  /** A lista própria, vazia quando sincronizado. */
  overwrites?: OverwriteDto[];
  /** O efetivo de quem pergunta **neste canal** (§9.6, passos 1–6). */
  myPermissions?: string[];
}

/** §15.6 (emenda de 2026-12-11) — uma entrada de cargo, com os nomes de §9.1. */
export interface OverwriteDto {
  roleId: string;
  allow: string[];
  deny: string[];
}

export interface CategoryDto {
  id: string;
  name: string;
  rank: Rank;
  collapsed: boolean;
  channels: ChannelDto[];
  /** §15.6 (emenda de 2026-12-11) — a lista que os canais sincronizados seguem. */
  overwrites?: OverwriteDto[];
}

export interface StructureDto {
  categories: CategoryDto[];
}

/** §13.2 — `kind` do anexo é numérico no fio; o rótulo é da UI. */
export type BlobState = string;

/**
 * O que `blob.stage` devolve (§15.4) — que **não** é o `AttachmentDto` das queries.
 *
 * O stage descreve bytes que acabaram de ser escritos no core de blobs local: não há estado
 * de download, nem pares, nem `revealMode` (nada foi revelado). Tipá-lo como `AttachmentDto`
 * era uma mentira antiga que só apareceu quando o DTO ganhou campo obrigatório novo.
 */
export interface StagedAttachmentDto {
  blobsCoreKey: Key;
  blobId: { byteOffset: number; blockOffset: number; blockLength: number; byteLength: number };
  name: string;
  sizeBytes: number;
  kind: number;
  hash: string;
}

export interface AttachmentDto {
  blobsCoreKey: Key;
  blobId: { byteOffset: number; blockOffset: number; blockLength: number; byteLength: number };
  name: string;
  sizeBytes: number;
  kind: number;
  hash: string;
  state: BlobState;
  progress: number;
  /**
   * §13.6 regra 1 (emenda de 2026-09-05) — `open` = pode abrir pelo handler do SO e mostrar
   * na pasta; `folder` = só mostrar na pasta; `none` = nem uma coisa nem outra (executável,
   * regra 2). Decidido pelo núcleo, pela extensão REAL — nunca pelo `kind` acima, que é
   * declarado por quem enviou.
   */
  revealMode: "open" | "folder" | "none";
  localPath?: string;
}

export interface MessageDto {
  id: string;
  seq: number;
  channelId: string;
  author: UserRef;
  /** `null` quando tombstonada (§15.6.1). */
  content: string | null;
  authorTs: Ms;
  hostTs: Ms;
  clockSkewed: boolean;
  editedAt?: Ms;
  pinned: boolean;
  /**
   * §15.6.1 — a citação sobrevive à remoção do alvo (`excerpt: null`, `deleted: true`), e
   * `author` fica ausente quando a citada não está projetada aqui.
   */
  replyTo?: {
    messageId: string;
    author?: UserRef;
    excerpt: string | null;
    deleted: boolean;
    /** §18.2 (emenda de 2026-12-02, B15) — a citada está oculta por ban; `excerpt` vem `null`. */
    hiddenByBan: boolean;
  };
  threadId?: string;
  /** A thread de que ela faz parte, como resposta ou como a mensagem que a abriu. */
  thread?: { threadId: string; rootMessageId: string; replyCount: number };
  mentions: { identityKeys: Key[]; roleIds: string[]; everyone: boolean };
  mentionsMe: boolean;
  reactions: ReactionDto[];
  attachment?: AttachmentDto;
  deleted: boolean;
  hiddenByBan: boolean;
  /** §3.5 / §15.6.1 (emenda de 2026-11-30) — o MSGREF de `uniduni://m/<MSGREF>`. */
  ref: string;
}

export interface ReactionDto {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface MessagesPage {
  messages: MessageDto[];
  nextCursor?: Cursor;
  hasMore: boolean;
}

export interface MemberEntry extends UserRef {
  /** §6.1 — ausente em quem está desligado, ou não quer ser visto. */
  presence?: Presence;
  joinedAt: Ms;
  /**
   * TODOS os cargos ativos do membro, `rank` DESC — não só o do grupo (§15.6, emenda de
   * 2026-09-06). §9.2 define permissão efetiva como UNIÃO dos cargos e R-3 exige o cargo
   * base dentro de `member.setRoles`: com um cargo só, a tela escondia ação autorizada e
   * mandava `setRoles` sem o base.
   */
  roleIds: string[];
}

export interface MembersPage {
  groups: Array<{
    roleId: string;
    roleName: string;
    roleColor: string;
    roleColorRgb?: number;
    rank: Rank;
    members: MemberEntry[];
  }>;
  offlineCount: number;
  total: number;
  nextCursor?: Cursor;
}

/**
 * §11 — a fila é curta: o que se escreve é gravado na hora no registro da própria pessoa. Fica
 * nela só o que ainda não dá para gravar (a comunidade ainda abre, ou esta conta escreve noutro
 * computador) e o que a regra recusou.
 */
export type OutboxItemState = "queued" | "failed";

export interface OutboxItem {
  opId: string;
  clientRef?: string;
  communityId: string;
  channelId?: string;
  channelName?: string;
  /** O nome da ação, como `message.edit`. */
  kind: string;
  state: OutboxItemState;
  /**
   * §15.6 (emenda de 2026-09-05) — quando a ação entrou na fila local. É o carimbo da bolha
   * redesenhada por F-16: sem este campo a linha nascia em 1970.
   */
  enqueuedAt: Ms;
  lastError?: string;
  /** Ausente quando o que está guardado não se deixa ler. */
  preview?: { content?: string; emoji?: string; targetMessageId?: string };
}

export interface OutboxDto {
  items: OutboxItem[];
  counts: { queued: number; failed: number };
}

/**
 * Os sete desfechos de §12.3 (`inviteResolve`), transcritos da união normativa — §12.5 fixa
 * o que cada um vaza: `banned`/`ended`/`used` levam só o nome; `invalid`/`unreachable` nada; só
 * `ok` carrega contagem e quem convidou.
 */
export type InvitePreview =
  | {
      status: "ok";
      community: {
        privateRoom?: true;
        id: string;
        name: string;
        iconEmoji?: string;
        iconColor: number;
        memberCount: number;
      };
      invitedBy: { key: string; displayName: string; handle: string };
    }
  | { status: "banned"; communityName: string }
  | {
      status: "already-member";
      community: { id: string; name: string; iconEmoji?: string; iconColor: number; privateRoom?: true };
    }
  | { status: "invalid" }
  /** Já entrei por este convite uma vez, e saí: para voltar é preciso outro. */
  | { status: "used"; communityName: string }
  | { status: "ended"; communityName: string }
  | { status: "unreachable"; hint?: string };

export type ResolvedMessageLink =
  | { status: "ok"; communityId: string; channelId: string; messageId: string; seq: number }
  | { status: "not-member"; communityId: string }
  // §15.6 (emenda de 2026-08-22): sem projeção da op ninguém sabe o canal, e o campo fica
  // AUSENTE. Declará-lo obrigatório fazia a tela indexar mapas com `undefined`.
  | { status: "not-synced"; communityId: string }
  | { status: "deleted" }
  | { status: "malformed" };

/* ─── Eventos de §15.5 que esta fatia escuta ─────────────────────────────────── */

export interface EvPresenceChanged {
  communityId: string;
  /** Só quem mudou. */
  entries: Array<{ identityKey: Key; status: Presence; lastSeenAt: Ms }>;
  /** Quem se desligou, ou deixou de querer ser visto. */
  removed: Key[];
}

export interface EvTypingChanged {
  communityId: string;
  channelId: string;
  identityKeys: Key[];
}

export interface EvMessagesAppended {
  communityId: string;
  channelId: string;
  fromSeq: number;
  toSeq: number;
  hasMention: boolean;
}

/** O que escrevi está gravado no meu registro. */
export interface EvMessageAccepted {
  opId: string;
  clientRef: string | null;
  messageId: string;
  seq: number;
  channelId: string | null;
}

/** A regra recusou o que escrevi. */
export interface EvMessageFailed {
  opId: string;
  clientRef: string | null;
  code: string;
  terminal: boolean;
}

/** Uma ação minha valeu aqui, e a ordem de todos a recusou: alguém fez antes algo que a impede. */
export interface EvOpUndone {
  communityId: string;
  /** O nome da ação, como `message.send`. */
  kind: string;
  messageId: string | null;
  channelId: string | null;
  code: string;
  /** Só em `message.send`: o que estava escrito, para a tela devolver. */
  written?: { content: string; mentions: string[]; replyToId?: string; threadId?: string; hasAttachment: boolean };
}

/** O que escrevi há mais que um instante e ainda não chegou a ninguém. A lista é inteira. */
export interface EvDelivery {
  communityId: string;
  pending: string[];
}

/** A ordem mudou daqui para a frente: quem mostra o canal relê. */
export interface EvMessagesReordered {
  communityId: string;
  channelId: string;
  fromSeq: number;
}

/** Mensagens que chegaram agora e entraram antes de outras já lidas. */
export interface EvMessagesLate {
  communityId: string;
  channelId: string;
  messageIds: string[];
}

export interface EvConnectionChanged extends ConnectionDto {
  communityId: string;
}

/** Entrei, e quem me recebeu sumiu com o pedido: a vaga não valeu. */
export interface EvJoinFailed {
  communityId: string;
  code: string;
}

/** A contagem inteira de um canal, ou de uma thread (que não diz de que canal é). */
export type EvUnreadChanged =
  | {
      communityId: string;
      channelId: string;
      unreadCount: number;
      pendingMentions: number;
      /** Ausente quando não há nada por ler. */
      firstUnreadSeq?: number;
    }
  | { communityId: string; threadId: string; unreadCount: number };

/* ─── Cargos, membros e moderação (§15.6) ────────────────────────────────────── */

export interface RoleDto {
  id: string;
  name: string;
  color: string;
  /** §6.4.2 (emenda de 2026-12-08) — cor livre; presente, vale no lugar de `color`. */
  colorRgb?: number;
  rank: Rank;
  permissions: string[];
  mentionable: boolean;
  isFounder: boolean;
  isDefault: boolean;
  memberCount: number;
}

export interface MemberDetail extends UserRef {
  /** §6.1 — ausente significa offline; `offline` nunca é publicado. */
  presence?: Presence;
  roleIds: string[];
  roles: Array<{ id: string; name: string; color: string; colorRgb?: number; rank: Rank }>;
  joinedAt: Ms;
  banned: boolean;
  timeoutUntil?: Ms;
  /** Affordances já decididas pelo núcleo sobre a hierarquia (§8.4.1) — a UI não recalcula. */
  canModerate: boolean;
  canKick: boolean;
  canBan: boolean;
  canTimeout: boolean;
  canSetRoles: boolean;
  storageUsedBytes: number;
}

export interface Pagina<T> {
  items: T[];
  nextCursor?: Cursor;
  hasMore: boolean;
}

export interface BanItem {
  target: UserRef;
  by: UserRef;
  at: Ms;
  reason?: string;
}

export interface TimeoutItem {
  target: UserRef;
  by: UserRef;
  at: Ms;
  until: Ms;
  reason?: string;
  expired: boolean;
}

export interface AuditItem {
  id: string;
  seq: number;
  type: string;
  targetId?: string;
  targetKey?: Key;
  targetLabel: string | null;
  by: UserRef;
  byLabel: string;
  reason?: string;
  at: Ms;
  /** Ainda pode ser desfeita por algo que outra pessoa fez antes, e que não chegou aqui. */
  confirming?: boolean;
}

export interface InviteItem {
  invitePublicKey: Key;
  /** Delta U-04 — só nos criados nesta instalação. */
  code?: string;
  codeAvailable: boolean;
  label?: string;
  createdBy: UserRef;
  createdAt: Ms;
  expiresAt?: Ms;
  maxUses?: number;
  uses: number;
  revokedAt?: Ms;
}

export interface SelfModeration {
  banned: boolean;
  bannedAt?: Ms;
  kicked: boolean;
  timeoutUntil?: Ms;
  byLabel?: string;
  reason?: string;
}

/* ─── Threads, fixados, arquivos e links (§15.6) ─────────────────────────────── */

export interface ThreadDto {
  root: MessageDto;
  replies: MessageDto[];
  nextCursor?: Cursor;
  replyCount: number;
  participants: UserRef[];
  unread: { count: number };
}

export interface FileItem {
  messageId: string;
  at: Ms;
  author: UserRef;
  attachment: AttachmentDto;
}

export interface LinkItem {
  messageId: string;
  at: Ms;
  author: UserRef;
  url: string;
  /** §15.6.1 emenda — hostname, não registrable domain: PSL muda e §8.0 proíbe. */
  host: string;
}

export interface ReactorsDto {
  total: number;
  users: UserRef[];
}

/* ─── Busca (§23.1) ──────────────────────────────────────────────────────────── */

export interface SearchArgs {
  communityId: string;
  query: string;
  /** §23.1 enumera `date` e `kind`; valor fora da lista é recusado pela fronteira (B21). */
  filters?: { authorKey?: Key; channelId?: string; date?: "today" | "7d" | "30d"; kind?: "attachment" | "pinned" | "link" };
  scopeChannelId?: string;
  limitPerGroup?: number;
}

/**
 * Transcrição do fio real de `query.search` (`core/src/l2/search/service.ts`).
 * A mensagem NÃO é o `MessageDto` completo: o FTS devolve o hit com o snippet
 * pronto e os campos que a ordenação/destaque precisam.
 */
export interface SearchMessageHitDto {
  id: string;
  seq: number;
  channelId: string;
  channelName: string;
  authorKeyHex: Key;
  content: string;
  /** Trecho com o casamento — derivado no núcleo, porque o FTS é contentless. */
  snippet: string;
  authorTs: Ms;
  hostTs: Ms;
  clockSkewed: boolean;
  editedAt: Ms | null;
  pinned: boolean;
  threadId: Key | null;
}

export interface SearchChannelHitDto {
  id: string;
  name: string;
  type: number;
  categoryId: string;
}

export interface SearchMemberHitDto {
  identityKeyHex: Key;
  displayName: string;
  nickname: string | null;
}

export interface SearchResult {
  messages: SearchMessageHitDto[];
  channels: SearchChannelHitDto[];
  members: SearchMemberHitDto[];
  partial: boolean;
  /** `catching-up`: o histórico ainda está chegando. `offline`: não há ninguém ligado. */
  partialReason?: "catching-up" | "offline";
}

/* ─── Threads (§15.6 emenda de 2026-08-25, fecha o §9 2.2) ───────────────────── */

export interface ThreadUnreadItem {
  threadId: Key;
  rootMessageId: string;
  channelId: string;
  unreadCount: number;
}

/* ─── Preferências locais (§15.6, fecha RT-02) ───────────────────────────────── */

/**
 * Quando este computador leva a chamada de duas pessoas que não conseguem se ligar direto:
 * só nas salas em que estou, também quando estou fora delas, ou nunca.
 */
export type AjudaNasChamadas = "sala" | "sempre" | "nunca";

export interface PreferencesDto {
  device: {
    microphoneId?: string;
    cameraId?: string;
    outputId?: string;
    inputVolume: number;
    outputVolume: number;
  };
  notifications: { enabled: boolean; byCommunity: Array<{ communityId: string; level: string }> };
  channels: Array<{ channelId: string; muted: boolean }>;
  participantVolumes: Array<{ communityId: string; identityKey: Key; volume: number }>;
  /**
   * `backend-v2.md` §17.2 (emenda de 2026-12-01, B29) e §25.5 (U-21) — o que a aba Rede
   * desenha. `servers` é a lista CONFIGURADA, preenchida mesmo desligada (a tela nomeia quem
   * deixou de ser contatado); `source: "env"` trava a chave. `nonDefault` são as chaves de
   * rede fora do default por ambiente ou flag.
   */
  network: {
    thirdPartyStun: { enabled: boolean; servers: string[]; source: "default" | "user" | "env" };
    nonDefault: string[];
    callHelp: AjudaNasChamadas;
    /**
     * §25.6/U-22 e §24.5/L-18 — só as comunidades com algo a mostrar: quantas ações com
     * assinatura falsa chegaram. Não valeram para ninguém.
     */
    integrity: Array<{ communityId: string; badSignature: number }>;
    /**
     * §27.2 (emenda de 2026-12-01, B82) — `config.invalid`: o valor pedido fora da faixa ou
     * ilegível, o que valeu e de onde veio (`env` ou `file`, o `config.json`).
     */
    invalidConfig: Array<{ key: string; given: string; used: string; source: "env" | "file" }>;
  };
}

/* ─── Eventos adicionais de §15.5 que estas telas escutam ────────────────────── */

export interface EvBlobProgress {
  blobsCoreKey: Key;
  /** §15.5 emenda de 2026-08-22 — nas linhas de blob o id viaja como hex. */
  blobIdHex: string;
  progress: number;
  bytesDownloaded: number;
  /** Quantas pessoas ligadas têm o arquivo inteiro. */
  peers: number;
}

export interface EvMessageUpdated {
  communityId: string;
  messageId: string;
  channelId: string;
  fields: string[];
}

/* ─── Conversa direta (§31.16.3) ─────────────────────────────────────────────── */

export type DmConvState = "pending-out" | "pending-in" | "accepted" | "blocked" | "left";

export type DmSync =
  | "synced"
  | "catching-up"
  | "stalled"
  | "peer-offline"
  | "unauthorized"
  | "forked"
  | "desynced";

/**
 * §31.16.3 — **sem `collision`**: numa conversa de dois não há conjunto em que colidir. O
 * `handle` (§6.1) é derivado da chave e sempre exibido junto do nome — é a mitigação (a) de
 * L-5, e aqui ela é mais forte, porque para falar com alguém é preciso JÁ ter a chave dele.
 */
export interface DmPeerRef {
  key: Key;
  displayName: string;
  handle: string;
  avatarColor: number;
  avatarRgb?: number;
  avatarImageId?: string;
}

/**
 * §31.16.3 `query.sharedCommunities` (emenda de 2026-12-10) — uma comunidade aberta nesta
 * conta em que a pessoa é membro ativo, com o nome que ela usa lá. O predicado é o de §31.9
 * regra 5: "em comum" na tela e a política `shared-community` nunca discordam.
 */
export interface SharedCommunity {
  communityId: string;
  name: string;
  displayName: string;
  nickname?: string;
}

/** §31.16.3 — a reação já traz quem reagiu: numa conversa direta são no máximo dois. */
export interface DmReactionDto extends ReactionDto {
  reactors: DmPeerRef[];
}

export interface DmMessageDto {
  id: string;
  ordSum: number;
  /** Qual registro do autor ela é, contado desde 1. É por ele que se diz até onde se leu (`readUpTo`). */
  authorSeq: number;
  conversationId: string;
  author: DmPeerRef;
  /** `null` quando tombstonada (A26). */
  content: string | null;
  ts: Ms;
  clockSkewed: boolean;
  ackAhead: boolean;
  editedAt?: Ms;
  replyTo?: { messageId: string; author: DmPeerRef; excerpt: string | null; deleted: boolean };
  reactions: DmReactionDto[];
  attachment?: AttachmentDto & { ownerKey: Key };
  deleted: boolean;
}

export interface DmConversationItem {
  activity?: number;
  conversationId: string;
  peer: DmPeerRef;
  state: DmConvState;
  sync: DmSync;
  unread: { count: number };
  lastMessage?: { ordSum: number; ts: Ms; excerpt: string | null; author: DmPeerRef };
  /** Só em `pending-in`: quantos registros do par já chegaram (teto de §31.9). */
  pendingRecords?: number;
}

export interface DmConversationDetail {
  conversationId: string;
  peer: DmPeerRef;
  state: DmConvState;
  sync: DmSync;
  lag: number;
  deliveredUpTo: number;
  selfInvalid: boolean;
  peerInvalid: boolean;
  partialInterpretation: boolean;
  blockedAt?: Ms;
  retainUntil?: Ms;
  /**
   * §31.18 `P2P_DM_STORAGE_WARN_BYTES` (emenda de 2026-12-01, B82) — presente quando o que
   * esta conversa ocupa nesta máquina passou do limiar. A tela avisa e oferece bloquear ou
   * esquecer; o núcleo **não trunca** nada.
   */
  storageWarning?: { bytes: number };
}

export interface DmMessagesPage {
  messages: DmMessageDto[];
  /** `base64url({ordSum, authorKey, id})`, opaco (§31.16.3). */
  nextCursor?: string;
  hasMore: boolean;
  sync: DmSync;
  /** Até que mensagem da outra pessoa já se leu, como `authorSeq`: a seguinte dela abre "Novas mensagens" (**U-33**). */
  readUpTo: number;
  /** §31.11 — das minhas, até esta (`authorSeq`) chegaram à outra pessoa. */
  deliveredUpTo: number;
}

/* ─── Eventos de §31.16.2 que a UI de DM escuta ─────────────────────────────── */

export interface EvDmMessageUpdated {
  conversationId: string;
  messageId: string;
  fields: string[];
}

/** Algo entrou antes do que já estava na tela, a partir deste lugar da conversa. */
export interface EvDmReordered {
  conversationId: string;
  fromOrdSum: number;
}

/** §31.11 — das minhas, até esta (`authorSeq`) chegaram à outra pessoa. */
export interface EvDmDelivered {
  conversationId: string;
  deliveredUpTo: number;
}

/** As mensagens da outra pessoa que entraram antes de alguma que já estava na tela. */
export interface EvDmLate {
  conversationId: string;
  messageIds: string[];
}

