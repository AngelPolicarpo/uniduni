/**
 * §9 2.1 (emenda de 2026-12-10) — o histórico do canal além da página nova, o estado da
 * primeira leitura e o "lido" que chega ao núcleo (§6.15).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "../../domain/types";
import type { MessageDto } from "../../ipc/dto";

const api = vi.hoisted(() => ({
  messages: vi.fn(),
  message: vi.fn(),
  thread: vi.fn(async () => null),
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
import { compose, trechoDaTela, useMessageStore } from "../../store/messageStore";
import { useUiStore } from "../../store/uiStore";
import {
  assinarSincronizacao,
  carregarMensagensAnteriores,
  marcarCanalLido,
  marcarComunidadeLida,
  sincronizarMensagens,
} from "../sincronizacao";
import { ESPELHO_VAZIO } from "../../store/communityStore";
import { irAteMensagem } from "../irAteMensagem";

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
    reactions: [],
    ref: "r",
    deleted: false,
    hiddenByBan: false,
  } as MessageDto;
}
const faixa = (de: number, ate: number) => Array.from({ length: ate - de + 1 }, (_, i) => dto(de + i));
const seqs = () => (useMessageStore.getState().remoteMessages[CH] ?? []).map((m) => m.seq);

const inicial = useMessageStore.getState();
const comunidades = useCommunityStore.getState();
const destacar = vi.fn();
beforeEach(() => {
  useMessageStore.setState(inicial, true);
  useCommunityStore.setState(comunidades, true);
  useUiStore.setState({ highlightMessage: destacar });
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

  it("fora da tela, o que mudou lá atrás deixa só a página nova: o resto se relê ao rolar", async () => {
    api.messages.mockResolvedValueOnce({ messages: faixa(51, 100), nextCursor: "c-51", hasMore: true });
    await sincronizarMensagens(C, CH);
    api.messages.mockResolvedValueOnce({ messages: faixa(1, 50), hasMore: false });
    await carregarMensagensAnteriores(C, CH);
    api.messages.mockResolvedValueOnce({ messages: faixa(51, 100), nextCursor: "c-51", hasMore: true });
    await sincronizarMensagens(C, CH, 0);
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

describe("mais mensagens novas de uma vez do que cabe numa página", () => {
  const pagina = () => useMessageStore.getState().paginaPorCanal[CH];
  const sequencia = (de: number, ate: number) => faixa(de, ate).map((m) => m.seq);
  const naTela = () => {
    const { remoteMessages, paginaPorCanal } = useMessageStore.getState();
    return trechoDaTela(remoteMessages[CH] ?? [], paginaPorCanal[CH]).map((m) => m.seq);
  };
  const abrirCanal = () =>
    useCommunityStore.setState({ activeCommunityId: C, activeChannelByCommunity: { [C]: CH } });
  async function ler(de: number, ate: number) {
    api.messages.mockResolvedValueOnce({
      messages: faixa(de, ate),
      ...(de > 1 ? { nextCursor: `c-${de}`, hasMore: true } : { hasMore: false }),
    });
    await sincronizarMensagens(C, CH);
  }
  async function rolarParaCima(de: number, ate: number) {
    api.messages.mockResolvedValueOnce({
      messages: faixa(de, ate),
      ...(de > 1 ? { nextCursor: `c-${de}`, hasMore: true } : { hasMore: false }),
    });
    await carregarMensagensAnteriores(C, CH);
  }

  it("a tela fica só com a página nova, e o que faltou volta ao rolar", async () => {
    await ler(1, 40);
    await ler(81, 130);
    expect(naTela()).toEqual(sequencia(81, 130));

    await rolarParaCima(31, 80);
    expect(api.messages).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "c-81" }));
    expect(naTela()).toEqual(sequencia(31, 130));
    await rolarParaCima(1, 30);
    expect(naTela()).toEqual(sequencia(1, 130));
    expect(pagina()).toMatchObject({ temMais: false });
  });

  it("no canal aberto, o trecho que se lê fica inteiro até a pessoa ir ao fim", async () => {
    abrirCanal();
    await ler(1, 40);
    await ler(81, 130);
    expect(naTela()).toEqual(sequencia(1, 40));
    await ler(82, 131);
    expect(naTela()).toEqual(sequencia(1, 40));

    useMessageStore.getState().irParaAPaginaNova(CH);
    expect(naTela()).toEqual(sequencia(81, 131));
    expect(pagina()).toMatchObject({ cursorAnterior: "c-81", temMais: true });
  });

  it("outra leva grande durante a espera não emenda nada do que está no meio", async () => {
    abrirCanal();
    await ler(1, 40);
    await ler(81, 130);
    await ler(181, 230);
    expect(naTela()).toEqual(sequencia(1, 40));
    useMessageStore.getState().irParaAPaginaNova(CH);
    expect(naTela()).toEqual(sequencia(181, 230));
    await rolarParaCima(131, 180);
    expect(naTela()).toEqual(sequencia(131, 230));
  });

  it("a thread aberta é relida: as respostas do meio também faltam nela", async () => {
    abrirCanal();
    await ler(1, 40);
    const raiz = useMessageStore.getState().remoteMessages[CH]![0]!;
    useMessageStore.getState().aplicarThreadRemota("t1", { root: raiz, respostas: [], total: 0 });
    await ler(41, 90);
    expect(api.thread).toHaveBeenCalledExactlyOnceWith({ communityId: C, threadId: "t1" });
    await ler(42, 91);
    expect(api.thread).toHaveBeenCalledOnce();
  });

  it("editada no trecho que se lê, a mensagem é relida", async () => {
    abrirCanal();
    await ler(1, 40);
    api.messages.mockResolvedValueOnce({ messages: faixa(81, 130), nextCursor: "c-81", hasMore: true });
    api.message.mockResolvedValueOnce(dto(20, "editada"));
    assinarSincronizacao();
    ouvintes.get("message.updated")!({ communityId: C, channelId: CH, messageId: "m20" });
    await vi.waitFor(() =>
      expect(useMessageStore.getState().remoteMessages[CH]?.[19]?.content).toBe("editada"),
    );
  });

  it("carregar para trás durante a espera não perde a página nova", async () => {
    abrirCanal();
    await ler(51, 100);
    await ler(151, 200);
    await rolarParaCima(1, 50);
    expect(naTela()).toEqual(sequencia(1, 100));
    useMessageStore.getState().irParaAPaginaNova(CH);
    expect(naTela()).toEqual(sequencia(151, 200));
  });

  it("a página anterior pedida antes da troca não vale para o trecho novo", async () => {
    await ler(51, 100);
    let responder: (p: unknown) => void = () => {};
    api.messages.mockReturnValueOnce(new Promise((r) => (responder = r)));
    const anteriores = carregarMensagensAnteriores(C, CH);
    await ler(151, 200);
    responder({ messages: faixa(1, 50), hasMore: false });
    await anteriores;
    expect(naTela()).toEqual(sequencia(151, 200));
    expect(pagina()).toMatchObject({ cursorAnterior: "c-151", temMais: true });
  });

  it("o que mudou lá atrás não espera: tudo o que a tela mostra é relido de uma vez, e o vão se fecha", async () => {
    abrirCanal();
    await ler(1, 40);
    await ler(81, 130);
    api.messages.mockResolvedValueOnce({ messages: faixa(81, 130), nextCursor: "c-81", hasMore: true });
    api.messages.mockResolvedValueOnce({ messages: faixa(31, 80), nextCursor: "c-31", hasMore: true });
    api.messages.mockResolvedValueOnce({ messages: faixa(1, 30), hasMore: false });
    await sincronizarMensagens(C, CH, 0);
    expect(naTela()).toEqual(sequencia(1, 130));
    expect(pagina()).toMatchObject({ temMais: false });
  });

  it("a que entrou no meio aparece no lugar dela, e o que vem antes não é pedido de novo", async () => {
    abrirCanal();
    await ler(51, 100);
    await rolarParaCima(1, 50);
    const pedidos = api.messages.mock.calls.length;
    api.messages.mockResolvedValueOnce({ messages: [...faixa(52, 98), dto(98.5, "atrasada"), ...faixa(99, 100)], nextCursor: "c-52", hasMore: true });
    await sincronizarMensagens(C, CH, 98);
    expect(api.messages.mock.calls.length).toBe(pedidos + 1);
    expect(useMessageStore.getState().remoteMessages[CH]!.map((m) => m.content).slice(96, 100)).toEqual(["m97", "m98", "atrasada", "m99"]);
    expect(naTela()[0]).toBe(1);
  });

  it("ir a uma mensagem do meio procura a partir da página nova, não para trás do trecho", async () => {
    abrirCanal();
    await ler(1, 40);
    await ler(81, 130);
    api.messages.mockResolvedValueOnce({ messages: faixa(31, 80), nextCursor: "c-31", hasMore: true });
    await irAteMensagem({ communityId: C, channelId: CH, messageId: "m60" });
    expect(destacar).toHaveBeenCalledExactlyOnceWith("m60");
    expect(naTela()).toEqual(sequencia(31, 130));
  });

  it("ir a uma que a store guarda, mas fora da tela, traz o que falta até ela", async () => {
    await ler(1, 40);
    await ler(81, 130);
    api.messages.mockResolvedValueOnce({ messages: faixa(31, 80), nextCursor: "c-31", hasMore: true });
    await irAteMensagem({ communityId: C, channelId: CH, messageId: "m35" });
    expect(destacar).toHaveBeenCalledExactlyOnceWith("m35");
    expect(naTela()).toEqual(sequencia(31, 130));
  });

  it("o que a tela deixou para trás continua na store: a thread aberta e a bolha aceita dependem disso", async () => {
    abrirCanal();
    await ler(1, 40);
    const bolha = (id: string) => ({ id, channelId: CH, content: id, timestamp: "" }) as Message;
    useMessageStore.setState({
      sentByChannel: { [CH]: [bolha("aceita"), bolha("enviando")] },
      aceitasRefs: { aceita: "m40" },
    });
    await ler(81, 130);
    useMessageStore.getState().irParaAPaginaNova(CH);
    const s = useMessageStore.getState();
    const linhas = trechoDaTela(
      compose([CH], s.sentByChannel, {}, {}, s.remoteMessages, s.aceitasRefs),
      s.paginaPorCanal[CH],
    );
    expect(linhas.map((m) => m.id).slice(-2)).toEqual(["m130", "enviando"]);
    expect(seqs()).toEqual([...sequencia(1, 40), ...sequencia(81, 130)]);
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

it("ir até uma mensagem com a primeira página ainda a caminho espera por ela", async () => {
  const destacar = vi.fn();
  useUiStore.setState({ highlightMessage: destacar });
  let responder = (_p: unknown) => {};
  api.messages.mockImplementationOnce(() => new Promise((ok) => (responder = ok)));
  api.messages.mockResolvedValue({ messages: faixa(1, 50), hasMore: false });
  const primeira = sincronizarMensagens(C, CH);
  const ida = irAteMensagem({ communityId: C, channelId: CH, messageId: "m40" });
  await new Promise((r) => setTimeout(r, 0));
  expect(destacar).not.toHaveBeenCalled();
  responder({ messages: faixa(51, 100), nextCursor: "c-51", hasMore: true });
  await primeira;
  await ida;
  expect(destacar).toHaveBeenCalledExactlyOnceWith("m40");
  expect(seqs()).toContain(40);
});
