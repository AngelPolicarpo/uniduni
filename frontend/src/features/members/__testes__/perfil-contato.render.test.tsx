// @vitest-environment jsdom
/**
 * U-33 (emendas de 2026-09-13 e 2026-12-10) — o nome que EU dei a alguém numa conversa
 * direta aparece no perfil dessa pessoa na comunidade, numa linha, e em nenhum outro lugar
 * da comunidade. O nome que ela usa lá continua sendo o título.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Member } from "../../../domain/types";
import type { DmConversationItem } from "../../../ipc/dto";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useDmStore } from "../../../store/dmStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { ProfilePopover } from "../ProfilePopover";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CONVERSA = "cc".repeat(32);

function membro(identityId: string, displayName: string): Member {
  return {
    identityId,
    communityId: C,
    displayName,
    handle: `@${displayName.toLowerCase()}`,
    avatarColor: "accent",
    roleIds: [],
    joinedAt: "2026-12-01T00:00:00.000Z",
    presence: "online",
    banned: false,
  } as Member;
}

const conversaComBia: DmConversationItem = {
  conversationId: CONVERSA,
  peer: { key: BIA, displayName: "Bia", handle: "@bia", avatarColor: 2 },
  state: "accepted",
  sync: "synced",
  unread: { count: 0 },
};

const estadoInicial = {
  comunidade: useCommunityStore.getState(),
  dm: useDmStore.getState(),
  identidade: useIdentityStore.getState(),
  ajustes: useSettingsStore.getState(),
};

beforeEach(() => {
  useCommunityStore.setState(estadoInicial.comunidade, true);
  useDmStore.setState(estadoInicial.dm, true);
  useIdentityStore.setState(estadoInicial.identidade, true);
  useSettingsStore.setState(estadoInicial.ajustes, true);
  useCommunityStore.setState({
    remote: { ...ESPELHO_VAZIO, membersByCommunity: { [C]: [membro(EU, "Ana"), membro(BIA, "Bia")] }, euId: EU },
  });
  useDmStore.setState({ conversas: [conversaComBia] });
});
afterEach(cleanup);

function abrirPerfil(identityId: string) {
  render(
    <ProfilePopover communityId={C} identityId={identityId} anchor={new DOMRect(10, 10, 10, 10)} onClose={() => {}} />,
  );
  return screen.getByRole("dialog");
}

describe("o nome do contato no perfil de membro (emenda de 2026-12-10)", () => {
  it("com nome dado, uma linha diz o nome das conversas — e o título continua o da comunidade", () => {
    useSettingsStore.getState().setDmNomeDoContato(CONVERSA, "Prima");
    const perfil = abrirPerfil(BIA);
    expect(perfil.textContent).toContain("Nas suas conversas: Prima");
    expect(screen.getByText("Bia", { selector: "p" })).toBeTruthy();
  });

  it("sem nome dado, nada muda", () => {
    expect(abrirPerfil(BIA).textContent).not.toContain("Nas suas conversas");
  });

  it("conversa com outra pessoa não vaza para este perfil", () => {
    useSettingsStore.getState().setDmNomeDoContato(CONVERSA, "Prima");
    expect(abrirPerfil(EU).textContent).not.toContain("Nas suas conversas");
  });
});
