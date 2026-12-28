// @vitest-environment jsdom
/**
 * `frontend.md` §10 3.4 (emenda de 2026-12-11) — a aba Permissões de "Editar canal" e de
 * "Editar categoria": abas por permissão, os três estados, os bloqueios com motivo, salvar só o
 * que mudou, sincronizar com confirmação e o host offline.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  overwriteSet: vi.fn(async () => ({ seq: 1 })),
  channelSyncPermissions: vi.fn(async () => ({ seq: 1 })),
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
import { IpcCommandError } from "../../../ipc/frames";
import { motivoDaRecusa } from "../../../live/recusas";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useToastStore } from "../../../store/toastStore";
import { useUiStore } from "../../../store/uiStore";
import { ChannelDialogs } from "../ChannelDialogs";

const C = "c1";
const EU = "aa".repeat(32);

const cargo = (id: string, name: string, position: number, permissions: Permission[], extra: Partial<Role> = {}) =>
  ({ id, communityId: C, name, position, permissions, mentionable: false, memberCount: 1, color: "accent", ...extra }) as unknown as Role;

const TEXTO_DO_MOD: Permission[] = ["send_messages", "attach_files", "add_reactions", "mention_everyone", "pin_messages", "voice_speak"];

function montar({
  meus = ["mod", "base"],
  modPerms = ["manage_roles", "manage_channels", ...TEXTO_DO_MOD] as Permission[],
  status = "connected",
  canal = {} as Partial<Channel>,
  daCategoria = [{ roleId: "base", allow: [], deny: ["add_reactions"] }] as Sobrescrita[],
  dialogo = { kind: "edit-channel", channelId: "avisos" } as const as { kind: "edit-channel"; channelId: string } | { kind: "edit-category"; categoryId: string },
} = {}) {
  const comunidade = {
    id: C,
    name: "Clã Teste",
    iconColor: "accent",
    isFounder: false,
    categoryIds: ["cat1"],
    roleIds: ["fund", "admin", "mod", "dj", "base"],
    memberCount: 1,
    connection: { status, peers: 1 },
  } as unknown as Community;
  const avisos = {
    id: "avisos",
    communityId: C,
    categoryId: "cat1",
    type: "text",
    name: "avisos",
    unreadCount: 0,
    pendingMentions: 0,
    muted: false,
    speechMode: "free",
    queueTurnSeconds: 300,
    ...canal,
  } as Channel;
  const geral = { ...avisos, id: "geral", name: "geral" } as Channel;
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade },
      order: [C],
      categories: {
        cat1: { id: "cat1", communityId: C, name: "Geral", channelIds: ["geral", "avisos"], collapsed: false, overwrites: daCategoria },
      },
      channels: { avisos, geral },
      roles: {
        fund: cargo("fund", "Fundador", 5, ["manage_roles", "manage_channels", ...TEXTO_DO_MOD, "manage_messages"], { isFounder: true }),
        admin: cargo("admin", "Admin", 4, ["manage_roles"]),
        mod: cargo("mod", "Moderador", 3, modPerms),
        dj: cargo("dj", "DJ", 2, []),
        base: cargo("base", "Membro", 1, ["send_messages", "attach_files", "add_reactions"], { isDefault: true }),
      },
      membersByCommunity: {
        [C]: [{ identityId: EU, communityId: C, displayName: "Ana", handle: "@aaaa-aaaa", avatarColor: "accent", roleIds: meus, joinedAt: "", presence: "online", banned: false }] as never,
      },
      euId: EU,
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  } as never);
  useUiStore.setState({ channelDialog: dialogo } as never);
  return render(<ChannelDialogs community={comunidade} />);
}

const inicial = { comunidade: useCommunityStore.getState(), ui: useUiStore.getState(), toast: useToastStore.getState() };

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useUiStore.setState(inicial.ui, true);
  useToastStore.setState(inicial.toast, true);
  api.overwriteSet.mockReset();
  api.overwriteSet.mockImplementation(async () => ({ seq: 1 }));
  api.channelSyncPermissions.mockReset();
  api.channelSyncPermissions.mockImplementation(async () => ({ seq: 1 }));
});
afterEach(cleanup);

const abaPermissoes = () => fireEvent.click(screen.getByRole("tab", { name: "Permissões" }));
const grupo = (rotulo: string) => screen.getByRole("radiogroup", { name: rotulo });
const opcao = (rotulo: string, estado: "Negar" | "Herdar" | "Permitir") =>
  within(grupo(rotulo)).getByRole("radio", { name: estado }) as HTMLButtonElement;
const linhaDe = (rotulo: string) => grupo(rotulo).parentElement!;
const botaoSalvar = () => screen.getByRole("button", { name: "Salvar permissões" }) as HTMLButtonElement;

describe("§10 3.4 — abas de Editar canal", () => {
  it("com gerenciar cargos há Visão geral e Permissões; sem, nem a lista de abas", () => {
    montar();
    expect(screen.getByRole("tab", { name: "Visão geral" }).getAttribute("aria-selected")).toBe("true");
    cleanup();
    montar({ modPerms: ["manage_channels", ...TEXTO_DO_MOD] });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByRole("button", { name: "Salvar alterações" })).toBeTruthy();
  });

  it("só com gerenciar cargos, abre direto nas permissões", () => {
    montar({ modPerms: ["manage_roles", ...TEXTO_DO_MOD] });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByRole("button", { name: "Salvar permissões" })).toBeTruthy();
  });
});

describe("§10 3.4 — a aba Permissões", () => {
  it("canal sincronizado: a faixa diz de onde vem, e a grade mostra a lista da categoria", () => {
    montar();
    abaPermissoes();
    expect(screen.getByText(/Sincronizado com Geral\. Se você mudar algo aqui, o canal passa a ter permissões próprias\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Todos (cargo base)" }).getAttribute("aria-pressed")).toBe("true");
    // Texto: as seis de texto, nenhuma de voz.
    expect(screen.getAllByRole("radiogroup")).toHaveLength(6);
    expect(opcao("Adicionar reações", "Negar").getAttribute("aria-checked")).toBe("true");
    expect(within(linhaDe("Adicionar reações")).getByText("Resultado: negado")).toBeTruthy();
    expect(within(linhaDe("Enviar mensagens")).getByText("Resultado: permitido")).toBeTruthy();
  });

  it("negar e salvar manda uma overwrite.set com a entrada inteira do cargo, e só dele", async () => {
    montar();
    abaPermissoes();
    const salvar = screen.getByRole("button", { name: "Salvar permissões" }) as HTMLButtonElement;
    expect(salvar.disabled).toBe(true);
    fireEvent.click(opcao("Enviar mensagens", "Negar"));
    expect(within(linhaDe("Enviar mensagens")).getByText("Resultado: negado")).toBeTruthy();
    await act(async () => {
      fireEvent.click(salvar);
    });
    expect(api.overwriteSet).toHaveBeenCalledTimes(1);
    expect(api.overwriteSet).toHaveBeenCalledWith({
      communityId: C,
      scope: "channel",
      scopeId: "avisos",
      roleId: "base",
      allow: [],
      deny: ["add_reactions", "send_messages"],
    });
    expect(useUiStore.getState().channelDialog).toBeNull();
    expect(useToastStore.getState().toasts.at(-1)?.message).toBe("Permissões salvas");
  });

  it("adicionar um cargo e permitir nele; recusa aparece dentro do modal", async () => {
    api.overwriteSet.mockImplementationOnce(async () => {
      throw new IpcCommandError({ code: "E_PERMISSION_ESCALATION", message: "" } as never);
    });
    montar();
    abaPermissoes();
    fireEvent.click(screen.getByRole("button", { name: "Adicionar cargo" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "DJ" }));
    expect(screen.getByRole("button", { name: "DJ" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(opcao("Fixar mensagens", "Permitir"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Salvar permissões" }));
    });
    expect(api.overwriteSet).toHaveBeenCalledWith(expect.objectContaining({ roleId: "dj", allow: ["pin_messages"], deny: [] }));
    expect(screen.getByRole("alert").textContent).toBe(motivoDaRecusa("E_PERMISSION_ESCALATION"));
    expect(useUiStore.getState().channelDialog).not.toBeNull();
  });

  it("\"Adicionar cargo\" abre e fecha no mesmo botão", () => {
    montar();
    abaPermissoes();
    const gatilho = screen.getByRole("button", { name: "Adicionar cargo" });
    // O gesto inteiro: o `Menu` ouve o `pointerdown` fora dele, e quem alterna é o clique.
    const clicar = () => {
      fireEvent.pointerDown(gatilho);
      fireEvent.click(gatilho);
    };
    clicar();
    expect(screen.getByRole("menu", { name: "Adicionar cargo" })).toBeTruthy();
    clicar();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(gatilho.getAttribute("aria-expanded")).toBe("false");
  });

  it("cargo que outra pessoa excluiu no meio: diz isso, e os outros continuam podendo ser salvos", async () => {
    api.overwriteSet.mockImplementationOnce(async () => {
      throw new IpcCommandError({ code: "E_NOT_FOUND", message: "" } as never);
    });
    montar();
    abaPermissoes();
    fireEvent.click(screen.getByRole("button", { name: "Adicionar cargo" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "DJ" }));
    fireEvent.click(opcao("Fixar mensagens", "Permitir"));
    await act(async () => fireEvent.click(botaoSalvar()));
    expect(screen.getByRole("alert").textContent).toBe("Esse cargo não existe mais.");

    // A reconsulta tira o cargo da lista: só o rascunho dele sobrava, e recusava todo "Salvar".
    act(() => useCommunityStore.setState((s) => {
      const { dj: _excluido, ...roles } = s.remote.roles;
      const c = s.remote.communities[C]!;
      return { remote: { ...s.remote, roles, communities: { [C]: { ...c, roleIds: c.roleIds.filter((id) => id !== "dj") } } } };
    }));
    expect(botaoSalvar().disabled).toBe(true);
    fireEvent.click(opcao("Fixar mensagens", "Permitir"));
    await act(async () => fireEvent.click(botaoSalvar()));
    expect(api.overwriteSet).toHaveBeenCalledTimes(2);
    expect(api.overwriteSet).toHaveBeenLastCalledWith(expect.objectContaining({ roleId: "base" }));
    expect(useToastStore.getState().toasts.at(-1)?.message).toBe("Permissões salvas");
  });

  it("bloqueios com motivo: hierarquia, permissão que não tenho aqui, e R-11 no cargo base", () => {
    montar();
    abaPermissoes();
    // Gerenciar mensagens: o moderador não tem.
    expect(opcao("Gerenciar mensagens", "Negar").disabled).toBe(true);
    expect(within(linhaDe("Gerenciar mensagens")).getByText("Você não tem esta permissão aqui")).toBeTruthy();
    // Mencionar @everyone no cargo base: negar pode, permitir não.
    expect(opcao("Mencionar @everyone", "Negar").disabled).toBe(false);
    expect(opcao("Mencionar @everyone", "Permitir").disabled).toBe(true);
    expect(within(linhaDe("Mencionar @everyone")).getByText("O cargo base não pode receber esta permissão")).toBeTruthy();
    // Admin está acima do Moderador.
    fireEvent.click(screen.getByRole("button", { name: "Adicionar cargo" }));
    expect(screen.queryByRole("menuitem", { name: "Fundador" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Admin" }));
    expect(screen.getByText("Este cargo está acima do seu na hierarquia")).toBeTruthy();
    expect(opcao("Enviar mensagens", "Negar").disabled).toBe(true);
  });

  it("o teclado anda entre os três estados pelas setas", () => {
    montar();
    abaPermissoes();
    const herdar = opcao("Fixar mensagens", "Herdar");
    expect(herdar.tabIndex).toBe(0);
    fireEvent.keyDown(herdar, { key: "ArrowRight" });
    expect(opcao("Fixar mensagens", "Permitir").getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(opcao("Fixar mensagens", "Permitir"), { key: "ArrowRight" });
    expect(opcao("Fixar mensagens", "Negar").getAttribute("aria-checked")).toBe("true");
  });

  it("somente-leitura também aparece na linha de enviar", () => {
    montar({ canal: { readOnlyForRoleIds: ["base"] } });
    abaPermissoes();
    expect(within(linhaDe("Enviar mensagens")).getByText("O canal também é somente leitura")).toBeTruthy();
  });

  it("canal com lista própria: sincronizar pede confirmação nomeando a consequência", async () => {
    montar({ canal: { permissionsSynced: false, overwrites: [{ roleId: "dj", allow: ["pin_messages"], deny: [] }] } });
    abaPermissoes();
    expect(screen.getByText("Este canal tem permissões próprias.")).toBeTruthy();
    // A grade mostra a lista própria, não a da categoria.
    expect(opcao("Adicionar reações", "Herdar").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: "DJ" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sincronizar com Geral" }));
    const dialogo = screen.getByRole("dialog", { name: "Sincronizar #avisos com Geral?" });
    expect(within(dialogo).getByText(/As permissões próprias do canal serão descartadas/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(dialogo).getByRole("button", { name: "Sincronizar" }));
    });
    expect(api.channelSyncPermissions).toHaveBeenCalledWith({ communityId: C, channelId: "avisos" });
    expect(useUiStore.getState().channelDialog).toBeNull();
  });

  it("com a conta em uso noutro computador, a aba abre em leitura, com o motivo", () => {
    montar({ status: "elsewhere" });
    abaPermissoes();
    expect((screen.getByRole("button", { name: "Salvar permissões" }) as HTMLButtonElement).disabled).toBe(true);
    expect(opcao("Enviar mensagens", "Negar").disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Adicionar cargo" })).toBeNull();
    expect(within(screen.getByRole("tabpanel", { name: "Permissões" })).getByText("Você está usando esta conta em outro computador.")).toBeTruthy();
  });
});

describe("§10 3.4 — Editar categoria", () => {
  it("tem Visão geral e Permissões; a categoria mostra as nove e salva no escopo dela", async () => {
    montar({ dialogo: { kind: "edit-category", categoryId: "cat1" } });
    expect(screen.getByRole("dialog", { name: "Editar categoria Geral" })).toBeTruthy();
    expect(screen.getByLabelText("Nome")).toBeTruthy();
    abaPermissoes();
    expect(screen.queryByText(/Sincronizado com a categoria/)).toBeNull();
    expect(screen.getAllByRole("radiogroup")).toHaveLength(9);
    // A categoria nega reagir ao cargo base, então o próprio moderador não reage ali: mudar
    // essa linha seria escalada (R-5 por canal), e ela fica desligada.
    expect(opcao("Adicionar reações", "Herdar").disabled).toBe(true);
    fireEvent.click(opcao("Falar", "Negar"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Salvar permissões" }));
    });
    await waitFor(() =>
      expect(api.overwriteSet).toHaveBeenCalledWith({
        communityId: C,
        scope: "category",
        scopeId: "cat1",
        roleId: "base",
        allow: [],
        deny: ["add_reactions", "voice_speak"],
      }),
    );
  });
});
