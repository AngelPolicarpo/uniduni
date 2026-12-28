// `permissions` — L1, permissão efetiva e hierarquia (§9.1 a §9.3).
//
// §4: função pura sobre `DecisionState`, não depende de nenhum módulo e **não pode ler
// banco**. Por não depender de `errors`, as recusas saem como o **literal** do código de
// §20.2; quem monta o `AppError` é o `fold`, que depende dos dois. O tipo garante que um
// literal inventado não compile lá.

/**
 * §9.1 — catálogo fechado, 17 permissões. O número é **constante de protocolo** (§27.1):
 * é ele que viaja em `arr<u8> permissions` dentro de material assinado, então a numeração é
 * a ordem desta tabela, é fixa, e nenhum número é reaproveitado. Dois clientes com
 * numerações diferentes concederiam permissões diferentes lendo o mesmo log.
 */
export const PERMISSIONS = {
  manage_community: 0,
  manage_channels: 1,
  view_audit_log: 2,
  send_messages: 3,
  attach_files: 4,
  add_reactions: 5,
  mention_everyone: 6,
  pin_messages: 7,
  manage_messages: 8,
  voice_speak: 9,
  voice_mute_others: 10,
  voice_share_screen: 11,
  create_invite: 12,
  kick_members: 13,
  ban_members: 14,
  timeout_members: 15,
  manage_roles: 16,
} as const;

export type Permission = keyof typeof PERMISSIONS;
export type PermissionNumber = (typeof PERMISSIONS)[Permission];

/** Índice reverso, na ordem da tabela de §9.1. */
export const PERMISSION_BY_NUMBER: readonly Permission[] = Object.keys(PERMISSIONS) as Permission[];

export const ALL_PERMISSIONS: readonly Permission[] = PERMISSION_BY_NUMBER;

/** §9.1: um `u8` fora de `0..16` é `E_VALIDATION.permissions`, nunca ignorado em silêncio. */
export function permissionFromNumber(n: number): Permission | null {
  return Number.isInteger(n) && n >= 0 && n < PERMISSION_BY_NUMBER.length
    ? (PERMISSION_BY_NUMBER[n] as Permission)
    : null;
}

export function permissionNumber(p: Permission): PermissionNumber {
  return PERMISSIONS[p];
}

// ─── Cargos ────────────────────────────────────────────────────────────────────────────

/** O recorte de §6.4 que a autorização precisa. Nada além disto é lido aqui. */
export type RoleView = {
  readonly id: string;
  /** Chave fracionária base62 de §6.4.1. */
  readonly rank: string;
  readonly permissions: readonly Permission[];
  readonly isFounder: boolean;
  readonly isDefault: boolean;
};

export type RoleLookup = (roleId: string) => RoleView | undefined;

/**
 * §9.2 — `efetiva(membro) = união das permissões de todos os cargos ativos`. Sem negação,
 * sem override por canal, sem herança. Um `roleId` que não resolve é ignorado: `role.delete`
 * limpa as referências penduradas (§6.4.1, `F-31`), e uma referência sobrevivente não pode
 * conceder nada.
 */
export function effectivePermissions(
  roleIds: readonly string[],
  roles: RoleLookup,
): ReadonlySet<Permission> {
  const out = new Set<Permission>();
  for (const id of roleIds) {
    const role = roles(id);
    if (role === undefined) continue;
    for (const p of role.permissions) out.add(p);
  }
  return out;
}

export function hasPermission(
  roleIds: readonly string[],
  roles: RoleLookup,
  p: Permission,
): boolean {
  for (const id of roleIds) {
    if (roles(id)?.permissions.includes(p) === true) return true;
  }
  return false;
}

// ─── Rank e hierarquia ─────────────────────────────────────────────────────────────────

/** §7.2.1 e §27.1 — o alfabeto e o teto de comprimento do tipo `rank`. */
export const RANK_DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const RANK_MAX_LEN = 64;

/** §27.1 / §6.4.1 — `rank` do cargo Fundador, atribuído no `seq` 1 da gênese (R-27b). */
export const RANK_TOP = 'zz';

/** §27.1 / §6.4.1 — `rank` do cargo base, atribuído no `seq` 2 (R-27b). Não é `'0'`. */
export const RANK_BOTTOM = '1';

/**
 * §27.1 / R-27(a) — `topRank` do principal de gênese, válido só nos `seq` 0..5 e **nunca
 * gravado** como `rank` de cargo.
 *
 * São 65 caracteres contra o teto de 64 de `RANK_MAX_LEN`: isso o torna simultaneamente
 * maior que qualquer `rank` válido na ordem lexicográfica **e** impossível de ser um `rank`
 * válido — não há como gravá-lo em cargo por acidente. `isValidRank` recusa-o.
 */
export const RANK_GENESIS = 'z'.repeat(65);

export type Rank = string;

/** §7.2.1 — base62, 1..64 caracteres, nunca terminando em `0`. */
export function isValidRank(s: string): boolean {
  if (s.length < 1 || s.length > RANK_MAX_LEN) return false;
  for (const c of s) if (!RANK_DIGITS.includes(c)) return false;
  return !s.endsWith('0');
}

/**
 * §6.4.1 — `rank` é base62 (`0-9A-Za-z`) ordenada lexicograficamente. A ordem ASCII de
 * `0-9` (48–57) < `A-Z` (65–90) < `a-z` (97–122) coincide com a ordem base62, então a
 * comparação nativa de strings **já é** a ordenação normativa — inclusive para
 * `RANK_GENESIS`, que é maior que tudo por construção.
 */
export function compareRank(a: Rank, b: Rank): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** §9.3 — maior `rank` entre os cargos ativos. `null` quando não há cargo que resolva. */
export function topRank(roleIds: readonly string[], roles: RoleLookup): string | null {
  let top: string | null = null;
  for (const id of roleIds) {
    const role = roles(id);
    if (role === undefined) continue;
    if (top === null || role.rank > top) top = role.rank;
  }
  return top;
}

/** Os códigos de §20.2 que a ordem de §9.3 pode produzir. */
export type AuthorityDenial =
  | 'E_FOUNDER_IMMUTABLE'
  | 'E_FOUNDER_TOP'
  | 'E_FOUNDER_IMMUNE'
  | 'E_SELF_TARGET'
  | 'E_HIERARCHY';

/**
 * Os fatos que §9.3 exige, já resolvidos contra o `DS` por quem chama. Manter isto como
 * dados — em vez de o módulo navegar o `DS` — é o que o mantém puro e testável (§4).
 */
export type AuthorityContext = {
  readonly authorTopRank: Rank | null;
  readonly targetTopRank: Rank | null;
  /** Passo 1: o alvo **é** o cargo Fundador. */
  readonly targetIsFounderRole?: boolean;
  /** Passo 1: `role.move` que levaria um cargo a `rank ≥` o do Fundador. */
  readonly moveReachesFounderRank?: boolean;
  /** Passo 2: o alvo é o Fundador original. */
  readonly targetIsOriginalFounder?: boolean;
  /** Passo 2: `mod.*` do autor sobre si mesmo (R-16). */
  readonly targetIsSelf?: boolean;
};

/**
 * §9.3 — a ordem do estágio 12, que fecha `HOLE-16`: **a imunidade do alvo é conferida
 * antes da comparação de `rank`**.
 *
 * Sem essa ordem, `E_FOUNDER_IMMUTABLE` e `E_FOUNDER_TOP` eram inalcançáveis — o cargo
 * Fundador tem sempre o `rank` máximo, então a comparação genérica de R-4 recusava antes,
 * com `E_HIERARCHY`, para todo autor, inclusive o próprio Fundador. Dois códigos do
 * catálogo nunca apareciam e a UI não tinha como dizer "este cargo não é editável" em vez
 * de "você não tem hierarquia sobre ele".
 *
 * Devolve `null` quando o autor pode agir.
 */
export function authorizeOverTarget(ctx: AuthorityContext): AuthorityDenial | null {
  // 1. o cargo Fundador, e o movimento que alcançaria o rank dele
  if (ctx.targetIsFounderRole === true) return 'E_FOUNDER_IMMUTABLE';
  if (ctx.moveReachesFounderRank === true) return 'E_FOUNDER_TOP';

  // 2. imunidades de pessoa (R-16)
  if (ctx.targetIsOriginalFounder === true) return 'E_FOUNDER_IMMUNE';
  if (ctx.targetIsSelf === true) return 'E_SELF_TARGET';

  // 3. só então o rank — estritamente menor, nunca igual, nunca maior (§9.3)
  const { authorTopRank: autor, targetTopRank: alvo } = ctx;
  if (autor === null) return 'E_HIERARCHY';
  if (alvo === null) return null; // alvo sem cargo ativo está abaixo de qualquer autor
  return compareRank(alvo, autor) < 0 ? null : 'E_HIERARCHY';
}

// ─── Anti-escalada (§9.3: R-4, R-5, R-11) ──────────────────────────────────────────────

/**
 * R-11 — o cargo base nunca pode conter nenhuma destas. É a regra que fecha o vetor real:
 * sem ela, editar o cargo base — que **todo** membro presente, futuro e reingressante
 * recebe automaticamente — concederia moderação a toda a comunidade.
 */
export const BASE_ROLE_FORBIDDEN: ReadonlySet<Permission> = new Set<Permission>([
  'manage_community',
  'manage_channels',
  'manage_roles',
  'manage_messages',
  'ban_members',
  'kick_members',
  'timeout_members',
  'mention_everyone',
  'view_audit_log',
  'voice_mute_others',
  'create_invite',
]);

/**
 * R-11 — a primeira permissão proibida no cargo base, na ordem de §9.1, ou `null`.
 * Determinística de propósito: duas réplicas precisam nomear a **mesma** permissão.
 */
export function baseRoleViolation(perms: readonly Permission[]): Permission | null {
  const pedidas = new Set(perms);
  for (const p of ALL_PERMISSIONS) {
    if (BASE_ROLE_FORBIDDEN.has(p) && pedidas.has(p)) return p;
  }
  return null;
}

/**
 * R-5 — ninguém concede a um cargo permissão que não possui no conjunto efetivo. Devolve a
 * primeira permissão escalada na ordem de §9.1, ou `null`.
 */
export function escalation(
  granted: readonly Permission[],
  authorEffective: ReadonlySet<Permission>,
): Permission | null {
  const pedidas = new Set(granted);
  for (const p of ALL_PERMISSIONS) {
    if (pedidas.has(p) && !authorEffective.has(p)) return p;
  }
  return null;
}

// ─── Canal somente-leitura (R-21, R-22) ────────────────────────────────────────────────

/**
 * §9.2 e R-22 — a única exceção por canal. O membro perde `send_messages` naquele canal se
 * **todos** os seus cargos estiverem em `readOnlyForRoleIds`. Basta um cargo de fora para
 * poder escrever.
 *
 * Membro sem cargo nenhum não é silenciado por esta regra: R-3 garante que todo membro
 * ativo carrega o cargo base, então a lista vazia não acontece num `DS` são — e "todos de
 * uma lista vazia estão na lista" seria uma recusa que a regra não pede.
 */
export function isReadOnlyFor(
  roleIds: readonly string[],
  readOnlyForRoleIds: readonly string[],
): boolean {
  if (roleIds.length === 0 || readOnlyForRoleIds.length === 0) return false;
  const bloqueados = new Set(readOnlyForRoleIds);
  return roleIds.every((id) => bloqueados.has(id));
}

// ─── Permissões por canal (§9.6, emenda de 2026-12-11) ─────────────────────────────────

/**
 * §9.6 — as nove permissões que uma sobrescrita de canal ou categoria pode mudar. As outras
 * oito são da comunidade: pedi-las numa sobrescrita é `E_VALIDATION`.
 */
export const CHANNEL_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  'send_messages',
  'attach_files',
  'add_reactions',
  'mention_everyone',
  'pin_messages',
  'manage_messages',
  'voice_speak',
  'voice_mute_others',
  'voice_share_screen',
]);

/**
 * Uma sobrescrita: o que o cargo ganha (`allow`) e perde (`deny`) naquele escopo, em números
 * de §9.1, ordenados e sem repetição. No `DS` a lista é ordenada por `roleId`, com no máximo
 * uma entrada por cargo — forma canônica, para snapshot e reprojeção darem os mesmos bytes.
 */
export type OverwriteEntry = {
  readonly roleId: string;
  readonly allow: readonly number[];
  readonly deny: readonly number[];
};

/**
 * §9.6 passo 3 — a lista que vale no canal: a da categoria enquanto o canal estiver
 * sincronizado (`permissionsSynced` ausente ou `true`), senão a própria.
 */
export function overwritesInEffect(
  channel: { readonly permissionsSynced?: boolean; readonly overwrites?: readonly OverwriteEntry[] },
  category: { readonly overwrites?: readonly OverwriteEntry[]; readonly deletedAt?: number } | undefined,
): readonly OverwriteEntry[] {
  if (channel.permissionsSynced === false) return channel.overwrites ?? [];
  if (category === undefined || category.deletedAt !== undefined) return [];
  return category.overwrites ?? [];
}

/**
 * §9.6 — o efetivo de um membro num canal, dada a lista que vale ali. Função pura: o `fold`,
 * a sala de voz, a pré-checagem do cliente e `query.structure` decidem pela mesma.
 *
 * 1. cargo Fundador: as 17, sem sobrescrita;
 * 2. a união de §9.2;
 * 3. a entrada do cargo base: tira o `deny`, põe o `allow`;
 * 4. as entradas dos outros cargos, juntas: tira a união dos `deny`, põe a dos `allow`.
 *
 * Só as nove de `CHANNEL_PERMISSIONS` mudam; R-22 (`readOnlyForRoleIds`) fica com quem chama.
 */
export function channelPermissions(
  roleIds: readonly string[],
  roles: RoleLookup,
  overwrites: readonly OverwriteEntry[],
): ReadonlySet<Permission> {
  const base = effectivePermissions(roleIds, roles);
  if (overwrites.length === 0) return base;
  const ativos = roleIds.filter((id) => roles(id) !== undefined);
  if (ativos.some((id) => roles(id)?.isFounder === true)) return base;

  const porCargo = new Map(overwrites.map((o) => [o.roleId, o]));
  const out = new Set(base);
  const aplicar = (allow: Iterable<number>, deny: Iterable<number>): void => {
    for (const n of deny) {
      const p = permissionFromNumber(n);
      if (p !== null && CHANNEL_PERMISSIONS.has(p)) out.delete(p);
    }
    for (const n of allow) {
      const p = permissionFromNumber(n);
      if (p !== null && CHANNEL_PERMISSIONS.has(p)) out.add(p);
    }
  };

  const cargoBase = ativos.find((id) => roles(id)?.isDefault === true);
  const doBase = cargoBase === undefined ? undefined : porCargo.get(cargoBase);
  if (doBase !== undefined) aplicar(doBase.allow, doBase.deny);

  const allow = new Set<number>();
  const deny = new Set<number>();
  for (const id of ativos) {
    if (id === cargoBase) continue;
    const o = porCargo.get(id);
    if (o === undefined) continue;
    for (const n of o.allow) allow.add(n);
    for (const n of o.deny) deny.add(n);
  }
  aplicar(allow, deny);
  return out;
}

// ─── O efetivo de um membro, lido do estado ────────────────────────────────────────────

/** O recorte do estado que estas funções leem. O `DecisionState` tem esta forma. */
export interface EstadoDasPermissoes {
  readonly members: ReadonlyMap<string, { readonly roleIds: Iterable<string> }>;
  readonly roles: ReadonlyMap<
    string,
    {
      readonly permissions: Iterable<number>;
      readonly deletedAt?: number;
      readonly rank?: string;
      readonly isFounder?: boolean;
      readonly isDefault?: boolean;
    }
  >;
}

export interface EstadoDasPermissoesPorCanal extends EstadoDasPermissoes {
  readonly channels: ReadonlyMap<
    string,
    {
      readonly categoryId?: string;
      readonly deletedAt?: number;
      readonly permissionsSynced?: boolean;
      readonly overwrites?: readonly OverwriteEntry[];
    }
  >;
  readonly categories?: ReadonlyMap<string, { readonly deletedAt?: number; readonly overwrites?: readonly OverwriteEntry[] }>;
}

/** A pessoa tem a permissão na comunidade? */
export function memberHasPermission(estado: EstadoDasPermissoes, membro: string, permissao: Permission): boolean {
  const m = estado.members.get(membro);
  if (m === undefined) return false;
  const numero = permissionNumber(permissao);
  for (const id of m.roleIds) {
    const cargo = estado.roles.get(id);
    if (cargo === undefined || cargo.deletedAt !== undefined) continue;
    for (const n of cargo.permissions) if (n === numero) return true;
  }
  return false;
}

/** A pessoa tem a permissão neste canal? A mesma conta que o `fold` faz (§9.6). */
export function memberHasChannelPermission(estado: EstadoDasPermissoesPorCanal, membro: string, canal: string, permissao: Permission): boolean {
  const m = estado.members.get(membro);
  if (m === undefined) return false;
  const cargos: RoleLookup = (id) => {
    const r = estado.roles.get(id);
    if (r === undefined || r.deletedAt !== undefined) return undefined;
    const permissions: Permission[] = [];
    for (const n of r.permissions) {
      const p = permissionFromNumber(n);
      if (p !== null) permissions.push(p);
    }
    return { id, rank: r.rank ?? '', permissions, isFounder: r.isFounder === true, isDefault: r.isDefault === true };
  };
  const c = estado.channels.get(canal);
  const lista =
    c === undefined || c.deletedAt !== undefined
      ? []
      : overwritesInEffect(c, c.categoryId === undefined ? undefined : estado.categories?.get(c.categoryId));
  return channelPermissions([...m.roleIds], cargos, lista).has(permissao);
}
