// @vitest-environment jsdom
/**
 * O editor no lugar (§9, 2.1 · §13) usa o mesmo campo da caixa. O que se afirma é o que ele tem de
 * próprio: abre com o foco, não marca como editada a mensagem que não mudou, e não toma o lugar da
 * caixa quando a tela pede para escrever no canal.
 */

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarMensagens: vi.fn(async () => undefined),
  carregarMensagensAnteriores: vi.fn(async () => undefined),
  marcarCanalLido: vi.fn(),
  avisarQueEstouDigitando: vi.fn(),
}));
vi.mock("../../../live/dm", async (original) => ({
  ...(await original<typeof import("../../../live/dm")>()),
  editarMensagem: vi.fn(async () => true),
}));

import type { Channel, Community, Message } from "../../../domain/types";
import type { DmMessageDto } from "../../../ipc/dto";
import { editarMensagem } from "../../../live/dm";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useMessageStore } from "../../../store/messageStore";
import { useUiStore } from "../../../store/uiStore";
import { DmMessageRow } from "../../dm/DmMessageRow";
import { ChannelView } from "../ChannelView";
import { MessageEditor } from "../MessageEditor";

const EU = "aa".repeat(32);
const inicial = {
  comunidade: useCommunityStore.getState(),
  mensagens: useMessageStore.getState(),
  identidade: useIdentityStore.getState(),
  ui: useUiStore.getState(),
};

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useMessageStore.setState(inicial.mensagens, true);
  useIdentityStore.setState(inicial.identidade, true);
  useUiStore.setState(inicial.ui, true);
});
afterEach(cleanup);

it("salvar sem mudar nada cancela, em vez de marcar a mensagem como editada", () => {
  const onSave = vi.fn();
  const onCancel = vi.fn();
  render(<MessageEditor message={{ content: "oi" }} onCancel={onCancel} onSave={onSave} />);
  const campo = screen.getByRole("textbox", { name: "Editar mensagem" });
  expect(document.activeElement).toBe(campo);
  fireEvent.keyDown(campo, { key: "Enter" });
  expect(onSave).not.toHaveBeenCalled();
  expect(onCancel).toHaveBeenCalledOnce();
});

it("com uma edição aberta, abrir o canal para escrever foca a caixa, e não o editor", () => {
  const canal = {
    id: "ch1", communityId: "c1", categoryId: "cat1", type: "text", name: "geral",
    unreadCount: 0, pendingMentions: 0, muted: false, myPermissions: ["send_messages"],
  } as unknown as Channel;
  const comunidade = {
    id: "c1", name: "Clã", iconColor: "accent", categoryIds: ["cat1"], roleIds: [],
    connection: { status: "connected", peers: 2 },
  } as unknown as Community;
  const minha = {
    id: "m1", seq: 1, channelId: "ch1", authorId: EU, content: "oi", timestamp: "2026-12-07T12:00:00.000Z",
    edited: false, pinned: false, reactions: [], attachments: [], mentions: [], deliveryState: "sent",
  } as unknown as Message;
  useCommunityStore.setState({
    remote: { ...ESPELHO_VAZIO, communities: { c1: comunidade }, order: ["c1"], channels: { ch1: canal }, euId: EU },
  } as never);
  useMessageStore.setState({ remoteMessages: { ch1: [minha] } });
  useIdentityStore.setState({
    identity: { id: EU, handle: "@aaaa-aaaa", displayName: "Ana", avatarColor: "accent", publicKey: EU, presence: "online" } as never,
  });
  render(<ChannelView community={comunidade} channel={canal} onBack={() => {}} />);
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Conversar em #geral" }));

  act(() => useUiStore.getState().pedirEdicao("msg-m1"));
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Editar mensagem" }));
  act(() => useUiStore.getState().abrirParaEscrever("ch1"));
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Conversar em #geral" }));
});

it("na conversa direta é o mesmo editor: abre com o foco, segura o texto longo demais e devolve o foco", async () => {
  const mensagem = {
    id: "m1", ordSum: 1, conversationId: "cc", author: { key: EU, displayName: "Ana", handle: "@ana", avatarColor: 1 },
    content: "oi", ts: 1_700_000_000_000, clockSkewed: false, ackAhead: false, authorSeq: 1, reactions: [], deleted: false,
  } as unknown as DmMessageDto;
  render(<DmMessageRow mensagem={mensagem} agrupada={false} agora={0} propria />);
  const linha = screen.getByRole("article");
  const editor = () => screen.queryByRole("textbox", { name: "Editar mensagem" });
  const abrir = () => {
    fireEvent.contextMenu(linha);
    fireEvent.click(screen.getByRole("menuitem", { name: "Editar mensagem" }));
  };

  abrir();
  expect(editor()).not.toBeNull();
  expect(document.activeElement).toBe(editor());
  fireEvent.change(editor()!, { target: { value: "a".repeat(4001) } });
  fireEvent.keyDown(editor()!, { key: "Enter" });
  expect(editarMensagem).not.toHaveBeenCalled();
  expect(editor()).not.toBeNull();
  fireEvent.keyDown(editor()!, { key: "Escape" });
  expect(editor()).toBeNull();
  expect(document.activeElement).toBe(linha);

  abrir();
  fireEvent.change(editor()!, { target: { value: "oi de novo\n" } });
  await act(async () => void fireEvent.keyDown(editor()!, { key: "Enter" }));
  expect(editarMensagem).toHaveBeenCalledExactlyOnceWith("cc", "m1", "oi de novo");
  expect(editor()).toBeNull();
});
