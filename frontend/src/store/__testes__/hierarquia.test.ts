/**
 * A hierarquia de §9.3 no espelho do renderer — o que a tela pode oferecer.
 *
 * O que se afirma: quem criou a comunidade é imune mesmo sem carregar o cargo (R-16,
 * `E_FOUNDER_IMMUNE`); a permissão efetiva é a UNIÃO dos cargos (§9.2), e
 * não a do cargo de maior rank; e nenhum cargo com `rank ≥` o topo do autor é editável,
 * movível ou atribuível por ele (R-4), com o cargo Fundador fora antes disso
 * (`E_FOUNDER_IMMUTABLE`).
 *
 * Isto é affordance, não autorização: quem decide é o `fold` (§20.3, regras 8 e 9). O que
 * estes casos protegem é o produto não prometer uma ação que já sabe que será recusada.
 *
 * Verificado por mutação: tirar a conferência de `founderId` derruba o caso de quem criou;
 * trocar a união por "cargo de maior rank" derruba o caso do Veterano sem permissão; trocar
 * `>` por `>=` em `selectCanActOnRole` derruba o caso do cargo de nível igual.
 */

import { beforeEach, describe, expect, it } from "vitest";
import {
  selectCanActOnRole,
  selectCanModerate,
  selectHasPermission,
  selectLocalTopPosition,
  useCommunityStore,
} from "../communityStore";
import type { Community, Member, Role } from "../../domain/types";

const COM = "c1";

function cargo(id: string, position: number, extra: Partial<Role> = {}): Role {
  return {
    id,
    name: id,
    color: "role-neutral",
    position,
    permissions: [],
    mentionable: false,
    memberCount: 1,
    ...extra,
  };
}

function membro(identityId: string, roleIds: string[]): Member {
  return {
    identityId,
    communityId: COM,
    displayName: identityId,
    handle: identityId,
    avatarColor: "role-blue",
    roleIds,
    joinedAt: "",
    presence: "online",
    banned: false,
  };
}

/** Cargos: Fundador(4) · Admin(3) · Moderação(2, com `ban_members`) · Veterano(2, vazio) · base(1). */
const CARGOS: Record<string, Role> = {
  fundador: cargo("fundador", 4, { isFounder: true }),
  admin: cargo("admin", 3),
  moderacao: cargo("moderacao", 2, { permissions: ["ban_members", "kick_members"] }),
  veterano: cargo("veterano", 2),
  base: cargo("base", 1, { isDefault: true, permissions: ["send_messages"] }),
};

function montar(euRoles: string[], founderId: string, membros: Member[]) {
  const community = {
    id: COM,
    name: "Raiz",
    iconColor: "blue",
    founderId,
    isFounder: founderId === "eu",
    connection: { status: "connected", peers: 1 },
    createdAt: "",
    categoryIds: [],
    roleIds: Object.keys(CARGOS),
    memberCount: membros.length,
  } as unknown as Community;
  useCommunityStore.getState().aplicarRemoto({
    communities: { [COM]: community },
    roles: CARGOS,
    membersByCommunity: { [COM]: [membro("eu", euRoles), ...membros] },
    euId: "eu",
  });
  return useCommunityStore.getState();
}

beforeEach(() => {
  useCommunityStore.getState().aplicarRemoto({
    communities: {},
    roles: {},
    membersByCommunity: {},
    euId: null,
  });
});

describe("§9.3 no espelho do renderer", () => {
  it("quem criou é imune mesmo sem carregar o cargo (R-16)", () => {
    // Cargos abaixo do Admin que está moderando: quem protege é ter criado, não o nível.
    const s = montar(["admin", "base"], "criou", [membro("criou", ["veterano", "base"])]);
    expect(selectCanModerate(s, COM, "criou")).toBe(false);
  });

  it("quem não criou e está abaixo continua sendo alvo", () => {
    const s = montar(["admin", "base"], "criou", [membro("alvo", ["veterano", "base"])]);
    expect(selectCanModerate(s, COM, "alvo")).toBe(true);
  });

  it("a permissão efetiva é a união dos cargos, não a do cargo de maior rank", () => {
    // Veterano é o cargo do GRUPO no roster (empatado no topo, sem permissão nenhuma).
    // `ban_members` vem de Moderação, e some se a leitura for só do cargo do grupo.
    const s = montar(["veterano", "moderacao", "base"], "criou", []);
    expect(selectHasPermission(s, COM, "ban_members")).toBe(true);
    expect(selectHasPermission(s, COM, "manage_roles")).toBe(false);
  });

  it("cargo de nível igual ou superior não é editável, movível nem atribuível (R-4)", () => {
    const s = montar(["moderacao", "base"], "criou", []);
    expect(selectLocalTopPosition(s, COM)).toBe(2);
    expect(selectCanActOnRole(s, COM, CARGOS["admin"]!)).toBe(false);
    // Mesmo nível também não: §9.3 é "estritamente menor", nunca igual.
    expect(selectCanActOnRole(s, COM, CARGOS["veterano"]!)).toBe(false);
    expect(selectCanActOnRole(s, COM, CARGOS["base"]!)).toBe(true);
  });

  it("o cargo Fundador não é alvo nem para o próprio Fundador (E_FOUNDER_IMMUTABLE)", () => {
    const s = montar(["fundador", "base"], "eu", []);
    expect(selectCanActOnRole(s, COM, CARGOS["fundador"]!)).toBe(false);
    expect(selectCanActOnRole(s, COM, CARGOS["admin"]!)).toBe(true);
  });
});
