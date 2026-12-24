// @vitest-environment jsdom
/** Ler um canal (§9 2.1): onde o histórico começa, a citação que leva à original, a linha que se nomeia. */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarMensagens: vi.fn(async () => undefined),
  carregarMensagensAnteriores: vi.fn(async () => undefined),
  marcarCanalLido: vi.fn(),
}));

import type { Channel, Message, Role } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useMessageStore } from "../../../store/messageStore";
import { useToastStore } from "../../../store/toastStore";
import { useUiStore } from "../../../store/uiStore";
import { MessageList } from "../MessageList";
import { ThreadPanel } from "../ThreadPanel";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);

const canal = {
  id: "ch1",
  communityId: C,
  categoryId: "cat1",
  type: "text",
  name: "geral",
  unreadCount: 0,
  pendingMentions: 0,
  muted: false,
} as Channel;

const CARGO = {
  id: "r1",
  communityId: C,
  name: "Membro",
  position: 1,
  permissions: ["send_messages", "add_reactions", "pin_messages"],
} as unknown as Role;

function mensagem(seq: number, autor: string, content: string, extra: Partial<Message> = {}): Message {
  return {
    id: `m${seq}`,
    seq,
    channelId: canal.id,
    authorId: autor,
    content,
    timestamp: new Date(Date.UTC(2026, 11, 7, 12, seq)).toISOString(),
    edited: false,
    pinned: false,
    reactions: [],
    attachments: [],
    mentions: [],
    deliveryState: "sent",
    ...extra,
  } as Message;
}

const inicial = {
  comunidade: useCommunityStore.getState(),
  mensagens: useMessageStore.getState(),
  identidade: useIdentityStore.getState(),
  ui: useUiStore.getState(),
  avisos: useToastStore.getState(),
};

function mostrar(mensagens: Message[], { temMais = false, de = canal }: { temMais?: boolean; de?: Channel } = {}) {
  useMessageStore.setState({
    remoteMessages: { [canal.id]: mensagens },
    paginaPorCanal: { [canal.id]: { estado: "ok", temMais, ...(temMais ? { cursorAnterior: "c" } : {}) } },
  });
  return render(<MessageList channel={de} readOnly={false} onReply={() => {}} />);
}

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useMessageStore.setState(inicial.mensagens, true);
  useIdentityStore.setState(inicial.identidade, true);
  useUiStore.setState(inicial.ui, true);
  useToastStore.setState(inicial.avisos, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      channels: { [canal.id]: canal },
      roles: { [CARGO.id]: CARGO },
      membersByCommunity: {
        [C]: [EU, BIA].map((id) => ({
          identityId: id,
          communityId: C,
          displayName: id === EU ? "Ana" : "Bia",
          handle: id === EU ? "@aaaa-aaaa" : "@bbbb-bbbb",
          avatarColor: "accent",
          roleIds: [CARGO.id],
          joinedAt: "2026-12-01T00:00:00.000Z",
          presence: "online",
        })) as never,
      },
      euId: EU,
    },
  });
});
afterEach(cleanup);

describe("o começo do histórico", () => {
  it("todo carregado: o topo diz que ali é o início, com o tópico", () => {
    mostrar([mensagem(1, BIA, "oi")], { de: { ...canal, topic: "Avisos da semana" } });
    const titulo = screen.getByRole("heading", { name: "Este é o início de #geral" });
    expect(titulo.parentElement?.textContent).toContain("Avisos da semana");
    // Vem antes da primeira mensagem.
    expect(titulo.compareDocumentPosition(document.getElementById("msg-m1")!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("com página anterior a carregar, não afirma que é o início", () => {
    mostrar([mensagem(51, BIA, "oi")], { temMais: true });
    expect(screen.queryByText(/Este é o início/)).toBeNull();
  });
});

describe("ir até uma mensagem que não está entre as carregadas", () => {
  const avisos = () => useToastStore.getState().toasts.map((t) => t.message);

  it("as páginas vieram e ela não estava nelas: é antiga demais", () => {
    mostrar([mensagem(51, BIA, "oi")], { temMais: true });
    act(() => useUiStore.getState().highlightMessage("m1"));
    expect(avisos()).toEqual(["A mensagem é antiga demais para abrir direto. Role para cima até chegar nela."]);
  });

  it("a página falhou: não diz que ela é antiga, e manda tentar de novo", () => {
    mostrar([mensagem(51, BIA, "oi")], { temMais: true });
    act(() =>
      useMessageStore.getState().marcarPagina(canal.id, {
        estado: "ok", temMais: true, cursorAnterior: "c", anteriores: "falhou",
      }),
    );
    act(() => useUiStore.getState().highlightMessage("m1"));
    expect(avisos()).toEqual(["Não foi possível ir até a mensagem. Tente de novo."]);
  });
});

it("a thread sem resposta chama a escrever a primeira", () => {
  useMessageStore.setState({
    remoteMessages: { [canal.id]: [mensagem(1, BIA, "raiz", { threadId: "t1" } as never)] },
    remoteThreads: { t1: { id: "t1", rootMessageId: "m1", channelId: canal.id } },
  } as never);
  render(<ThreadPanel channel={canal} rootMessageId="m1" readOnly={false} onClose={() => {}} />);
  expect(screen.getByText("Escreva a primeira resposta")).toBeTruthy();
});
