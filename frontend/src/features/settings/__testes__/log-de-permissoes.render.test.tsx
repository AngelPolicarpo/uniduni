// @vitest-environment jsdom
/**
 * `frontend.md` §10 3.4 (emenda de 2026-12-11) — as duas entradas novas do log de 3.3. O log
 * guarda o canal ou a categoria, não o cargo (`backend-v2.md` §9.6); o prefixo do id diz qual.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarModeracao: vi.fn(async () => undefined),
  sincronizarMembros: vi.fn(async () => undefined),
}));

import type { Community, ModerationAction } from "../../../domain/types";
import { useModerationStore } from "../../../store/moderationStore";
import { ModerationTab } from "../ModerationTab";

const C = "c1";
const comunidade = { id: C, name: "Clã", iconColor: "accent", connection: { status: "connected", peers: 2 } } as unknown as Community;
const entrada = (id: string, type: ModerationAction["type"], targetId: string, targetLabel: string): ModerationAction =>
  ({ id, communityId: C, type, targetId, targetLabel, authorId: "aa", authorLabel: "Ana", timestamp: new Date().toISOString() }) as ModerationAction;

const inicial = useModerationStore.getState();
beforeEach(() => useModerationStore.setState(inicial, true));
afterEach(cleanup);

describe("§10 3.4 — o log diz quem mudou as permissões de onde", () => {
  it("canal, categoria e sincronizar", () => {
    useModerationStore.setState({
      auditLog: [
        entrada("e1", "setOverwrite", "ch-AAAA", "avisos"),
        entrada("e2", "setOverwrite", "cat-BBBB", "JOGOS"),
        entrada("e3", "syncPermissions", "ch-AAAA", "avisos"),
      ],
    });
    render(<ModerationTab community={comunidade} />);
    const linhas = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(linhas[0]).toContain("Ana mudou as permissões do canal avisos");
    expect(linhas[1]).toContain("Ana mudou as permissões da categoria JOGOS");
    expect(linhas[2]).toContain("Ana sincronizou o canal avisos com a categoria");
  });
});
