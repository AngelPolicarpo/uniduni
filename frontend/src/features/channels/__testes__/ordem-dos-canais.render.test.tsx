// @vitest-environment jsdom
/**
 * `frontend.md` §14 e §10 3.4 (emendas de 2026-12-11): a posição que o cliente pede a
 * `channel.move`/`channel.create`/`category.create`. Sem dica o núcleo põe no topo
 * (`backend-v2.md` §6.4.1), então "no fim" é o cliente mandando o último como vizinho.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  channelMove: vi.fn(async () => ({ seq: 1 })),
  channelCreate: vi.fn(async () => ({ channelId: "novo", seq: 2 })),
  categoryCreate: vi.fn(async () => ({ categoryId: "cat3", seq: 3 })),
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

import type { Channel, Community } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useUiStore, type ChannelDialog } from "../../../store/uiStore";
import { ChannelDialogs } from "../ChannelDialogs";
import { dicaParaDescer, dicaParaMover, dicaParaOFim, dicaParaSubir } from "../ordemDosCanais";

const C = "c1";
const comunidade = {
  id: C,
  name: "Clã Teste",
  iconColor: "accent",
  isHostedByMe: false,
  categoryIds: ["cat1", "cat2"],
  roleIds: [],
  memberCount: 1,
  connectionHealth: { hostStatus: "online" },
} as unknown as Community;

function canal(id: string, categoryId: string): Channel {
  return { id, communityId: C, categoryId, type: "text", name: id, unreadCount: 0, pendingMentions: 0, muted: false } as unknown as Channel;
}

const inicial = { comunidade: useCommunityStore.getState(), ui: useUiStore.getState() };

function montar(dialogo: NonNullable<ChannelDialog>) {
  const canais = [canal("geral", "cat1"), canal("avisos", "cat1"), canal("lobby", "cat2")];
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade },
      order: [C],
      categories: {
        cat1: { id: "cat1", communityId: C, name: "Geral", channelIds: ["geral", "avisos"] } as never,
        cat2: { id: "cat2", communityId: C, name: "Jogos", channelIds: ["lobby"] } as never,
      },
      channels: Object.fromEntries(canais.map((x) => [x.id, x])),
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  } as never);
  useUiStore.setState({ channelDialog: dialogo });
  render(<ChannelDialogs community={comunidade} />);
}

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useUiStore.setState(inicial.ui, true);
  for (const f of Object.values(api)) f.mockClear();
});
afterEach(cleanup);

describe("a dica de posição, como função da lista na tela", () => {
  const ids = ["a", "b", "c", "d"];

  it("arrastar: o vizinho de cima no destino, descontando o próprio canal", () => {
    // De "a" para a fresta entre "c" e "d" (posição 3): fica depois de "c".
    expect(dicaParaMover({ categoryId: "k", indice: 0 }, ids, { categoryId: "k", posicao: 3 }, "a")).toEqual({ afterChannelId: "c" });
    // De "d" para o topo: sem vizinho.
    expect(dicaParaMover({ categoryId: "k", indice: 3 }, ids, { categoryId: "k", posicao: 0 }, "d")).toEqual({});
    // As duas frestas coladas no canal não mudam nada.
    expect(dicaParaMover({ categoryId: "k", indice: 1 }, ids, { categoryId: "k", posicao: 1 }, "b")).toBeNull();
    expect(dicaParaMover({ categoryId: "k", indice: 1 }, ids, { categoryId: "k", posicao: 2 }, "b")).toBeNull();
    // Outra categoria: a posição conta como está, sem descontar nada.
    expect(dicaParaMover({ categoryId: "x", indice: 0 }, ids, { categoryId: "k", posicao: 2 }, "z")).toEqual({ afterChannelId: "b" });
  });

  it("subir, descer e o fim", () => {
    expect(dicaParaSubir(ids, "a")).toBeNull();
    expect(dicaParaSubir(ids, "b")).toEqual({});
    expect(dicaParaSubir(ids, "d")).toEqual({ afterChannelId: "b" });
    expect(dicaParaDescer(ids, "d")).toBeNull();
    expect(dicaParaDescer(ids, "a")).toEqual({ afterChannelId: "b" });
    expect(dicaParaOFim(ids)).toEqual({ afterChannelId: "d" });
    expect(dicaParaOFim(ids, "d")).toEqual({ afterChannelId: "c" });
    expect(dicaParaOFim([])).toEqual({});
  });
});

describe("§14 — o novo entra no fim", () => {
  it("canal novo manda o último da categoria como vizinho", async () => {
    montar({ kind: "create-channel", categoryId: "cat1" });
    fireEvent.change(screen.getByLabelText("Nome do canal"), { target: { value: "regras" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar canal" }));
    await waitFor(() => expect(api.channelCreate).toHaveBeenCalledTimes(1));
    expect(api.channelCreate).toHaveBeenCalledWith(expect.objectContaining({ categoryId: "cat1", afterChannelId: "avisos" }));
  });

  it("categoria nova manda a última categoria como vizinha", async () => {
    montar({ kind: "create-category" });
    fireEvent.change(screen.getByLabelText("Nome da categoria"), { target: { value: "Arquivo" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar categoria" }));
    await waitFor(() => expect(api.categoryCreate).toHaveBeenCalledTimes(1));
    expect(api.categoryCreate).toHaveBeenCalledWith({ communityId: C, name: "Arquivo", afterCategoryId: "cat2" });
  });

  it("Mover para outra categoria: o canal vai para o fim da escolhida", async () => {
    montar({ kind: "move-channel", channelId: "geral" });
    expect(screen.getByRole("dialog", { name: "Mover #geral" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mover" }));
    await waitFor(() => expect(api.channelMove).toHaveBeenCalledTimes(1));
    expect(api.channelMove).toHaveBeenCalledWith({ communityId: C, channelId: "geral", categoryId: "cat2", afterChannelId: "lobby" });
    await waitFor(() => expect(useUiStore.getState().channelDialog).toBeNull());
  });
});
