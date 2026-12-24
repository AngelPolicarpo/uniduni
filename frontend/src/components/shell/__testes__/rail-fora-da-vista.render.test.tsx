// @vitest-environment jsdom
/**
 * O rail com mais comunidades do que cabem. Uma menção numa comunidade rolada para fora da vista
 * não deixava pista, nem de que havia mais ícones além da borda.
 */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Channel, Community } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { CommunityRail } from "../CommunityRail";
import { maisPertoChamando, medirForaDaVista } from "../foraDaVista";

const PASSO = 60;
const ALTURA = 3 * PASSO;
let rolado = 0;

/** O jsdom não faz layout: cada ícone ocupa um passo, e a janela mostra três. */
function comLayout() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.dataset["mencoes"] === undefined) return new DOMRect(0, 0, 72, ALTURA);
    const irmaos = [...this.parentElement!.children];
    return new DOMRect(0, irmaos.indexOf(this) * PASSO - rolado, 72, PASSO);
  });
  vi.spyOn(HTMLElement.prototype, "scrollTop", "get").mockImplementation(() => rolado);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(ALTURA);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(8 * PASSO);
}

const inicial = { comunidade: useCommunityStore.getState(), ajustes: useSettingsStore.getState() };
const irAte = vi.fn();

/** Oito comunidades; `chegou` diz o que há em cada uma, pelo índice. */
function montar(chegou: Record<number, { naoLidas?: number; mencoes?: number }>) {
  const ids = Array.from({ length: 8 }, (_, i) => `c${i}`);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: Object.fromEntries(
        ids.map((id) => [id, { id, name: id, iconColor: "accent", hostPeerId: "h", categoryIds: [`k${id}`], roleIds: [], connectionHealth: { hostStatus: "online" } } as unknown as Community]),
      ),
      categories: Object.fromEntries(ids.map((id) => [`k${id}`, { id: `k${id}`, communityId: id, name: "Geral", channelIds: [`t${id}`], collapsed: false }])),
      channels: Object.fromEntries(
        ids.map((id, i) => [`t${id}`, { id: `t${id}`, communityId: id, categoryId: `k${id}`, type: "text", name: "geral", unreadCount: chegou[i]?.naoLidas ?? 0, pendingMentions: chegou[i]?.mencoes ?? 0 } as unknown as Channel]),
      ),
      order: ids,
    },
    joinedCommunityIds: ids,
    activeCommunityId: "c0",
  });
  const { container } = render(<CommunityRail />);
  const lista = container.querySelector<HTMLElement>("[data-mencoes]")!.parentElement!;
  const rolarAte = (y: number) => {
    rolado = y;
    fireEvent.scroll(lista);
  };
  const atalhos = () => [...container.querySelectorAll<HTMLButtonElement>("[aria-hidden] > button")];
  return { lista, rolarAte, atalhos };
}

beforeEach(() => {
  rolado = 0;
  useCommunityStore.setState(inicial.comunidade, true);
  useSettingsStore.setState(inicial.ajustes, true);
  HTMLElement.prototype.scrollIntoView = irAte;
  irAte.mockClear();
  comLayout();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
});

describe("o que a lista esconde", () => {
  it("conta de cada lado só o que está fora da vista", () => {
    const { lista, rolarAte } = montar({ 0: { mencoes: 2 }, 3: { mencoes: 9 }, 7: { naoLidas: 1 } });
    expect(medirForaDaVista(lista)).toEqual({
      acima: { mais: false, naoLida: false, mencoes: 0 },
      abaixo: { mais: true, naoLida: true, mencoes: 9 },
    });
    rolarAte(2 * PASSO);
    expect(medirForaDaVista(lista)).toEqual({
      acima: { mais: true, naoLida: true, mencoes: 2 },
      abaixo: { mais: true, naoLida: true, mencoes: 0 },
    });
  });

  it("o atalho leva ao mais perto, e menção vem antes de não lida", () => {
    const { lista, rolarAte } = montar({ 0: { mencoes: 1 }, 1: { mencoes: 1 }, 2: { naoLidas: 4 } });
    rolarAte(4 * PASSO);
    const nome = (el?: HTMLElement) => el?.querySelector("button")?.getAttribute("aria-label");
    expect(nome(maisPertoChamando(lista, "acima"))).toMatch(/^c1,/);
    expect(maisPertoChamando(lista, "abaixo")).toBeUndefined();
  });
});

describe("o rail", () => {
  it("mostra o número do que ficou para cima, e o clique vai até lá", () => {
    const { rolarAte, atalhos } = montar({ 0: { mencoes: 2 }, 1: { mencoes: 1 } });
    expect(atalhos()).toHaveLength(0);
    act(() => rolarAte(3 * PASSO));
    expect(atalhos().map((b) => b.textContent)).toEqual(["3"]);
    irAte.mockClear();
    fireEvent.click(atalhos()[0]!);
    expect(irAte).toHaveBeenCalledOnce();
  });

  it("comunidade em \"Não notificar\" não chama de fora da vista", () => {
    useSettingsStore.setState({ notificationsEnabled: true, notificationByCommunity: { c0: "none" } });
    const { rolarAte, atalhos } = montar({ 0: { mencoes: 2, naoLidas: 5 } });
    act(() => rolarAte(3 * PASSO));
    expect(atalhos()).toHaveLength(0);
  });

  it("traz a comunidade aberta para a vista quando ela muda", () => {
    montar({});
    irAte.mockClear();
    act(() => useCommunityStore.getState().setActiveCommunity("c7"));
    expect((irAte.mock.contexts[0] as HTMLElement).querySelector("button")?.getAttribute("aria-label")).toBe("c7");
  });
});
