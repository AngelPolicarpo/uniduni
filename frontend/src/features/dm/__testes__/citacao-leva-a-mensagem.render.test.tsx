// @vitest-environment jsdom
/**
 * Na conversa direta, "respondendo a …" também leva à mensagem citada (U-33, da anatomia de §9
 * 2.1): em vista, com o destaque e o foco, trazendo as páginas que faltarem.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import "../../../testes/dialogoJsdom";

import { api } from "../../../ipc/api";
import type { DmMessageDto, DmMessagesPage, DmPeerRef } from "../../../ipc/dto";
import { useDmStore } from "../../../store/dmStore";
import { useToastStore } from "../../../store/toastStore";
import { useUiStore } from "../../../store/uiStore";
import { DmComposer } from "../DmComposer";
import { DmMessageList } from "../DmMessageList";

const CONVERSA = "cc".repeat(32);
const bia: DmPeerRef = { key: "bb".repeat(32), displayName: "Bia", handle: "@bia", avatarColor: 3 };
const ULTIMA = 300;

const mensagem = (n: number, extra: Partial<DmMessageDto> = {}): DmMessageDto => ({
  id: `m${n}`,
  ordSum: n,
  conversationId: CONVERSA,
  author: bia,
  content: `mensagem ${n}`,
  ts: Date.UTC(2026, 11, 7, 12) + n * 60_000,
  clockSkewed: false,
  ackAhead: false,
  hasAttachment: false,
  deleted: false,
  ...extra,
});
const faixa = (de: number, ate: number) => Array.from({ length: ate - de }, (_, i) => mensagem(de + i));

/** O núcleo com páginas de dez: o cursor é a mais antiga que já se tem. */
function pagina(cursor: string | undefined): DmMessagesPage {
  const ate = Number(cursor);
  const de = Math.max(1, ate - 10);
  return {
    messages: faixa(de, ate),
    nextCursor: String(de),
    hasMore: de > 1,
    sync: "synced",
    lastReadOrdSum: 0,
    lastReadAuthorKey: "",
  };
}

/** Na tela, as dez mais novas; cada chave de `citam` é uma delas, que responde à mensagem do valor. */
function mostrar(citam: Record<string, Partial<DmMessageDto["replyTo"] & object> & { messageId: string }>) {
  useDmStore.setState({
    ativa: CONVERSA,
    porConversa: {
      [CONVERSA]: { mensagens: faixa(ULTIMA - 10, ULTIMA), temMais: true, cursorAnterior: String(ULTIMA - 10), recarregando: false },
    },
    complementos: Object.fromEntries(
      Object.entries(citam).map(([id, citada]) => [
        id,
        { reactions: [], replyTo: { author: bia, excerpt: "que horas?", deleted: false, ...citada } },
      ]),
    ),
  });
  return render(
    <DmMessageList conversationId={CONVERSA} nomeDe={(a) => a.displayName} onResponder={() => {}} onAbrirPar={() => {}} />,
  );
}

const linha = (id: string) => document.querySelector<HTMLElement>(`[data-mensagem="${id}"]`);
const citacaoEm = (id: string) => within(linha(id)!).getByRole("button", { name: /respondendo a/ });
const avisos = () => useToastStore.getState().toasts.map((t) => t.message);
const chegouEm = (id: string) =>
  waitFor(() => {
    expect(document.activeElement).toBe(linha(id));
    expect(linha(id)!.className).toContain("bg-accent-muted-bg");
  });

const inicial = { dm: useDmStore.getState(), ui: useUiStore.getState(), avisos: useToastStore.getState() };
let paginas: MockInstance<typeof api.dmMessages>;
beforeEach(() => {
  useDmStore.setState(inicial.dm, true);
  useUiStore.setState(inicial.ui, true);
  useToastStore.setState(inicial.avisos, true);
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(api, "dmMessage").mockResolvedValue(null);
  paginas = vi.spyOn(api, "dmMessages").mockImplementation(async ({ cursor }) => pagina(cursor));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("a citada que está na tela entra em vista, destacada e com o foco, sem pedir página", async () => {
  mostrar({ m299: { messageId: "m292" } });
  fireEvent.click(citacaoEm("m299"));
  await chegouEm("m292");
  expect(vi.mocked(linha("m292")!.scrollIntoView).mock.contexts).toEqual([linha("m292")]);
  expect(paginas).not.toHaveBeenCalled();
});

it("a antiga vem com as páginas que faltam, e a citação diz que está indo", async () => {
  let responder!: () => void;
  paginas.mockImplementationOnce(({ cursor }) => new Promise((r) => { responder = () => r(pagina(cursor)); }));
  mostrar({ m299: { messageId: "m265" } });
  fireEvent.click(citacaoEm("m299"));
  expect(within(citacaoEm("m299")).getByRole("status", { name: "Indo até a mensagem" })).toBeTruthy();
  await act(async () => responder());
  await chegouEm("m265");
  expect(paginas.mock.calls.map(([arg]) => arg.cursor)).toEqual(["290", "280", "270"]);
  expect(screen.queryByRole("status", { name: "Indo até a mensagem" })).toBeNull();
  expect(avisos()).toEqual([]);
});

it("além de dez páginas, para e diz que é antiga demais", async () => {
  mostrar({ m299: { messageId: "m5" } });
  fireEvent.click(citacaoEm("m299"));
  await waitFor(() =>
    expect(avisos()).toEqual(["A mensagem é antiga demais para abrir direto. Role para cima até chegar nela."]),
  );
  expect(paginas).toHaveBeenCalledTimes(10);
  expect(screen.queryByRole("status", { name: "Indo até a mensagem" })).toBeNull();
});

it("a página que falha é dita, e a citação volta a poder ser pedida", async () => {
  paginas.mockRejectedValueOnce(new Error("sem resposta"));
  mostrar({ m299: { messageId: "m285" } });
  fireEvent.click(citacaoEm("m299"));
  await waitFor(() => expect(avisos()).toEqual(["Não foi possível ir até a mensagem. Tente de novo."]));
  expect(paginas).toHaveBeenCalledTimes(1);
  fireEvent.click(citacaoEm("m299"));
  await chegouEm("m285");
});

it("pedir outra citação desiste da primeira, e sair da conversa também", async () => {
  const respostas: (() => void)[] = [];
  paginas.mockImplementation(({ cursor }) => new Promise((r) => respostas.push(() => r(pagina(cursor)))));
  const { unmount } = mostrar({ m298: { messageId: "m285" }, m299: { messageId: "m292" } });
  fireEvent.click(citacaoEm("m298"));
  fireEvent.click(citacaoEm("m299"));
  await chegouEm("m292");
  await act(async () => respostas[0]!());
  expect(linha("m285")).not.toBeNull();
  expect(document.activeElement).toBe(linha("m292"));

  useUiStore.setState({ highlightedMessageId: null });
  unmount();
  mostrar({ m299: { messageId: "m265" } });
  fireEvent.click(citacaoEm("m299"));
  cleanup();
  await act(async () => respostas[1]!());
  expect(paginas).toHaveBeenCalledTimes(2);
  expect(useUiStore.getState().highlightedMessageId).toBeNull();
  expect(avisos()).toEqual([]);
});

it("a apagada continua só texto, e o trecho aparece sem os sinais do markdown", () => {
  mostrar({
    m297: { messageId: "m1", excerpt: null, deleted: true },
    m298: { messageId: "m2", excerpt: "leva a **trena** e o `cabo`" },
  });
  expect(within(linha("m297")!).queryByRole("button", { name: /respondendo a/ })).toBeNull();
  expect(linha("m297")!.textContent).toContain("Mensagem apagada");
  expect(citacaoEm("m298").textContent).toContain("leva a trena e o cabo");
});

it("no campo de escrever, o trecho citado também vem sem os sinais", () => {
  render(
    <DmComposer
      conversationId={CONVERSA}
      nomeDoPar="Bia"
      desabilitado={false}
      respondendoA={mensagem(1, { content: "leva a **trena**" })}
      onCancelarResposta={() => {}}
    />,
  );
  expect(screen.getByText("leva a trena")).toBeTruthy();
});
