// @vitest-environment jsdom
/**
 * O estado da comunidade na lista de canais e no rail: a linha sob o nome diz sempre como ela
 * está, e o ícone diz o que dura e a pessoa precisa saber.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Channel, Community } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { ChannelList } from "../ChannelList";
import { ChannelListItem } from "../ChannelListItem";
import { CommunityIcon } from "../CommunityIcon";

type Ligacao = Community["connection"];
const C = "c1";
const texto = { id: "t1", communityId: C, categoryId: "k1", type: "text", name: "geral", unreadCount: 0, pendingMentions: 0 } as unknown as Channel;
const sala = { ...texto, id: "v1", type: "voice", name: "Sala" } as Channel;

const inicial = {
  comunidade: useCommunityStore.getState(),
  ajustes: useSettingsStore.getState(),
};
const nada = () => undefined;

function montar(patch: Partial<Community>, connection: Ligacao, canal: Partial<Channel> = {}): Community {
  const c = {
    id: C,
    name: "Clã Teste",
    iconColor: "accent",
    founderId: "ff",
    isFounder: false,
    memberCount: 3,
    categoryIds: ["k1"],
    roleIds: [],
    connection,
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
  useSettingsStore.setState(inicial.ajustes, true);
});
afterEach(cleanup);

const ENCERRADA = { endedAt: Date.UTC(2026, 11, 1) };
const com = (peers: number): Ligacao => ({ status: "connected", peers });
const so = (status: Ligacao["status"]): Ligacao => ({ status, peers: 0 });
const CASOS: [string, Partial<Community>, Ligacao, string][] = [
  ["Conectado a 1 pessoa", {}, com(1), "Clã Teste"],
  ["Conectado a 2 pessoas", { isFounder: true }, com(2), "Clã Teste"],
  ["Atualizando…", {}, { ...com(2), syncing: { done: 1, total: 9 } }, "Clã Teste, atualizando"],
  ["Entrando…", {}, so("joining"), "Clã Teste, entrando"],
  ["Abrindo…", {}, so("opening"), "Clã Teste, abrindo"],
  ["Procurando pessoas…", {}, so("searching"), "Clã Teste, procurando pessoas"],
  ["Ninguém mais online", {}, so("alone"), "Clã Teste, ninguém mais online"],
  ["Só você por aqui", { memberCount: 1 }, so("alone"), "Clã Teste"],
  ["Em uso em outro computador", {}, so("elsewhere"), "Clã Teste, em uso em outro computador"],
  ["Precisa de atualização", {}, so("incompatible"), "Clã Teste, precisa de atualização"],
  ["Não abriu", {}, so("failed"), "Clã Teste, não abriu"],
  ["Encerrada", ENCERRADA, so("ended"), "Clã Teste"],
  ["Somente leitura", { removedReason: "banned" }, so("removed"), "Clã Teste"],
];

describe("o estado aparece sob o nome e no ícone do rail", () => {
  it.each(CASOS)("%s", (linha, patch, ligacao, nome) => {
    const c = montar(patch, ligacao);
    render(<ChannelList community={c} activeChannelId={undefined} onSelectChannel={nada} onJoinVoice={nada} />);
    expect(screen.getByRole("heading", { name: "Clã Teste" }).parentElement?.textContent).toBe(`Clã Teste${linha}`);
    cleanup();
    expect(icone(c).getAttribute("aria-label")).toBe(nome);
  });
});

it("a encerrada fica em tons de cinza; sem ninguém online, a comunidade continua inteira, com um ponto", () => {
  expect(icone(montar(ENCERRADA, so("ended"))).className).toMatch(/(^| )grayscale( |$)/);
  cleanup();
  const sozinha = icone(montar({}, so("alone")));
  expect(sozinha.className).not.toContain("grayscale");
  expect(sozinha.querySelector(".bg-conn-offline")).not.toBeNull();
  cleanup();
  expect(icone(montar({}, com(1))).querySelector('[class*="bg-conn-"]')).toBeNull();
});

describe("a sala de voz diz o motivo verdadeiro", () => {
  it.each([
    ["encerrada", ENCERRADA, "Esta comunidade foi encerrada"],
    ["de que saí", { removedReason: "left" as const }, "Você não faz mais parte desta comunidade"],
    ["em uso noutro computador", { connection: so("elsewhere") }, "Você está usando esta conta em outro computador"],
  ])("%s", (_nome, patch, motivo) => {
    montar(patch, so("alone"));
    render(<ul><ChannelListItem channel={sala} active={false} onJoinVoice={nada} /></ul>);
    expect(screen.getByRole("button", { name: `Sala, ${motivo}` })).toBeTruthy();
  });

  it("sem ninguém online, dá para entrar e esperar", () => {
    montar({}, so("alone"));
    render(<ul><ChannelListItem channel={sala} active={false} onJoinVoice={nada} /></ul>);
    expect(screen.getByRole("button", { name: /^Sala/ }).getAttribute("aria-disabled")).not.toBe("true");
    expect(screen.queryByRole("button", { name: /^Sala, (Você|Esta)/ })).toBeNull();
  });
});

describe("§8 1.1 — a comunidade em \"Não notificar\"", () => {
  it("não mostra traço nem número, e o nome não anuncia o que chegou", () => {
    const c = montar({}, com(2), { unreadCount: 4, pendingMentions: 2 });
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
      const c = montar({}, com(2), naoLidas);
      const { container } = render(<CommunityIcon community={c} active={false} onSelect={nada} />);
      return { nome: screen.getByRole("button").getAttribute("aria-label"), traco: container.querySelector(".h-2") };
    };
    expect(desenhar({ unreadCount: 4, pendingMentions: 0 })).toEqual({ nome: "Clã Teste", traco: null });
    const comMencao = desenhar({ unreadCount: 4, pendingMentions: 2 });
    expect(comMencao.nome).toBe("Clã Teste, 2 menções pendentes");
    expect(comMencao.traco).not.toBeNull();
  });
});
