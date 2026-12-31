/**
 * Superfície tipada de IPC-R usada pelo produto — §15.4 (escritas) e §15.6 (queries).
 *
 * Só entra aqui o que esta fatia realmente chama. Um invólucro para um comando que nenhuma
 * tela usa seria superfície morta, e superfície morta envelhece divergindo da tabela.
 *
 * Três coisas o invólucro carrega e a tela não repete:
 *  - o **timeout** certo: 10 s por default, 30 s no que espera por outra pessoa ou pela rede;
 *  - o **token** de §15.3 nas `main-confirmed`, pedido ao main antes da chamada;
 *  - o tipo da resposta, transcrito de §15.6 em `dto.ts`.
 */

import { IpcClient, PRAZO_LONGO_MS, SEM_PRAZO_MS } from "./client";
import { pedirToken } from "./bridge";
import type {
  AjudaNasChamadas,
  AttachmentDto,
  StagedAttachmentDto,
  DmConversationDetail,
  DmConversationItem,
  SharedCommunity,
  DmConvState,
  DmMessageDto,
  DmMessagesPage,
  Key,
  AuditItem,
  BanItem,
  CommunityDetail,
  CommunityListItem,
  ConnectionDetail,
  CoreStatus,
  EstadoDoEspaco,
  FileItem,
  IdentityDto,
  InviteItem,
  InvitePreview,
  LinkItem,
  MemberDetail,
  MembersPage,
  MessageDto,
  MessagesPage,
  OutboxDto,
  Pagina,
  Presence,
  PreferencesDto,
  ReactorsDto,
  ResolvedMessageLink,
  RoleDto,
  SearchArgs,
  ThreadUnreadItem,
  SearchResult,
  SelfModeration,
  StructureDto,
  ThreadDto,
  TimeoutItem,
} from "./dto";

export const cliente = new IpcClient();

/** O que uma escrita responde: já está gravada no meu registro, ou espera para ser. */
export type EstadoDaEscrita = "accepted" | "queued";

/**
 * **Cor é `u8` na escrita** (§6.4.2): ela entra em material assinado, então o número é
 * constante de protocolo. A tradução para o token de tema é de `ipc/cores.ts`, e acontece
 * só na renderização — nunca no argumento.
 */

function req<T>(cmd: string, arg?: unknown, timeoutMs?: number): Promise<T> {
  return cliente.request(cmd, arg ?? {}, undefined, timeoutMs) as Promise<T>;
}

/**
 * `main-confirmed`: o diálogo nativo vem ANTES do quadro, e o token é de uso único.
 *
 * O **mesmo** `arg` vai para o pedido de token e para o quadro. Não é redundância: desde a
 * emenda de 2026-09-05 em §15.3 o token liga-se a `(cmd, alvo)`, e os dois lados derivam o
 * alvo do argumento pela mesma regra. Pedir com um argumento e enviar outro devolve
 * `E_PERMISSION_DENIED` — que é exatamente a propriedade que se quer.
 */
async function reqConfirmado<T>(cmd: string, arg?: unknown, timeoutMs?: number): Promise<T> {
  const corpo = arg ?? {};
  const token = await pedirToken(cmd, corpo);
  return cliente.request(cmd, corpo, token, timeoutMs) as Promise<T>;
}

/* ── Formas de voz (§15.4 "Mídia", §17.4) ─────────────────────────────────────── */

/** §17.3 — um caminho para chegar a **uma** pessoa da sala: a lista é por pessoa (`voice.iceFor`). */
export interface IceServerDto {
  urls: string;
  username?: string;
  credential?: string;
  /**
   * §17.2 — esta entrada é de um servidor de fora (não é deste computador nem de alguém da
   * comunidade). É o que a coleta em duas fases de `live/voz.ts` usa para só recorrer a ele
   * quando o resto falha, e o que o aviso de §17.2 usa para dizer que ele entrou.
   *
   * Aditivo e opcional; uma propriedade a mais num `RTCIceServer` é ignorada pelo WebIDL,
   * e a lista é repassada ao `RTCPeerConnection` sem filtro.
   */
  terceiro?: boolean;
  /**
   * O caminho passa pelo computador de uma terceira pessoa, esta, que ajuda as duas a se falarem.
   * Serve para voz e câmera; a tela não vai por ele, que é pesada demais para quem está ajudando.
   */
  ajuda?: Key;
  /** Não há conexão com o computador que serve por aqui: só vale quando ela vier. */
  espera?: true;
}

/** Alguém se ligou a este computador, ou se soltou dele, ou mudou quem está ligado a quem está na minha sala. */
export interface CaminhosDto {
  ligou: Key[];
  caiu: Key[];
}

/**
 * §17.5 — os três perfis normativos, em kbps: `high` 2500, `balanced` 1200, `low` 600.
 * Não existe "auto": a degradação automática é do sistema (a saúde desce o perfil), não um
 * valor que alguém escolha.
 */
export type ShareQualityDto = "high" | "balanced" | "low";

/** §17.5 — os perfis em kbps, que viram `maxBitrate` no `RTCRtpSender` de cada espectador. */
export const SHARE_QUALITY_KBPS: Readonly<Record<ShareQualityDto, number>> = {
  high: 2500,
  balanced: 1200,
  low: 600,
};

/**
 * §17.5 — saúde por espectador, como `share.health` a entrega ao apresentador.
 *
 * `rttMs`/`lossPct` são **opcionais**: quem acabou de chegar aparece na lista antes de ter
 * sido medido, e o evento é justamente como o apresentador descobre a quem servir. Zerá-los
 * faria a UI mostrar "0 ms · 0,0%" como se fosse medida.
 */
export interface ShareViewerHealthDto {
  key: string;
  rttMs?: number;
  lossPct?: number;
  quality: ShareQualityDto;
}

/** §17.6 — quem está na sala, como este computador vê; `keyHex` é a identidade de §5.5. */
export type EscolhaDaFila = "repeat" | "once" | "pass";
export interface ModeracaoDaFila {
  action: "promote" | "skip" | "remove" | "addTime" | "open" | "close" | "move" | "pause" | "resume";
  targetKey?: string;
  seconds?: number;
  position?: number;
}

export interface VoiceRosterEntry {
  keyHex: string;
  plateia?: { chat: boolean; reacoes: boolean };
  muted: boolean;
  deafened: boolean;
  sharing: boolean;
  cameraOn?: boolean;
  speaking?: boolean;
  /** A sala não deixa esta pessoa falar agora: quem recebe não toca a voz dela, diga o app dela o que disser. */
  semVez?: true;
  /** Só na minha linha: quem modera fechou o meu microfone, e eu posso abri-lo de novo. */
  calado?: true;
  /** Está na sala, e não se ouve nada dela há pouco: pode ter caído. */
  semSinal?: true;
}

export const api = {
  /* ── Núcleo e identidade (§15.4 "Identidade e app") ───────────────────────── */

  coreStatus: () => req<CoreStatus>("core.status"),

  /** B65 — o "Tentar agora" da faixa de disco cheio: o núcleo confere o volume já. */
  coreStorageCheck: () => req<{ state: EstadoDoEspaco }>("core.storageCheck"),

  identity: () => req<IdentityDto | null>("query.identity"),

  identityCreate: (arg: { displayName: string; avatarColor: number }) =>
    req<{ publicKey: string; handle: string; createdAt: number }>("identity.create", arg),

  /** §15.4 — main-confirmed; a passphrase vai no argumento, o arquivo nunca cruza o IPC-R. */
  identityImport: (arg: { passphrase: string }) =>
    reqConfirmado<{ publicKey: string; handle: string; communities: number }>("identity.import", arg, SEM_PRAZO_MS),

  /**
   * §3.2 L-2 (emenda de 2026-08-23 em §15.4) — o aceite da tela dedicada. `open` pela mesma
   * razão de `identity.create`: é a pré-condição dela, e sem identidade não há contra quem
   * autorizar. Idempotente.
   */
  identityAcceptInsecureKeystore: () => req<Record<string, never>>("identity.acceptInsecureKeystore"),

  identitySetPresence: (presence: Presence) => req<Record<string, never>>("identity.setPresence", { presence }),

  /* ── Leitura (§15.6) ──────────────────────────────────────────────────────── */

  communities: () => req<CommunityListItem[]>("query.communities"),

  community: (communityId: string) => req<CommunityDetail>("query.community", { communityId }),

  structure: (communityId: string) => req<StructureDto>("query.structure", { communityId }),

  messages: (arg: {
    communityId: string;
    channelId: string;
    cursor?: string;
    limit?: number;
    direction?: "before" | "after";
  }) => req<MessagesPage>("query.messages", arg),

  members: (arg: { communityId: string; limit?: number; cursor?: string }) =>
    req<MembersPage>("query.members", arg),

  /** §15.6 — como está a ligação com as outras pessoas, e o que só existe neste computador. */
  connection: (communityId: string) => req<ConnectionDetail>("query.connection", { communityId }),

  outbox: (communityId?: string) =>
    req<OutboxDto>("query.outbox", communityId === undefined ? {} : { communityId }),

  resolveMessageLink: (ref: string) => req<ResolvedMessageLink>("query.resolveMessageLink", { ref }),

  /* ── Escrita de mensagem — **A**, o desfecho vem por evento (§11.1, §15.5) ─── */

  messageSend: (arg: {
    communityId: string;
    channelId: string;
    content: string;
    mentions?: string[];
    clientRef?: string;
    replyToId?: string;
    threadId?: string;
    /**
     * §13.7 r. 1 — a barreira: o renderer manda o `ticketId` e **nada mais**. Quem descreve
     * o blob é o núcleo, a partir do que ele mesmo escreveu; um `attachment` montado aqui
     * poderia apontar a mensagem para qualquer blob do mundo.
     */
    attachment?: { ticketId: string };
  }) => req<{ opId: string; state: EstadoDaEscrita }>("message.send", arg),

  /** §15.1 r. 7 — "tentar de novo" repete a MESMA ação, nunca constrói outra. */
  messageRetry: (opId: string) => req<{ state: string }>("message.retry", { opId }),

  messageCancelQueued: (opId: string) => req<Record<string, never>>("message.cancelQueued", { opId }),

  /* ── Estado local do leitor (§15.4 "Preferências locais") ─────────────────── */

  channelMarkRead: (arg: { communityId: string; channelId: string }) =>
    req<{ unreadCount: number; pendingMentions: number }>("channel.markRead", arg),

  /**
   * §17.6 (emenda de 2026-09-06 em §15.4) — publica o próprio "digitando…". Efêmero: sem
   * log e sem fila. `E_RATE_LIMITED` (teto de 1 / 2 s por canal) é desfecho normal.
   */
  channelTyping: (arg: { communityId: string; channelId: string }) =>
    req<Record<string, never>>("channel.typing", arg),

  /**
   * §6.15/DR-32 — onde a pessoa está, por inteiro: o que não vem é "em lugar nenhum". O núcleo cuida
   * mais da comunidade aberta, e abre primeiro a que se via por último.
   */
  navSetActive: (arg: { communityId?: string | null; channelId?: string | null }) =>
    req<Record<string, never>>("nav.setActive", arg),

  /* ── Comunidade (§15.4 "Comunidade", §8.1, §18.8) ─────────────────────────── */

  /** §6.4.2 (emenda de 2026-12-24) — `iconImage` é WebP em base64. */
  communityCreate: (arg: { name: string; iconEmoji?: string; iconColor: number; description?: string; iconImage?: string; privateRoom?: boolean }) =>
    req<{ communityId: string; defaultChannelId: string }>("community.create", arg),

  /**
   * §15.4 main-confirmed — só quem criou. `delivered: false`: ninguém estava ligado para receber;
   * o encerramento vale aqui e chega aos outros quando alguém se ligar.
   */
  communityEnd: (arg: { communityId: string; reason?: string }) =>
    reqConfirmado<{ seq: number; delivered: boolean }>("community.end", arg, PRAZO_LONGO_MS),

  /**
   * §15.4 main-confirmed — apaga a cópia local de uma comunidade de que não faço mais parte, ou
   * que foi encerrada. Da que ainda participo é `E_VALIDATION`: sair vem primeiro.
   */
  communityForget: (communityId: string) => reqConfirmado<Record<string, never>>("community.forget", { communityId }),

  /** Vale já neste computador, mesmo sem ninguém ligado; os outros ficam sabendo quando der. */
  communityLeave: (communityId: string) => req<Record<string, never>>("community.leave", { communityId }),

  /** Esta conta escreve noutro computador (`elsewhere`), e a pessoa quer voltar a escrever neste. */
  communityUseHere: (communityId: string) => req<Record<string, never>>("community.useHere", { communityId }),

  /* ── Voz (§15.4 "Mídia", §17.2–§17.4) ─────────────────────────────────────── */

  /** §16.4 (emenda de 2026-08-28) — a fila de karaokê. Quem conduz a fila é outra pessoa da sala. */
  voiceQueueJoin: (arg: { communityId: string; channelId: string }) =>
    req<Record<string, never>>("voice.queueJoin", arg, PRAZO_LONGO_MS),
  voiceQueueLeave: (arg: { communityId: string; channelId: string }) =>
    req<Record<string, never>>("voice.queueLeave", arg, PRAZO_LONGO_MS),
  voiceQueueChoice: (arg: { communityId: string; channelId: string; action: EscolhaDaFila }) =>
    req<Record<string, never>>("voice.queueChoice", arg, PRAZO_LONGO_MS),
  voiceQueueModerate: (arg: { communityId: string; channelId: string } & ModeracaoDaFila) =>
    req<Record<string, never>>("voice.queueModerate", arg, PRAZO_LONGO_MS),
  /** §15.6 — a leitura que reconstrói o evento; `null` quando não há fila conhecida. */
  voiceQueue: (arg: { communityId: string; channelId: string }) =>
    req<{ open: boolean; paused: boolean; items: Array<{ keyHex: string; displayName: string; queuedAt: number; repetir?: boolean }>; turn: { keyHex: string; displayName: string; endsAt: number; durationMs: number; pausedRemainingMs?: number; repetir?: boolean } | null } | null>("query.voiceQueue", arg),

  /**
   * §17.5 (emenda de 2026-08-28) — Modo Música: pede ao núcleo para capturar o som do computador
   * na sala em que estou. O `sessionId` é o que `declareCaptureSession` leva.
   */
  musicStart: () => req<{ sessionId: string }>("music.start"),

  /**
   * §17.4 — a sala não é de ninguém: entrar vale na hora, e a resposta traz quem já está nela. Por
   * onde chegar a cada pessoa é outra pergunta (`voiceIceFor`), feita quando a conexão com ela abre.
   * `muted`/`deafened` vão junto para que ninguém me veja falando antes de eu dizer que não estou.
   */
  voiceJoin: (arg: { communityId: string; channelId: string; muted?: boolean; deafened?: boolean }) =>
    req<{ sessionId: string; channelId: string; roster: VoiceRosterEntry[] }>("voice.join", arg),

  /** Com a sessão, só sai se ainda for ela: um "sair" atrasado não derruba a chamada seguinte. */
  voiceLeave: (sessionId?: string) =>
    req<Record<string, never>>("voice.leave", sessionId === undefined ? {} : { sessionId }),

  /** §17.3 — por onde chegar a uma pessoa da minha sala, agora. As credenciais vencem: peça de novo ao reabrir. */
  /** `semCaminho`: a ligação com ela caiu, e vale tudo o que possa levar até ela. */
  voiceIceFor: (peerKey: string, semCaminho = false) =>
    req<{ iceServers: IceServerDto[] }>("voice.iceFor", { peerKey, ...(semCaminho ? { semCaminho } : {}) }),

  voiceSetSelf: (arg: { muted?: boolean; deafened?: boolean; cameraOn?: boolean; speaking?: boolean }) =>
    req<Record<string, never>>("voice.setSelf", arg),

  /** Silencia alguém da sala em que estou, para todos. */
  voiceMuteParticipant: (arg: { identityKey: string; muted: boolean }) =>
    req<Record<string, never>>("voice.muteParticipant", arg),
  voiceModerate: (arg: { communityId: string; channelId: string; identityKey: string; action: "mute" | "move" | "disconnect"; destination?: string }) =>
    req<Record<string, never>>("voice.moderate", arg),

  /**
   * §17.4 passo 3 — SDP e ICE viajam pelo núcleo, pela conexão autenticada com a pessoa: é ela que
   * diz de quem veio. A mídia NÃO passa por aqui: quando a negociação fecha, o fluxo é DTLS-SRTP
   * ponta a ponta e o núcleo deixa de ver qualquer coisa (§17.2).
   */
  voiceSignal: (arg: { peerKey: string; sdp?: string; ice?: string }) =>
    req<Record<string, never>>("voice.signal", arg),

  /* ── Tela (§15.4 "Mídia", §17.5) ──────────────────────────────────────────── */

  /**
   * §17.5 — transmitir pede `voice_share_screen`, canal de voz, estar na chamada, e **uma
   * transmissão por pessoa** (`E_ALREADY_SHARING`). O canal aceita várias ao mesmo tempo; o que
   * não se repete é a minha, porque a captura de tela desta instalação é uma só.
   *
   * O `sessionId` é o que autoriza a captura: quem a pede ao sistema é o processo principal, e ele
   * pergunta ao núcleo se esta transmissão está aberta (`capture.authorize`, §15.7). A ordem de
   * `T-41` vale por isso: `share.start` → `declareCaptureSession` → `getDisplayMedia`.
   */
  shareStart: (arg: { channelId: string; quality?: ShareQualityDto }) => req<{ sessionId: string }>("share.start", arg),

  shareStop: (arg: { sessionId: string }) => req<Record<string, never>>("share.stop", arg),

  /**
   * §17.5 papel **apresentador** — o teto de banda da transmissão inteira. O perfil de cada
   * espectador chega por `share.health`.
   */
  shareSetQuality: (arg: { sessionId: string; quality: ShareQualityDto }) =>
    req<Record<string, never>>("share.setQuality", arg),

  /** §17.5 — entrar como espectador. Audiência é a chamada; não há teto (§90). */
  shareJoin: (arg: { sessionId: string }) => req<{ presenterKey: string }>("share.join", arg),

  /**
   * §15.4 `share.leave` — **emenda de 2026-12-07 (B37)**. O espectador sai da audiência e
   * quem apresenta para de enviar a ele: é o "Ocultar" de quem assiste.
   */
  shareLeave: (arg: { sessionId: string }) =>
    req<Record<string, never>>("share.leave", arg),

  /**
   * §15.4 `share.report` — **emenda de 2026-08-25**. O apresentador relata o que mediu no
   * `RTCStatsReport` por espectador; o núcleo consolida e devolve `share.health` (§15.5).
   * É a perna de subida que faltava: sem ela `share.health` nunca tinha número para levar,
   * e o `share.setQuality` de um espectador não alcançava quem apresenta.
   */
  shareReport: (arg: { sessionId: string; samples: Array<{ viewerKey: string; rttMs: number; lossPct: number }> }) =>
    req<Record<string, never>>("share.report", arg),

  /* ── Convites e deep link (§12.3, §3.5) ───────────────────────────────────── */

  inviteResolve: (codeOrLink: string) => req<InvitePreview>("invite.resolve", { codeOrLink }, PRAZO_LONGO_MS),

  /**
   * §12.4 — `pending`: ninguém que possa me receber respondeu a tempo. O pedido fica guardado, a
   * comunidade aparece como "entrando", e o desfecho vem por evento (`community.joined` ou
   * `community.joinFailed`). Até lá não há canal para abrir.
   */
  inviteRedeem: (arg: { codeOrLink: string; displayName?: string }) =>
    req<{ communityId: string; pending: boolean; defaultChannelId: string | null; seq: number }>("invite.redeem", arg, PRAZO_LONGO_MS),

  /* ── Mensagem: ações — todas **A**, o desfecho vem por evento (§15.4) ──────── */

  messageEdit: (arg: { communityId: string; messageId: string; content: string; clientRef?: string }) =>
    req<{ opId: string; state: EstadoDaEscrita }>("message.edit", arg),

  messageDelete: (arg: { communityId: string; messageId: string; reason?: string; clientRef?: string }) =>
    req<{ opId: string; state: EstadoDaEscrita }>("message.delete", arg),

  messagePin: (arg: { communityId: string; messageId: string; pinned: boolean; clientRef?: string }) =>
    req<{ opId: string; state: EstadoDaEscrita }>("message.pin", arg),

  messageReact: (arg: { communityId: string; messageId: string; emoji: string; present: boolean; clientRef?: string }) =>
    req<{ opId: string; state: EstadoDaEscrita }>("message.react", arg),

  threadCreate: (arg: { communityId: string; rootMessageId: string; clientRef?: string }) =>
    req<{ opId: string; state: EstadoDaEscrita }>("thread.create", arg),

  /* ── Leitura por mensagem, thread e painéis do canal (§15.6) ──────────────── */

  message: (arg: { communityId: string; messageId: string }) =>
    req<MessageDto | null>("query.message", arg),

  thread: (arg: { communityId: string; threadId: string; cursor?: string; limit?: number }) =>
    req<ThreadDto | null>("query.thread", arg),

  /** §15.6 emenda de 2026-08-25 — o badge do chip de thread (§9, 2.2). */
  threadUnread: (arg: { communityId: string; channelId?: string; cursor?: string; limit?: number }) =>
    req<Pagina<ThreadUnreadItem>>("query.thread.unread", arg),

  threadMarkRead: (arg: { communityId: string; threadId: string }) =>
    req<{ unreadCount: number }>("thread.markRead", arg),

  reactors: (arg: { communityId: string; messageId: string; emoji: string; limit?: number }) =>
    req<ReactorsDto>("query.reactors", arg),

  pinned: (arg: { communityId: string; channelId: string; cursor?: string; limit?: number }) =>
    req<Pagina<MessageDto>>("query.pinned", arg),

  files: (arg: { communityId: string; channelId: string; cursor?: string; limit?: number }) =>
    req<Pagina<FileItem>>("query.files", arg),

  links: (arg: { communityId: string; channelId: string; cursor?: string; limit?: number }) =>
    req<Pagina<LinkItem>>("query.links", arg),

  search: (arg: SearchArgs) => req<SearchResult>("query.search", arg),

  /* ── Membros, cargos e moderação — as escritas são todas ⏱ (§15.4) ────────── */

  member: (arg: { communityId: string; identityKey: string }) => req<MemberDetail>("query.member", arg),

  membersFiltrados: (arg: {
    communityId: string;
    filter?: { query?: string; roleId?: string; onlyOnline?: boolean };
    cursor?: string;
    limit?: number;
  }) => req<MembersPage>("query.members", arg),

  roles: (communityId: string) => req<{ roles: RoleDto[] }>("query.roles", { communityId }),

  /** §15.6 (emenda de 2026-12-08) — os bytes da foto, ou da imagem de comunidade, pelo id; `E_NOT_FOUND` quando ninguém a tem. */
  avatarImage: (imageId: string) => req<{ base64: string }>("query.avatarImage", { imageId }),

  roleCreate: (arg: {
    communityId: string;
    name: string;
    color: number;
    colorRgb?: number;
    permissions: string[];
    mentionable: boolean;
    afterRoleId?: string;
  }) => req<{ roleId: string; seq: number }>("role.create", arg),

  roleUpdate: (arg: {
    communityId: string;
    roleId: string;
    name?: string;
    color?: number;
    /** Exige `color`; `color` sem ele limpa a cor livre (§6.4.2). */
    colorRgb?: number;
    permissions?: string[];
    mentionable?: boolean;
  }) => req<{ seq: number }>("role.update", arg),

  roleMove: (arg: { communityId: string; roleId: string; afterRoleId?: string; beforeRoleId?: string }) =>
    req<{ seq: number }>("role.move", arg),

  roleDelete: (arg: { communityId: string; roleId: string }) =>
    req<{ seq: number }>("role.delete", arg),

  memberSetRoles: (arg: { communityId: string; targetKey: string; roleIds: string[] }) =>
    req<{ seq: number }>("member.setRoles", arg),

  memberSetNickname: (arg: { communityId: string; nickname: string | null }) =>
    req<{ seq: number }>("member.setNickname", arg),

  modKick: (arg: { communityId: string; targetKey: string; reason?: string }) =>
    req<{ seq: number }>("mod.kick", arg),

  modBan: (arg: { communityId: string; targetKey: string; reason?: string }) =>
    req<{ seq: number }>("mod.ban", arg),

  modRevokeBan: (arg: { communityId: string; targetKey: string }) =>
    req<{ seq: number }>("mod.revokeBan", arg),

  modTimeout: (arg: { communityId: string; targetKey: string; until: number; reason?: string }) =>
    req<{ seq: number }>("mod.timeout", arg),

  modRemoveTimeout: (arg: { communityId: string; targetKey: string }) =>
    req<{ seq: number }>("mod.removeTimeout", arg),

  /** §15.6 — exigem `view_audit_log` (ou `ban_members`); sem ela é `E_PERMISSION_DENIED`. */
  bans: (arg: { communityId: string; cursor?: string; limit?: number }) => req<Pagina<BanItem>>("query.bans", arg),

  timeouts: (arg: { communityId: string; cursor?: string; limit?: number }) =>
    req<Pagina<TimeoutItem>>("query.timeouts", arg),

  auditLog: (arg: { communityId: string; type?: string; byKey?: string; from?: number; cursor?: string; limit?: number }) =>
    req<Pagina<AuditItem>>("query.auditLog", arg),

  selfModeration: (communityId: string) => req<SelfModeration>("query.selfModeration", { communityId }),

  /* ── Estrutura e identidade da comunidade — todas ⏱ (§15.4) ───────────────── */

  communityUpdate: (arg: {
    roomAction?: "transfer" | "muteText" | "unmuteText" | "muteVoice" | "unmuteVoice";
    roomTarget?: string;
    communityId: string;
    name?: string;
    iconEmoji?: string;
    iconColor?: number;
    description?: string;
    /** §6.4.2 (emenda de 2026-12-24) — WebP em base64; `null` remove. */
    iconImage?: string | null;
  }) => req<{ seq: number }>("community.update", arg),

  channelCreate: (arg: {
    communityId: string;
    categoryId: string;
    type: number;
    name: string;
    topic?: string;
    readOnlyForRoleIds?: string[];
    speechMode?: number;
    queueTurnSeconds?: number;
    /** §6.6 (B38) — limite de participantes; ausente = sem limite. */
    maxParticipants?: number;
    afterChannelId?: string;
  }) => req<{ channelId: string; seq: number }>("channel.create", arg),

  channelUpdate: (arg: {
    communityId: string;
    channelId: string;
    name?: string;
    topic?: string;
    readOnlyForRoleIds?: string[];
    speechMode?: number;
    queueTurnSeconds?: number;
    /** §6.6 (B38) — `null` tira o limite. */
    maxParticipants?: number | null;
  }) => req<{ seq: number }>("channel.update", arg),

  channelMove: (arg: { communityId: string; channelId: string; categoryId: string; afterChannelId?: string }) =>
    req<{ seq: number }>("channel.move", arg),

  channelDelete: (arg: { communityId: string; channelId: string }) =>
    req<{ seq: number }>("channel.delete", arg),

  categoryCreate: (arg: { communityId: string; name: string; afterCategoryId?: string }) =>
    req<{ categoryId: string; seq: number }>("category.create", arg),

  categoryRename: (arg: { communityId: string; categoryId: string; name: string }) =>
    req<{ seq: number }>("category.rename", arg),

  /** §15.4 (emenda de 2026-12-11) — reordenar categoria pelo vizinho de cima; sem ele, o topo. */
  categoryMove: (arg: { communityId: string; categoryId: string; afterCategoryId?: string }) =>
    req<{ seq: number }>("category.move", arg),

  /**
   * §15.4 e §9.6 (emenda de 2026-12-11) — a entrada **inteira** de um cargo num canal ou numa
   * categoria (só as nove permissões de canal); `allow` e `deny` vazios a removem. Num canal
   * sincronizado, o núcleo copia a lista da categoria antes de aplicar.
   */
  overwriteSet: (arg: {
    communityId: string;
    scope: "channel" | "category";
    scopeId: string;
    roleId: string;
    allow: string[];
    deny: string[];
  }) => req<{ seq: number }>("overwrite.set", arg),

  /** §15.4 e §9.6 — o canal descarta a lista própria e volta a seguir a categoria. */
  channelSyncPermissions: (arg: { communityId: string; channelId: string }) =>
    req<{ seq: number }>("channel.syncPermissions", arg),

  /** §15.4 — exatamente DUAS formas; pedir as duas na mesma chamada é `E_VALIDATION`. */
  categoryDelete: (
    arg:
      | { communityId: string; categoryId: string; moveChannelsTo?: string }
      | { communityId: string; categoryId: string; deleteChannels: true },
  ) => req<{ seq: number }>("category.delete", arg),

  /* ── Convites (§12, §15.4) ────────────────────────────────────────────────── */

  invites: (communityId: string) => req<{ items: InviteItem[] }>("query.invites", { communityId }),

  inviteCreate: (arg: { communityId: string; expiresInDays?: number; maxUses?: number; label?: string }) =>
    req<{ invitePublicKey: string; code: string; expiresAt?: number; maxUses?: number; seq: number }>(
      "invite.create",
      arg,
    ),

  inviteRevoke: (arg: { communityId: string; invitePublicKey: string }) =>
    req<{ seq: number }>("invite.revoke", arg),

  /* ── Preferências locais — só deste computador (§15.4) ────────────────────── */

  preferences: () => req<PreferencesDto>("query.preferences"),

  channelSetMuted: (arg: { communityId: string; channelId: string; muted: boolean }) =>
    req<Record<string, never>>("channel.setMuted", arg),

  categorySetCollapsed: (arg: { communityId: string; categoryId: string; collapsed: boolean }) =>
    req<Record<string, never>>("category.setCollapsed", arg),

  settingsSetDevice: (arg: { kind: "microphone" | "camera" | "output"; deviceId: string }) =>
    req<Record<string, never>>("settings.setDevice", arg),

  settingsSetVolume: (arg: { kind: "input" | "output"; value: number }) =>
    req<Record<string, never>>("settings.setVolume", arg),

  settingsSetParticipantVolume: (arg: { communityId: string; identityKey: string; volume: number }) =>
    req<Record<string, never>>("settings.setParticipantVolume", arg),

  settingsSetNotifications: (arg: { enabled?: boolean; communityId?: string; level?: string }) =>
    req<Record<string, never>>("settings.setNotifications", arg),

  /** §17.2/§15.4 (emenda de 2026-12-01, B29) — a chave do STUN de terceiro da aba Rede. */
  settingsSetThirdPartyStun: (arg: { enabled: boolean }) =>
    req<Record<string, never>>("settings.setThirdPartyStun", arg),

  /** Quando este computador leva a chamada de duas pessoas que não conseguem se ligar direto. */
  settingsSetCallHelp: (mode: AjudaNasChamadas) =>
    req<Record<string, never>>("settings.setCallHelp", { mode }),

  /* ── Identidade: o resto de §15.4 "Identidade e app" ──────────────────────── */

  /**
   * §6.4.2 (emenda de 2026-12-08) — `avatarRgb` exige `avatarColor` (a curada mais próxima) e
   * `null` limpa; `avatarImage` é WebP em base64, e `null` remove.
   */
  identityUpdate: (arg: {
    displayName?: string;
    avatarColor?: number;
    avatarRgb?: number | null;
    avatarImage?: string | null;
  }) =>
    req<{ queued: Array<{ communityId: string; opId: string }> }>("identity.update", arg),

  /** §13.3 r. 5 — responde `{}`: o caminho do arquivo NUNCA cruza o IPC-R. */
  identityExport: (passphrase: string) =>
    reqConfirmado<Record<string, never>>("identity.export", { passphrase }, SEM_PRAZO_MS),

  identityWipe: () => reqConfirmado<Record<string, never>>("identity.wipe"),

  /* ── Anexos (§13) ─────────────────────────────────────────────────────────── */

  filePickForAttachment: (communityId: string) =>
    req<{ ticketId: string; name: string; sizeBytes: number; kind: number }>(
      "file.pickForAttachment",
      { communityId },
      SEM_PRAZO_MS,
    ),

  blobStage: (ticketId: string) => req<StagedAttachmentDto>("blob.stage", { ticketId }, SEM_PRAZO_MS),
  fileStageImage: (communityId: string, bytes: ArrayBuffer) =>
    req<{ ticketId: string; attachment: StagedAttachmentDto }>("file.stageImage", { communityId, bytes }, SEM_PRAZO_MS),

  blobDownload: (arg: { communityId: string; blobsCoreKey: string; blobId: AttachmentDto["blobId"] }) =>
    req<{ state: string }>("blob.download", arg),

  blobPreview: (arg: { communityId: string; blobsCoreKey: string; blobId: AttachmentDto["blobId"]; offset: number }) =>
    req<{ mime: string; base64: string }>("blob.preview", arg),
  storageResources: () => req<{
    preferences: Record<string, boolean>;
    items: Array<{ id: string; name: string; sizeBytes: number; type: "image" | "video" | "file" }>;
  }>("storage.resources", {}),
  storagePreserve: (id: string, keep: boolean | null) => req<Record<string, never>>("storage.preserve", { id, keep }),

  blobCancel: (arg: { blobsCoreKey: string; blobId: AttachmentDto["blobId"] }) =>
    req<Record<string, never>>("blob.cancel", arg),

  /**
   * §15.3 — a classe depende do DADO: `archive` é `main-confirmed`. O token não pode ser
   * pedido antes de saber o tipo, então quem o exige é o handler; a UI tenta sem token e,
   * se o núcleo recusar por confirmação, refaz com ele.
   */
  blobReveal: async (arg: { blobsCoreKey: string; blobId: AttachmentDto["blobId"]; mode: "open" | "folder" }) => {
    try {
      return await req<Record<string, never>>("blob.reveal", arg);
    } catch (e) {
      if ((e as { code?: string }).code !== "E_PERMISSION_DENIED") throw e;
      return await reqConfirmado<Record<string, never>>("blob.reveal", arg);
    }
  },

  /* ── Diagnóstico (§15.4) ──────────────────────────────────────────────────── */

  diagSnapshot: () => req<Record<string, unknown>>("diag.snapshot"),

  /**
   * main-confirmed: lê de novo tudo o que está guardado da comunidade. Sem prazo: quanto demora
   * depende do tamanho dela, e o andamento vem por `core.reprojecting`.
   */
  coreReproject: (communityId?: string) =>
    reqConfirmado<Record<string, never>>("core.reproject", communityId === undefined ? {} : { communityId }, SEM_PRAZO_MS),

  diagRun: () =>
    req<{ natType: string; peerCount: number; relayAvailable: boolean; stunReachable: boolean; ranAt: number }>(
      "diag.run",
      {},
      PRAZO_LONGO_MS,
    ),

  /** `pendingOps`: o que escrevi e ninguém mais tem. Sai na próxima vez que o app abrir. */
  coreShutdown: () => req<{ drainedMs: number; pendingOps: number }>("core.shutdown", {}, PRAZO_LONGO_MS),

  /* ── Conversa direta (§31.16) ───────────────────────────────────────────────
   *
   * **A terceira classe de escrita de §31.10, e ela muda o invólucro.** Nas escritas de
   * §15.4 o retorno é `{opId, state:'queued'}` e o desfecho chega por evento; aqui o retorno
   * é o registro **já no log**, e não há desfecho a esperar. Consequência direta: não existe
   * `dmRetry` nem `dmCancelQueued` — não há nada pendente a retentar nem a cancelar, e o que
   * existe é apagar (`dmDelete`, tombstone). Um invólucro para eles seria superfície que o
   * núcleo recusa por construção.
   */

  dmOpen: (peerKey: Key) => req<{ conversationId: string; state: DmConvState }>("dm.open", { peerKey }),

  /** §31.9 r. 1 — aceitar é o que cria o meu core; antes disso o par não observa entrega. */
  dmAccept: (conversationId: string) => req<{ state: "accepted" }>("dm.accept", { conversationId }),

  /** §31.9 r. 2 — **silencioso**: o bloqueado vê o mesmo que veria se eu estivesse offline. */
  dmBlock: (conversationId: string) => req<Record<string, never>>("dm.block", { conversationId }),

  dmUnblock: (conversationId: string) => req<{ state: DmConvState }>("dm.unblock", { conversationId }),

  /** §31.10 — **síncrono**, com o registro já no log. `state` é sempre `'written'`. */
  /**
   * §31.16.1 — diferente de `message.send`, que manda só o `ticketId`, `dm.send` leva o
   * `attachment` inteiro. O núcleo o confronta com o que ele mesmo staged (§13.7 regra 1,
   * `E_BLOB_NOT_STAGED`) e com o próprio core de blobs da conversa (RD-11): o que sai
   * daqui é o resultado de `blobStage`, nunca algo montado pela tela.
   */
  dmSend: (arg: {
    conversationId: string;
    content: string;
    attachment?: StagedAttachmentDto;
    replyToId?: string;
    clientRef?: string;
  }) =>
    req<{ messageId: string; ordSum: number; state: "written"; clientRef?: string }>("dm.send", arg),

  dmEdit: (arg: { conversationId: string; messageId: string; content: string; clientRef?: string }) =>
    req<{ ordSum: number }>("dm.edit", arg),

  dmDelete: (arg: { conversationId: string; messageId: string; clientRef?: string }) =>
    req<{ ordSum: number }>("dm.delete", arg),

  dmReact: (arg: { conversationId: string; messageId: string; emoji: string; present: boolean; clientRef?: string }) =>
    req<{ ordSum: number }>("dm.react", arg),

  dmSetProfile: (arg: { conversationId: string; displayName?: string; avatarColor?: number }) =>
    req<{ ordSum: number }>("dm.setProfile", arg),

  dmMarkRead: (conversationId: string) => req<{ unreadCount: 0 }>("dm.markRead", { conversationId }),

  /** §31.8 — efêmero, TTL 5 s. **Nunca enfileira**: sem canal, simplesmente não acontece. */
  dmSetTyping: (arg: { conversationId: string; on: boolean }) =>
    req<Record<string, never>>("dm.setTyping", arg),

  /** §31.9 r. 5 — ligada, ninguém de fora fala com você pela primeira vez. O custo é da UI. */
  dmSetContactPolicy: (policy: "anyone" | "shared-community") =>
    req<Record<string, never>>("dm.setContactPolicy", { policy }),

  /** §15.3 — **main-confirmed**, como `community.forget`: apaga dado. */
  dmForget: (conversationId: string) =>
    reqConfirmado<Record<string, never>>("dm.forget", { conversationId }),

  /* ── §31.15 — mídia numa conversa direta ──────────────────────────────────── */

  /**
   * Chamar, ou atender. `peerOnCall` pode ser `false`: chamar antes de a outra pessoa atender é o caso
   * normal, e é `dm.callState` que diz quando ela entrou. Já na chamada, pedir de novo só conta do microfone.
   */
  dmCallJoin: (conversationId: string, muted: boolean) =>
    req<{ sessionId: string; peerKey: string; peerOnCall: boolean; peerMuted: boolean }>("dm.callJoin", { conversationId, muted }),

  /** O microfone daqui abriu ou fechou, e a outra pessoa vê. */
  dmCallSetSelf: (conversationId: string, muted: boolean) =>
    req<Record<string, never>>("dm.callSetSelf", { conversationId, muted }),

  /** §17.3 — por onde chegar à outra pessoa, agora. As credenciais vencem: peça de novo ao reabrir. */
  dmCallIceFor: (conversationId: string, semCaminho = false) =>
    req<{ iceServers: IceServerDto[] }>("dm.callIceFor", { conversationId, ...(semCaminho ? { semCaminho } : {}) }),

  /** Desligar, que é contado à outra pessoa, ou recusar, que não é (L-28). */
  dmCallLeave: (conversationId: string) =>
    req<Record<string, never>>("dm.callLeave", { conversationId }),

  /**
   * §31.15 — SDP e ICE pelo próprio `p2p-dm/1`. **Sem `peerKey`**: há um par só do outro
   * lado, e quem ele é o Noise já autenticou. A mídia não passa por aqui —
   * quando a negociação fecha, o fluxo é DTLS-SRTP ponta a ponta (§17.2).
   */
  dmSignal: (arg: { conversationId: string; sdp?: string; ice?: string }) =>
    req<Record<string, never>>("dm.signal", arg),

  dmActivate: (conversationId: string) => req<Record<string, never>>("dm.activate", { conversationId }),

  dmConversations: () => req<{ conversations: DmConversationItem[] }>("query.dmConversations"),

  dmConversation: (conversationId: string) =>
    req<DmConversationDetail>("query.dmConversation", { conversationId }),

  dmMessages: (arg: { conversationId: string; cursor?: string; limit?: number; direction?: "before" | "after" }) =>
    req<DmMessagesPage>("query.dmMessages", arg),

  dmMessage: (arg: { conversationId: string; messageId: string }) =>
    req<DmMessageDto | null>("query.dmMessage", arg),

  dmPrefs: () => req<{ contactPolicy: "anyone" | "shared-community" }>("query.dmPrefs"),

  /** §31.16.3 (emenda de 2026-12-10) — 1 a 500 chaves; toda chave pedida volta, `[]` se nenhuma. */
  sharedCommunities: (identityKeys: Key[]) =>
    req<Record<Key, SharedCommunity[]>>("query.sharedCommunities", { identityKeys }),
} as const;
