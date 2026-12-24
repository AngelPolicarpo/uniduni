// @vitest-environment jsdom
/**
 * O nome que não coube e o "⋯" da linha dizem o que são ao passar o mouse, como na lista de canais
 * e na de membros (§6, Tooltip; §18, nome longo).
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { DmConversationItem } from "../../../ipc/dto";
import { useDmStore } from "../../../store/dmStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { DmConversationView } from "../DmConversationView";
import { DmList } from "../DmList";

const NOME = "Maria Eduarda de Albuquerque";
const PREVIA = "Chegou a versão nova do orçamento, te mando aqui";
const par = { key: "bb".repeat(32), displayName: NOME, handle: "@bia", avatarColor: 3 };
const conversa = (extra: Partial<DmConversationItem> = {}): DmConversationItem => ({
  conversationId: "c1",
  peer: par,
  state: "accepted",
  sync: "synced",
  unread: { count: 0 },
  lastMessage: { ordSum: 1, ts: 1, excerpt: PREVIA, author: par },
  ...extra,
});

/** O jsdom não faz layout: diz quais textos não couberam na linha. */
const naoCabe = (...textos: string[]) =>
  vi
    .spyOn(HTMLElement.prototype, "scrollWidth", "get")
    .mockImplementation(function (this: HTMLElement) {
      return textos.includes(this.textContent ?? "") ? 300 : 0;
    });

/** O que a dica diz depois de meio segundo com o mouse em cima. */
function dicaDe(botao: HTMLElement) {
  fireEvent.pointerEnter(botao);
  act(() => void vi.advanceTimersByTime(600));
  return screen.queryByRole("tooltip")?.textContent;
}
const linha = () => screen.getByRole("button", { name: new RegExp(`${NOME}.*@bia|Duda.*@bia`) });

beforeEach(() => {
  vi.useFakeTimers();
  useDmStore.setState(useDmStore.getInitialState(), true);
  useSettingsStore.setState(useSettingsStore.getInitialState(), true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each(["accepted", "pending-in"] as const)("o nome cortado aparece inteiro (%s)", (state) => {
  naoCabe(NOME);
  useDmStore.setState({ conversas: [conversa({ state })] });
  render(<DmList />);
  expect(dicaDe(linha())).toBe(NOME);
});

it("a prévia cortada não repete um nome que já se lê", () => {
  naoCabe(PREVIA);
  useDmStore.setState({ conversas: [conversa()] });
  render(<DmList />);
  expect(dicaDe(linha())).toBeUndefined();
});

it("com nome dado por mim, a dica diz o que a pessoa usa, na lista e no cabeçalho", () => {
  useSettingsStore.setState({ dmNomeDoContato: { c1: "Duda" } });
  useDmStore.setState({ conversas: [conversa()] });
  const { unmount } = render(<DmList />);
  expect(dicaDe(linha())).toBe(`Duda · Nome que a pessoa usa: ${NOME}`);
  unmount();
  render(<DmConversationView conversa={conversa()} onBack={() => {}} />);
  expect(dicaDe(screen.getByRole("button", { name: /^Sobre Duda/ }))).toBe(`Duda · Nome que a pessoa usa: ${NOME}`);
});

it("o pedido enviado diz a frase inteira num balão só", () => {
  useDmStore.setState({ conversas: [conversa({ state: "pending-out" })] });
  render(<DmList />);
  expect(dicaDe(linha())).toBe(`${NOME} · Pedido enviado · aguardando resposta`);
  expect(linha().querySelector("[title]")).toBeNull();
});

it("o \"⋯\" diz o que abre", () => {
  useDmStore.setState({ conversas: [conversa()] });
  render(<DmList />);
  expect(dicaDe(screen.getByRole("button", { name: `Opções da conversa com ${NOME}` }))).toBe("Opções da conversa");
});
