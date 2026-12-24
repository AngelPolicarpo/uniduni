/**
 * Adaptadores §15.6 → `domain/types.ts`.
 *
 * Telas, ícones e componentes ficam **intactos**; o que muda é de onde o dado vem. Estas
 * funções são a única costura — traduzem os DTOs do fio para as formas que os componentes
 * já consomem, e é aqui que mora toda divergência entre os dois modelos.
 *
 * Por que a tradução vive aqui e não nos componentes: `domain/types.ts` foi escrito para as
 * fixtures e é mais estreito que §15.6 em vários pontos (cor como token × `u8`, `position`
 * × `rank`, `HostStatus` de 3 × 9 valores). Espalhar essas conversões pelas telas colocaria
 * regra de fronteira dentro da UI e faria cada divergência ser resolvida de um jeito
 * diferente em cada arquivo.
 *
 * Regra desta fatia: **onde o mock não tem aparência para um valor do fio, escolhe-se o
 * vizinho mais conservador e a lacuna fica registrada** — nunca se inventa elemento de tela.
 */

import { tokenDaCor } from "../ipc/cores";
import { hexDaCorLivre } from "../lib/cor";
import type {
  AttachmentKind,
  Attachment,
  AvatarColor,
  Category,
  Channel,
  Community,
  Identity,
  Member,
  Message,
  ModerationAction,
  Permission,
  PessoaDoFio,
  PresenceStatus,
  Reaction,
  Role,
  RoleColor,
  Sobrescrita,
  HostStatus as HostStatusMock,
} from "../domain/types";
import type {
  AuditItem,
  BanItem,
  ChannelDto,
  CommunityDetail,
  CommunityListItem,
  HostStatus,
  IdentityDto,
  MemberEntry,
  MessageDto,
  OutboxItem,
  OverwriteDto,
  Presence,
  RoleDto,
  SearchResult as SearchResultDto,
  StructureDto,
  TimeoutItem,
  UserRef,
} from "../ipc/dto";
import type { BanRecord, TimeoutRecord } from "../store/moderationStore";
import { handleDaChave } from "../lib/handle";
import type { BuscaResults } from "../domain/types";

/* ─── Escalares ──────────────────────────────────────────────────────────── */

/** §6.4.2 — o fio manda `u8`; o mock pinta por token. Fora do catálogo cai no neutro. */
export function corDeAvatar(bruto: unknown): AvatarColor {
  return (tokenDaCor(bruto) ?? "role-neutral") as AvatarColor;
}

/** `accent` não é atribuível a cargo (§6.4.2): se vier, vira neutro. */
export function corDeCargo(bruto: unknown): RoleColor {
  const token = tokenDaCor(bruto);
  return token === null || token === "accent" ? "role-neutral" : token;
}

/**
 * §6.4.2 (emenda de 2026-12-08) — a cor livre e a foto, na forma do domínio. Fora da faixa,
 * a cor livre some (vale o token), como o `fold` faria.
 */
export function aparencia(u: { avatarRgb?: number; avatarImageId?: string }): { avatarRgb?: string; avatarImageId?: string } {
  const rgb = hexDaCorLivre(u.avatarRgb);
  return {
    ...(rgb !== null ? { avatarRgb: rgb } : {}),
    ...(typeof u.avatarImageId === "string" && /^[0-9a-f]{64}$/.test(u.avatarImageId) ? { avatarImageId: u.avatarImageId } : {}),
  };
}

export function corLivreDoCargo(bruto: unknown): { colorRgb?: string } {
  const rgb = hexDaCorLivre(bruto);
  return rgb !== null ? { colorRgb: rgb } : {};
}

export function iso(ms: number | undefined): string {
  return new Date(ms ?? 0).toISOString();
}

/** §6.1 — `offline` não é publicado: a AUSÊNCIA de presença é que o significa. */
export function presenca(p: Presence | undefined): PresenceStatus {
  return p ?? "offline";
}

/**
 * §15.6 `HostStatus` (nove valores) → o que a tela desenha (emenda de 2026-12-02, B15).
 *
 * - `unknown`/`connecting` são a primeira conexão da sessão: "Conectando". Antes caíam em
 *   `reconnecting`, e a abertura do app dizia "Reconectando…" sem ter havido perda.
 * - `incompatible` (§16.3) tem aparência própria: o host está de pé e fala outra versão. Antes
 *   caía em `offline`, e a tela dizia "está offline" com o compositor aberto.
 * - `forked` (§18.9, emenda de 2026-12-02, B70) também tem aparência própria: o log divergiu,
 *   e a tela pede uma escolha. Caindo em `offline`, dizia "está offline" a quem tem o host de pé.
 * - `ended` e `unauthorized` caem em `offline`: a explicação deles é o modo histórico, que
 *   chega por `endedAt`/`removedReason`.
 */
export function statusDoHost(s: HostStatus | undefined): HostStatusMock {
  switch (s) {
    case "online":
      return "online";
    case "unknown":
    case "connecting":
      return "connecting";
    case "reconnecting":
      return "reconnecting";
    case "incompatible":
      return "incompatible";
    case "forked":
      return "forked";
    default:
      return "offline";
  }
}

/** §6 — `type` é numérico no fio; 1 é voz. */
export function tipoDeCanal(t: number): Channel["type"] {
  return t === 1 ? "voice" : "text";
}

/* ─── Entidades ──────────────────────────────────────────────────────────── */

export function identidade(d: IdentityDto): Identity {
  return {
    id: d.key,
    handle: d.handle,
    displayName: d.displayName,
    avatarColor: corDeAvatar(d.avatarColor),
    ...aparencia(d),
    // O mock mostra a chave truncada em Configurações; é a mesma chave pública.
    publicKey: d.key,
    presence: presenca(d.presence),
    createdAt: iso(d.createdAt),
  };
}

export function pessoaDoFio(u: UserRef): PessoaDoFio {
  return {
    displayName: u.displayName,
    avatarColor: corDeAvatar(u.avatarColor),
    ...aparencia(u),
    ...(u.nickname !== undefined ? { nickname: u.nickname } : {}),
  };
}

export function membroDeRef(communityId: string, u: UserRef, extra?: Partial<Member>): Member {
  return {
    ...pessoaDoFio(u),
    identityId: u.key,
    communityId,
    handle: u.handle,
    // §6.1 L-5 (b) — vinha no fio e era descartada aqui: o aviso nunca aparecia.
    ...(u.collision === true ? { collision: true as const } : {}),
    roleIds: [],
    joinedAt: iso(0),
    presence: "offline",
    banned: false,
    ...extra,
  };
}

/**
 * `roleId` é o cargo do GRUPO — o de maior rank. Ele só é usado quando um host mais antigo
 * responde sem `roleIds` (§15.6, emenda de 2026-09-06): o roster de hoje carrega o conjunto
 * inteiro, e é ele que vale, porque §9.2 é união e R-3 exige o base em `member.setRoles`.
 */
export function membroDeEntrada(communityId: string, m: MemberEntry, roleId: string): Member {
  const todos = Array.isArray(m.roleIds) && m.roleIds.length > 0 ? m.roleIds : [roleId];
  return membroDeRef(communityId, m, {
    roleIds: todos,
    joinedAt: iso(m.joinedAt),
    presence: presenca(m.presence),
  });
}

export function cargo(r: RoleDto, posicao: number): Role {
  return {
    id: r.id,
    name: r.name,
    color: corDeCargo(r.color),
    ...corLivreDoCargo(r.colorRgb),
    // `rank` é índice fracionário (§6.4.1) e não é comparável a um inteiro. A posição do
    // mock é ordinal, e `query.roles` já vem em `rank DESC`: a ordem do array É a hierarquia.
    position: posicao,
    permissions: r.permissions as Role["permissions"],
    mentionable: r.mentionable,
    memberCount: r.memberCount,
    ...(r.isDefault ? { isDefault: true } : {}),
    ...(r.isFounder ? { isFounder: true } : {}),
  };
}

export function comunidade(c: CommunityListItem, detalhe?: CommunityDetail, estrutura?: StructureDto): Community {
  return {
    id: c.id,
    name: c.name,
    ...(c.iconEmoji !== undefined ? { iconEmoji: c.iconEmoji } : {}),
    iconColor: corDeAvatar(c.iconColor),
    ...(c.iconImageId !== undefined ? { iconImageId: c.iconImageId } : {}),
    // §6.2 — `description` e `createdAt` vêm de `query.community` (`{ ...community }`), não da
    // lista do rail. Sem o detalhe, ficam ausentes; quem os traz é `sincronizarComunidade`.
    ...(detalhe?.description !== undefined ? { description: detalhe.description } : {}),
    ...(detalhe !== undefined ? { createdAt: iso(detalhe.createdAt) } : {}),
    // `hostPeerId` do mock é identificação de quem hospeda; no fio isso é `hostRef.key`, que
    // só `query.community` traz. Sem detalhe carregado, fica a própria comunidade.
    hostPeerId: detalhe?.hostRef.key ?? c.id,
    isHostedByMe: c.isHostedByMe,
    memberCount: c.memberCount,
    categoryIds: (estrutura?.categories ?? []).map((cat) => cat.id),
    // Os cargos da comunidade vêm de query.roles e são populados por sincronizarComunidade
    roleIds: [],
    connectionHealth: { hostStatus: statusDoHost(c.hostStatus) },
    // §18.4 passo 5 — o que faz a comunidade aparecer no rail em modo histórico.
    ...(c.removedReason !== undefined ? { removedReason: c.removedReason } : {}),
    ...(c.retainUntil !== undefined ? { retainUntil: c.retainUntil } : {}),
    // §18.5 / U-17 — encerrada tem aparência própria, e ela não depende de eu ter saído.
    ...(c.endedAt !== undefined ? { endedAt: c.endedAt } : {}),
    // §7.2 regra 5 — o DTO sempre trouxe o booleano, e nenhuma tela o lia (B72).
    ...(c.partialInterpretation ? { partialInterpretation: true } : {}),
    // §11.4 — o relógio desta máquina atrás do log, só em comunidade hospedada aqui.
    ...(c.clockSkewMs !== undefined ? { clockSkewMs: c.clockSkewMs } : {}),
  };
}

export function categoria(communityId: string, c: StructureDto["categories"][number]): Category {
  return {
    id: c.id,
    communityId,
    name: c.name,
    channelIds: c.channels.map((ch) => ch.id),
    collapsed: c.collapsed,
    ...(c.overwrites !== undefined && c.overwrites.length > 0 ? { overwrites: sobrescritas(c.overwrites) } : {}),
  };
}

/** §15.6 (emenda de 2026-12-11) — os nomes vêm de §9.1; nome desconhecido não entra. */
function sobrescritas(lista: readonly OverwriteDto[]): Sobrescrita[] {
  return lista.map((o) => ({ roleId: o.roleId, allow: soConhecidas(o.allow), deny: soConhecidas(o.deny) }));
}

function soConhecidas(nomes: readonly string[]): Permission[] {
  return nomes.filter((n): n is Permission => PERMISSOES_CONHECIDAS.has(n));
}

const PERMISSOES_CONHECIDAS: ReadonlySet<string> = new Set<Permission>([
  "manage_community", "manage_channels", "view_audit_log",
  "send_messages", "attach_files", "add_reactions", "mention_everyone", "pin_messages", "manage_messages",
  "voice_speak", "voice_mute_others", "voice_share_screen",
  "create_invite", "kick_members", "ban_members", "timeout_members", "manage_roles",
]);

export function canal(communityId: string, categoryId: string, ch: ChannelDto): Channel {
  return {
    id: ch.id,
    communityId,
    categoryId,
    type: tipoDeCanal(ch.type),
    name: ch.name,
    ...(ch.topic !== undefined ? { topic: ch.topic } : {}),
    unreadCount: ch.unread.count,
    pendingMentions: ch.unread.mentions,
    muted: ch.muted,
    ...(ch.firstUnreadSeq !== undefined ? { firstUnreadSeq: ch.firstUnreadSeq } : {}),
    // §15.6 dá as DUAS coisas, e cada uma tem um consumidor. `readOnly` é a regra de §6.7 já
    // resolvida para quem perguntou, e é ela que o gate da tela lê; `readOnlyForRoleIds` é a
    // lista crua, que a tela de edição do canal reabre.
    //
    // Aqui morava um defeito de tradução: `readOnly: true` virava `readOnlyForRoleIds: []`,
    // e o seletor — que devolve `false` para lista vazia — dizia que TODO canal restrito era
    // gravável. `#avisos` abria com o compositor liberado para qualquer pessoa, e a recusa
    // só aparecia depois de escrever a mensagem.
    readOnly: ch.readOnly,
    ...(ch.readOnlyForRoleIds !== undefined && ch.readOnlyForRoleIds.length > 0
      ? { readOnlyForRoleIds: [...ch.readOnlyForRoleIds] }
      : {}),
    ...(ch.voice !== undefined
      ? { voiceParticipantIds: ch.voice.first.map((u) => u.key), voiceParticipantCount: ch.voice.count }
      : {}),
    // §6.6 (emenda de 2026-08-28) — o núcleo já devolve com os defaults aplicados; a
    // conversão do número para o rótulo é a única tradução que cabe aqui.
    speechMode: modoDeFala(ch.speechMode),
    queueTurnSeconds: ch.queueTurnSeconds,
    ...(ch.maxParticipants !== undefined ? { maxParticipants: ch.maxParticipants } : {}),
    // §9.6 (emenda de 2026-12-11). Núcleo anterior à emenda não manda: o canal fica sem os
    // campos, e quem lê trata como sincronizado e cai na união dos cargos.
    ...(ch.permissionsSynced === false ? { permissionsSynced: false } : {}),
    ...(ch.overwrites !== undefined && ch.overwrites.length > 0 ? { overwrites: sobrescritas(ch.overwrites) } : {}),
    ...(ch.myPermissions !== undefined ? { myPermissions: soConhecidas(ch.myPermissions) } : {}),
  };
}

/** `u8` de §6.6 → rótulo da UI. Valor fora do enum é tratado como `free` (§7.2 regra 4). */
function modoDeFala(n: number): Channel["speechMode"] {
  return n === 1 ? "queue" : n === 2 ? "admins" : "free";
}

export function mensagem(m: MessageDto, _euId: string | null): Message {
  return {
    id: m.id,
    seq: m.seq,
    channelId: m.channelId,
    authorId: m.author.key,
    autor: pessoaDoFio(m.author),
    // §15.6.1 — `null` é tombstone, e a linha diz isso por `deleted` (B75). Aqui morava a
    // nota de U-20 escrita como conteúdo: a linha apagada saía com a barra de ações inteira,
    // e editar abria o editor com a nota dentro. A nota é do modal de apagar.
    // A oculta por ban chega com o texto; nenhuma superfície da tela o usa (links, cópia,
    // citação), então ele não entra.
    content: m.hiddenByBan ? "" : (m.content ?? ""),
    ...(m.deleted || m.content === null ? { deleted: true } : {}),
    // §18.2 — o núcleo só devolve a oculta quando ela ancora uma thread com resposta à mostra.
    ...(m.hiddenByBan ? { hiddenByBan: true } : {}),
    // §6.7 — "a UI exibe `authorTs`; se `clockSkewed`, exibe `hostTs` com o aviso" (emenda de
    // 2026-12-02, B15). A marca acende também para a mensagem que esperou mais de
    // `CLOCK_SKEW_MS` na fila, porque `authorTs` é o instante do envio — o aviso não culpa o
    // relógio de ninguém.
    timestamp: iso(m.clockSkewed ? m.hostTs : m.authorTs),
    ...(m.clockSkewed ? { horarioDeclarado: iso(m.authorTs) } : {}),
    edited: m.editedAt !== undefined,
    pinned: m.pinned,
    ...(m.replyTo !== undefined ? { replyToId: m.replyTo.messageId } : {}),
    ...(m.ref !== undefined ? { ref: m.ref } : {}),
    // A citação projetada. Sem `author` a citada não está projetada aqui, e não há o que
    // citar — o mesmo desfecho de antes, quando a UI procurava só no trecho carregado.
    ...(m.replyTo?.author !== undefined
      ? {
          replyTo: {
            authorId: m.replyTo.author.key,
            autor: pessoaDoFio(m.replyTo.author),
            excerpt: m.replyTo.excerpt,
            deleted: m.replyTo.deleted,
            ...(m.replyTo.hiddenByBan ? { hiddenByBan: true } : {}),
          },
        }
      : {}),
    ...(m.threadId !== undefined ? { threadId: m.threadId } : {}),
    ...(m.threadReplyCount !== undefined ? { threadReplyCount: m.threadReplyCount } : {}),
    // Reações e anexo não estão no `MessageDto` (§15.6.1): vêm de `query.message`, sob
    // demanda. A lista vazia é o estado antes de a linha ser detalhada, não uma afirmação
    // de que não há reação.
    reactions: [],
    attachments: [],
    mentions: [
      ...m.mentions.identityKeys,
      ...m.mentions.roleIds,
      ...(m.mentions.everyone ? ["everyone"] : []),
    ],
    // Mensagem projetada já está no log: entregue. A fila é da outbox, e é ela que produz
    // `queued`/`sending`/`failed` — nunca esta função.
    // m.mentionsMe está no DTO para destaques visuais se o domínio Message adotar o campo.
    deliveryState: "sent",
  };
}

/* ─── Fila da outbox (§11.3 × §15.6 `query.outbox`) ──────────────────────── */

/** O que `aplicarFila` consome: a bolha já na forma do mock, ou nada. */
export interface BolhaDaFila {
  /** `clientRef` — o mesmo id da bolha otimista que a originou. */
  ref: string;
  opId: string;
  channelId: string;
  content: string;
  /** ISO do `enqueuedAt` de §15.6 — o instante do enfileiramento, não o do log. */
  timestamp: string;
  deliveryState: Message["deliveryState"];
  /** B65 — a última tentativa voltou `E_STORAGE_FULL`: o host está sem espaço em disco. */
  semEspaco: boolean;
  /** `dropped` (§11.7): a op acabou, e a linha dela fica na fila para sempre. Ver `aplicarFila`. */
  descartada: boolean;
}

/**
 * Estado de entrega da UI a partir do estado da outbox (§11.3). O mock tem quatro
 * estados; a outbox tem cinco. `awaiting-confirmation` (ACK recebido, ainda não
 * observado na réplica) não é entrega para o normativo — "sending" é o vizinho
 * honesto, e é a opacidade reduzida de §6 que a linha já sabe desenhar.
 */
export function estadoDeEntrega(estado: string): Message["deliveryState"] | null {
  switch (estado) {
    case "queued":
      return "queued";
    case "sending":
    case "awaiting-confirmation":
      return "sending";
    case "failed":
      return "failed";
    default:
      // `dropped` não é estado de entrega: é o fim da op, e `bolhaDaFila` o marca à parte.
      return null;
  }
}

/**
 * Bolha de fila a partir de um item de `query.outbox`. Só itens COM `clientRef`,
 * canal e preview de conteúdo viram bolha — são os que esta instalação enfileirou
 * pela UI (fecha F-16: "o preview é o que permite a UI redesenhar a fila ao
 * reabrir"). Reação/edição/thread têm `targetMessageId`, não conteúdo, e aplicam
 * sobre mensagens reais quando drenarem — nunca viram linha nova.
 */
export function bolhaDaFila(item: OutboxItem): BolhaDaFila | null {
  if (item.clientRef === undefined || item.channelId === undefined) return null;
  const content = item.preview.content;
  if (content === undefined) return null;
  // `cancelled` é a própria pessoa descartando: não há falha a mostrar.
  const descartada = item.state === "dropped" && item.droppedReason !== "cancelled";
  const deliveryState = descartada ? "failed" : estadoDeEntrega(item.state);
  if (deliveryState === null) return null;
  return {
    ref: item.clientRef,
    opId: item.opId,
    channelId: item.channelId,
    content,
    timestamp: iso(item.enqueuedAt),
    deliveryState,
    semEspaco: item.lastError === "E_STORAGE_FULL",
    descartada,
  };
}

export function reacoes(lista: ReadonlyArray<{ emoji: string; count: number; mine: boolean }>, euId: string | null): Reaction[] {
  return lista.map((r) => ({
    emoji: r.emoji,
    count: r.count,
    // O fio diz apenas SE eu reagi (`mine`), não quem mais reagiu — `query.reactors` é uma
    // consulta à parte. O mock usa `userIds` só para destacar o próprio chip, e é isso que
    // a lista de um elemento preserva.
    userIds: r.mine && euId !== null ? [euId] : [],
  }));
}

/**
 * Threads que a página do canal revela e a store ainda não conhece — as criadas em
 * OUTRAS instalações (§61.4). Devolve só os **ids**: a raiz NÃO é dedutível daqui.
 *
 * Deduzi-la como o registro de menor `seq` da página parece seguro por R-24 (o fold
 * só aceita resposta em thread existente), mas a página é a janela de 50 de §23.3 —
 * uma thread aberta há tempo tem a raiz FORA dela, e o palpite elegia uma resposta
 * como âncora. Pior: `conhecidas` então a dava por resolvida, e o indicador "N
 * respostas" ficava para sempre sob a mensagem errada. Quem sabe a raiz é
 * `query.thread` (`threads.root_message_id`); quem a pergunta é o sincronizador.
 *
 * Conhecidas não entram — quem assenta a temporária local é `assentarThreadReal`, e
 * sobrescrevê-la aqui a reverteria.
 */
export function threadsDaPagina(
  dtos: ReadonlyArray<{ id: string; seq: number; threadId?: string; channelId: string }>,
  conhecidas: ReadonlySet<string>,
): string[] {
  const ids: string[] = [];
  const vistas = new Set<string>();
  for (const dto of dtos) {
    if (dto.threadId === undefined || conhecidas.has(dto.threadId) || vistas.has(dto.threadId)) continue;
    vistas.add(dto.threadId);
    ids.push(dto.threadId);
  }
  return ids;
}

/** Número do fio (§7.4.1 `u8 kind`) → token do domínio. A ordem É a de §13.6. */
const KINDS: Record<number, AttachmentKind> = {
  0: "image",
  1: "video",
  2: "audio",
  3: "document",
  4: "other",
  5: "other",
};

/**
 * Anexo de §15.6.1 → domínio. O `id` é o `blobIdHex` de §13.2 — os 16 primeiros bytes do
 * hash —, a MESMA chave que os eventos `blob.*` usam no fio (emenda de 2026-08-22), então
 * progresso/conclusão casam com o card sem tradução extra.
 */
export function anexo(
  dto: {
    blobsCoreKey: string;
    blobId: { byteOffset: number; blockOffset: number; blockLength: number; byteLength: number };
    name: string;
    sizeBytes: number;
    kind: number;
    hash: string;
    progress: number;
    availablePeers: number;
    hostAvailable: boolean;
    revealMode?: "open" | "folder" | "none";
  },
  communityId: string,
): Attachment {
  return {
    id: dto.hash.slice(0, 32),
    name: dto.name,
    sizeBytes: dto.sizeBytes,
    kind: KINDS[dto.kind] ?? "other",
    // §15.6.1/§13.4 — o fio fala 0..1; o card fala 0..100.
    downloadProgress: Math.round(dto.progress * 100),
    availablePeers: dto.availablePeers,
    hostAvailable: dto.hostAvailable,
    // §13.6 — quem decide é o núcleo. Um núcleo mais antigo não manda o campo; ler a
    // ausência como `folder` é a leitura conservadora (mostrar na pasta nunca entrega
    // arquivo a programa nenhum).
    revealMode: dto.revealMode ?? "folder",
    origem: {
      communityId,
      blobsCoreKey: dto.blobsCoreKey,
      blobId: dto.blobId,
    },
  };
}

/* ─── Moderação (§15.6 leituras; §6.13 rótulos congelados) ───────────────── */

/**
 * Entrada do `query.auditLog` → domínio. O `type` é o `AuditType` fechado do fold
 * (§6.13/§7.4 coluna Aud.) e a união do domínio cobre os mesmos 22; um tipo
 * DESCONHEIDO (host mais novo que o renderer) não derruba a tela — descreve-se
 * pelo rótulo genérico, como as notificações de §16.3 já fazem.
 */
export function entradaDeAuditoria(
  item: AuditItem,
  communityId: string,
): ModerationAction {
  const alvoHandle = item.targetKey !== undefined ? handleDaChave(item.targetKey) : null;
  return {
    id: item.id,
    communityId,
    type: item.type as ModerationAction["type"],
    targetId: item.targetKey ?? item.targetId ?? "",
    targetLabel: item.targetLabel ?? item.targetKey ?? item.targetId ?? "—",
    authorId: item.by.key,
    authorLabel: item.byLabel,
    authorHandle: item.by.handle,
    ...(alvoHandle !== null ? { targetHandle: alvoHandle } : {}),
    ...(item.reason !== undefined ? { reason: item.reason } : {}),
    timestamp: iso(item.at),
  };
}

/** Banido vivo de `query.bans`. O rótulo é o que o roster tem AGORA (§15.6). */
export function banido(item: BanItem, communityId: string): BanRecord {
  return {
    communityId,
    identityId: item.target.key,
    label: item.target.displayName || item.target.key.slice(0, 8),
    handle: item.target.handle,
    byId: item.by.key,
    byLabel: item.by.displayName || item.by.key.slice(0, 8),
    at: iso(item.at),
    ...(item.reason !== undefined ? { reason: item.reason } : {}),
  };
}

/** Timeout de `query.timeouts`; expirados ficam fora — são história, não estado. */
export function timeout(item: TimeoutItem, communityId: string): TimeoutRecord | null {
  if (item.expired) return null;
  return {
    communityId,
    identityId: item.target.key,
    label: item.target.displayName || item.target.key.slice(0, 8),
    handle: item.target.handle,
    byId: item.by.key,
    byLabel: item.by.displayName || item.by.key.slice(0, 8),
    at: iso(item.at),
    until: item.until,
    ...(item.reason !== undefined ? { reason: item.reason } : {}),
  };
}

/**
 * `query.search` (§23.1) → o que o painel desenha. O membro atravessa só com o que o fio diz
 * dele: a tela completa pelo roster, em vez de receber cor, presença e identificador inventados.
 * `partial`/`partialReason` atravessam sem tradução — as quatro causas são do fio, e a tela é
 * quem as nomeia.
 */
export function resultadoDeBusca(dto: SearchResultDto): BuscaResults {
  return {
    messages: dto.messages.map((m) => ({
      id: m.id,
      channelId: m.channelId,
      channelName: m.channelName,
      authorId: m.authorKeyHex,
      content: m.content,
      timestamp: iso(m.authorTs),
    })),
    channels: dto.channels.map((c) => ({ id: c.id, name: c.name, type: tipoDeCanal(c.type) })),
    members: dto.members.map((m) => ({
      identityId: m.identityKeyHex,
      displayName: m.displayName,
      ...(m.nickname !== null ? { nickname: m.nickname } : {}),
    })),
    partial: dto.partial,
    ...(dto.partialReason !== undefined ? { partialReason: dto.partialReason } : {}),
  };
}
