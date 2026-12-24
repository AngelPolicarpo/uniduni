/**
 * As não-lidas na tela são as do núcleo (§6.15), em toda comunidade e a qualquer hora.
 *
 * Três defeitos viviam aqui, e os três calavam mensagem:
 *  - marcar um canal como lido gravava um zero local que ninguém tirava: nem a mensagem nem a
 *    menção seguinte apareciam, e o zero sobrevivia ao reinício;
 *  - a comunidade que não era a aberta não tinha a contagem relida, e o rail não acusava nada;
 *  - na primeira visita o canal desenhado não era registrado como ativo, e as mensagens dele
 *    nunca eram pedidas.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

interface CanalDoNucleo { id: string; name: string; count: number; mentions: number; muted?: boolean; type?: number }

const nucleo = vi.hoisted(() => ({ canais: {} as Record<string, CanalDoNucleo[]> }));
const ouvintes = vi.hoisted(() => new Map<string, (d: unknown) => void>());
const api = vi.hoisted(() => ({
  communities: vi.fn(),
  structure: vi.fn(),
  community: vi.fn(),
  roles: vi.fn(async () => ({ roles: [] })),
  channelMarkRead: vi.fn(async () => ({ unreadCount: 0, pendingMentions: 0 })),
  messages: vi.fn(async () => ({ messages: [], hasMore: false })),
  threadUnread: vi.fn(async () => ({ items: [] })),
}));
vi.mock("../../ipc/api", () => ({
  api,
  cliente: {
    subscribe: vi.fn((topico: string, f: (d: unknown) => void) => ouvintes.set(topico, f)),
    onResync: vi.fn(),
    handleCoreEpoch: vi.fn(),
  },
}));
vi.mock("../sons", async (original) => ({
  ...(await original<typeof import("../sons")>()),
  notificarNaoLidasDeCanal: vi.fn(),
}));

import {
  ESPELHO_VAZIO,
  selectChannel,
  selectCommunityUnread,
  useCommunityStore,
} from "../../store/communityStore";
import { assinarSincronizacao, marcarCanalLido, sincronizarComunidade, sincronizarComunidades } from "../sincronizacao";

const A = "a".repeat(32);
const B = "b".repeat(32);
const estado = () => useCommunityStore.getState();
const canal = (id: string) => selectChannel(estado(), id)!;
/** Deixa as consultas em cadeia (lista → estrutura) terminarem. */
const assentar = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

const inicial = useCommunityStore.getState();
beforeEach(() => {
  vi.clearAllMocks();
  useCommunityStore.setState({ ...inicial, remote: ESPELHO_VAZIO }, true);
  nucleo.canais = {
    [A]: [{ id: "a1", name: "geral", count: 0, mentions: 0 }],
    [B]: [{ id: "b1", name: "avisos", count: 0, mentions: 0 }, { id: "b2", name: "ruído", count: 0, mentions: 0, muted: true }],
  };
  api.communities.mockImplementation(async () =>
    Object.entries(nucleo.canais).map(([id, canais]) => ({
      id, name: id.slice(0, 1).toUpperCase(), iconColor: 0, memberCount: 2, isHostedByMe: false, hostStatus: "online",
      replication: { state: "synced", lag: 0 }, notificationLevel: "all", partialInterpretation: false,
      unread: {
        count: canais.reduce((n, c) => n + c.count, 0),
        mentions: canais.reduce((n, c) => n + c.mentions, 0),
      },
    })),
  );
  api.structure.mockImplementation(async (id: string) => ({
    categories: [{
      id: `cat-${id}`, name: "Geral", collapsed: false,
      channels: nucleo.canais[id]!.map((c) => ({
        id: c.id, name: c.name, type: c.type ?? 0, rank: "m", readOnly: false, readOnlyForRoleIds: [], muted: c.muted === true,
        unread: { count: c.count, mentions: c.mentions }, ...(c.count > 0 ? { firstUnreadSeq: 7 } : {}),
        speechMode: 0, queueTurnSeconds: 300,
      })),
    }],
  }));
  api.community.mockImplementation(async (id: string) => ({ id, hostRef: { key: "h" }, memberCount: 2, createdAt: 0 }));
});

describe("marcar como lido vale até o núcleo dizer outra coisa", () => {
  beforeEach(async () => {
    nucleo.canais[A] = [{ id: "a1", name: "geral", count: 3, mentions: 1 }];
    useCommunityStore.setState({ activeCommunityId: A, activeChannelByCommunity: { [A]: "a1" } });
    await sincronizarComunidades();
    await sincronizarComunidade(A);
  });

  it("zera na hora, sem esperar a resposta", () => {
    marcarCanalLido(A, "a1");
    expect(canal("a1")).toMatchObject({ unreadCount: 0, pendingMentions: 0 });
    expect(canal("a1").firstUnreadSeq).toBeUndefined();
  });

  it("a mensagem e a menção que chegam depois voltam a aparecer", async () => {
    marcarCanalLido(A, "a1");
    nucleo.canais[A] = [{ id: "a1", name: "geral", count: 2, mentions: 1 }];
    await sincronizarComunidade(A);
    expect(canal("a1")).toMatchObject({ unreadCount: 2, pendingMentions: 1, firstUnreadSeq: 7 });
  });

  it("o zero que instalações antigas guardaram no LS não esconde mais nada", () => {
    useCommunityStore.setState({ channelOverrides: { a1: { unreadCount: 0, pendingMentions: 0 } as never } });
    expect(canal("a1")).toMatchObject({ unreadCount: 3, pendingMentions: 1 });
  });

  it("o canal silenciado acompanha o nome, o tópico e a contagem do núcleo", async () => {
    estado().toggleChannelMuted("a1");
    expect(canal("a1")).toMatchObject({ name: "geral", muted: true });
    nucleo.canais[A] = [{ id: "a1", name: "cafezinho", count: 5, mentions: 0 }];
    await sincronizarComunidade(A);
    expect(canal("a1")).toMatchObject({ name: "cafezinho", muted: true, unreadCount: 5 });
  });

  it("a referência do canal silenciado é estável entre leituras", () => {
    estado().toggleChannelMuted("a1");
    expect(canal("a1")).toBe(canal("a1"));
  });
});

describe("§8 1.1 — o rail acusa a comunidade que não é a aberta", () => {
  beforeEach(() => useCommunityStore.setState({ activeCommunityId: A, activeChannelByCommunity: { [A]: "a1" } }));

  it("na abertura do app, sem nunca ter visitado a comunidade nesta sessão", async () => {
    nucleo.canais[B]![0]!.count = 13;
    nucleo.canais[B]![0]!.mentions = 1;
    await sincronizarComunidades();
    await assentar();
    expect(selectCommunityUnread(estado(), B)).toEqual({ unread: true, mentions: 1 });
  });

  it("o canal silenciado não acende o traço, mas a menção nele conta", async () => {
    nucleo.canais[B]![1]!.count = 4;
    await sincronizarComunidades();
    await assentar();
    expect(selectCommunityUnread(estado(), B)).toEqual({ unread: false, mentions: 0 });
    nucleo.canais[B]![1]!.mentions = 1;
    await sincronizarComunidades();
    await assentar();
    expect(selectCommunityUnread(estado(), B)).toEqual({ unread: true, mentions: 1 });
  });

  it("depois de visitada e deixada, a mensagem que chega nela aparece", async () => {
    await sincronizarComunidades();
    await sincronizarComunidade(B);
    assinarSincronizacao();
    nucleo.canais[B]![0]!.count = 1;
    ouvintes.get("unread.changed")!({ communityId: B, channelId: "b1", unreadCount: 1, pendingMentions: 0 });
    await assentar();
    expect(selectCommunityUnread(estado(), B)).toEqual({ unread: true, mentions: 0 });
  });

  it("com o espelho em dia, a lista não pede estrutura nenhuma", async () => {
    await sincronizarComunidades();
    await assentar();
    api.structure.mockClear();
    await sincronizarComunidades();
    await assentar();
    expect(api.structure).not.toHaveBeenCalled();
  });
});

describe("§4 — a primeira visita abre o primeiro canal de texto", () => {
  it("o canal desenhado é registrado como o ativo, e é dele que se leem as mensagens", async () => {
    nucleo.canais[A] = [{ id: "v0", name: "sala", count: 0, mentions: 0, type: 1 }, { id: "a1", name: "geral", count: 0, mentions: 0 }];
    await sincronizarComunidades();
    expect(estado().activeCommunityId).toBe(A);
    await sincronizarComunidade(A);
    expect(estado().activeChannelByCommunity[A]).toBe("a1");
  });

  it("a comunidade que só foi lida para o rail não ganha canal aberto nem recente", async () => {
    nucleo.canais[B]![0]!.count = 1;
    await sincronizarComunidades();
    await assentar();
    expect(estado().remote.channels["b1"]).toBeDefined();
    expect(estado().activeChannelByCommunity[B]).toBeUndefined();
    expect(estado().recentChannelIds[B]).toBeUndefined();
  });

  it("o canal que a pessoa deixou aberto não é trocado", async () => {
    nucleo.canais[A] = [{ id: "a0", name: "primeiro", count: 0, mentions: 0 }, { id: "a1", name: "geral", count: 0, mentions: 0 }];
    useCommunityStore.setState({ activeCommunityId: A, activeChannelByCommunity: { [A]: "a1" } });
    await sincronizarComunidades();
    await sincronizarComunidade(A);
    expect(estado().activeChannelByCommunity[A]).toBe("a1");
  });
});
