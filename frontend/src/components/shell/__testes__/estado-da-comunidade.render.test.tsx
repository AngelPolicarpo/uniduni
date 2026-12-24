// @vitest-environment jsdom
/**
 * O estado da comunidade na lista de canais e no rail. A lista só sabia dizer "Host online": nos
 * outros oito estados a linha sumia, e quem abria uma comunidade encerrada ou com o host fora
 * via o mesmo cabeçalho mudo. O rail só conhecia "host offline".
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Channel, Community, HostStatus } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useConnectionStore } from "../../../store/connectionStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { ChannelList } from "../ChannelList";
import { ChannelListItem } from "../ChannelListItem";
import { CommunityIcon } from "../CommunityIcon";

const C = "c1";
const texto = { id: "t1", communityId: C, categoryId: "k1", type: "text", name: "geral", unreadCount: 0, pendingMentions: 0 } as unknown as Channel;
const sala = { ...texto, id: "v1", type: "voice", name: "Sala" } as Channel;

const inicial = {
  comunidade: useCommunityStore.getState(),
  conexao: useConnectionStore.getState(),
  ajustes: useSettingsStore.getState(),
};
const nada = () => undefined;

function montar(patch: Partial<Community>, status: HostStatus, canal: Partial<Channel> = {}): Community {
  const c = {
    id: C,
    name: "Clã Teste",
    iconColor: "accent",
    hostPeerId: "chave-do-host",
    isHostedByMe: false,
    categoryIds: ["k1"],
    roleIds: [],
    connectionHealth: { hostStatus: status },
    ...patch,
  } as unknown as Community;
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: c },
      order: [C],
      categories: { k1: { id: "k1", communityId: C, name: "Geral", channelIds: ["t1", "v1"], collapsed: false } },
      channels: { t1: { ...texto, ...canal }, v1: sala },
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  });
  return c;
}

function icone(c: Community): HTMLElement {
  render(<CommunityIcon community={c} active={false} onSelect={nada} />);
  return screen.getByRole("button");
}

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useConnectionStore.setState(inicial.conexao, true);
  useSettingsStore.setState(inicial.ajustes, true);
});
afterEach(cleanup);

const ENCERRADA = { endedAt: Date.UTC(2026, 11, 1) };
const CASOS: [string, Partial<Community>, HostStatus, string][] = [
  ["Host online", {}, "online", "Clã Teste"],
  ["Você é o host", { isHostedByMe: true }, "online", "Clã Teste"],
  ["Host offline", {}, "offline", "Clã Teste, host offline"],
  ["Conectando…", {}, "connecting", "Clã Teste, conectando"],
  ["Reconectando…", {}, "reconnecting", "Clã Teste, reconectando"],
  ["Versões diferentes", {}, "incompatible", "Clã Teste, versões diferentes"],
  ["Cópias divergentes", {}, "forked", "Clã Teste, cópias divergentes"],
  ["Encerrada", ENCERRADA, "offline", "Clã Teste, encerrada"],
  ["Somente leitura", { removedReason: "banned" }, "offline", "Clã Teste, somente leitura"],
];

describe("o estado aparece sob o nome e no ícone do rail", () => {
  it.each(CASOS)("%s", (linha, patch, status, nome) => {
    const c = montar(patch, status);
    render(<ChannelList community={c} activeChannelId={undefined} onSelectChannel={nada} onJoinVoice={nada} />);
    expect(screen.getByRole("heading", { name: "Clã Teste" }).parentElement?.textContent).toBe(`Clã Teste${linha}`);
    cleanup();
    expect(icone(c).getAttribute("aria-label")).toBe(nome);
  });
});

it("a encerrada fica em tons de cinza; a de host fora do ar conserva parte da cor", () => {
  expect(icone(montar(ENCERRADA, "offline")).className).toMatch(/(^| )grayscale( |$)/);
  expect(screen.getByRole("button").className).not.toContain("grayscale-[35%]");
  cleanup();
  expect(icone(montar({}, "offline")).className).toContain("grayscale-[35%]");
});

describe("a sala de voz diz o motivo verdadeiro", () => {
  it.each([
    ["encerrada", ENCERRADA, "Esta comunidade foi encerrada"],
    ["de que saí", { removedReason: "left" as const }, "Você não faz mais parte desta comunidade"],
    ["com o host fora", {}, "Voz precisa do host conectado"],
  ])("%s", (_nome, patch, motivo) => {
    montar(patch, "offline");
    render(<ul><ChannelListItem channel={sala} active={false} onJoinVoice={nada} /></ul>);
    expect(screen.getByRole("button", { name: `Sala, ${motivo}` })).toBeTruthy();
  });
});

describe("§8 1.1 — a comunidade em \"Não notificar\"", () => {
  it("não mostra traço nem número, e o nome não anuncia o que chegou", () => {
    const c = montar({}, "online", { unreadCount: 4, pendingMentions: 2 });
    expect(icone(c).getAttribute("aria-label")).toBe("Clã Teste, 2 menções pendentes");
    cleanup();
    useSettingsStore.setState({ notificationsEnabled: true, notificationByCommunity: { [C]: "none" } });
    const { container } = render(<CommunityIcon community={c} active={false} onSelect={nada} />);
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe("Clã Teste");
    expect(container.textContent).not.toMatch(/\d/);
    expect(container.querySelector(".h-2")).toBeNull();
  });

  it("\"só menções\" é o canal silenciado para a comunidade inteira: sem menção, nem traço (§10 3.1a, regra 2)", () => {
    useSettingsStore.setState({ notificationsEnabled: true, notificationByCommunity: { [C]: "mentions" } });
    const desenhar = (naoLidas: { unreadCount: number; pendingMentions: number }) => {
      cleanup();
      const c = montar({}, "online", naoLidas);
      const { container } = render(<CommunityIcon community={c} active={false} onSelect={nada} />);
      return { nome: screen.getByRole("button").getAttribute("aria-label"), traco: container.querySelector(".h-2") };
    };
    expect(desenhar({ unreadCount: 4, pendingMentions: 0 })).toEqual({ nome: "Clã Teste", traco: null });
    const comMencao = desenhar({ unreadCount: 4, pendingMentions: 2 });
    expect(comMencao.nome).toBe("Clã Teste, 2 menções pendentes");
    expect(comMencao.traco).not.toBeNull();
  });
});
