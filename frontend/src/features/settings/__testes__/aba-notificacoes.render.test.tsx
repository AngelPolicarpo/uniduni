// @vitest-environment jsdom
/**
 * Notificações: o que a aba diz com as notificações desligadas e sem comunidade, e o efeito do
 * interruptor no rail — desligar reacendia o contador de quem estava em "Nada".
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";
import { CommunityIcon } from "../../../components/shell/CommunityIcon";
import type { Channel, Community } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { AccountNotificationsTab } from "../AccountNotificationsTab";

function comunidade(id: string, name: string, extra: Partial<Community> = {}): Community {
  return { id, name, iconColor: "accent", isHostedByMe: false, categoryIds: [`k-${id}`], memberCount: 3, connectionHealth: { hostStatus: "online" }, ...extra } as unknown as Community;
}
const canal = { id: "ch", communityId: "a", categoryId: "k-a", type: "text", name: "geral", unreadCount: 3, pendingMentions: 2, muted: false } as Channel;

function montar(...lista: Community[]) {
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: Object.fromEntries(lista.map((c) => [c.id, c])),
      order: lista.map((c) => c.id),
      categories: { "k-a": { id: "k-a", communityId: "a", name: "Geral", channelIds: ["ch"] } as never },
      channels: { ch: canal },
    },
    joinedCommunityIds: lista.map((c) => c.id),
  });
}

beforeEach(() => {
  useCommunityStore.setState(useCommunityStore.getInitialState(), true);
  useSettingsStore.setState(useSettingsStore.getInitialState(), true);
});
afterEach(cleanup);

it("desligadas: os níveis ficam apagados e a tela diz por quê", () => {
  montar(comunidade("a", "Estúdio Norte"));
  render(<AccountNotificationsTab />);
  fireEvent.click(screen.getByRole("switch", { name: "Notificações" }));
  const grupo = screen.getByRole("group", { name: "Notificações de Estúdio Norte" });
  expect(within(grupo).getByRole("button", { name: "Nada" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByText("Ligue as notificações para escolher.")).toBeTruthy();
});

it("sem comunidade, a seção não aparece: não há o que escolher", () => {
  montar();
  render(<AccountNotificationsTab />);
  expect(screen.getByRole("switch", { name: "Notificações" })).toBeTruthy();
  expect(screen.queryByText("Por comunidade")).toBeNull();
});

it("a comunidade encerrada não oferece nível: ela não avisa mais", () => {
  montar(comunidade("a", "Estúdio Norte"), comunidade("b", "Antiga", { endedAt: 1_767_225_600_000 }));
  render(<AccountNotificationsTab />);
  expect(screen.getAllByRole("group")).toHaveLength(1);
});

it.each([
  [true, "all", /2 menções pendentes/],
  [true, "none", /^Estúdio Norte$/],
  // Antes, desligar tudo fazia o contador desta voltar.
  [false, "none", /^Estúdio Norte$/],
  [false, "all", /^Estúdio Norte$/],
] as const)("rail com notificações=%s e nível %s", (ligadas, nivel, nome) => {
  const c = comunidade("a", "Estúdio Norte");
  montar(c);
  useSettingsStore.setState({ notificationsEnabled: ligadas, notificationByCommunity: { a: nivel } });
  render(<CommunityIcon community={c} active={false} onSelect={() => {}} />);
  expect(screen.getByRole("button", { name: nome })).toBeTruthy();
});
