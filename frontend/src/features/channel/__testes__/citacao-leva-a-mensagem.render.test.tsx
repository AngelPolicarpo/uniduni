// @vitest-environment jsdom
/** A citação leva à mensagem citada, mesmo antiga, e quem saiu da comunidade continua com nome (§9 2.1.1). */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Channel, Message } from "../../../domain/types";
import { api } from "../../../ipc/api";
import type { MessageDto, UserRef } from "../../../ipc/dto";
import { mensagem } from "../../../live/adaptadores";
import { useMessageStore } from "../../../store/messageStore";
import { useUiStore } from "../../../store/uiStore";
import { Composer } from "../Composer";
import { MessageList } from "../MessageList";
import { MessageRow } from "../MessageRow";

const HELENA = { key: "cc".repeat(32), displayName: "Helena Duarte", handle: "@hq2m-9xkp", avatarColor: 3, collision: false } as unknown as UserRef;

function dto(seq: number, extra: Partial<MessageDto> = {}): MessageDto {
  const quando = Date.UTC(2026, 10, 7, 12, seq);
  return {
    id: `m${seq}`,
    seq,
    channelId: "ch1",
    author: HELENA,
    content: `Mensagem ${seq}`,
    authorTs: quando,
    hostTs: quando,
    clockSkewed: false,
    pinned: false,
    mentions: { identityKeys: [], roleIds: [], everyone: false },
    mentionsMe: false,
    reactions: [],
    ref: "r",
    deleted: false,
    hiddenByBan: false,
    ...extra,
  };
}

const citando = (extra: Partial<NonNullable<MessageDto["replyTo"]>> = {}) =>
  mensagem(
    dto(90, { replyTo: { messageId: "m3", author: HELENA, excerpt: "As **regras**", deleted: false, hiddenByBan: false, ...extra } }),
    "c1",
    null,
  );

const mostrar = (message: Message, props = {}) =>
  render(
    <MessageRow communityId="c1" message={message} groupStart readOnly={false} onReply={() => {}} {...props} />,
  );

const canal = { id: "ch1", communityId: "c1", name: "geral", type: "text", myPermissions: ["send_messages"] } as unknown as Channel;
const mostrarCanal = () => render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);

const inicial = { mensagens: useMessageStore.getState(), ui: useUiStore.getState() };
beforeEach(() => {
  useMessageStore.setState(inicial.mensagens, true);
  useUiStore.setState(inicial.ui, true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("quem saiu aparece com o nome que veio na mensagem, e não como desconhecido", () => {
  mostrar(citando());
  expect(screen.getAllByText("Helena Duarte").length).toBeGreaterThan(1);
  expect(screen.queryByText("Membro desconhecido")).toBeNull();
});

it("a citação de uma mensagem antiga traz as páginas que faltam e a destaca", async () => {
  const messages = vi
    .spyOn(api, "messages")
    .mockResolvedValue({ messages: [dto(3)], hasMore: false } as never);
  useMessageStore.setState({
    remoteMessages: { ch1: [citando()] },
    paginaPorCanal: { ch1: { estado: "ok", temMais: true, cursorAnterior: "c" } },
  });
  mostrarCanal();
  const citacao = screen.getByRole("button", { name: /respondendo a\s*Helena Duarte\s*As regras/ });
  fireEvent.click(citacao);
  await waitFor(() => expect(useUiStore.getState().highlightedMessageId).toBe("m3"));
  expect(messages).toHaveBeenCalledWith(expect.objectContaining({ channelId: "ch1", direction: "before", cursor: "c" }));
});

it("dois cliques seguidos em citações diferentes levam só à segunda", async () => {
  let chegar = (_: unknown) => {};
  vi.spyOn(api, "messages").mockReturnValue(new Promise((r) => (chegar = r)) as never);
  const outra = mensagem(
    dto(91, { replyTo: { messageId: "m4", author: HELENA, excerpt: "O mapa", deleted: false, hiddenByBan: false } }),
    "c1",
    null,
  );
  useMessageStore.setState({
    remoteMessages: { ch1: [citando(), outra] },
    paginaPorCanal: { ch1: { estado: "ok", temMais: true, cursorAnterior: "c" } },
  });
  const destacar = vi.spyOn(useUiStore.getState(), "highlightMessage");
  useUiStore.setState({ highlightMessage: destacar });
  mostrarCanal();
  fireEvent.click(screen.getByRole("button", { name: /As regras/ }));
  expect(screen.getAllByRole("status", { name: "Indo até a mensagem" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: /O mapa/ }));
  expect(screen.getAllByRole("status", { name: "Indo até a mensagem" })).toHaveLength(1);
  chegar({ messages: [dto(3), dto(4)], hasMore: false });
  await waitFor(() => expect(destacar).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 120));
  expect(destacar.mock.calls).toEqual([["m4"]]);
});

it("citada apagada ou dentro da thread não leva a lugar nenhum", () => {
  mostrar(citando({ excerpt: null, deleted: true }));
  expect(screen.getByText("Mensagem apagada")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /respondendo a/ })).toBeNull();
  cleanup();
  mostrar(citando(), { naThread: true, aoIrAteCitada: undefined });
  expect(screen.queryByRole("button", { name: /respondendo a/ })).toBeNull();
});

it("no campo de escrever, o trecho citado também vem sem os sinais", () => {
  const citada = mensagem(dto(3, { content: "As **regras** e o `mapa`" }), "c1", null);
  useMessageStore.setState({ remoteMessages: { ch1: [citada] } });
  render(<Composer channel={canal} replyTo={citada} onCancelReply={() => {}} />);
  expect(screen.getByText("As regras e o mapa")).toBeTruthy();
});
