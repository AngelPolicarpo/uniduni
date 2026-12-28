/**
 * `sincronizarMembros` — o roster que decide permissão e hierarquia na tela.
 *
 * Cada membro entra com **todos** os cargos dele, e não só com o do grupo em que aparece, e a lista é
 * lida **até o fim**. A permissão de alguém é a soma dos cargos (§9.2), e `member.setRoles` exige o cargo
 * de base (R-3): com um cargo só, ou sem quem ficou fora da primeira página, a tela esconderia o que a
 * pessoa pode fazer.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MemberEntry, MembersPage } from "../../ipc/dto";

const api = vi.hoisted(() => ({
  members: vi.fn<(a: { cursor?: string }) => Promise<unknown>>(),
}));

vi.mock("../../ipc/api", () => ({
  api,
  cliente: { subscribe: vi.fn(), onResync: vi.fn(), handleCoreEpoch: vi.fn() },
}));
vi.mock("../sessao", () => ({
  registrarResync: vi.fn(),
  useSessao: { getState: () => ({ estado: "inicial", iniciar: vi.fn() }) },
}));
vi.mock("../../store/downloadStore", () => ({ useDownloadStore: { getState: () => ({}) } }));

import { sincronizarMembros } from "../sincronizacao";
import { useCommunityStore } from "../../store/communityStore";

const COM = "c1";

function entrada(key: string, roleIds: string[]): MemberEntry {
  return {
    key,
    displayName: key,
    handle: key,
    avatarColor: "blue",
    collision: false,
    presence: "online",
    joinedAt: 1_700_000_000_000,
    roleIds,
  };
}

function pagina(
  members: MemberEntry[],
  roleId: string,
  nextCursor?: string,
): MembersPage {
  return {
    groups: [{ roleId, roleName: roleId, roleColor: "1", rank: "a0", members }],
    offlineCount: 0,
    total: members.length,
    ...(nextCursor !== undefined ? { nextCursor } : {}),
  };
}

function roster() {
  return useCommunityStore.getState().remote.membersByCommunity[COM] ?? [];
}

beforeEach(() => {
  vi.clearAllMocks();
  const store = useCommunityStore.getState();
  store.aplicarRemoto({ membersByCommunity: { [COM]: [] } });
});

describe("sincronizarMembros — roster de §15.6", () => {
  it("o membro carrega todos os cargos ativos, não só o do grupo", async () => {
    // O grupo é "veterano" (maior rank, sem permissão nenhuma); a pessoa também é
    // "moderacao" e tem o cargo base. É a união disso que §9.2 manda a tela ler.
    api.members.mockResolvedValue(
      pagina([entrada("ana", ["veterano", "moderacao", "base"])], "veterano"),
    );

    await sincronizarMembros(COM);

    expect(roster()).toHaveLength(1);
    expect(roster()[0]!.roleIds).toEqual(["veterano", "moderacao", "base"]);
  });

  it("segue nextCursor até o fim: roster maior que um lote não fica pela metade", async () => {
    api.members
      .mockResolvedValueOnce(pagina([entrada("ana", ["base"])], "base", "cur1"))
      .mockResolvedValueOnce(pagina([entrada("rafa", ["base"])], "base"));

    await sincronizarMembros(COM);

    expect(api.members).toHaveBeenCalledTimes(2);
    expect(api.members.mock.calls[1]![0]).toMatchObject({ cursor: "cur1" });
    expect(roster().map((m) => m.identityId)).toEqual(["ana", "rafa"]);
  });

  it("falha no meio do roster não substitui o espelho por meia lista", async () => {
    api.members
      .mockResolvedValueOnce(pagina([entrada("ana", ["base"])], "base", "cur1"))
      .mockRejectedValueOnce(new Error("sem resposta"));

    await sincronizarMembros(COM);

    expect(roster()).toEqual([]);
  });
});
