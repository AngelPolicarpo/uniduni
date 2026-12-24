// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import type { Channel, Community } from "../../../domain/types";
import { api } from "../../../ipc/api";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useUiStore } from "../../../store/uiStore";
import { SearchPanel } from "../SearchPanel";

const comunidade: Community = {
  id: "c", name: "Oficina", iconColor: "accent", hostPeerId: "host",
  isHostedByMe: false, memberCount: 4, categoryIds: [], roleIds: [],
  connectionHealth: { hostStatus: "online" },
};

function abrirBusca() {
  const geral: Channel = {
    id: "g", name: "geral", communityId: "c", categoryId: "cat", type: "text",
    unreadCount: 0, pendingMentions: 0, muted: false, speechMode: "free", queueTurnSeconds: 300,
  };
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      channels: { g: geral, a: { ...geral, id: "a", name: "avisos" } },
    },
    recentChannelIds: { c: ["g", "a"] },
    activeChannelByCommunity: { c: "g" },
  });
  useUiStore.getState().openSearch("community");
  render(
    <SearchPanel
      community={comunidade}
      activeChannel={geral}
      onSelectChannel={(id) => useCommunityStore.getState().setActiveChannel("c", id)}
      onJoinVoice={() => {}}
    />,
  );
  return screen.getByRole("combobox");
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useCommunityStore.setState(useCommunityStore.getInitialState());
  useUiStore.setState(useUiStore.getInitialState());
});

it("as setas selecionam um canal recente sem sair do campo, e Enter abre o selecionado", () => {
  const campo = abrirBusca();
  expect(campo.getAttribute("aria-controls")).toBe(screen.getByRole("listbox").id);
  fireEvent.keyDown(campo, { key: "ArrowDown" });
  const opcao = screen.getByRole("option", { selected: true });
  expect(opcao.textContent).toContain("avisos");
  expect(campo.getAttribute("aria-activedescendant")).toBe(opcao.id);
  expect(document.activeElement).toBe(campo);
  fireEvent.keyDown(campo, { key: "Enter" });
  expect(useCommunityStore.getState().activeChannelByCommunity.c).toBe("a");
  expect(useUiStore.getState().searchScope).toBeNull();
});

it("Enter durante a digitação não abre o resultado da consulta anterior", async () => {
  vi.spyOn(api, "search").mockResolvedValue({
    channels: [{ id: "a", name: "avisos", type: 0, categoryId: "cat" }],
    messages: [], members: [], partial: false,
  });
  const campo = abrirBusca();
  fireEvent.change(campo, { target: { value: "avi" } });
  await screen.findByRole("listbox", { name: "Canais" });
  fireEvent.change(campo, { target: { value: "ger" } });
  fireEvent.keyDown(campo, { key: "Enter" });
  expect(campo.hasAttribute("aria-activedescendant")).toBe(false);
  expect(useCommunityStore.getState().activeChannelByCommunity.c).toBe("g");
  expect(useUiStore.getState().searchScope).toBe("community");
});
