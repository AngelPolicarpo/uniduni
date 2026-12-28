// Cargos, membros e moderação: a metade de **escrita** de §15.4, na mesma régua de `structure.ts`. A regra é do `fold`
// (R-3 a R-5, R-10 a R-12, R-16, R-26, R-28 e os limites de §8.6), e a hierarquia também: quem recusa com `E_HIERARCHY`,
// `E_FOUNDER_IMMUNE` ou `E_SELF_TARGET` é ele. Aqui, os nomes de permissão viram os números do protocolo (§9.1).
import { TIMEOUT_MAX_MS, TIMEOUT_MIN_MS, checkNickname, checkRoleName, isColorRgb, isRoleColor } from '../l1/fold/index.ts';
import { PERMISSIONS, permissionNumber, type Permission } from '../l1/permissions/index.ts';
import type { Recusado } from '../l2/escrita/index.ts';
import type { Comunidade } from './comunidade.ts';
import { abrir, dicasDeRank, gravado, idDoNovo, viva, type Gravado, type StructureDeps } from './structure.ts';

export type ModerationDeps = StructureDeps;

const nao = (code: string, field?: string): Recusado => ({ ok: false, code, ...(field === undefined ? {} : { field }) });
const chave = (v: string): Buffer | null => (/^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, 'hex') : null);

// ── Cargos ──────────────────────────────────────────────────────────────────────────────

type CamposDeCargo = { readonly name?: string; readonly color?: number; readonly colorRgb?: number; readonly permissions?: readonly string[]; readonly mentionable?: boolean };

/** Os campos na forma do fio, ou o que há de errado neles. Um número de permissão inventado seria concessão silenciosa. */
function camposDoCargo(a: CamposDeCargo): Record<string, unknown> | Recusado {
  if (a.name !== undefined && !checkRoleName(a.name).ok) return nao('E_VALIDATION', 'name');
  if (a.color !== undefined && (!Number.isInteger(a.color) || !isRoleColor(a.color))) return nao('E_VALIDATION', 'color');
  // A cor livre só vai com a curada (§6.4.2): sem ela, o fio não tem como levá-la.
  if (a.colorRgb !== undefined && (!isColorRgb(a.colorRgb) || a.color === undefined)) return nao('E_VALIDATION', 'colorRgb');
  if (a.permissions?.some((p) => !Object.hasOwn(PERMISSIONS, p)) === true) return nao('E_VALIDATION', 'permissions');
  return {
    ...(a.name === undefined ? {} : { name: a.name }),
    ...(a.color === undefined ? {} : { color: a.color }),
    ...(a.colorRgb === undefined ? {} : { colorRgb: a.colorRgb }),
    ...(a.permissions === undefined ? {} : { permissions: a.permissions.map((p) => permissionNumber(p as Permission)) }),
    ...(a.mentionable === undefined ? {} : { mentionable: a.mentionable }),
  };
}
const ehRecusa = (v: Record<string, unknown> | Recusado): v is Recusado => v['ok'] === false;
const cargosDe = (c: Comunidade): Array<{ id: string; rank: string }> => [...c.ds.roles].filter(([, r]) => r.deletedAt === undefined).map(([id, r]) => ({ id, rank: r.rank }));

export async function roleCreate(
  deps: ModerationDeps,
  a: { readonly communityId: string; readonly name: string; readonly color: number; readonly colorRgb?: number; readonly permissions: readonly string[]; readonly mentionable: boolean; readonly afterRoleId?: string },
): Promise<(Gravado & { readonly roleId: string }) | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_roles');
  if ('ok' in c) return c;
  const campos = camposDoCargo(a);
  if (ehRecusa(campos)) return campos;
  const r = await c.escrita.faz('role.create', { ...campos, ...dicasDeRank(cargosDe(c), a.afterRoleId) });
  return r.ok ? { ok: true, seq: r.seq, roleId: idDoNovo('role', c, r) } : r;
}

export async function roleUpdate(deps: ModerationDeps, a: CamposDeCargo & { readonly communityId: string; readonly roleId: string }): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_roles');
  if ('ok' in c) return c;
  const campos = camposDoCargo(a);
  if (ehRecusa(campos)) return campos;
  return Object.keys(campos).length === 0 ? nao('E_VALIDATION') : gravado(await c.escrita.faz('role.update', { roleId: a.roleId, ...campos }));
}

/** "Depois de X" manda os dois vizinhos (R-20); "antes de Y" manda só o de cima, e vale mais quando vêm os dois. */
export async function roleMove(deps: ModerationDeps, a: { readonly communityId: string; readonly roleId: string; readonly afterRoleId?: string; readonly beforeRoleId?: string }): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_roles');
  if ('ok' in c) return c;
  if (a.afterRoleId === undefined && a.beforeRoleId === undefined) return nao('E_VALIDATION');
  const outros = cargosDe(c).filter((x) => x.id !== a.roleId);
  const antes = outros.find((x) => x.id === a.beforeRoleId);
  return gravado(await c.escrita.faz('role.move', { roleId: a.roleId, ...dicasDeRank(outros, a.afterRoleId), ...(antes === undefined ? {} : { beforeRank: antes.rank }) }));
}

export async function roleDelete(deps: ModerationDeps, a: { readonly communityId: string; readonly roleId: string }): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_roles');
  return 'ok' in c ? c : gravado(await c.escrita.faz('role.delete', { roleId: a.roleId }));
}

// ── Membros ─────────────────────────────────────────────────────────────────────────────

/** Um cargo que não existe mais é descartado, e não recusa a ação (§8.4.1). */
export async function memberSetRoles(deps: ModerationDeps, a: { readonly communityId: string; readonly targetKey: string; readonly roleIds: readonly string[] }): Promise<Gravado | Recusado> {
  return contra(deps, a, 'manage_roles', 'member.setRoles', () => ({ roleIds: [...a.roleIds] }));
}

export async function memberSetNickname(deps: ModerationDeps, a: { readonly communityId: string; readonly nickname: string | null }): Promise<Gravado | Recusado> {
  // É só o próprio apelido, e para isso não se pede permissão nenhuma (§7.4.3).
  const c = viva(deps.comunidades, a.communityId);
  if ('ok' in c) return c;
  if (a.nickname !== null && !checkNickname(a.nickname).ok) return nao('E_VALIDATION', 'nickname');
  return gravado(await c.escrita.faz('member.setNickname', a.nickname === null ? {} : { nickname: a.nickname }));
}

// ── Moderação ───────────────────────────────────────────────────────────────────────────

async function contra(
  deps: ModerationDeps,
  a: { readonly communityId: string; readonly targetKey: string; readonly reason?: string },
  permissao: Permission,
  kind: 'member.setRoles' | 'mod.kick' | 'mod.ban' | 'mod.revokeBan' | 'mod.timeout' | 'mod.removeTimeout',
  mais: (c: Comunidade) => Record<string, unknown> = () => ({}),
): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, permissao);
  if ('ok' in c) return c;
  const targetKey = chave(a.targetKey);
  if (targetKey === null) return nao('E_VALIDATION', 'targetKey');
  return gravado(await c.escrita.faz(kind, { targetKey, ...mais(c), ...(a.reason === undefined ? {} : { reason: a.reason }) }));
}

type Alvo = { readonly communityId: string; readonly targetKey: string };
type AlvoComMotivo = Alvo & { readonly reason?: string };

export const modKick = (deps: ModerationDeps, a: AlvoComMotivo): Promise<Gravado | Recusado> => contra(deps, a, 'kick_members', 'mod.kick');
/** Banir quem não é membro também vale (R-28): impede que entre. */
export const modBan = (deps: ModerationDeps, a: AlvoComMotivo): Promise<Gravado | Recusado> => contra(deps, a, 'ban_members', 'mod.ban');
export const modRevokeBan = (deps: ModerationDeps, a: Alvo): Promise<Gravado | Recusado> => contra(deps, a, 'ban_members', 'mod.revokeBan');
export const modRemoveTimeout = (deps: ModerationDeps, a: Alvo): Promise<Gravado | Recusado> => contra(deps, a, 'timeout_members', 'mod.removeTimeout');
/**
 * A janela de §8.6 (de um minuto a trinta dias) conta da hora que a ação toma, que é a da comunidade, e quem a confere é
 * o `fold`. A pessoa escolheu quanto tempo, e a tela fez a conta pela hora deste computador: o que vale é o quanto. O
 * segundo a mais é o que separa a escolha da gravação.
 */
export async function modTimeout(deps: ModerationDeps, a: AlvoComMotivo & { readonly until: number }): Promise<Gravado | Recusado> {
  const pediu = a.until - Date.now();
  const quanto = Math.min(pediu + FOLGA_DO_CASTIGO_MS, TIMEOUT_MAX_MS);
  if (!Number.isSafeInteger(a.until) || quanto < TIMEOUT_MIN_MS || pediu > TIMEOUT_MAX_MS) return nao('E_VALIDATION', 'until');
  return contra(deps, a, 'timeout_members', 'mod.timeout', (c) => ({ until: Math.floor(c.ordem.agora()) + quanto }));
}
const FOLGA_DO_CASTIGO_MS = 1_000;
