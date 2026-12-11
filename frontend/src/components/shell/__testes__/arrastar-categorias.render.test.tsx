// @vitest-environment jsdom
/**
 * `frontend.md` §8 1.1 e §10 3.4 (emendas de 2026-12-11): arrastar a categoria pelo
 * cabeçalho, o caminho pelo menu dela e a recusa de um host num binário anterior.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  categoryMove: vi.fn(async () => ({ seq: 1 })),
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

function canal(id: string, categoryId: string): Channel {
  return { id, communityId: C, categoryId, type: "text", name: id, unreadCount: 0, pendingMentions: 0, muted: false } as unknown as Channel;
}

function comunidade(hostStatus = "online"): Community {
  return {
    id: C,
    name: "Clã Teste",
    iconColor: "accent",
    isHostedByMe: false,
    categoryIds: ["cat1", "cat2", "cat3"],
    memberCount: 1,
    connectionHealth: { hostStatus },
  } as unknown as Community;
}

const inicial = { comunidade: useCommunityStore.getState(), ui: useUiStore.getState(), toast: useToastStore.getState() };

function montar({ gestor = true, hostStatus = "online" } = {}) {
  const canais = [canal("geral", "cat1"), canal("avisos", "cat1"), canal("lobby", "cat2"), canal("mural", "cat3")];
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade(hostStatus) },
      order: [C],
      categories: {
        cat1: { id: "cat1", communityId: C, name: "Geral", channelIds: ["geral", "avisos"] } as never,
        cat2: { id: "cat2", communityId: C, name: "Jogos", channelIds: ["lobby"] } as never,
        cat3: { id: "cat3", communityId: C, name: "Arte", channelIds: ["mural"] } as never,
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
    collapsedCategoryIds: { [C]: [] },
  } as never);
  const r = render(
    <ChannelList community={comunidade(hostStatus)} activeChannelId="geral" onSelectChannel={vi.fn()} onJoinVoice={vi.fn()} />,
  );
  dispor(r.container);
  return r;
}

/**
 * jsdom não faz layout. As seções ganham retângulos de alturas diferentes, como na tela:
 * Geral [100, 200), Jogos [200, 260), Arte [260, 320).
 */
const SECOES = [
  [100, 100],
  [200, 60],
  [260, 60],
] as const;

function dispor(container: HTMLElement) {
  container.querySelector("nav")!.getBoundingClientRect = () => new DOMRect(0, 0, 240, 1000);
  container.querySelectorAll<HTMLElement>("section").forEach((el, i) => {
    const [top, altura] = SECOES[i]!;
    el.getBoundingClientRect = () => new DOMRect(0, top, 240, altura);
  });
}

const cabecalho = (nome: string) => screen.getByRole("button", { name: nome });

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
  api.categoryMove.mockReset();
  api.categoryMove.mockImplementation(async () => ({ seq: 1 }));
  api.channelMove.mockReset();
});
afterEach(() => {
  cleanup();
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
});

describe("§8 1.1 — arrastar categoria", () => {
  it("para baixo da última: uma op, com a última como vizinha de cima", async () => {
    montar();
    arrastar(cabecalho("Geral"), 310); // metade de baixo de Arte
    await waitFor(() => expect(api.categoryMove).toHaveBeenCalledTimes(1));
    expect(api.categoryMove).toHaveBeenCalledWith({ communityId: C, categoryId: "cat1", afterCategoryId: "cat3" });
    expect(api.channelMove).not.toHaveBeenCalled();
  });

  it("para o topo: sem vizinho, que o núcleo lê como primeira posição", async () => {
    montar();
    arrastar(cabecalho("Arte"), 120); // metade de cima de Geral
    await waitFor(() => expect(api.categoryMove).toHaveBeenCalledTimes(1));
    expect(api.categoryMove).toHaveBeenCalledWith({ communityId: C, categoryId: "cat3" });
  });

  it("o traço marca a fresta, o cabeçalho levanta, e a própria fresta não é destino", () => {
    const { container } = montar();
    arrastar(cabecalho("Geral"), 250, { soltar: false }); // metade de baixo de Jogos → antes de Arte
    const marca = container.querySelector("[data-marca-de-categoria]")!;
    expect(marca.getAttribute("data-marca-de-categoria")).toBe("antes");
    expect(marca.closest("section")!.textContent).toContain("Arte");
    expect(cabecalho("Geral").closest("h3")!.parentElement!.className).toContain("shadow-elevated");

    // A metade de baixo da própria Geral é onde ela já está: sem traço, e soltar não manda op.
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 50, clientY: 190 });
    expect(container.querySelector("[data-marca-de-categoria]")).toBeNull();
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 50, clientY: 190 });
    expect(api.categoryMove).not.toHaveBeenCalled();
  });

  it("depois do arrasto o clique não recolhe a categoria; clique simples recolhe", async () => {
    montar();
    arrastar(cabecalho("Geral"), 310);
    fireEvent.click(cabecalho("Geral"));
    expect(cabecalho("Geral").getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(document.querySelector("[aria-busy]")).toBeNull());

    fireEvent.click(cabecalho("Geral"));
    expect(cabecalho("Geral").getAttribute("aria-expanded")).toBe("false");
  });

  it("Esc cancela sem op, e o '+' do cabeçalho não inicia arrasto", () => {
    const { container } = montar();
    arrastar(cabecalho("Geral"), 310, { soltar: false });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 50, clientY: 310 });
    expect(api.categoryMove).not.toHaveBeenCalled();

    arrastar(screen.getByRole("button", { name: "Criar canal em Geral" }), 310, { soltar: false });
    expect(container.querySelector("[data-marca-de-categoria]")).toBeNull();
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 50, clientY: 310 });
    expect(api.categoryMove).not.toHaveBeenCalled();
  });

  it("sem gerenciar canais, ou com o host offline, o cabeçalho não arrasta", () => {
    for (const opcoes of [{ gestor: false }, { hostStatus: "offline" }]) {
      const { container, unmount } = montar(opcoes);
      arrastar(cabecalho("Geral"), 310);
      expect(container.querySelector("[data-marca-de-categoria]")).toBeNull();
      unmount();
    }
    expect(api.categoryMove).not.toHaveBeenCalled();
  });

  it("host num binário anterior: a recusa vira toast com o motivo, e nada fica preso", async () => {
    let recusar!: (e: unknown) => void;
    api.categoryMove.mockImplementation(() => new Promise((_ok, falha) => (recusar = falha)));
    const { container } = montar();
    arrastar(cabecalho("Geral"), 310);
    await waitFor(() => expect(container.querySelector("section[aria-busy]")).not.toBeNull());
    expect(screen.getByText("Movendo Geral")).toBeTruthy();

    // Enquanto a op não volta, outra não começa.
    arrastar(cabecalho("Jogos"), 120);
    expect(api.categoryMove).toHaveBeenCalledTimes(1);

    await act(async () => recusar(new IpcCommandError({ code: "E_UNKNOWN_KIND", message: "" } as never)));
    await waitFor(() => expect(container.querySelector("[aria-busy]")).toBeNull());
    const toast = useToastStore.getState().toasts.at(-1);
    expect(toast?.message).toContain("versão anterior do Uniduni");
    expect(toast?.variant).toBe("error");
  });
});

describe("§10 3.4 — mover categoria pelo menu", () => {
  function itensDoMenu(nome: string): string[] {
    fireEvent.click(screen.getByRole("button", { name: `Opções da categoria ${nome}` }));
    const itens = screen.getAllByRole("menuitem").map((i) => i.textContent ?? "");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    return itens;
  }

  it("cada item só aparece quando há para onde", () => {
    montar();
    expect(itensDoMenu("Geral").filter((t) => t.startsWith("Mover"))).toEqual(["Mover para baixo"]);
    expect(itensDoMenu("Jogos").filter((t) => t.startsWith("Mover"))).toEqual(["Mover para cima", "Mover para baixo"]);
    expect(itensDoMenu("Arte").filter((t) => t.startsWith("Mover"))).toEqual(["Mover para cima"]);
  });

  it("subir e descer mandam o vizinho de cima certo", async () => {
    montar();
    fireEvent.click(screen.getByRole("button", { name: "Opções da categoria Jogos" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Mover para cima/ }));
    await waitFor(() => expect(api.categoryMove).toHaveBeenCalledWith({ communityId: C, categoryId: "cat2" }));

    fireEvent.click(screen.getByRole("button", { name: "Opções da categoria Jogos" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Mover para baixo/ }));
    await waitFor(() =>
      expect(api.categoryMove).toHaveBeenLastCalledWith({ communityId: C, categoryId: "cat2", afterCategoryId: "cat3" }),
    );
  });
});
