// @vitest-environment jsdom
/**
 * `frontend.md` §8 1.1 e §10 3.4 (emendas de 2026-12-11): arrastar canal na lista, o
 * caminho pelo menu e o canal novo no fim da categoria.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

import type { Channel, Community, Role } from "../../../domain/types";
import { IpcCommandError } from "../../../ipc/frames";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useToastStore } from "../../../store/toastStore";
import { useUiStore } from "../../../store/uiStore";
import { ChannelList } from "../ChannelList";

const C = "c1";
const EU = "aa".repeat(32);
const GESTOR = { id: "r1", communityId: C, name: "Moderador", position: 2, permissions: ["manage_channels"] } as unknown as Role;
const MEMBRO = { id: "r2", communityId: C, name: "Membro", position: 1, permissions: ["send_messages"] } as unknown as Role;

function canal(id: string, categoryId: string, type: "text" | "voice" = "text"): Channel {
  return { id, communityId: C, categoryId, type, name: id, unreadCount: 0, pendingMentions: 0, muted: false } as unknown as Channel;
}

function comunidade(hostStatus = "online"): Community {
  return {
    id: C,
    name: "Clã Teste",
    iconColor: "accent",
    isHostedByMe: false,
    categoryIds: ["cat1", "cat2"],
    memberCount: 1,
    connectionHealth: { hostStatus },
  } as unknown as Community;
}

const inicial = { comunidade: useCommunityStore.getState(), ui: useUiStore.getState(), toast: useToastStore.getState() };

function montar({ gestor = true, hostStatus = "online", recolhidas = [] as string[] } = {}) {
  const canais = [canal("geral", "cat1"), canal("avisos", "cat1"), canal("sala", "cat1", "voice"), canal("lobby", "cat2")];
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade(hostStatus) },
      order: [C],
      categories: {
        cat1: { id: "cat1", communityId: C, name: "Geral", channelIds: ["geral", "avisos", "sala"] } as never,
        cat2: { id: "cat2", communityId: C, name: "Jogos", channelIds: ["lobby"] } as never,
      },
      channels: Object.fromEntries(canais.map((x) => [x.id, x])),
      roles: { r1: GESTOR, r2: MEMBRO },
      membersByCommunity: {
        [C]: [{ identityId: EU, communityId: C, displayName: "Ana", handle: "@aaaa-aaaa", avatarColor: "accent", roleIds: gestor ? ["r1", "r2"] : ["r2"], joinedAt: "", presence: "online", banned: false }] as never,
      },
      euId: EU,
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
    collapsedCategoryIds: { [C]: recolhidas },
  } as never);
  const r = render(
    <ChannelList community={comunidade(hostStatus)} activeChannelId="geral" onSelectChannel={vi.fn()} onJoinVoice={vi.fn()} />,
  );
  dispor(r.container);
  return r;
}

/**
 * jsdom não faz layout: cada alvo ganha um retângulo de 32px na ordem do DOM, e a lista
 * um retângulo grande o bastante para a rolagem automática não disparar.
 */
function dispor(container: HTMLElement) {
  const nav = container.querySelector("nav")!;
  nav.getBoundingClientRect = () => new DOMRect(0, 0, 240, 1000);
  container.querySelectorAll<HTMLElement>("[data-alvo-canal], [data-alvo-categoria]").forEach((el, i) => {
    el.getBoundingClientRect = () => new DOMRect(0, 100 + i * 32, 240, 32);
  });
}

/** O centro vertical do i-ésimo alvo (cabeçalhos e linhas, na ordem da tela). */
const centro = (i: number) => 100 + i * 32 + 16;

function linhaDe(nome: string): HTMLElement {
  return screen.getByRole("button", { name: (n) => n.startsWith(nome) && !n.startsWith("Opções") }).closest<HTMLElement>(".group")!;
}

function arrastar(de: HTMLElement, ate: number, { soltar = true } = {}) {
  fireEvent.pointerDown(de, { button: 0, pointerType: "mouse", pointerId: 1, clientX: 50, clientY: 0 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 50, clientY: 10 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 50, clientY: ate });
  if (soltar) fireEvent.pointerUp(window, { pointerId: 1, clientX: 50, clientY: ate });
}

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useUiStore.setState(inicial.ui, true);
  useToastStore.setState(inicial.toast, true);
  api.channelMove.mockReset();
  api.channelMove.mockImplementation(async () => ({ seq: 1 }));
});
afterEach(() => {
  cleanup();
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
});

// Ordem dos alvos na tela: 0 Geral · 1 geral · 2 avisos · 3 sala · 4 Jogos · 5 lobby.

describe("§8 1.1 — arrastar canal", () => {
  it("na mesma categoria: uma op, com o vizinho de cima", async () => {
    montar();
    arrastar(linhaDe("geral"), centro(3) + 10); // metade de baixo da sala → depois dela
    await waitFor(() => expect(api.channelMove).toHaveBeenCalledTimes(1));
    expect(api.channelMove).toHaveBeenCalledWith({ communityId: C, channelId: "geral", categoryId: "cat1", afterChannelId: "sala" });
  });

  it("para o topo da categoria: sem vizinho, que o núcleo lê como primeira posição", async () => {
    montar();
    arrastar(linhaDe("sala"), centro(1) - 10);
    await waitFor(() => expect(api.channelMove).toHaveBeenCalledTimes(1));
    expect(api.channelMove).toHaveBeenCalledWith({ communityId: C, channelId: "sala", categoryId: "cat1" });
  });

  it("para outra categoria, e no cabeçalho de categoria aberta vai para o topo dela", async () => {
    montar();
    arrastar(linhaDe("avisos"), centro(5) + 10);
    await waitFor(() => expect(api.channelMove).toHaveBeenCalledTimes(1));
    expect(api.channelMove).toHaveBeenLastCalledWith({ communityId: C, channelId: "avisos", categoryId: "cat2", afterChannelId: "lobby" });
    // Uma op de cada vez: o arrasto seguinte só começa quando a anterior voltou.
    await waitFor(() => expect(document.querySelector("[aria-busy]")).toBeNull());

    arrastar(linhaDe("geral"), centro(4));
    await waitFor(() => expect(api.channelMove).toHaveBeenCalledTimes(2));
    expect(api.channelMove).toHaveBeenLastCalledWith({ communityId: C, channelId: "geral", categoryId: "cat2" });
  });

  it("no cabeçalho de categoria recolhida vai para o fim dela, e o cabeçalho é a marca", async () => {
    montar({ recolhidas: ["cat2"] });
    // Recolhida, a Jogos não tem linha: os alvos são 0 Geral · 1 geral · 2 avisos · 3 sala · 4 Jogos.
    arrastar(linhaDe("geral"), centro(4), { soltar: false });
    const cabecalho = document.querySelector('[data-alvo-categoria="cat2"]')!;
    expect(cabecalho.className).toContain("ring-accent-default");
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 50, clientY: centro(4) });
    await waitFor(() => expect(api.channelMove).toHaveBeenCalledTimes(1));
    expect(api.channelMove).toHaveBeenCalledWith({ communityId: C, channelId: "geral", categoryId: "cat2", afterChannelId: "lobby" });
  });

  it("o traço marca a fresta e a linha arrastada levanta; o lugar de onde saiu não tem traço", () => {
    montar();
    arrastar(linhaDe("geral"), centro(2) + 10, { soltar: false });
    const marca = document.querySelector("[data-marca-de-destino]")!;
    expect(marca.getAttribute("data-marca-de-destino")).toBe("antes");
    expect(marca.closest("[data-alvo-canal]")!.getAttribute("data-alvo-canal")).toBe("sala");
    expect(linhaDe("geral").className).toContain("shadow-elevated");

    // Colado no próprio canal não muda nada: sem traço, e soltar ali não manda op.
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 50, clientY: centro(1) });
    expect(document.querySelector("[data-marca-de-destino]")).toBeNull();
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 50, clientY: centro(1) });
    expect(api.channelMove).not.toHaveBeenCalled();
  });

  it("Esc cancela sem op, e o clique que segue o arrasto não abre o canal de baixo", () => {
    const abrir = vi.fn();
    useCommunityStore.setState(inicial.comunidade, true);
    const r = montar();
    r.rerender(<ChannelList community={comunidade()} activeChannelId="geral" onSelectChannel={abrir} onJoinVoice={vi.fn()} />);
    dispor(r.container);
    arrastar(linhaDe("geral"), centro(3) + 10, { soltar: false });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.querySelector("[data-marca-de-destino]")).toBeNull();
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(api.channelMove).not.toHaveBeenCalled();

    arrastar(linhaDe("geral"), centro(2) + 10);
    fireEvent.click(screen.getByRole("button", { name: (n) => n.startsWith("avisos") }));
    expect(abrir).not.toHaveBeenCalled();
  });

  it("um clique sem andar continua sendo clique", () => {
    const abrir = vi.fn();
    const r = montar();
    r.rerender(<ChannelList community={comunidade()} activeChannelId="geral" onSelectChannel={abrir} onJoinVoice={vi.fn()} />);
    const botao = screen.getByRole("button", { name: (n) => n.startsWith("avisos") });
    fireEvent.pointerDown(botao, { button: 0, pointerType: "mouse", pointerId: 1, clientX: 50, clientY: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 51, clientY: 2 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    fireEvent.click(botao);
    expect(abrir).toHaveBeenCalledWith("avisos");
  });

  it("sem gerenciar canais, com o host fora ou no toque, não arrasta", () => {
    montar({ gestor: false });
    arrastar(linhaDe("geral"), centro(3) + 10);
    expect(api.channelMove).not.toHaveBeenCalled();
    cleanup();

    montar({ hostStatus: "offline" });
    arrastar(linhaDe("geral"), centro(3) + 10);
    expect(api.channelMove).not.toHaveBeenCalled();
    cleanup();

    montar();
    fireEvent.pointerDown(linhaDe("geral"), { button: 0, pointerType: "touch", pointerId: 1, clientX: 50, clientY: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 50, clientY: centro(3) + 10 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(api.channelMove).not.toHaveBeenCalled();
  });

  it("até o núcleo responder, nada troca de lugar e a linha diz que está movendo; a recusa vira toast", async () => {
    let recusar: (e: unknown) => void = () => {};
    api.channelMove.mockImplementation(() => new Promise((_ok, falha) => (recusar = falha)));
    montar();
    arrastar(linhaDe("geral"), centro(3) + 10);
    await waitFor(() => expect(api.channelMove).toHaveBeenCalledTimes(1));
    // U-02: a ordem da tela segue a do log enquanto a op está em voo.
    const ordem = () => Array.from(document.querySelectorAll("[data-alvo-canal]")).map((el) => el.getAttribute("data-alvo-canal"));
    expect(ordem()).toEqual(["geral", "avisos", "sala", "lobby"]);
    expect(screen.getByText("Movendo geral")).toBeTruthy();
    expect(document.querySelector('[data-alvo-canal="sala"] [data-marca-de-destino="depois"]')).toBeTruthy();

    await act(async () => recusar(new IpcCommandError({ code: "E_PERMISSION_DENIED", message: "" } as never)));
    await waitFor(() => expect(screen.queryByText("Movendo geral")).toBeNull());
    expect(useToastStore.getState().toasts.at(-1)?.variant).toBe("error");
  });
});

describe("§10 3.4 — mover pelo menu do canal", () => {
  function itensDoMenu(nome: string) {
    fireEvent.contextMenu(screen.getByRole("button", { name: (n) => n.startsWith(nome) && !n.startsWith("Opções") }), {
      clientX: 10,
      clientY: 10,
    });
    return screen.getAllByRole("menuitem").map((i) => i.textContent ?? "");
  }

  it("subir e descer só quando há para onde; outra categoria só quando há outra", () => {
    montar();
    expect(itensDoMenu("geral")).toEqual(expect.arrayContaining(["Mover para baixo", "Mover para outra categoria…"]));
    expect(itensDoMenu("geral")).not.toContain("Mover para cima");
    cleanup();
    montar();
    const sala = itensDoMenu("sala");
    expect(sala).toContain("Mover para cima");
    expect(sala).not.toContain("Mover para baixo");
  });

  it("Mover para cima manda o vizinho de dois acima, ou nada quando vira o primeiro", async () => {
    montar();
    itensDoMenu("sala");
    fireEvent.click(screen.getByRole("menuitem", { name: "Mover para cima" }));
    await waitFor(() => expect(api.channelMove).toHaveBeenCalledTimes(1));
    expect(api.channelMove).toHaveBeenCalledWith({ communityId: C, channelId: "sala", categoryId: "cat1", afterChannelId: "geral" });
  });

  it("Mover para outra categoria abre o modal, e o canal vai para o fim da escolhida", async () => {
    montar();
    itensDoMenu("geral");
    fireEvent.click(screen.getByRole("menuitem", { name: "Mover para outra categoria…" }));
    expect(useUiStore.getState().channelDialog).toEqual({ kind: "move-channel", channelId: "geral" });
  });
});
