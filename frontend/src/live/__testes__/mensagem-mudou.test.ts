// @vitest-environment jsdom
/**
 * O que os outros fazem com uma mensagem que já está na tela (§9 2.1, 2.2 e §15.5): reagir, editar, apagar, responder. Vale
 * na página nova, no que se carregou rolando e na thread aberta, sem que a pessoa toque em nada.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageDto } from "../../ipc/dto";

const api = vi.hoisted(() => ({
  messages: vi.fn<(a: { channelId: string; cursor?: string }) => Promise<unknown>>(),
  message: vi.fn<(a: { messageId: string }) => Promise<unknown>>(),
  thread: vi.fn<(a: { threadId: string; cursor?: string }) => Promise<unknown>>(),
  threadUnread: vi.fn(async (_a: object): Promise<{ items: unknown[] }> => ({ items: [] })),
  threadMarkRead: vi.fn(async () => ({})),
}));
const ouvintes = vi.hoisted(() => new Map<string, (d: unknown) => void>());
vi.mock("../../ipc/api", async (original) => ({
  ...(await original<typeof import("../../ipc/api")>()),
  // O que o teste não pergunta fica sem resposta.
  api: new Proxy({}, { get: (_a, nome: string) => (api as Record<string, unknown>)[nome] ?? (() => new Promise(() => undefined)) }),
  cliente: { subscribe: (topico: string, f: (d: unknown) => void) => ouvintes.set(topico, f), onResync: vi.fn(), handleCoreEpoch: vi.fn() },
}));

import type { Channel, Message } from "../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../store/communityStore";
import { useMessageStore } from "../../store/messageStore";
import { useSessao } from "../sessao";
import { carregarMensagensAnteriores, iniciarSincronizacao, sincronizarMensagens } from "../sincronizacao";

const [C, CH, EU] = ["c1", "ch1", "aa".repeat(32)];
const BIA = { key: "bb".repeat(32), displayName: "Bia", handle: "@bbbb-bbbb", avatarColor: "3", collision: false } as MessageDto["author"];
const PAGINA = 50;

/** O que o núcleo tem: as mensagens do canal, e as respostas da thread. */
let canal: MessageDto[];
let respostas: MessageDto[];
const dto = (seq: number, extra: Partial<MessageDto> = {}): MessageDto =>
  ({
    id: `m${seq}`, seq, channelId: CH, author: BIA, content: `texto ${seq}`, authorTs: seq, hostTs: seq, clockSkewed: false, pinned: false,
    mentions: { identityKeys: [], roleIds: [], everyone: false }, mentionsMe: false, reactions: [], ref: "r", deleted: false, hiddenByBan: false, ...extra,
  }) as MessageDto;
/** Uma página para trás a partir do cursor, como o núcleo responde. */
function pagina(lista: MessageDto[], cursor: string | undefined) {
  const ate = cursor === undefined ? lista.length : Number(cursor);
  const de = Math.max(0, ate - PAGINA);
  return { messages: lista.slice(de, ate), hasMore: de > 0, ...(de > 0 ? { nextCursor: String(de) } : {}) };
}

let ligado: ReturnType<typeof useMessageStore.getState>;
const comunidades = useCommunityStore.getState();
beforeAll(async () => {
  useSessao.setState({ estado: "pronto", iniciar: async () => {} } as never);
  void iniciarSincronizacao();
  await vi.waitFor(() => expect(ouvintes.has("message.updated")).toBe(true));
  ligado = useMessageStore.getState();
});
beforeEach(() => {
  vi.clearAllMocks();
  useMessageStore.setState(ligado, true);
  useCommunityStore.setState(comunidades, true);
  const ch = { id: CH, communityId: C, categoryId: "k", type: "text", name: "geral", unreadCount: 0, pendingMentions: 0, muted: false } as Channel;
  useCommunityStore.setState({
    remote: { ...ESPELHO_VAZIO, channels: { [CH]: ch }, euId: EU },
    activeCommunityId: C,
    activeChannelByCommunity: { [C]: CH },
  });
  canal = Array.from({ length: 120 }, (_, i) => dto(i + 1));
  respostas = [];
  api.messages.mockImplementation(async ({ cursor }) => pagina(canal, cursor));
  api.message.mockImplementation(async ({ messageId }) => canal.find((m) => m.id === messageId) ?? null);
  // Da mais antiga para a mais nova, cinquenta por vez.
  api.thread.mockImplementation(async ({ cursor }) => {
    const de = Number(cursor ?? 0);
    return {
      root: canal.find((m) => m.id === "m110"),
      replies: respostas.slice(de, de + PAGINA),
      replyCount: respostas.length,
      ...(de + PAGINA < respostas.length ? { nextCursor: String(de + PAGINA) } : {}),
    };
  });
});

const muda = (messageId: string, extra: Partial<MessageDto>) => {
  const troca = (m: MessageDto): MessageDto => (m.id === messageId ? { ...m, ...extra } : m);
  canal = canal.map(troca);
  respostas = respostas.map(troca);
  ouvintes.get("message.updated")!({ communityId: C, channelId: CH, messageId, fields: ["x"] });
};
const naTela = (id: string): Message | undefined => useMessageStore.getState().remoteMessages[CH]?.find((m) => m.id === id);
const leitura = () => useMessageStore.getState().threadLeituras["t1"];
const coracao = [{ emoji: "❤️", count: 1, mine: false }] as unknown as MessageDto["reactions"];

describe("no canal", () => {
  it("a reação de outra pessoa aparece sozinha, e a edição e o apagar também", async () => {
    await sincronizarMensagens(C, CH);
    muda("m115", { reactions: coracao });
    await vi.waitFor(() => expect(naTela("m115")?.reactions).toMatchObject([{ emoji: "❤️", count: 1 }]));
    muda("m115", { content: "corrigido", editedAt: 9, reactions: [] });
    await vi.waitFor(() => expect(naTela("m115")).toMatchObject({ content: "corrigido", edited: true, reactions: [] }));
    muda("m115", { deleted: true, content: null });
    await vi.waitFor(() => expect(naTela("m115")?.deleted).toBe(true));
    // A mais nova já vem na página: não se pede uma por uma.
    expect(api.message).not.toHaveBeenCalled();
  });

  it("no que se carregou rolando, só ela é relida: o resto fica como está", async () => {
    await sincronizarMensagens(C, CH);
    await carregarMensagensAnteriores(C, CH);
    const vizinha = naTela("m31");
    api.messages.mockClear();
    muda("m30", { reactions: coracao });
    await vi.waitFor(() => expect(naTela("m30")?.reactions).toHaveLength(1));
    expect(naTela("m31")).toBe(vizinha);
    expect(api.messages.mock.calls.every(([a]) => a.cursor === undefined)).toBe(true);
  });

  it("a que não está na tela não é pedida: ela vem certa quando se rolar até lá", async () => {
    await sincronizarMensagens(C, CH);
    muda("m3", { content: "outra" });
    await vi.waitFor(() => expect(api.messages.mock.calls.length).toBeGreaterThan(1));
    await new Promise((r) => setTimeout(r, 0));
    expect([naTela("m3"), api.message.mock.calls.length]).toEqual([undefined, 0]);
  });
});

describe("na thread aberta", () => {
  const resposta = (n: number): MessageDto => dto(1_000 + n, { id: `r${n}`, threadId: "t1", content: `resposta ${n}` });
  const abre = async (quantas: number) => {
    respostas = Array.from({ length: quantas }, (_, i) => resposta(i + 1));
    await sincronizarMensagens(C, CH);
    useMessageStore.getState().hidratarThread(C, "t1");
    await vi.waitFor(() => expect(leitura()).toBeDefined());
  };

  it("com mais respostas do que cabe numa página, vêm todas, na ordem", async () => {
    await abre(130);
    expect(leitura()?.respostas.map((m) => m.id)).toEqual(respostas.map((m) => m.id));
    expect([leitura()?.total, leitura()?.root?.id, api.thread.mock.calls.length]).toEqual([130, "m110", 3]);
  });

  it("a resposta antiga que alguém edita ou a que recebe uma reação muda no painel", async () => {
    await abre(130);
    muda("r2", { content: "corrigida", editedAt: 9 });
    await vi.waitFor(() => expect(leitura()?.respostas[1]).toMatchObject({ content: "corrigida", edited: true }));
    muda("r90", { reactions: coracao });
    await vi.waitFor(() => expect(leitura()?.respostas[89]?.reactions).toHaveLength(1));
  });

  it("a mensagem que a abriu, também", async () => {
    await abre(3);
    muda("m110", { reactions: coracao });
    await vi.waitFor(() => expect(leitura()?.root?.reactions).toHaveLength(1));
  });

  it("uma leitura que falha no meio não troca o que já se via por um pedaço", async () => {
    await abre(130);
    const responde = api.thread.getMockImplementation()!;
    api.thread.mockImplementation(async (a) => {
      if (a.cursor !== undefined) throw new Error("caiu");
      return responde(a);
    });
    muda("r2", { content: "corrigida" });
    await vi.waitFor(() => expect(api.thread.mock.calls.length).toBeGreaterThan(4));
    await new Promise((r) => setTimeout(r, 0));
    expect(leitura()?.respostas).toHaveLength(130);
  });
});

describe("as não lidas", () => {
  const doCanal = () => useCommunityStore.getState().remote.channels[CH];

  it("a contagem do núcleo vai direto para o canal, com a marca de onde parei; zerada, a marca sai", () => {
    const antes = api.messages.mock.calls.length;
    ouvintes.get("unread.changed")!({ communityId: C, channelId: CH, unreadCount: 4, pendingMentions: 1, firstUnreadSeq: 90 });
    expect(doCanal()).toMatchObject({ unreadCount: 4, pendingMentions: 1, firstUnreadSeq: 90, name: "geral" });
    ouvintes.get("unread.changed")!({ communityId: C, channelId: CH, unreadCount: 0, pendingMentions: 0 });
    expect(doCanal()).toMatchObject({ unreadCount: 0, pendingMentions: 0 });
    expect(doCanal()).not.toHaveProperty("firstUnreadSeq");
    expect(api.messages.mock.calls.length).toBe(antes);
  });

  it("a de uma thread relê os contadores do canal que está na tela", async () => {
    api.threadUnread.mockResolvedValueOnce({ items: [{ threadId: "t1", rootMessageId: "m110", channelId: CH, unreadCount: 2 }] });
    ouvintes.get("unread.changed")!({ communityId: C, threadId: "t1", unreadCount: 2, pendingMentions: 0 });
    await vi.waitFor(() => expect(useMessageStore.getState().naoLidasPorThread[CH]).toEqual({ t1: 2 }));
    expect(doCanal()?.unreadCount).toBe(0);
  });
});
