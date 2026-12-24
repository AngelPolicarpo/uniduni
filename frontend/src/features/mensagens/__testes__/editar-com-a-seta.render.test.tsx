// @vitest-environment jsdom
/**
 * ↑ no campo vazio abre em edição a minha última mensagem daquela conversa (§9 2.1), igual no
 * canal, na thread e na conversa direta. As duas últimas ignoravam a tecla. No canal, com a thread
 * aberta ao lado, abriam dois editores: a mesma mensagem está nos dois lugares.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarMensagens: vi.fn(async () => undefined),
  carregarMensagensAnteriores: vi.fn(async () => undefined),
  marcarCanalLido: vi.fn(),
  avisarQueEstouDigitando: vi.fn(),
}));

import type { Channel, Message } from "../../../domain/types";
import { api } from "../../../ipc/api";
import type { DmMessageDto } from "../../../ipc/dto";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useDmStore } from "../../../store/dmStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useMessageStore } from "../../../store/messageStore";
import { useUiStore } from "../../../store/uiStore";
import { Composer } from "../../channel/Composer";
import { MessageList } from "../../channel/MessageList";
import { ThreadPanel } from "../../channel/ThreadPanel";
import { DmComposer } from "../../dm/DmComposer";
import { DmMessageList } from "../../dm/DmMessageList";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CONVERSA = "cc".repeat(32);
const canal = {
  id: "ch1", communityId: "c1", categoryId: "cat1", type: "text", name: "geral",
  unreadCount: 0, pendingMentions: 0, muted: false, myPermissions: ["send_messages"],
} as unknown as Channel;

const quando = (n: number) => Date.UTC(2026, 11, 7, 12, n);
const doCanal = (n: number, authorId: string, content: string, extra: Partial<Message> = {}) =>
  ({
    id: `m${n}`, seq: n, channelId: "ch1", authorId, content, timestamp: new Date(quando(n)).toISOString(),
    edited: false, pinned: false, reactions: [], attachments: [], mentions: [], deliveryState: "sent", ...extra,
  }) as Message;
const daDireta = (n: number, key: string, content: string | null): DmMessageDto => ({
  id: `m${n}`, ordSum: n, conversationId: CONVERSA, content, ts: quando(n),
  author: { key, displayName: key === EU ? "Ana" : "Bia", handle: "@x", avatarColor: 3 },
  clockSkewed: false, ackAhead: false, hasAttachment: false, deleted: content === null,
});

/** O canal e a thread lado a lado: m1 abre a thread, m3 responde nela. */
function canalComThread(mensagens: Message[] = []) {
  useMessageStore.setState({
    remoteMessages: { ch1: mensagens },
    remoteThreads: {
      t1: { id: "t1", rootMessageId: "m1", channelId: "ch1", replyIds: [], participantIds: [], unreadCount: 0 },
    },
  });
  render(
    <>
      <MessageList channel={canal} readOnly={false} onReply={() => {}} />
      <Composer channel={canal} />
      <ThreadPanel channel={canal} rootMessageId="m1" readOnly={false} onClose={() => {}} />
    </>,
  );
}
function direta(mensagens: DmMessageDto[]) {
  useDmStore.setState({
    ativa: CONVERSA,
    porConversa: { [CONVERSA]: { mensagens, temMais: false, cursorAnterior: undefined, recarregando: false } },
  });
  render(
    <>
      <DmMessageList conversationId={CONVERSA} nomeDe={(a) => a.displayName} onResponder={() => {}} onAbrirPar={() => {}} />
      <DmComposer conversationId={CONVERSA} nomeDoPar="Bia" desabilitado={false} />
    </>,
  );
}
const naThread = { threadId: "t1" };
const LUGARES = {
  canal: ["Conversar em #geral", "msg-m3", () => canalComThread(cheio)],
  thread: ["Responder na thread", "thread-m3", () => canalComThread(cheio)],
  "conversa direta": ["Mensagem para Bia", "msg-m3", () =>
    direta([daDireta(1, EU, "velha"), daDireta(3, EU, "é essa"), daDireta(4, EU, null), daDireta(5, BIA, "da Bia")])],
} as const;
const cheio = [
  doCanal(1, EU, "velha", naThread), doCanal(2, BIA, "da Bia", naThread), doCanal(3, EU, "é essa", naThread),
  doCanal(4, EU, "", { ...naThread, deleted: true }), doCanal(5, BIA, "da Bia, depois"),
];

const campo = (nome: string) => screen.getByRole("textbox", { name: nome }) as HTMLTextAreaElement;
const editores = () => screen.queryAllByRole("textbox", { name: "Editar mensagem" }) as HTMLTextAreaElement[];
const abertosEm = () => editores().map((e) => e.closest("article")!.id);
function seta(nome: string, extra: object = {}) {
  campo(nome).focus();
  return fireEvent.keyDown(campo(nome), { key: "ArrowUp", ...extra });
}

const inicial = {
  comunidade: useCommunityStore.getState(),
  mensagens: useMessageStore.getState(),
  identidade: useIdentityStore.getState(),
  ui: useUiStore.getState(),
  dm: useDmStore.getState(),
};
beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useMessageStore.setState(inicial.mensagens, true);
  useIdentityStore.setState(inicial.identidade, true);
  useUiStore.setState(inicial.ui, true);
  useDmStore.setState(inicial.dm, true);
  useCommunityStore.setState({ remote: { ...ESPELHO_VAZIO, channels: { ch1: canal }, euId: EU } });
  useIdentityStore.setState({
    identity: { id: EU, handle: "@aaaa-aaaa", displayName: "Ana", avatarColor: "accent", publicKey: EU, presence: "online" } as never,
  });
  vi.spyOn(api, "dmMessage").mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each(Object.entries(LUGARES))("%s: abre só a minha última, ali, e o Esc volta ao campo", (_, [nome, linha, montar]) => {
  montar();
  expect(seta(nome)).toBe(false);
  expect(abertosEm()).toEqual([linha]);
  const [editor] = editores();
  expect(editor!.value).toBe("é essa");
  expect(document.activeElement).toBe(editor);
  fireEvent.keyDown(editor!, { key: "Escape" });
  expect(editores()).toEqual([]);
  expect(document.activeElement).toBe(campo(nome));
});

it.each(Object.entries(LUGARES))("%s: com texto no campo ou com outra tecla junto, a seta é do campo", (_, [nome, , montar]) => {
  montar();
  expect(seta(nome, { shiftKey: true })).toBe(true);
  expect(seta(nome, { ctrlKey: true })).toBe(true);
  fireEvent.change(campo(nome), { target: { value: "oi" } });
  expect(seta(nome)).toBe(true);
  expect(editores()).toEqual([]);
});

it("na thread antiga, a minha resposta está no painel e já não está na página do canal", () => {
  useMessageStore.setState({
    threadLeituras: {
      t1: { root: doCanal(1, BIA, "raiz", naThread), respostas: [doCanal(2, EU, "resposta antiga", naThread)], total: 1 },
    },
  });
  canalComThread([doCanal(9, EU, "do canal")]);
  seta("Responder na thread");
  expect(abertosEm()).toEqual(["thread-m2"]);
});

it("sem mensagem minha para editar, a seta não faz nada", () => {
  direta([daDireta(1, EU, null), daDireta(2, BIA, "da Bia")]);
  expect(seta("Mensagem para Bia")).toBe(true);
  expect(editores()).toEqual([]);
});

it("o editor entra inteiro à vista, com a linha de salvar e cancelar", () => {
  const vistos: Array<[string | undefined, unknown]> = [];
  Element.prototype.scrollIntoView = function (this: Element, opcoes?: unknown) {
    vistos.push([this.querySelector("textarea")?.value, opcoes]);
    expect(this.textContent).toContain("Enter para salvar");
  };
  LUGARES["conversa direta"][2]();
  seta("Mensagem para Bia");
  expect(vistos).toEqual([["é essa", { block: "nearest" }]]);
});

it("a que espera em “Novas mensagens” não abre: o editor aparecia sozinho ao chegar nela", () => {
  useMessageStore.setState({ paginaPorCanal: { ch1: { estado: "ok", temMais: true, ate: 4 } } });
  canalComThread([doCanal(1, EU, "velha", naThread), doCanal(2, EU, "a da tela"), doCanal(3, BIA, "da Bia"), doCanal(60, EU, "lá embaixo")]);
  seta("Conversar em #geral");
  expect(abertosEm()).toEqual(["msg-m2"]);
  expect(useUiStore.getState().edicaoPedida).toBeNull();
});
