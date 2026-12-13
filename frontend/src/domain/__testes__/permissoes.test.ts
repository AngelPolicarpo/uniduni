/**
 * `backend-v2.md` §9.6 (emenda de 2026-12-11) — o espelho do cálculo do núcleo. Os casos são
 * os de `core/test/permissoes-por-canal.test.ts`, para as duas contas não divergirem.
 */
import { describe, expect, it } from "vitest";
import { permissoesNoCanal } from "../permissoes";
import type { Permission, Role, Sobrescrita } from "../types";

const cargo = (id: string, permissions: Permission[], extra: Partial<Role> = {}) =>
  ({ id, name: id, permissions, position: 1, ...extra }) as Role;
const CARGOS = new Map<string, Role>([
  ["base", cargo("base", ["send_messages", "add_reactions"], { isDefault: true })],
  ["mod", cargo("mod", ["send_messages"])],
  ["dj", cargo("dj", [])],
  ["fund", cargo("fund", ["send_messages", "voice_speak", "manage_channels"], { isFounder: true })],
]);
const de = (id: string) => CARGOS.get(id);
const e = (roleId: string, allow: Permission[], deny: Permission[]): Sobrescrita => ({ roleId, allow, deny });

describe("§9.6 — permissoesNoCanal", () => {
  it("negar no cargo base tira de todos; permitir noutro cargo devolve a quem o tem", () => {
    const lista = [e("base", [], ["send_messages"]), e("mod", ["send_messages"], [])];
    expect(permissoesNoCanal(["base"], de, lista).has("send_messages")).toBe(false);
    expect(permissoesNoCanal(["base", "mod"], de, lista).has("send_messages")).toBe(true);
    expect(permissoesNoCanal(["base"], de, lista).has("add_reactions")).toBe(true);
  });

  it("negar num cargo e permitir noutro: permitir vence", () => {
    const lista = [e("mod", [], ["send_messages"]), e("dj", ["send_messages"], [])];
    expect(permissoesNoCanal(["base", "mod", "dj"], de, lista).has("send_messages")).toBe(true);
    expect(permissoesNoCanal(["base", "mod"], de, lista).has("send_messages")).toBe(false);
  });

  it("o Fundador é imune, e permissão de comunidade numa lista não faz nada", () => {
    expect(permissoesNoCanal(["base", "fund"], de, [e("base", [], ["send_messages"])]).has("send_messages")).toBe(true);
    const efetivo = permissoesNoCanal(["base"], de, [e("base", ["manage_channels", "ban_members"], [])]);
    expect(efetivo.has("manage_channels")).toBe(false);
    expect(efetivo.has("ban_members")).toBe(false);
  });

  it("sem lista, é a união dos cargos (§9.2)", () => {
    expect([...permissoesNoCanal(["base", "mod"], de, [])].sort()).toEqual(["add_reactions", "send_messages"]);
  });
});
