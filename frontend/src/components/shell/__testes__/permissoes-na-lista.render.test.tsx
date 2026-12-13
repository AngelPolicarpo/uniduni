// @vitest-environment jsdom
/**
 * `frontend.md` §8 1.1 e §10 3.4 (emendas de 2026-12-11) — a lista de canais diante das
 * permissões por canal: a sala sem `voice_speak` fica desligada com o motivo, "Editar canal"
 * e "Editar categoria" chegam a quem só gerencia cargos, e mover um canal sincronizado para
 * uma categoria com outras permissões avisa.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  channelMove: vi.fn(async () => ({ seq: 1 })),
}));
vi.mock("../../../ipc/api", async (original) => ({
  ...(await original<typeof import("../../../ipc/api")>()),
  api: new Proxy(
    {},
    { get: (_alvo, nome: string) => (api as Record<string, unknown>)[nome] ?? vi.fn(async () => null) },
  ),
}));
vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarComunidade: vi.fn(async () => undefined),
}));

import type { Channel, Community, Permission, Role, Sobrescrita } from "../../../domain/types";
import { moverCanal } from "../../../features/channels/moverCanal";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useToastStore } from "../../../store/toastStore";
import { useUiStore } from "../../../store/uiStore";
import { ChannelList } from "../ChannelList";

const C = "c1";
const EU = "aa".repeat(32);

function canal(id: string, categoryId: string, extra: Partial<Channel> = {}): Channel {
  return {
    id,
    communityId: C,
    categoryId,
    type: "text",
    name: id,
    unreadCount: 0,
    pendingMentions: 0,
    muted: false,
    speechMode: "free",
    queueTurnSeconds: 300,
    ...extra,
  } as unknown as Channel;
}

function montar({
  perms = ["manage_channels", "manage_roles"] as Permission[],
  palco = {} as Partial<Channel>,
  jogos = [] as Sobrescrita[],
} = {}) {
  const comunidade = {
    id: C,
    name: "Clã Teste",
    iconColor: "accent",
    isHostedByMe: false,
    categoryIds: ["cat1", "cat2"],
    roleIds: ["r1"],
    memberCount: 1,
    connectionHealth: { hostStatus: "online" },
  } as unknown as Community;
  const canais = [
    canal("geral", "cat1"),
    canal("Palco", "cat1", { type: "voice", ...palco }),
    canal("lobby", "cat2"),
  ];
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade },
      order: [C],
      categories: {
        cat1: { id: "cat1", communityId: C, name: "Geral", channelIds: ["geral", "Palco"], collapsed: false },
        cat2: { id: "cat2", communityId: C, name: "Jogos", channelIds: ["lobby"], collapsed: false, overwrites: jogos },
      },
      channels: Object.fromEntries(canais.map((x) => [x.id, x])),
      roles: { r1: { id: "r1", communityId: C, name: "Cargo", position: 1, permissions: perms } as unknown as Role },
      membersByCommunity: {
        [C]: [{ identityId: EU, communityId: C, displayName: "Ana", handle: "@aaaa-aaaa", avatarColor: "accent", roleIds: ["r1"], joinedAt: "", presence: "online", banned: false }] as never,
      },
      euId: EU,
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
    collapsedCategoryIds: { [C]: [] },
  } as never);
  const entrar = vi.fn();
  render(<ChannelList community={comunidade} activeChannelId="geral" onSelectChannel={vi.fn()} onJoinVoice={entrar} />);
  return { entrar };
}

const inicial = { comunidade: useCommunityStore.getState(), ui: useUiStore.getState(), toast: useToastStore.getState() };

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useUiStore.setState(inicial.ui, true);
  useToastStore.setState(inicial.toast, true);
  api.channelMove.mockReset();
  api.channelMove.mockImplementation(async () => ({ seq: 1 }));
});
afterEach(cleanup);

const linhaDaSala = () => screen.getByRole("button", { name: (n) => n.startsWith("Palco") });

describe("§8 1.1 — sala sem voice_speak", () => {
  it("o núcleo disse que não fala ali: desligada, com o motivo, e o clique não entra", () => {
    const { entrar } = montar({ palco: { myPermissions: ["send_messages"] } });
    const linha = linhaDaSala();
    expect(linha.getAttribute("aria-disabled")).toBe("true");
    expect(linha.textContent).toContain("Você não pode entrar nesta sala");
    fireEvent.click(linha);
    expect(entrar).not.toHaveBeenCalled();
  });

  it("com voice_speak na sala, entra", () => {
    const { entrar } = montar({ palco: { myPermissions: ["voice_speak"] } });
    fireEvent.click(linhaDaSala());
    expect(entrar).toHaveBeenCalled();
  });
});

describe("§10 3.4 — quem só gerencia cargos", () => {
  it("o menu do canal tem só Editar canal entre os itens de gestão", () => {
    montar({ perms: ["manage_roles"] });
    fireEvent.click(screen.getByRole("button", { name: "Opções de geral" }));
    const itens = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(itens.some((t) => t?.includes("Editar canal"))).toBe(true);
    expect(itens.some((t) => t?.includes("Excluir canal") || t?.includes("Mover para"))).toBe(false);
  });

  it("o menu da categoria tem Editar categoria, sem criar nem excluir", () => {
    montar({ perms: ["manage_roles"] });
    fireEvent.click(screen.getByRole("button", { name: /Opções da categoria Geral/i }));
    const itens = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(itens.some((t) => t?.includes("Editar categoria"))).toBe(true);
    expect(itens.some((t) => t?.includes("Criar canal aqui") || t?.includes("Excluir categoria"))).toBe(false);
    fireEvent.click(screen.getByRole("menuitem", { name: /Editar categoria/ }));
    expect(useUiStore.getState().channelDialog).toEqual({ kind: "edit-category", categoryId: "cat1" });
  });

  it("sem nenhuma das duas, a categoria não tem menu", () => {
    montar({ perms: ["send_messages"] });
    expect(screen.queryByRole("button", { name: /Opções da categoria Geral/i })).toBeNull();
  });
});

describe("§10 3.4 — mover canal sincronizado de categoria", () => {
  it("quando as permissões das categorias diferem, avisa", async () => {
    montar({ jogos: [{ roleId: "r1", allow: [], deny: ["send_messages"] }] });
    await act(async () => {
      await moverCanal(C, "geral", "cat2", {});
    });
    expect(useToastStore.getState().toasts.at(-1)).toMatchObject({ message: "#geral agora segue as permissões de Jogos", variant: "info" });
  });

  it("quando são iguais, ou o canal tem lista própria, não avisa", async () => {
    montar();
    await act(async () => {
      await moverCanal(C, "geral", "cat2", {});
    });
    expect(useToastStore.getState().toasts).toHaveLength(0);
    cleanup();
    useCommunityStore.setState(inicial.comunidade, true);
    montar({ jogos: [{ roleId: "r1", allow: [], deny: ["send_messages"] }] });
    useCommunityStore.setState((s) => ({
      remote: { ...s.remote, channels: { ...s.remote.channels, geral: { ...s.remote.channels["geral"]!, permissionsSynced: false } } },
    }));
    await act(async () => {
      await moverCanal(C, "geral", "cat2", {});
    });
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });
});
