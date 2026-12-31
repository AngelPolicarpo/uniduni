// `DecisionState` — §8.1, schema exato.
//
// Tudo aqui é derivado do log e recomputável. O `fold` **nunca** lê `view.db` nem
// `manifest.db` (§1.3 regra 1): recebe o `DS` como argumento e devolve o próximo.
//
// §8.0 exige que `next`, quando o desfecho não é `APPLIED`, difira de `prev` apenas em
// `interpretedSeq`, `lastAuthorSeq` e `lastHostTs`. Pagar O(estado) por registro
// para garantir isso seria inviável num log de 200 000 mensagens, então a mutação é
// copy-on-write por container e por entidade (`Draft`): `prev` fica intacto e `next`
// compartilha tudo que não mudou.

import { MapaPersistente } from './mapa.ts';
import type { OverwriteEntry } from '../permissions/index.ts';

export type Id = string;
export type KeyHex = string;

/** §6.3 — ciclo do membro. `left` cobre saída e expulsão. */
export type MemberState = 'active' | 'left' | 'banned';

// ─── As entidades de §8.1 ───────────────────────────────────────────────────────────────

export type Member = {
  state: MemberState;
  roomTextMuted?: boolean;
  roomVoiceMuted?: boolean;
  roleIds: Set<Id>;
  displayName: string;
  avatarColor: number;
  /**
   * §6.4.2 (emenda de 2026-12-08) — a cor livre `0x00RRGGBB`, quando há. Ausente, vale o
   * `avatarColor` curado. `member.join` zera (o perfil recomeça a cada entrada).
   */
  avatarRgb?: number;
  /**
   * O id da foto (`avatarImageId`, hex). Os bytes **não** ficam aqui: vão só para
   * `members.avatar_image` na `view.db`, e o snapshot de §10.6 não carrega 16 KiB por membro.
   */
  avatarImageId?: string;
  nickname?: string;
  /**
   * §6.1 L-5 — o `fold` marca todo membro ATIVO cujo `displayName` normalizado (NFKC +
   * casefold + colapso de espaço) coincida com o de outro membro ativo da mesma
   * comunidade. Derivado a cada op que muda nome ou conjunto ativo — nunca vem em op.
   */
  displayNameCollision?: true;
  blobsCoreKey?: Buffer;
  joinedAt: number;
  leftAt?: number;
  timeoutUntil?: number;
  bannedAt?: number;
  bannedBy?: Buffer;
  /**
   * R-28 — a linha nasceu de um `mod.ban` sobre quem **não era membro** (ban preventivo). Quem tem essa marca nunca esteve `active`: ela existe para o `member.join` posterior não
   * herdar um `joinedAt` que é o instante do ban, e não a data em que a pessoa entrou.
   */
  preBan?: true;
  storageUsedBytes: number;
};

export type Role = {
  name: string;
  color: number;
  /** §6.4.2 (emenda de 2026-12-08) — cor livre do cargo; ausente, vale `color`. */
  colorRgb?: number;
  rank: string;
  permissions: Set<number>;
  mentionable: boolean;
  isFounder: boolean;
  isDefault: boolean;
  deletedAt?: number;
};

export type Category = {
  name: string;
  rank: string;
  /**
   * §6.5 e §9.6 (emenda de 2026-12-11) — as sobrescritas que os canais sincronizados herdam.
   * Ausente = nenhuma; nunca vazia no `DS`, para a forma canônica ser uma só.
   */
  overwrites?: readonly OverwriteEntry[];
  deletedAt?: number;
};

export type Channel = {
  categoryId: Id;
  type: number;
  name: string;
  topic?: string;
  rank: string;
  readOnlyForRoleIds: Set<Id>;
  /**
   * §6.6 (R-29): modo de fala. Sempre gravado — `channel.create` normaliza o payload
   * ausente para `free`, e o `update` só troca quando o campo vem.
   */
  speechMode: number;
  /** §6.6 (R-29): presente só quando o log o carrega; quem lê aplica o default de §6.6. */
  queueTurnSeconds?: number;
  /**
   * §6.6 (emenda de 2026-12-01, B38): limite de participantes escolhido por quem administra.
   * Ausente = sem limite. Só canal de voz; cada um na sala aplica a mesma conta (§17.4).
   */
  maxParticipants?: number;
  /**
   * §6.6 e §9.6 (emenda de 2026-12-11) — `false` quando o canal tem lista própria; ausente é
   * sincronizado com a categoria, que é o padrão de todo canal (inclusive os de antes).
   */
  permissionsSynced?: false;
  /** A lista própria; só vale com `permissionsSynced = false`. Ausente = nenhuma. */
  overwrites?: readonly OverwriteEntry[];
  deletedAt?: number;
};

/** §8.1 — só metadado de **decisão**, ~120 B por mensagem. Conteúdo mora em `view.db`. */
export type MessageMeta = {
  channelId: Id;
  authorKey: KeyHex;
  deletedAt?: number;
  pinned: boolean;
  threadId?: Id;
  hasAttachment: boolean;
  attachmentBytes: number;
  /**
   * §6.9 — `emoji → identidades que reagiram`, com a PK `(messageId, emoji, identityKey)` da
   * tabela de §10.3 espelhada em memória. R-23 conta as **chaves** deste mapa: um emoji ocupa
   * uma das 20 vagas enquanto tiver ao menos um reagente, e a última remoção o libera.
   *
   * Era `Set<string>` — o conjunto dos emojis já usados, que `reaction.set{present:false}`
   * nunca esvaziava. Isso divergia do `projector`, que rematerializa o campo a partir das
   * linhas **vivas** de `reactions` (§8.1, regra de residência): um nó que herdou snapshot e
   * um nó que reprojetou do `seq` 0 decidiam R-23 diferente sobre o mesmo log. Guardar o
   * reagente é o mínimo que torna as duas leituras a mesma função.
   */
  reactions: Map<string, Set<KeyHex>>;
  hiddenByBan: boolean;
  orphaned: boolean;
};

export type Invite = {
  createdBy: Buffer;
  createdAt: number;
  expiresAt?: number;
  maxUses?: number;
  uses: number;
  revokedAt?: number;
};

export type CommunityMeta = {
  exists: boolean;
  /** Autor da gênese nas comunidades. Nas salas privadas identifica a liderança vigente. */
  founderKey: Buffer;
  privateRoom?: true;
  name: string;
  iconEmoji?: string;
  iconColor: number;
  /** §6.4.2 (emenda de 2026-12-24) — o id da imagem (`avatarImageId`); os bytes só na `view.db`. */
  iconImageId?: string;
  description?: string;
  createdAt: number;
  endedAt?: number;
};

export type DecisionState = {
  /** hex64 da chave pública do core do log (§6.2). */
  readonly communityId: string;
  /** Os mesmos 32 bytes — material de comparação do estágio 3 e de `entityId` (§7.3). */
  readonly communityKey: Buffer;
  interpretedSeq: number;
  opVersionSeen: number;
  /** R-27: gênese fora da forma. **Absorvente** — a partir daí todo registro é `REJECTED`. */
  communityInvalid: boolean;
  /** Monotonicidade de R-1. */
  lastHostTs: number;

  community: CommunityMeta;
  members: Map<KeyHex, Member>;
  roles: Map<Id, Role>;
  categories: Map<Id, Category>;
  channels: Map<Id, Channel>;
  /** Unicidade de R-6, chaveado por `${type}:${name}`. */
  channelNameIndex: Map<string, Id>;
  messages: Mapa<Id, MessageMeta>;
  /**
   * §8.1 — `threadId → id da mensagem raiz`. O nome antigo (`threadsByRoot`) dizia o inverso
   * do que o schema declarado sustenta: R-8 precisa resolver `threadId → canal` em O(1), e
   * R-24 ("uma thread por raiz") já é O(1) pelo `threadId` que a própria `MessageMeta`
   * carrega. Indexar por raiz deixaria R-8 varrendo o mapa (fecha `A-04`).
   */
  rootOfThread: Mapa<Id, Id>;
  invites: Map<KeyHex, Invite>;
  /** R-9, chaveado por `${invitePkHex}:${candidateHex}`. */
  joinedByInvite: Set<string>;
  /** §7.5 — idempotência sem janela, chave `${authorHex}\0${sequenceScope}`. */
  lastAuthorSeq: Mapa<KeyHex, number>;
};

/** Os três mapas que crescem com a conversa. Ver `mapa.ts`. */
type Mapa<K extends string, V> = MapaPersistente<V, K>;

const ZERO32 = Buffer.alloc(32);

/** §8.1 — `interpretedSeq = −1` antes do primeiro registro. */
export function emptyState(communityKey: Buffer, communityId?: string): DecisionState {
  return {
    communityId: communityId ?? communityKey.toString('hex'),
    communityKey,
    interpretedSeq: -1,
    opVersionSeen: 0,
    communityInvalid: false,
    lastHostTs: 0,
    community: {
      exists: false,
      founderKey: ZERO32,
      name: '',
      iconColor: 0,
      createdAt: 0,
    },
    members: new Map(),
    roles: new Map(),
    categories: new Map(),
    channels: new Map(),
    channelNameIndex: new Map(),
    messages: new MapaPersistente(),
    rootOfThread: new MapaPersistente(),
    invites: new Map(),
    joinedByInvite: new Set(),
    lastAuthorSeq: new MapaPersistente(),
  };
}

// ─── Copy-on-write ──────────────────────────────────────────────────────────────────────

type MapContainer =
  | 'members'
  | 'roles'
  | 'categories'
  | 'channels'
  | 'channelNameIndex'
  | 'messages'
  | 'rootOfThread'
  | 'lastAuthorSeq'
  | 'invites';

type Scalar =
  | 'interpretedSeq'
  | 'opVersionSeen'
  | 'lastHostTs'
  | 'communityInvalid';

/**
 * Rascunho do próximo `DS`. Clona um container só quando ele é tocado, e uma entidade só
 * quando ela é mutada — o resto continua sendo o objeto de `prev`.
 *
 * `finish()` devolve `prev` **por identidade** quando nada mudou. É o que dá a §28.4 um
 * teste barato: reprojetar o mesmo prefixo tem de produzir a mesma cadeia de estados.
 */
export class Draft {
  readonly prev: DecisionState;
  #s: DecisionState;
  #cloned = new Set<MapContainer | 'community' | 'joinedByInvite'>();
  #clonedEntities = new Set<string>();
  #dirty = false;

  constructor(prev: DecisionState) {
    this.prev = prev;
    this.#s = { ...prev };
  }

  /** Estado corrente do rascunho — inclui o que já foi mutado neste registro. */
  get state(): DecisionState {
    return this.#s;
  }

  #ensure<T extends MapContainer>(name: T): DecisionState[T] {
    if (!this.#cloned.has(name)) {
      // O `Map` é homogêneo por container; a união de `DecisionState[T]` é o que o
      // construtor genérico não consegue estreitar sozinho.
      const origem = this.#s[name] as ReadonlyMap<unknown, unknown> | MapaPersistente<unknown>;
      this.#s[name] = (origem instanceof MapaPersistente ? origem.copia() : new Map(origem)) as DecisionState[T];
      this.#cloned.add(name);
      this.#dirty = true;
    }
    return this.#s[name];
  }

  members(): Map<KeyHex, Member> {
    return this.#ensure('members');
  }
  roles(): Map<Id, Role> {
    return this.#ensure('roles');
  }
  categories(): Map<Id, Category> {
    return this.#ensure('categories');
  }
  channels(): Map<Id, Channel> {
    return this.#ensure('channels');
  }
  channelNameIndex(): Map<string, Id> {
    return this.#ensure('channelNameIndex');
  }
  messages(): Mapa<Id, MessageMeta> {
    return this.#ensure('messages');
  }
  rootOfThread(): Mapa<Id, Id> {
    return this.#ensure('rootOfThread');
  }
  lastAuthorSeq(): Mapa<KeyHex, number> {
    return this.#ensure('lastAuthorSeq');
  }
  invites(): Map<KeyHex, Invite> {
    return this.#ensure('invites');
  }

  joinedByInvite(): Set<string> {
    if (!this.#cloned.has('joinedByInvite')) {
      this.#s.joinedByInvite = new Set(this.#s.joinedByInvite);
      this.#cloned.add('joinedByInvite');
      this.#dirty = true;
    }
    return this.#s.joinedByInvite;
  }

  community(): CommunityMeta {
    if (!this.#cloned.has('community')) {
      this.#s.community = {
        ...this.#s.community,
      };
      this.#cloned.add('community');
      this.#dirty = true;
    }
    return this.#s.community;
  }

  #mut<T extends object>(
    container: { get(k: string): T | undefined; set(k: string, v: T): unknown },
    tag: string,
    id: string,
    clone: (v: T) => T,
  ): T | undefined {
    const v = container.get(id);
    if (v === undefined) return undefined;
    const chave = `${tag}:${id}`;
    if (this.#clonedEntities.has(chave)) return v;
    const copia = clone(v);
    container.set(id, copia);
    this.#clonedEntities.add(chave);
    return copia;
  }

  mutMember(k: KeyHex): Member | undefined {
    return this.#mut(this.members(), 'm', k, (m) => ({ ...m, roleIds: new Set(m.roleIds) }));
  }

  mutRole(id: Id): Role | undefined {
    return this.#mut(this.roles(), 'r', id, (r) => ({ ...r, permissions: new Set(r.permissions) }));
  }

  mutCategory(id: Id): Category | undefined {
    return this.#mut(this.categories(), 'cat', id, (c) => ({ ...c }));
  }

  mutChannel(id: Id): Channel | undefined {
    return this.#mut(this.channels(), 'ch', id, (c) => ({
      ...c,
      readOnlyForRoleIds: new Set(c.readOnlyForRoleIds),
    }));
  }

  mutMessage(id: Id): MessageMeta | undefined {
    return this.#mut(this.messages(), 'msg', id, (m) => ({
      ...m,
      // Cópia profunda: os `Set` de reagentes são mutados por `reaction.set`.
      reactions: new Map([...m.reactions].map(([e, ks]) => [e, new Set(ks)])),
    }));
  }

  setScalar<K extends Scalar>(k: K, v: DecisionState[K]): void {
    if (this.#s[k] === v) return;
    this.#s[k] = v;
    this.#dirty = true;
  }

  /** Força a materialização de `next` mesmo quando o conteúdo não mudou. */
  touch(): void {
    this.#dirty = true;
  }

  finish(): DecisionState {
    return this.#dirty ? this.#s : this.prev;
  }
}
