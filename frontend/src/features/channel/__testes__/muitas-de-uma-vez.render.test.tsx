// @vitest-environment jsdom
/**
 * Chegam mais mensagens de uma vez do que cabe numa página (§9 2.1, §23.3): a tela não pode colar
 * a página nova no trecho antigo, que esconderia o meio, nem tirar o trecho de quem o está lendo.
 *
 * Com a sincronização de verdade; só o núcleo é de mentira. O jsdom não tem layout: cada mensagem
 * mede 100 px, e a janela mostra quatro.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  messages: vi.fn(),
  message: vi.fn(async () => null),
  threadUnread: vi.fn(async () => ({ items: [] })),
  channelMarkRead: vi.fn(async () => ({ unreadCount: 0, pendingMentions: 0 })),
}));
vi.mock("../../../ipc/api", () => ({
  api,
  cliente: { subscribe: vi.fn(), onResync: vi.fn(), handleCoreEpoch: vi.fn() },
}));

import type { Channel } from "../../../domain/types";
import type { MessageDto } from "../../../ipc/dto";
import { sincronizarMensagens } from "../../../live/sincronizacao";
import { useCommunityStore } from "../../../store/communityStore";
import { useMessageStore } from "../../../store/messageStore";
import { useUiStore } from "../../../store/uiStore";
import { MessageList } from "../MessageList";

const C = "c1";
const BIA = "bb".repeat(32);
const canal = {
  id: "ch1", communityId: C, categoryId: "cat1", type: "text", name: "geral",
  unreadCount: 0, pendingMentions: 0, muted: false,
} as Channel;

const faixa = (de: number, ate: number) =>
  Array.from({ length: ate - de + 1 }, (_, i) => {
    const seq = de + i;
    return {
      id: `m${seq}`, seq, channelId: canal.id, content: `mensagem ${seq}`,
      author: { key: BIA, displayName: "Bia", handle: "@bbbb-bbbb", avatarColor: "accent", collision: false },
      authorTs: Date.UTC(2026, 11, 7) + seq * 60_000, hostTs: Date.UTC(2026, 11, 7) + seq * 60_000,
      clockSkewed: false, pinned: false, mentions: { identityKeys: [], roleIds: [], everyone: false },
      mentionsMe: false, reactions: [], ref: "r", deleted: false, hiddenByBan: false,
    } as MessageDto;
  });

const JANELA = 400;
const linhas = () => Array.from(document.querySelectorAll<HTMLElement>("[data-mensagem]"));
const naTela = () => linhas().map((l) => l.dataset["mensagem"]);
const lista = () => linhas()[0]!.closest<HTMLElement>(".overflow-y-auto")!;
const lugar = (id: string) => document.getElementById(`msg-${id}`)!.getBoundingClientRect().top;
const distanciaDoFim = () => lista().scrollHeight - lista().scrollTop;
const novas = () => screen.queryByRole("button", { name: "Novas mensagens" });
function rolarPara(topo: number) {
  lista().scrollTop = topo;
  fireEvent.scroll(lista());
}

const inicial = { mensagens: useMessageStore.getState(), comunidades: useCommunityStore.getState(), ui: useUiStore.getState() };
beforeEach(() => {
  useMessageStore.setState(inicial.mensagens, true);
  useCommunityStore.setState(inicial.comunidades, true);
  useUiStore.setState(inicial.ui, true);
  useCommunityStore.setState({ activeCommunityId: C, activeChannelByCommunity: { [C]: canal.id } });
  api.messages.mockReset();
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(JANELA);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => linhas().length * 100);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const i = linhas().indexOf(this);
    return i < 0 ? new DOMRect(0, 0, 500, JANELA) : new DOMRect(0, i * 100 - lista().scrollTop, 500, 100);
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const tela = (de: Channel = canal) => <MessageList channel={de} readOnly={false} onReply={() => {}} />;
const pagina = (de: number, ate: number, resto: object) =>
  api.messages.mockResolvedValueOnce({ messages: faixa(de, ate), ...resto });
/** Da 1 à 40 na tela; `antes` é onde a pessoa está quando a página mais nova já é da 81 à 130. */
async function chegarDeUmaVez(antes: () => void = () => {}) {
  pagina(1, 40, { hasMore: false });
  await sincronizarMensagens(C, canal.id);
  const vista = render(tela());
  antes();
  pagina(81, 130, { nextCursor: "c-81", hasMore: true });
  await act(() => sincronizarMensagens(C, canal.id));
  return vista;
}

describe("mais de uma página de uma vez", () => {
  it("quem está no fim continua no fim, com a página nova no lugar da antiga", async () => {
    await chegarDeUmaVez();
    expect(naTela()).toHaveLength(50);
    expect(naTela()[0]).toBe("m81");
    expect(distanciaDoFim()).toBe(0);
    expect(novas()).toBeNull();
  });

  it("quem lê mais acima não perde o trecho nem o lugar, e “Novas mensagens” leva ao que chegou", async () => {
    await chegarDeUmaVez(() => rolarPara(1230));
    expect(naTela()).toHaveLength(40);
    expect(lugar("m14")).toBe(70);

    fireEvent.click(novas()!);
    fireEvent.scroll(lista());
    expect(naTela()[0]).toBe("m81");
    expect(distanciaDoFim()).toBe(0);
    fireEvent.scroll(lista());
    expect(novas()).toBeNull();
  });

  it("o divisor de novas marca onde a leitura parou, assim que aquele trecho volta", async () => {
    const vista = await chegarDeUmaVez(() => rolarPara(1230));
    vista.rerender(tela({ ...canal, unreadCount: 90, firstUnreadSeq: 41 }));
    const divisor = () => screen.queryByText("Novas mensagens", { selector: "span" });
    expect(divisor()).toBeNull();
    rolarPara(4000);
    expect(naTela()[0]).toBe("m81");
    expect(divisor()).toBeNull();

    pagina(31, 80, { nextCursor: "c-31", hasMore: true });
    await act(async () => rolarPara(150));
    expect(naTela()[0]).toBe("m31");
    const seguinte = document.getElementById("msg-m41")!;
    expect(divisor()!.compareDocumentPosition(seguinte)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(divisor()!.compareDocumentPosition(document.getElementById("msg-m40")!)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
  });

  it("a citação clicada no trecho que se lia leva à citada, e não ao fim do canal", async () => {
    const [citada, resposta] = [faixa(5, 5)[0]!, faixa(45, 45)[0]!];
    const replyTo = { messageId: "m5", author: citada.author, excerpt: "a citada", deleted: false, hiddenByBan: false };
    api.messages.mockResolvedValueOnce({ messages: [{ ...resposta, replyTo }, ...faixa(46, 80)], nextCursor: "c-45", hasMore: true });
    await sincronizarMensagens(C, canal.id);
    render(tela());
    rolarPara(500);
    pagina(131, 180, { nextCursor: "c-131", hasMore: true });
    await act(() => sincronizarMensagens(C, canal.id));
    expect(naTela()[0]).toBe("m45");

    pagina(81, 130, { nextCursor: "c-81", hasMore: true });
    pagina(31, 80, { nextCursor: "c-31", hasMore: true });
    pagina(1, 30, { hasMore: false });
    fireEvent.click(screen.getByRole("button", { name: /a citada/ }));
    await waitFor(() => expect(document.activeElement?.id).toBe("msg-m5"));
  });

  it("o link para uma mensagem que chegou agora vai até ela, sem mandar rolar para cima", async () => {
    await chegarDeUmaVez(() => rolarPara(1230));
    act(() => useUiStore.getState().highlightMessage("m100"));
    expect(document.activeElement?.id).toBe("msg-m100");
  });
});
