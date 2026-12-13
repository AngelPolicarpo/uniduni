/**
 * Regras de permissão que a tela precisa conhecer para não oferecer o que o núcleo recusa
 * (§10 3.2 e 3.4). Quem decide é o núcleo; isto é o espelho, e cada regra cita a dele.
 */
import type { Permission, Role, Sobrescrita } from "./types";

/**
 * R-11 (`backend-v2.md` §8.3): as 11 permissões que o **cargo base** nunca pode ter. Ele é o
 * cargo que todo membro presente, futuro e reingressante recebe (R-3), então gestão,
 * moderação ou menção global ali valeria para a comunidade inteira —
 * `E_BASE_ROLE_RESTRICTED` no núcleo. Vale também para "Permitir" numa permissão de canal
 * (§9.6).
 */
export const PROIBIDAS_NO_BASE: ReadonlySet<Permission> = new Set<Permission>([
  "manage_community",
  "manage_channels",
  "manage_roles",
  "manage_messages",
  "ban_members",
  "kick_members",
  "timeout_members",
  "mention_everyone",
  "view_audit_log",
  "voice_mute_others",
  "create_invite",
]);

/** §9.6 — as permissões que um canal pode mudar, na ordem do catálogo de §10 3.2. */
export const PERMISSOES_DE_TEXTO: readonly Permission[] = [
  "send_messages",
  "attach_files",
  "add_reactions",
  "mention_everyone",
  "pin_messages",
  "manage_messages",
];
export const PERMISSOES_DE_VOZ: readonly Permission[] = ["voice_speak", "voice_mute_others", "voice_share_screen"];
export const PERMISSOES_DE_CANAL: ReadonlySet<Permission> = new Set([...PERMISSOES_DE_TEXTO, ...PERMISSOES_DE_VOZ]);

/**
 * §9.6 — o efetivo dentro de um canal, passos 1 a 6, a mesma conta de `channelPermissions`
 * do núcleo:
 *  1. Fundador: tudo, e a lista não vale para ele;
 *  2. a união dos cargos (§9.2);
 *  3. (quem chama escolhe a lista: a do canal ou, sincronizado, a da categoria);
 *  4. a entrada do cargo base: tira o `deny`, põe o `allow`;
 *  5. as dos outros cargos da pessoa juntas: tira a união dos `deny`, põe a dos `allow`;
 *  6. só as permissões de canal mudam.
 */
export function permissoesNoCanal(
  roleIds: readonly string[],
  cargoDe: (roleId: string) => Role | undefined,
  lista: readonly Sobrescrita[],
): Set<Permission> {
  const cargos = roleIds.map(cargoDe).filter((r): r is Role => r !== undefined);
  if (cargos.some((r) => r.isFounder)) {
    return new Set(cargos.find((r) => r.isFounder)?.permissions ?? []);
  }
  const efetivo = new Set<Permission>(cargos.flatMap((r) => r.permissions));
  const base = cargos.find((r) => r.isDefault);
  const doBase = base === undefined ? undefined : lista.find((o) => o.roleId === base.id);
  if (doBase !== undefined) aplicar(efetivo, doBase.deny, doBase.allow);
  const outros = new Set(cargos.filter((r) => !r.isDefault).map((r) => r.id));
  const entradas = lista.filter((o) => outros.has(o.roleId));
  aplicar(
    efetivo,
    entradas.flatMap((o) => o.deny),
    entradas.flatMap((o) => o.allow),
  );
  return efetivo;
}

function aplicar(efetivo: Set<Permission>, deny: readonly Permission[], allow: readonly Permission[]): void {
  for (const p of deny) if (PERMISSOES_DE_CANAL.has(p)) efetivo.delete(p);
  for (const p of allow) if (PERMISSOES_DE_CANAL.has(p)) efetivo.add(p);
}
