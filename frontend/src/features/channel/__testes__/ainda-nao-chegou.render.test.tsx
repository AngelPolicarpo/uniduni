// @vitest-environment jsdom
/**
 * O que escrevi e ainda não chegou a ninguém (§6): a mensagem já vale e já está gravada, e um sinal discreto diz que ela
 * espera por alguém. Um só, sob a última, por mais que se escreva sozinho.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarMensagens: vi.fn(async () => undefined),
  carregarMensagensAnteriores: vi.fn(async () => undefined),
  marcarCanalLido: vi.fn(),
  lerThread: vi.fn(async () => undefined),
}));

import type { Channel, Message } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { ultimaSoAqui, useMessageStore } from "../../../store/messageStore";
import { MessageList } from "../MessageList";
import { ThreadPanel } from "../ThreadPanel";

const EU = "aa".repeat(32);
const canal = { id: "ch1", communityId: "c1", categoryId: "cat1", type: "text", name: "geral", unreadCount: 0, pendingMentions: 0, muted: false } as Channel;
const mensagem = (n: number, extra: Partial<Message> = {}): Message =>
  ({
    id: `m${n}`, seq: n, channelId: canal.id, authorId: EU, content: `texto ${n}`, timestamp: new Date(Date.UTC(2026, 11, 7, 12, n)).toISOString(),
    edited: false, pinned: false, reactions: [], attachments: [], mentions: [], deliveryState: "sent", ...extra,
  }) as unknown as Message;
const inicial = [useCommunityStore.getState(), useMessageStore.getState()] as const;
const falta = (...ids: string[]) => act(() => useMessageStore.setState({ naoChegaram: { [canal.communityId]: new Set(ids) } }));
/** Em que linha está cada sinal, e o que ele diz. */
const sinais = (): Array<[string | undefined, string | null]> =>
  screen.queryAllByText(/não cheg(ou|aram) a ninguém/).map((el) => [el.closest("[data-mensagem]")?.getAttribute("data-mensagem") ?? undefined, el.textContent]);

beforeEach(() => {
  useCommunityStore.setState(inicial[0], true);
  useMessageStore.setState(inicial[1], true);
  useCommunityStore.setState({ remote: { ...ESPELHO_VAZIO, channels: { [canal.id]: canal }, euId: EU } });
});
afterEach(cleanup);

it("um sinal só, sob a última das que esperam, com a conta delas; e ele some quando alguém as recebe", () => {
  useMessageStore.setState({
    remoteMessages: { [canal.id]: [1, 2, 3, 4].map((n) => mensagem(n)) },
    paginaPorCanal: { [canal.id]: { estado: "ok", temMais: false } },
  });
  render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
  expect(sinais()).toEqual([]);
  falta("m2", "m3", "m4");
  expect(sinais()).toEqual([["m4", "3 mensagens ainda não chegaram a ninguém"]]);
  falta("m4");
  expect(sinais()).toEqual([["m4", "Ainda não chegou a ninguém"]]);
  falta();
  expect(sinais()).toEqual([]);
});

it("na thread também: conta as dela, e não as do canal", () => {
  const resposta = { threadId: "t1" } as Partial<Message>;
  useMessageStore.setState({
    remoteMessages: { [canal.id]: [mensagem(1, resposta), mensagem(2, resposta), mensagem(3, resposta), mensagem(4)] },
    remoteThreads: { t1: { id: "t1", rootMessageId: "m1", channelId: canal.id } },
  } as never);
  render(<ThreadPanel channel={canal} rootMessageId="m1" readOnly={false} onClose={() => {}} />);
  falta("m2", "m3", "m4");
  expect(sinais().map(([, texto]) => texto)).toEqual(["2 mensagens ainda não chegaram a ninguém"]);
});

it("a apagada não espera por ninguém", () => {
  const lista = [mensagem(1), mensagem(2), mensagem(3, { deleted: true })];
  expect(ultimaSoAqui(lista, new Set(["m1", "m2", "m3"]))).toEqual({ id: "m2", quantas: 2 });
  expect(ultimaSoAqui(lista, new Set(["m3"]))).toBeNull();
});
