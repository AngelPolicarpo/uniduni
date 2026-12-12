// §9.6 (emenda de 2026-12-11) — o efetivo de um membro num canal, lido do `DS`.
//
// A regra é `channelPermissions` de `l1/permissions`, pura sobre dados. Aqui fica só a
// leitura do `DS` que a alimenta, compartilhada pelo estágio 11 (`index.ts`) e pelos
// handlers de `overwrite.set` e `channel.syncPermissions` (`apply.ts`).

import {
  channelPermissions,
  overwritesInEffect,
  permissionFromNumber,
  type OverwriteEntry,
  type Permission,
  type RoleLookup,
} from '../permissions/index.ts';
import type { DecisionState } from './state.ts';

/** Os cargos vivos do `DS` no recorte de `permissions` (§9.2). Cargo apagado não resolve. */
export function roleLookupOf(state: DecisionState): RoleLookup {
  return (id) => {
    const r = state.roles.get(id);
    if (r === undefined || r.deletedAt !== undefined) return undefined;
    const perms: Permission[] = [];
    for (const n of r.permissions) {
      const p = permissionFromNumber(n);
      if (p !== null) perms.push(p);
    }
    return { id, rank: r.rank, permissions: perms, isFounder: r.isFounder, isDefault: r.isDefault };
  };
}

/** §9.6 passo 3 — a lista que vale no canal. Canal inexistente ou apagado não tem nenhuma. */
export function overwritesOfChannel(state: DecisionState, channelId: string): readonly OverwriteEntry[] {
  const ch = state.channels.get(channelId);
  if (ch === undefined || ch.deletedAt !== undefined) return [];
  return overwritesInEffect(ch, state.categories.get(ch.categoryId));
}

/** O efetivo de quem tem `roleIds` dado uma lista de sobrescritas (canal ou categoria). */
export function effectiveWith(
  state: DecisionState,
  roleIds: readonly string[],
  overwrites: readonly OverwriteEntry[],
): ReadonlySet<Permission> {
  return channelPermissions(roleIds, roleLookupOf(state), overwrites);
}

/** O efetivo de quem tem `roleIds` no canal. */
export function effectiveInChannel(
  state: DecisionState,
  roleIds: readonly string[],
  channelId: string,
): ReadonlySet<Permission> {
  return effectiveWith(state, roleIds, overwritesOfChannel(state, channelId));
}
