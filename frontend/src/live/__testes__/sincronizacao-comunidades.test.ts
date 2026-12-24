/**
 * A régua do rail: `query.communities` é a lista AUTORITATIVA de participação (§15.6), e a
 * comunidade ativa segue a mesma régua.
 *
 * O caso que motivou o teste é o "Excluir" do modo histórico (U-17/B8): `community.forget`
 * apaga a réplica no núcleo (manifest, bancos, disco), a resposta seguinte já não a traz —
 * e sem rebaixar a ativa que saiu da lista, o shell desenhava uma comunidade fantasma sobre
 * o registro velho do espelho, que a fusão da sincronização nunca remove.
 *
 * Verificado por mutação: voltar à régua antiga (`s.activeCommunityId ?? lista[0]?.id ??
 * null`) derruba os dois primeiros casos, porque a ativa velha sobrevivia à resposta.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  communities: vi.fn<() => Promise<unknown>>(),
  structure: vi.fn<() => Promise<unknown>>(),
  community: vi.fn<() => Promise<unknown>>(),
  roles: vi.fn<() => Promise<unknown>>(),
  messages: vi.fn<() => Promise<unknown>>(),
  thread: vi.fn<() => Promise<unknown>>(),
  threadUnread: vi.fn<() => Promise<unknown>>(),
  members: vi.fn(async () => null),
  selfModeration: vi.fn(async () => null),
}));

vi.mock("../../ipc/api", () => ({
  api,
  cliente: { subscribe: vi.fn(), onResync: vi.fn(), handleCoreEpoch: vi.fn() },
}));

import { cliente } from "../../ipc/api";
import { assinarSincronizacao, relerMensagensDaComunidade, sincronizarComunidade, sincronizarComunidades } from "../sincronizacao";
import { comunidade } from "../adaptadores";
import { useCommunityStore } from "../../store/communityStore";
import { useMessageStore } from "../../store/messageStore";
import type { Community } from "../../domain/types";
import type { CommunityListItem } from "../../ipc/dto";

function item(id: string, name: string): CommunityListItem {
  return {
    id,
    name,
    iconColor: "azul",
    memberCount: 3,
    isHostedByMe: false,
    hostStatus: "online",
    replication: { state: "synced", lag: 0 },
    unread: { count: 0, mentions: 0 },
    notificationLevel: "all",
    partialInterpretation: false,
  };
}

const itemA = item("a".repeat(32), "Alfa");
const itemB = item("b".repeat(32), "Beta");
const A = comunidade(itemA);
const B = comunidade(itemB);

function semear(comunidades: Community[], ativa: string | null): void {
  useCommunityStore.setState({
    remote: {
      ...useCommunityStore.getState().remote,
      communities: Object.fromEntries(comunidades.map((c) => [c.id, c])),
    },
    joinedCommunityIds: comunidades.map((c) => c.id),
    activeCommunityId: ativa,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("sincronizarComunidades — a ativa segue a lista autoritativa", () => {
  it("comunidade excluída sai do rail e deixa de ser a ativa", async () => {
    semear([A, B], A.id);
    api.communities.mockResolvedValue([itemB]);

    await sincronizarComunidades();

    const s = useCommunityStore.getState();
    expect(s.joinedCommunityIds).toEqual([B.id]);
    expect(s.activeCommunityId).toBe(B.id);
  });

  it("excluir a última: a ativa fica nula e o shell volta ao Hub vazio", async () => {
    semear([A], A.id);
    api.communities.mockResolvedValue([]);

    await sincronizarComunidades();

    const s = useCommunityStore.getState();
    expect(s.joinedCommunityIds).toEqual([]);
    expect(s.activeCommunityId).toBeNull();
  });

  it("ativa que continua na lista não é perturbada pela sincronização", async () => {
    semear([A, B], B.id);
    api.communities.mockResolvedValue([itemA, itemB]);

    await sincronizarComunidades();

    expect(useCommunityStore.getState().activeCommunityId).toBe(B.id);
  });
});

describe("sincronizarComunidade — poda de canais excluídos e fallback de ativo", () => {
  it("canal excluído de structure é podado de remote.channels e activeChannel faz fallback", async () => {
    semear([A], A.id);
    useCommunityStore.setState({
      activeChannelByCommunity: { [A.id]: "ch-deletado" },
      remote: {
        ...useCommunityStore.getState().remote,
        channels: {
          "ch-deletado": {
            id: "ch-deletado",
            communityId: A.id,
            categoryId: "cat-1",
            name: "deletado",
            type: "text",
            unreadCount: 0,
            pendingMentions: 0,
            muted: false,
            readOnly: false,
            speechMode: "free",
            queueTurnSeconds: 300,
          },
          "ch-geral": {
            id: "ch-geral",
            communityId: A.id,
            categoryId: "cat-1",
            name: "geral",
            type: "text",
            unreadCount: 0,
            pendingMentions: 0,
            muted: false,
            readOnly: false,
            speechMode: "free",
            queueTurnSeconds: 300,
          },
        },
        categories: {
          "cat-1": {
            id: "cat-1",
            communityId: A.id,
            name: "Geral",
            channelIds: ["ch-deletado", "ch-geral"],
            collapsed: false,
          },
        },
      },
    });

    api.structure.mockResolvedValue({
      categories: [
        {
          id: "cat-1",
          name: "Geral",
          channels: [
            {
              id: "ch-geral",
              name: "geral",
              type: "text",
              position: 0,
              unread: { count: 0, mentions: 0 },
              muted: false,
              readOnly: false,
            },
          ],
        },
      ],
    });
    api.community.mockResolvedValue({
      id: A.id,
      name: A.name,
      hostRef: { key: "host-key" },
      memberCount: 2,
    });
    api.roles.mockResolvedValue({ roles: [] });

    await sincronizarComunidade(A.id);

    const s = useCommunityStore.getState();
    // Canal deletado foi podado do espelho
    expect(s.remote.channels["ch-deletado"]).toBeUndefined();
    expect(s.remote.channels["ch-geral"]).toBeDefined();
    // Canal ativo da comunidade atualizou para ch-geral
    expect(s.activeChannelByCommunity[A.id]).toBe("ch-geral");
  });
});

describe("sincronizarComunidade — a ficha de §6.2 chega inteira (emenda de 2026-12-02, B15)", () => {
  const ficha = (sobre: Record<string, unknown> = {}) => ({
    id: A.id,
    name: A.name,
    hostRef: { key: "host-key" },
    memberCount: 7,
    createdAt: Date.UTC(2026, 0, 2),
    description: "do que se trata",
    ...sobre,
  });

  it("descrição, data de criação e contagem de membros vêm do detalhe", async () => {
    semear([A], A.id);
    api.structure.mockResolvedValue(null);
    api.roles.mockResolvedValue(null);
    api.community.mockResolvedValue(ficha());

    await sincronizarComunidade(A.id);

    const c = useCommunityStore.getState().remote.communities[A.id]!;
    expect(c.description).toBe("do que se trata");
    expect(c.createdAt).toBe(new Date(Date.UTC(2026, 0, 2)).toISOString());
    expect(c.memberCount).toBe(7);
  });

  it("descrição apagada some; campo que o detalhe não trouxe não vira `undefined`", async () => {
    semear([{ ...A, description: "velha", memberCount: 3 }], A.id);
    api.structure.mockResolvedValue(null);
    api.roles.mockResolvedValue(null);
    api.community.mockResolvedValue(ficha({ description: undefined, memberCount: undefined, createdAt: undefined }));

    await sincronizarComunidade(A.id);

    const c = useCommunityStore.getState().remote.communities[A.id]!;
    expect(c.description).toBeUndefined();
    expect(c.memberCount).toBe(3);
  });

  it("a lista do rail não apaga o que o detalhe trouxe", async () => {
    semear([{ ...A, description: "do que se trata", createdAt: "2026-01-02T00:00:00.000Z" }], A.id);
    api.communities.mockResolvedValue([item(A.id, A.name)]);

    await sincronizarComunidades();

    const c = useCommunityStore.getState().remote.communities[A.id]!;
    expect(c.description).toBe("do que se trata");
    expect(c.createdAt).toBe("2026-01-02T00:00:00.000Z");
  });
});

describe("relerMensagensDaComunidade — ban e revogação chegam sem `message.updated` (§18.2, B15)", () => {
  it("relê a página do canal aberto e as threads lidas da comunidade, e só elas", async () => {
    semear([A, B], A.id);
    useCommunityStore.setState({
      activeChannelByCommunity: { [A.id]: "ch-a" },
      remote: {
        ...useCommunityStore.getState().remote,
        channels: {
          "ch-a": { id: "ch-a", communityId: A.id } as never,
          "ch-b": { id: "ch-b", communityId: B.id } as never,
        },
      },
    });
    const raiz = (channelId: string) => ({ id: `r-${channelId}`, channelId }) as never;
    useMessageStore.setState({
      threadLeituras: {
        "t-a": { root: raiz("ch-a"), respostas: [], total: 0 },
        "t-b": { root: raiz("ch-b"), respostas: [], total: 0 },
      },
    });
    api.messages.mockResolvedValue({ messages: [] });
    api.thread.mockResolvedValue(null);
    api.threadUnread.mockResolvedValue(null);

    relerMensagensDaComunidade(A.id);
    await vi.waitFor(() => expect(api.messages).toHaveBeenCalled());

    expect(api.messages).toHaveBeenCalledWith(expect.objectContaining({ communityId: A.id, channelId: "ch-a" }));
    expect(api.thread).toHaveBeenCalledTimes(1);
    expect(api.thread).toHaveBeenCalledWith({ communityId: A.id, threadId: "t-a" });
  });
});

it("o meu cargo mudou: o que posso em cada canal é relido; o de outra pessoa não relê nada", () => {
  semear([A], A.id);
  const eu = "ee".repeat(32);
  useCommunityStore.getState().aplicarRemoto({ euId: eu });
  assinarSincronizacao();
  const mudou = vi.mocked(cliente.subscribe).mock.calls.find(([topico]) => topico === "members.changed")![1];
  api.structure.mockReturnValue(new Promise(() => {}));
  mudou({ communityId: A.id, identityKeys: ["dd".repeat(32)] });
  expect(api.structure).not.toHaveBeenCalled();
  mudou({ communityId: A.id, identityKeys: [eu] });
  expect(api.structure).toHaveBeenCalledTimes(1);
});
