/**
 * Modelo de domínio — §2 da spec de UX/UI.
 *
 * A forma que as telas consomem. Nasceu para as fixtures de `src/mocks/` e
 * sobreviveu a elas: hoje o dado vem do núcleo pela IPC-R e é `live/adaptadores.ts`
 * que traduz os DTOs de §15.6 para cá — por isso este modelo é mais estreito que o
 * fio em vários pontos, e cada divergência está anotada lá. Os nomes de campo estão
 * em inglês (convenção de código); o mapeamento pros nomes da spec está anotado onde
 * não é óbvio. Todo texto de interface continua em português.
 */

/* ─── Identidade e presença ──────────────────────────────────────── */

/** §2 Identity.statusPresence — `offline` só existe para os outros. */
export type PresenceStatus = "online" | "idle" | "dnd" | "invisible" | "offline";

/** §5.4 — conjunto curado fechado; nunca color-picker livre. */
export type RoleColor =
  | "role-gold"
  | "role-blue"
  | "role-green"
  | "role-red"
  | "role-purple"
  | "role-pink"
  | "role-neutral";

/**
 * §5.4 — paleta de avatar/ícone de comunidade. Reaproveita as 7 cores de
 * cargo + o accent do produto, em vez de inventar uma paleta paralela.
 */
export type AvatarColor = RoleColor | "accent";

/** §2 Identity — o par de chaves não é exibido, só sua existência. */
export interface Identity {
  id: string;
  /** Identificador local curto, ex.: `@ana` (§10, 3.1). */
  handle: string;
  displayName: string;
  avatarColor: AvatarColor;
  /** §6.4.2 (emenda de 2026-12-08) — cor livre `#rrggbb`; presente, vale no lugar do token. */
  avatarRgb?: string;
  /** Id da foto de perfil; os bytes vêm de `query.avatarImage` (`store/avatarStore`). */
  avatarImageId?: string;
  /** Chave pública de identidade (§15.6 `key`); só aparece truncada em Configurações (3.1). */
  publicKey: string;
  presence: PresenceStatus;
  createdAt: string;
}

/* ─── A ligação com as outras pessoas (§5.4, §12) ────────────────── */

/**
 * `backend-v2.md` §15.6 — como está a ligação com as outras pessoas de uma comunidade. Nenhum
 * computador vale mais que os outros: a pergunta é se há **alguém** ligado.
 *
 * - `joining`: pedi para entrar, e ninguém que possa me receber respondeu ainda;
 * - `opening`: lendo o que está neste computador;
 * - `searching`: procurando alguém;
 * - `connected`: há gente ligada;
 * - `alone`: ninguém mais está ligado agora. Dá para ler e escrever: chega quando alguém voltar;
 * - `elsewhere`: esta conta está em uso em outro computador;
 * - `incompatible`: quem está ligado usa uma versão mais nova do Uniduni;
 * - `ended` e `removed`: a aparência deles vem de `endedAt` e `removedReason`;
 * - `failed`: o que está neste computador não abriu.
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

export interface Connection {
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

/**
 * A conexão de voz com UMA pessoa da chamada (§9, 2.3 · §11, B7). `connecting` é quem ainda está
 * chegando, ou voltando de uma queda: não é conexão ruim, e a tela não o acusa.
 */
export type MeshStatus = "ok" | "connecting" | "degraded" | "failed";

/* ─── Cargos e permissões (§10, 3.2) ─────────────────────────────── */

export type Permission =
  // Geral
  | "manage_community"
  | "manage_channels"
  | "view_audit_log"
  // Texto
  | "send_messages"
  | "attach_files"
  | "add_reactions"
  | "mention_everyone"
  | "pin_messages"
  | "manage_messages"
  // Voz
  | "voice_speak"
  | "voice_mute_others"
  | "voice_share_screen"
  // Moderação
  | "create_invite"
  | "kick_members"
  | "ban_members"
  | "timeout_members"
  | "manage_roles";

export interface Role {
  id: string;
  name: string;
  color: RoleColor;
  /** §6.4.2 (emenda de 2026-12-08) — cor livre `#rrggbb`; presente, vale no lugar de `color`. */
  colorRgb?: string;
  /** Hierarquia: maior = mais alto. Fundador é sempre o topo (§10). */
  position: number;
  permissions: Permission[];
  mentionable: boolean;
  memberCount: number;
  /** Cargo base de todo membro; não pode ser deletado (§10, D13). */
  isDefault?: boolean;
  /** Fundador: não editável, não deletável, sempre no topo (§10). */
  isFounder?: boolean;
}

/**
 * A entrada de um cargo numa lista de permissões de canal ou de categoria (`backend-v2.md`
 * §6.5, §6.6 e §9.6, emenda de 2026-12-11). Uma por cargo; só as permissões de canal.
 */
export interface Sobrescrita {
  roleId: string;
  allow: Permission[];
  deny: Permission[];
}

/* ─── Estrutura da comunidade ────────────────────────────────────── */

export interface Community {
  room?: { leader: string; activity: number; mutedVoice: string[]; mutedText: string[] };
  id: string;
  name: string;
  /** Emoji do ícone; quando ausente, usa iniciais + `iconColor`. */
  iconEmoji?: string;
  iconColor: AvatarColor;
  /** Id da imagem, que vale no lugar do emoji e das iniciais; os bytes, em `store/avatarStore`. */
  iconImageId?: string;
  description?: string;
  /** Quem criou. Ausente até `query.community` responder. */
  founderId?: string;
  /** Fui eu quem criou. É um cargo: o único que pode encerrar a comunidade. */
  isFounder: boolean;
  /** §6.2 — quando nasceu. Ausente até `query.community` responder. */
  createdAt?: string;
  memberCount: number;
  categoryIds: string[];
  roleIds: string[];
  connection: Connection;
  /**
   * §18.4 passo 5 / U-16 — modo histórico somente leitura. Presente = esta instalação
   * perdeu acesso (ou saiu) e o que resta é a cópia local, até `retainUntil`.
   */
  removedReason?: "banned" | "kicked" | "unauthorized" | "left";
  retainUntil?: number;
  /**
   * §18.5 / U-17 — a comunidade é terminal. Como `removedReason`, é o que põe a tela em
   * modo histórico; ao contrário dele, **todo mundo** a vê assim, não só quem saiu.
   */
  endedAt?: number;
  /**
   * §11.4 — quanto o relógio deste computador está adiantado (positivo) ou atrasado (negativo) em
   * relação ao dos outros. O app já desconta a diferença; o aviso é para a pessoa acertá-lo.
   */
  clockSkewMs?: number;
}

export interface Category {
  id: string;
  communityId: string;
  name: string;
  channelIds: string[];
  collapsed: boolean;
  /** `backend-v2.md` §9.6 (emenda de 2026-12-11) — a lista que os canais sincronizados seguem. */
  overwrites?: Sobrescrita[];
}

export type ChannelType = "text" | "voice";

/**
 * §6.6 (emenda de 2026-08-28, R-29) — modo de fala do canal de voz. Os números são
 * constantes de protocolo (viajam como `u8` no log); aqui entram já traduzidos.
 */
export type SpeechMode = "free" | "queue" | "admins";

export const SPEECH_MODE_DEFAULT_SECONDS = 300;

export interface Channel {
  id: string;
  communityId: string;
  categoryId: string;
  type: ChannelType;
  name: string;
  topic?: string;
  unreadCount: number;
  pendingMentions: number;
  muted: boolean;
  /**
   * Onde entra o divisor "Novas mensagens" ao reabrir o canal (§6). Fica no
   * canal, não na mensagem, porque "lido até aqui" é estado de quem lê.
   *
   * É o `seq` do log (§15.6 `firstUnreadSeq`), não um id: o id não existe antes de a
   * página que contém a mensagem ser carregada, e ancorar o divisor num id que a store
   * nunca escrevia deixava `<UnreadDivider>` sem dado para sempre.
   */
  firstUnreadSeq?: number;
  /**
   * `#avisos` visto por MIM: o núcleo resolve a regra de §6.7 para quem pergunta
   * (§15.6 `ChannelDto.readOnly`). Ausente em canal montado localmente, e aí quem responde
   * é a lista de cargos abaixo.
   */
  readOnly?: boolean;
  /** `#avisos`: só quem tem `send_messages` aqui posta (§9, 2.1). */
  readOnlyForRoleIds?: string[];
  /** Só quando `type === "voice"`: ids de quem está conectado agora. */
  voiceParticipantIds?: string[];
  /**
   * Só quando `type === "voice"`: quantos estão conectados. Pode ser maior que a lista acima —
   * a ocupação de §17.6 traz a contagem e só as cinco primeiras chaves.
   */
  voiceParticipantCount?: number;
  /** §6.6 — quem transmite áudio; default `free` quando o log não carrega. */
  speechMode: SpeechMode;
  /** §6.6 — duração do turno no modo fila (30–3600 s); default 300. */
  queueTurnSeconds: number;
  /** §6.6 (B38) — limite de participantes escolhido por quem administra; ausente = sem limite. */
  maxParticipants?: number;
  /**
   * `backend-v2.md` §9.6 (emenda de 2026-12-11). `false` quando o canal tem lista própria;
   * ausente, ou `true`, segue a da categoria.
   */
  permissionsSynced?: boolean;
  /** A lista própria; vazia ou ausente quando sincronizado. */
  overwrites?: Sobrescrita[];
  /**
   * O efetivo de quem pergunta **neste canal**, já resolvido pelo núcleo (§15.6). É a fonte
   * do gate das ações de canal; ausente em canal que ainda não passou por `query.structure`,
   * e aí vale a união dos cargos.
   */
  myPermissions?: Permission[];
}

export interface Member {
  identityId: string;
  communityId: string;
  displayName: string;
  handle: string;
  avatarColor: AvatarColor;
  avatarRgb?: string;
  avatarImageId?: string;
  /** Apelido dentro desta comunidade (§2). */
  nickname?: string;
  /**
   * §6.1 L-5 (b) — o `fold` marca todo membro ativo cujo nome de exibição normalizado
   * coincide com o de outro membro ativo da comunidade, e a UI é obrigada a mostrar o aviso.
   */
  collision?: true;
  roleIds: string[];
  joinedAt: string;
  presence: PresenceStatus;
  banned: boolean;
}

/**
 * Quem escreveu, como o núcleo o nomeia junto da mensagem (`UserRef`). A lista de membros manda;
 * isto vale para quem já saiu dela, que aparecia como "Membro desconhecido".
 */
export type PessoaDoFio = Pick<Member, "displayName" | "nickname" | "avatarColor" | "avatarRgb" | "avatarImageId">;

/* ─── Mensagens (§9, 2.1) ────────────────────────────────────────── */

export interface Reaction {
  emoji: string;
  count: number;
  /** Ids de quem reagiu — destaca o chip quando inclui a identidade local. */
  userIds: string[];
}

export type AttachmentKind = "video" | "image" | "audio" | "document" | "other";

/** §13.6 regra 1 — as três respostas possíveis para "o que dá para fazer com este arquivo". */
export type RevealMode = "open" | "folder" | "none";

export interface Attachment {
  id: string;
  name: string;
  sizeBytes: number;
  kind: AttachmentKind;
  /** 0-100; distribuição estilo torrent (§11, B8). */
  downloadProgress: number;
  /**
   * §13.6 regra 1 — o que o cartão pode oferecer para este arquivo. Vem do núcleo, que é
   * quem tem a tabela de extensões e quem recusaria a ação: `open` = "Abrir" e "Mostrar na
   * pasta"; `folder` = só mostrar na pasta; `none` = nenhuma das duas (executável, regra 2).
   *
   * Opcional porque anexo em composição (ainda sem `origem`) não tem ação nenhuma a
   * oferecer; ausente é lido como `folder`, que é o desfecho conservador.
   */
  revealMode?: RevealMode;
  /** O download foi pedido antes, e o núcleo o continua sozinho quando alguém com o arquivo aparecer. */
  esperando?: true;
  /**
   * Origem no fio (§13.4) — presente só em anexo vindo do núcleo; as fixtures do mock
   * não a têm. É o que o card precisa para pedir o download e o reveal.
   */
  origem?: {
    communityId: string;
    blobsCoreKey: string;
    blobId: { byteOffset: number; blockOffset: number; blockLength: number; byteLength: number };
  };
}

export type MessageDeliveryState =
  | "sent"
  | "sending"
  | "failed"
  /**
   * §11.1 — ainda não dá para gravar: a comunidade está abrindo, ou esta conta está em uso em
   * outro computador. Sai sozinha quando der. Não ter ninguém ligado não é isto: o que se
   * escreve fica gravado aqui e chega quando alguém aparecer.
   */
  | "queued";

export interface Message {
  id: string;
  /**
   * §15.6.1 `MessageDto.seq` — a posição no log. Ausente nas bolhas otimistas: antes de a
   * op ser observada na réplica não existe posição nenhuma. É o que ancora o divisor de
   * não-lidas (`Channel.firstUnreadSeq`).
   */
  seq?: number;
  channelId: string;
  authorId: string;
  /** Ausente nas bolhas otimistas, que são sempre de quem está olhando. */
  autor?: PessoaDoFio;
  /** Markdown básico, renderizado só depois de enviado (§11, C9). */
  content: string;
  timestamp: string;
  edited: boolean;
  pinned: boolean;
  replyToId?: string;
  /**
   * §15.6.1 — a citação como o núcleo a projetou: quem foi citado, o trecho e se a citada
   * foi apagada. Só a mensagem projetada tem; a bolha otimista cita pelo `replyToId`, cuja
   * citada está na tela. É o que cita quando a citada está fora do trecho carregado.
   */
  replyTo?: {
    authorId: string;
    autor?: PessoaDoFio;
    excerpt: string | null;
    deleted: boolean;
    /** §18.2 (emenda de 2026-12-02, B15) — a citada está oculta por ban: a citação diz isso. */
    hiddenByBan?: boolean;
  };
  /**
   * §15.6.1 — tombstonada. A linha continua no lugar (o registro existe: respostas o citam
   * e a thread que ele enraíza continua), mas sem conteúdo, anexo, reação nem ação —
   * `frontend.md` §9 2.1, emenda de 2026-11-30 (B75).
   */
  deleted?: boolean;
  /**
   * §18.2 (emenda de 2026-12-02, B15) — oculta por ban. O núcleo só a devolve quando ela é a
   * raiz de uma thread com resposta à mostra; a linha fica, sem conteúdo nem ação, para a
   * conversa dos outros continuar alcançável.
   */
  hiddenByBan?: boolean;
  /**
   * §6.7 — presente quando o núcleo marcou `clockSkewed`: o horário que quem escreveu declarou
   * (`authorTs`). `timestamp` passa a ser o de chegada (`hostTs`), e a linha leva a marca.
   */
  horarioDeclarado?: string;
  /**
   * §3.5 — o MSGREF que o núcleo deu à mensagem (`MessageDto.ref`). É o que "Copiar link"
   * copia; a bolha otimista não tem — ainda não há op observada a que ele aponte.
   */
  ref?: string;
  threadId?: string;
  /** Quantas respostas a thread dela tem, contando as que não estão carregadas. */
  threadReplyCount?: number;
  reactions: Reaction[];
  attachments: Attachment[];
  /** Ids de membros/cargos mencionados; `@everyone` usa o id `everyone`. */
  mentions: string[];
  deliveryState: MessageDeliveryState;
}

export interface Thread {
  id: string;
  rootMessageId: string;
  channelId: string;
}

/* ─── Convites (§7, 0.3) ─────────────────────────────────────────── */

export interface Invite {
  /**
   * Delta **U-04** — presente **só** nos convites criados nesta instalação.
   *
   * O segredo do convite nunca entra no log (`F-21`, `adr-v2.md` A08): se entrasse,
   * qualquer membro poderia emitir convite em nome de outro. `query.invites` já dizia isso
   * por `codeAvailable`, e o adaptador jogava a informação fora com
   * `code: i.code ?? i.invitePublicKey` — o que punha a **chave pública** de 64 hex no
   * lugar do código de 16 caracteres, em fonte monoespaçada, com um botão de copiar ao
   * lado. O que se copiava não era convite nenhum.
   */
  code?: string;
  /** O identificador estável da linha (§15.6): existe para todo convite, criado aqui ou não. */
  invitePublicKey: string;
  communityId: string;
  createdById: string;
  createdAt: string;
  /** Sem expiração por padrão (premissa 4). */
  expiresAt?: string;
  maxUses?: number;
  uses: number;
  revoked: boolean;
}

/**
 * Resultado da resolução de um convite (§7, 0.3), nos desfechos de `backend-v2.md` §12.3;
 * `banned` não vaza dado nenhum da comunidade.
 */
export type InvitePreview =
  | { status: "ok"; community: Community; invitedBy: Member }
  | { status: "already-member"; community: Community }
  | { status: "banned"; communityName: string }
  | { status: "invalid" }
  /** Já entrei por este convite uma vez, e saí: para voltar é preciso outro. */
  | { status: "used"; communityName: string }
  | { status: "ended"; communityName: string }
  | { status: "unreachable"; hint?: string };

/* ─── Busca (§23.1) — resultados de `query.search`, já adaptados ──────────── */

/** Uma mensagem achada pelo FTS do núcleo. O trecho mostrado sai de `content`. */
export interface SearchMessageHit {
  id: string;
  channelId: string;
  channelName: string;
  authorId: string;
  content: string;
  timestamp: string;
}

export interface SearchChannelHit {
  id: string;
  name: string;
  type: ChannelType;
}

/** O que o fio diz de uma pessoa achada. Cor, foto, presença e `handle` são do roster. */
export interface SearchMemberHit {
  identityId: string;
  displayName: string;
  nickname?: string;
}

/** As duas causas de `partial` (§14.5): o histórico ainda está chegando, ou não há ninguém ligado. */
export type SearchPartialReason = "catching-up" | "offline";

export interface BuscaResults {
  messages: SearchMessageHit[];
  channels: SearchChannelHit[];
  members: SearchMemberHit[];
  partial: boolean;
  partialReason?: SearchPartialReason;
}

/* ─── Moderação (§10, 3.3) ───────────────────────────────────────── */

export type ModerationActionType =
  | "kick"
  | "ban"
  | "timeout"
  | "removeTimeout"
  | "deleteMessage"
  /** §2 registra "criou o cargo Contribuidor" no log — o par dele também. */
  | "createRole"
  | "updateRole"
  | "deleteRole"
  | "revokeBan"
  /** §10, 3.4 — o log é da comunidade, não só de punições. */
  | "createChannel"
  | "updateChannel"
  | "deleteChannel"
  | "createCategory"
  | "renameCategory"
  | "deleteCategory"
  | "updateCommunity"
  | "endCommunity"
  | "revokeInvite"
  /** `backend-v2.md` §9.6 (emenda de 2026-12-11) — o alvo é o canal ou a categoria. */
  | "setOverwrite"
  | "syncPermissions";

export interface ModerationAction {
  id: string;
  communityId: string;
  type: ModerationActionType;
  targetId: string;
  targetLabel: string;
  authorId: string;
  /**
   * Rótulo congelado no momento da ação (§6.13) — é a verdade sobre quem agiu
   * mesmo depois de o autor sair e o roster o esquecer.
   */
  authorLabel?: string;
  /**
   * §6.1 L-5 (a) — o `handle` junto do nome no log de moderação. O de quem agiu vem no
   * `UserRef` de `by`; o do alvo é derivado de `targetKey`, que o fio só manda quando o alvo
   * é uma pessoa.
   */
  authorHandle?: string;
  targetHandle?: string;
  reason?: string;
  timestamp: string;
  /** Ainda pode deixar de valer, se alguém tiver feito antes algo que a impede e que não chegou aqui. */
  confirming?: true;
}

/* ─── Voz e compartilhamento de tela (§9, 2.3 / 2.4) ─────────────── */

export interface VoiceParticipant {
  identityId: string;
  speaking: boolean;
  muted: boolean;
  deafened: boolean;
  cameraOn: boolean;
  sharingScreen: boolean;
  /** Falha pontual de mesh com a identidade local (§11, B7). */
  connectionToMe: MeshStatus;
  /** A sala não a ouve agora (a vez no karaokê é de outro, ou só fala quem administra): a voz dela não toca aqui. */
  semVez?: boolean;
  /** Sumiu há pouco, sem se despedir: pode voltar. */
  semSinal?: boolean;
}

/**
 * §17.5/A19 — **estrela, e só estrela**. A árvore de multicast está especificada em §17.8 e
 * **adiada para fora do v1** (A20): não há `topology`, `treeHealth` nem `firstLevelRelays`
 * aqui porque não há árvore a descrever. O que existia eram superfícies do mock desenhadas
 * sobre uma arquitetura revogada (B26).
 *
 * `usingTurnFallback` saiu pelo mesmo motivo, e por um mais forte: §17.3 diz que **tela via
 * TURN é recusada no v1**. Um selo "Via TURN" no tile prometia um caminho que a spec nega.
 */
export interface ScreenShareSession {
  presenterId: string;
  channelId: string;
  /**
   * Quantos assistem. §15.5 manda a **contagem** em `share.viewersChanged`, não a lista:
   * quem assiste não precisa saber quem mais está lá, e quem apresenta descobre pelos pares
   * que serve. Não há teto de espectadores (§90): o que limita é o upload de quem
   * apresenta, e disso cuida a degradação medida de §17.5.
   */
  viewerCount: number;
  /** §17.5 — `high` 2500 kbps · `balanced` 1200 · `low` 600. Não existe "auto". */
  quality: "high" | "balanced" | "low";
}
