// @vitest-environment jsdom
/**
 * O botão de conversas no rail (B63) e o interruptor geral de notificações, que governa selo e som
 * (`backend-v2.md` §15.4, emenda de 2026-09-09): desligado, o contador daqui continuava aceso.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import type { DmConversationItem, DmConvState } from "../../../ipc/dto";
import { useDmStore } from "../../../store/dmStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { DmRailButton } from "../DmRailButton";

const conversa = (id: string, naoLidas: number, state: DmConvState = "accepted"): DmConversationItem => ({
  conversationId: id,
  peer: { key: id, displayName: id, handle: `@${id}`, avatarColor: 0 },
  state,
  sync: "synced",
  unread: { count: naoLidas },
});

/** O que o desenho mostra e o que o leitor de tela ouve. */
function montar(ligadas: boolean, ...conversas: DmConversationItem[]) {
  useSettingsStore.setState({ notificationsEnabled: ligadas });
  useDmStore.setState({ conversas });
  const { container } = render(<DmRailButton />);
  return {
    numero: container.querySelector(".tabular-nums")?.textContent,
    traco: container.querySelector(".left-0")?.classList.contains("h-2"),
    nome: screen.getByRole("button", { name: /^Conversas diretas/ }).getAttribute("aria-label"),
  };
}

beforeEach(() => {
  useDmStore.setState(useDmStore.getInitialState(), true);
  useSettingsStore.setState(useSettingsStore.getInitialState(), true);
});
afterEach(cleanup);

it("ligadas: o número soma mensagens e pedidos, e o nome diz o que é cada um", () => {
  expect(montar(true, conversa("a", 1), conversa("b", 3), conversa("p", 0, "pending-in"))).toEqual({
    numero: "5",
    traco: true,
    nome: "Conversas diretas, 4 mensagens não lidas, 1 pedido",
  });
});

it("um pedido conta como um, tenha quantas mensagens tiver", () => {
  expect(montar(true, conversa("p", 2, "pending-in"))).toEqual({
    numero: "1",
    traco: true,
    nome: "Conversas diretas, 1 pedido",
  });
});

it("desligadas: mensagem nova não deixa número nem traço, como na comunidade", () => {
  expect(montar(false, conversa("a", 7))).toEqual({
    numero: undefined,
    traco: false,
    nome: "Conversas diretas",
  });
});

it("desligadas, o pedido perde o número e fica com o traço: não pode ficar invisível (§31.9 regra 4)", () => {
  expect(montar(false, conversa("a", 7), conversa("p", 2, "pending-in"), conversa("q", 0, "pending-in"))).toEqual({
    numero: undefined,
    traco: true,
    nome: "Conversas diretas, 2 pedidos",
  });
});
