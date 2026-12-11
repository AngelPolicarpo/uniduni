/**
 * §9 2.1 (emenda de 2026-12-10) — o histórico do canal além da página nova, o estado da
 * primeira leitura e o "lido" que chega ao núcleo (§6.15).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MessageDto } from "../../ipc/dto";

const api = vi.hoisted(() => ({
  messages: vi.fn(),
  message: vi.fn(),
  threadUnread: vi.fn(async () => ({ items: [] })),
  channelMarkRead: vi.fn(async () => ({ unreadCount: 0, pendingMentions: 0 })),
}));
const ouvintes = vi.hoisted(() => new Map<string, (d: unknown) => void>());
vi.mock("../../ipc/api", () => ({
  api,
  cliente: {
    subscribe: vi.fn((topico: string, f: (d: unknown) => void) => ouvintes.set(topico, f)),
    onResync: vi.fn(),
    handleCoreEpoch: vi.fn(),
  },
}));

import { useCommunityStore } from "../../store/communityStore";
import { useMessageStore } from "../../store/messageStore";
import {
  assinarSincronizacao,
  carregarMensagensAnteriores,
  marcarCanalLido,
  marcarComunidadeLida,
  sincronizarMensagens,
} from "../sincronizacao";
import { ESPELHO_VAZIO } from "../../store/communityStore";

const C = "c1";
const CH = "ch1";
const AUTOR = "bb".repeat(32);

function dto(seq: number, content = `m${seq}`): MessageDto {
  return {
    id: `m${seq}`,
    seq,
    channelId: CH,
    author: { key: AUTOR, displayName: "Bia", handle: "@bbbb-bbbb", avatarColor: "accent", collision: false },
    content,
    authorTs: 1_000 + seq,
    hostTs: 1_000 + seq,
    clockSkewed: false,
    pinned: false,
    mentions: { identityKeys: [], roleIds: [], everyone: false },
    mentionsMe: false,
    hasAttachment: false,
    deleted: false,
    hiddenByBan: false,
  } as MessageDto;
}
const faixa = (de: number, ate: number) => Array.from({ length: ate - de + 1 }, (_, i) => dto(de + i));
const seqs = () => (useMessageStore.getState().remoteMessages[CH] ?? []).map((m) => m.seq);

const inicial = useMessageStore.getState();
beforeEach(() => {
  useMessageStore.setState(inicial, true);
  vi.clearAllMocks();
});

describe("a página nova e o trecho que se carregou rolando", () => {
  it("a primeira leitura guarda onde o histórico continua", async () => {
    api.messages.mockResolvedValueOnce({ messages: faixa(51, 100), nextCursor: "c-51", hasMore: true });
    await sincronizarMensagens(C, CH);
    expect(seqs()).toHaveLength(50);
    expect(useMessageStore.getState().paginaPorCanal[CH]).toMatchObject({ estado: "ok", cursorAnterior: "c-51", temMais: true });
  });

  it("a página anterior entra por cima, com o cursor dela", async () => {
    api.messages.mockResolvedValueOnce({ messages: faixa(51, 100), nextCursor: "c-51", hasMore: true });
    await sincronizarMensagens(C, CH);
    api.messages.mockResolvedValueOnce({ messages: faixa(1, 50), hasMore: false });
    await carregarMensagensAnteriores(C, CH);
    expect(api.messages).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "c-51", direction: "before" }));
    expect(seqs()[0]).toBe(1);
    expect(seqs()).toHaveLength(100);
    expect(useMessageStore.getState().paginaPorCanal[CH]).toMatchObject({ temMais: false });
  });

  it("a releitura a cada evento não joga fora o que se carregou, nem o cursor dele", async () => {
    api.messages.mockResolvedValueOnce({ messages: faixa(51, 100), nextCursor: "c-51", hasMore: true });
    await sincronizarMensagens(C, CH);
    api.messages.mockResolvedValueOnce({ messages: faixa(1, 50), nextCursor: "c-1", hasMore: true });
    await carregarMensagensAnteriores(C, CH);
    // Chegou a 101: a página nova agora é 52–101.
    api.messages.mockResolvedValueOnce({ messages: faixa(52, 101), nextCursor: "c-52", hasMore: true });
    await sincronizarMensagens(C, CH);
    expect(seqs()[0]).toBe(1);
    expect(seqs().at(-1)).toBe(101);
    expect(new Set(seqs()).size).toBe(101);
    expect(useMessageStore.getState().paginaPorCanal[CH]).toMatchObject({ cursorAnterior: "c-1" });
  });

  it("o ban relê só a página nova: o trecho velho mostraria o que §18.2 ocultou", async () => {
    api.messages.mockResolvedValueOnce({ messages: faixa(51, 100), nextCursor: "c-51", hasMore: true });
    await sincronizarMensagens(C, CH);
    api.messages.mockResolvedValueOnce({ messages: faixa(1, 50), hasMore: false });
    await carregarMensagensAnteriores(C, CH);
    api.messages.mockResolvedValueOnce({ messages: faixa(51, 100), nextCursor: "c-51", hasMore: true });
    await sincronizarMensagens(C, CH, { soAPaginaNova: true });
    expect(seqs()[0]).toBe(51);
    expect(useMessageStore.getState().paginaPorCanal[CH]).toMatchObject({ cursorAnterior: "c-51", temMais: true });
  });

  it("a página anterior que falha fica marcada, e não apaga nada", async () => {
    api.messages.mockResolvedValueOnce({ messages: faixa(51, 100), nextCursor: "c-51", hasMore: true });
    await sincronizarMensagens(C, CH);
    api.messages.mockRejectedValueOnce(new Error("x"));
    await carregarMensagensAnteriores(C, CH);
    expect(useMessageStore.getState().paginaPorCanal[CH]).toMatchObject({ anteriores: "falhou" });
    expect(seqs()).toHaveLength(50);
  });
});

describe("a primeira leitura que falha", () => {
  it("vira estado de erro — e não canal vazio", async () => {
    vi.useFakeTimers();
    try {
      api.messages.mockRejectedValue(new Error("x"));
      const p = sincronizarMensagens(C, CH);
      await vi.advanceTimersByTimeAsync(700);
      await p;
      expect(useMessageStore.getState().paginaPorCanal[CH]).toEqual({ estado: "erro" });
      expect(useMessageStore.getState().remoteMessages[CH]).toBeUndefined();
    } finally {
      vi.useRealTimers();
      api.messages.mockReset();
    }
  });

  it("com página na tela, a releitura que falha não a troca por erro", async () => {
    api.messages.mockResolvedValueOnce({ messages: faixa(1, 3), hasMore: false });
    await sincronizarMensagens(C, CH);
    vi.useFakeTimers();
    try {
      api.messages.mockRejectedValue(new Error("x"));
      const p = sincronizarMensagens(C, CH);
      await vi.advanceTimersByTimeAsync(700);
      await p;
      expect(useMessageStore.getState().paginaPorCanal[CH]).toMatchObject({ estado: "ok" });
      expect(seqs()).toEqual([1, 2, 3]);
    } finally {
      vi.useRealTimers();
      api.messages.mockReset();
    }
  });
});

describe("§6.15 — o lido chega ao núcleo", () => {
  it("marcar como lido zera na tela e chama channel.markRead", () => {
    const markChannelRead = vi.fn();
    useCommunityStore.setState({ markChannelRead });
    marcarCanalLido(C, CH);
    expect(markChannelRead).toHaveBeenCalledWith(CH);
    expect(api.channelMarkRead).toHaveBeenCalledWith({ communityId: C, channelId: CH });
  });
});

describe("§11.7 — o descarte a pedido não é falha", () => {
  it("message.dropped com cancelled tira a bolha; outro motivo a deixa com o motivo", () => {
    assinarSincronizacao();
    const tirarBolha = vi.fn();
    const marcarFalha = vi.fn();
    useMessageStore.setState({ tirarBolha, marcarFalha });
    ouvintes.get("message.dropped")!({ opId: "op-1", clientRef: "b-1", reason: "cancelled" });
    expect(tirarBolha).toHaveBeenCalledWith("b-1");
    expect(marcarFalha).not.toHaveBeenCalled();
    ouvintes.get("message.dropped")!({ opId: "op-2", clientRef: "b-2", reason: "expired" });
    expect(marcarFalha).toHaveBeenCalledWith("b-2", "descartada (expired)");
  });
});

describe("§8 1.1 — marcar a comunidade como lida (emenda de 2026-12-11)", () => {
  it("chama channel.markRead em cada canal com não-lida ou menção, silenciado incluído", () => {
    const canal = (id: string, extra: Record<string, unknown>) => ({
      id, communityId: C, categoryId: "cat1", type: "text", name: id, unreadCount: 0, pendingMentions: 0, muted: false, ...extra,
    });
    useCommunityStore.setState({
      remote: {
        ...ESPELHO_VAZIO,
        communities: { [C]: { id: C, name: "X", categoryIds: ["cat1"] } as never },
        categories: { cat1: { id: "cat1", communityId: C, name: "G", channelIds: ["a", "b", "c", "d"] } as never },
        channels: {
          a: canal("a", { unreadCount: 2 }) as never,
          b: canal("b", { pendingMentions: 1, muted: true }) as never,
          c: canal("c", {}) as never,
          d: canal("d", { unreadCount: 5, muted: true }) as never,
        },
      },
    });
    marcarComunidadeLida(C);
    const lidos = api.channelMarkRead.mock.calls.map((c) => (c as unknown as [{ channelId: string }])[0].channelId);
    expect(lidos.sort()).toEqual(["a", "b", "d"]);
  });
});
