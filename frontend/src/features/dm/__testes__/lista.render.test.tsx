// @vitest-environment jsdom
/** A lista de conversas (U-33): ordem, data, estado de cada linha, teclado, carregando e erro. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { DmConversationItem, DmPeerRef } from "../../../ipc/dto";
import { useDmStore } from "../../../store/dmStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useSettingsStore } from "../../../store/settingsStore";

vi.mock("../../../live/dm", async (original) => ({
  ...(await original<typeof import("../../../live/dm")>()),
  abrirConversa: vi.fn(async () => undefined),
  aceitarConversa: vi.fn(async () => undefined),
  sincronizarConversas: vi.fn(async () => undefined),
}));

import { abrirConversa, aceitarConversa, sincronizarConversas } from "../../../live/dm";
import { DmList } from "../DmList";

const EU = "aa".repeat(32);
const DIA = 86_400_000;
const eu: DmPeerRef = { key: EU, displayName: "Ana", handle: "@ana", avatarColor: 1 };
const pessoa = (n: string, displayName: string): DmPeerRef => ({
  key: n.repeat(64),
  displayName,
  handle: `@${displayName.toLowerCase()}`,
  avatarColor: 3,
});
const bia = pessoa("b", "Bia");
const caio = pessoa("c", "Caio");
const dora = pessoa("d", "Dora");

function conversa(peer: DmPeerRef, extra: Partial<DmConversationItem> = {}): DmConversationItem {
  return {
    conversationId: `id-${peer.displayName}`,
    peer,
    state: "accepted",
    sync: "synced",
    unread: { count: 0 },
    ...extra,
  };
}
const ultima = (ordSum: number, ts: number, excerpt: string, author: DmPeerRef) => ({ ordSum, ts, excerpt, author });

const inicial = { dm: useDmStore.getState(), ajustes: useSettingsStore.getState(), eu: useIdentityStore.getState() };
beforeEach(() => {
  useDmStore.setState(inicial.dm, true);
  useSettingsStore.setState(inicial.ajustes, true);
  useIdentityStore.setState({ ...inicial.eu, identity: { id: EU, publicKey: EU, displayName: "Ana" } as never });
  vi.mocked(sincronizarConversas).mockClear();
});
afterEach(cleanup);

const linhas = () => screen.getAllByRole("button", { name: /^(Bia|Caio)/ });

it("a prévia aparece sem os sinais do markdown, como a citação", () => {
  useDmStore.getState().setConversas([
    conversa(bia, { lastMessage: ultima(1, Date.now(), "leva a **trena** e a [planta](https://exemplo.org/p)", eu) }),
  ]);
  render(<DmList />);
  expect(linhas()[0]?.textContent).toContain("Você: leva a trena e a planta");
});

describe("a ordem e a data da lista", () => {
  it("a mais recente vem primeiro, mesmo sendo a conversa mais curta", () => {
    // `ordSum` é posição dentro da conversa: a longa e parada tem o maior.
    useDmStore.getState().setConversas([
      conversa(bia, { lastMessage: ultima(900, Date.now() - 40 * DIA, "até mais", bia) }),
      conversa(caio, { lastMessage: ultima(3, Date.now() - 60_000, "cheguei", caio) }),
    ]);
    render(<DmList />);
    expect(linhas().map((l) => l.textContent?.slice(0, 3))).toEqual(["Cai", "Bia"]);
  });

  it("a mensagem de outro dia não aparece só com a hora", () => {
    useDmStore.getState().setConversas([
      conversa(bia, { lastMessage: ultima(1, new Date(2020, 2, 12, 12, 0).getTime(), "oi", bia) }),
    ]);
    render(<DmList />);
    expect(linhas()[0]?.textContent).toContain("12 mar 2020");
    expect(linhas()[0]?.textContent).not.toContain("12:00");
  });
});

describe("o estado de cada linha", () => {
  it("bloqueada e silenciada estão escritas, não só apagadas (§5.4)", () => {
    useSettingsStore.getState().setDmMuted("id-Caio", true);
    useDmStore.getState().setConversas([
      conversa(bia, { state: "blocked", lastMessage: ultima(1, 1, "ei", bia) }),
      conversa(caio, { unread: { count: 1 }, lastMessage: ultima(1, 0, "oi", caio) }),
    ]);
    render(<DmList />);
    const [linhaCaio] = linhas();
    expect(linhas()).toHaveLength(1);
    expect(within(linhaCaio!).getByRole("img", { name: "Silenciada" })).toBeTruthy();
    expect(within(linhaCaio!).getByText("1 mensagem não lida")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Contatos bloqueados" }));
    expect(linhas()).toHaveLength(1);
    expect(within(linhas()[0]!).getByText("Bloqueada")).toBeTruthy();
  });

  it("a minha última mensagem diz que é minha", () => {
    useDmStore.getState().setConversas([
      conversa(bia, { lastMessage: ultima(2, 1, "levo a trena", eu) }),
      conversa(caio, { lastMessage: ultima(1, 0, "traz a trena", caio) }),
    ]);
    render(<DmList />);
    expect(screen.getByText("Você: levo a trena")).toBeTruthy();
    expect(screen.getByText("traz a trena")).toBeTruthy();
  });
});

describe("teclado e menu", () => {
  it("as setas andam pelas linhas sem passar pelos botões do meio", () => {
    useDmStore.getState().setConversas([
      conversa(bia, { lastMessage: ultima(1, 2, "oi", bia) }),
      conversa(caio, { lastMessage: ultima(1, 1, "oi", caio) }),
    ]);
    render(<DmList />);
    const [primeira, segunda] = linhas();
    primeira!.focus();
    fireEvent.keyDown(primeira!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(segunda);
    fireEvent.keyDown(segunda!, { key: "Home" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Notas" }));
  });

  it("o \"⋯\" da linha abre o mesmo menu do botão direito", () => {
    useDmStore.getState().setConversas([conversa(bia)]);
    render(<DmList />);
    fireEvent.click(screen.getByRole("button", { name: "Opções da conversa com Bia" }));
    const menu = screen.getByRole("menu", { name: "Ações da conversa com Bia" });
    expect(within(menu).getByRole("menuitem", { name: "Bloquear" })).toBeTruthy();
  });
});

const conhecidas = [
  conversa(bia, { lastMessage: ultima(1, 2, "oi", bia) }),
  conversa(caio, { lastMessage: ultima(1, 1, "oi", caio) }),
];
/** O pedido da Dora em cima, depois Bia e Caio; o Tab entra pelo cabeçalho e sai em "depois". */
function montar(ativa: string | null) {
  useDmStore.setState({ ativa });
  useDmStore.getState().setConversas([conversa(dora, { state: "pending-in" }), ...conhecidas]);
  render(<><DmList /><button type="button">depois</button></>);
  screen.getByRole("button", { name: "Salas e categorias" }).focus();
}
const foco = () => {
  const el = document.activeElement as HTMLElement;
  // O corpo contém todas as linhas: sem isto, foco perdido passava por foco na primeira.
  if (el === document.body) return "(corpo)";
  return el.getAttribute("aria-label") ?? el.querySelector("[data-nome]")?.textContent ?? el.textContent;
};
async function andar(user: ReturnType<typeof userEvent.setup>, tecla: string, vezes: number) {
  const vistos = [];
  for (let i = 0; i < vezes; i++) {
    await user.keyboard(`{${tecla}}`);
    vistos.push(foco());
  }
  return vistos;
}

describe("uma parada de Tab na lista inteira (§6, emenda de 2026-12-23)", () => {
  it("o Tab entra na conversa aberta, passa pelo “⋯” dela e sai", async () => {
    const user = userEvent.setup();
    montar("id-Caio");
    expect(await andar(user, "Tab", 4)).toEqual(["Buscar conversas", "Caio", "Opções da conversa com Caio", "depois"]);
  });

  it("sem conversa aberta entra pela primeira linha, e as ações do pedido ficam a um Tab dele", async () => {
    const user = userEvent.setup();
    montar(null);
    expect(await andar(user, "Tab", 2)).toEqual(["Buscar conversas", "Notas"]);
    expect(await andar(user, "ArrowDown", 1)).toEqual(["Dora"]);
    expect(await andar(user, "Tab", 4)).toEqual(["Aceitar", "Recusar", "Bloquear", "depois"]);
  });

  it("as setas passam pelo pedido e pelas conversas na ordem da tela, também a partir de uma ação", async () => {
    const user = userEvent.setup();
    montar(null);
    await andar(user, "Tab", 2);
    await andar(user, "ArrowDown", 1);
    await andar(user, "Tab", 2);
    expect(foco()).toBe("Recusar");
    expect(await andar(user, "ArrowDown", 3)).toEqual(["Bia", "Caio", "Caio"]);
    expect(await andar(user, "ArrowUp", 2)).toEqual(["Bia", "Dora"]);
  });

  it("no menu da linha as setas são do menu, e o Esc volta ao “⋯”", async () => {
    const user = userEvent.setup();
    montar("id-Bia");
    await andar(user, "Tab", 3);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("menuitem"));
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
    await user.keyboard("{Escape}");
    expect(foco()).toBe("Opções da conversa com Bia");
    expect(await andar(user, "ArrowDown", 1)).toEqual(["Caio"]);
  });

  it("abrir outra conversa leva a parada com ela, e a linha que some não tira a lista do Tab", async () => {
    const user = userEvent.setup();
    montar("id-Caio");
    await andar(user, "Tab", 2);
    await user.keyboard("{Home}");
    expect(foco()).toBe("Notas");
    act(() => {
      (document.activeElement as HTMLElement).blur();
      useDmStore.setState({ ativa: "id-Bia" });
    });
    await waitFor(() => expect(linhas().map((l) => l.tabIndex)).toEqual([0, -1]));

    act(() => {
      useDmStore.setState({ ativa: null });
      useDmStore.getState().setConversas([conversa(caio)]);
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Notas" }).tabIndex).toBe(0));
  });
});

it("aceitar um pedido na lista já abre a conversa; recusar e bloquear perguntam antes", () => {
  useDmStore.getState().setConversas([conversa(dora, { state: "pending-in", pendingRecords: 2 })]);
  render(<DmList />);
  fireEvent.click(screen.getByRole("button", { name: "Recusar" }));
  expect(screen.getByRole("dialog", { name: "Recusar o pedido de Dora?" })).toBeTruthy();
  expect(aceitarConversa).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Aceitar" }));
  expect(vi.mocked(aceitarConversa).mock.calls).toEqual([["id-Dora"]]);
  expect(vi.mocked(abrirConversa).mock.calls).toEqual([["id-Dora"]]);
});

describe("a linha que tinha o foco sai do lugar", () => {
  const botao = (name: string) => screen.getByRole("button", { name });
  const fica = (...conversas: DmConversationItem[]) => act(() => useDmStore.getState().setConversas(conversas));

  it("aceito ou bloqueado, o pedido leva o foco para onde a conversa foi", () => {
    montar("id-Caio");
    botao("Aceitar").focus();
    fica(...conhecidas, conversa(dora));
    expect(foco()).toBe("Dora");
    expect((document.activeElement as HTMLElement).tabIndex).toBe(0);
  });

  it("recusado ou esquecida, o foco fica com a linha que tomou o lugar, ou com a última", () => {
    montar("id-Caio");
    botao("Recusar").focus();
    fica(...conhecidas);
    expect(foco()).toBe("Bia");

    botao("Opções da conversa com Caio").focus();
    fica(conhecidas[0]!);
    expect(foco()).toBe("Bia");
  });

  it("só recolhe o foco que se perdeu: quem está numa ação ou já saiu da lista não é puxado", () => {
    montar("id-Caio");
    botao("Recusar").focus();
    fica(conversa(dora, { state: "pending-in", pendingRecords: 2 }), ...conhecidas);
    expect(foco()).toBe("Recusar");
    botao("depois").focus();
    fica(...conhecidas);
    expect(foco()).toBe("depois");

    botao("Opções da conversa com Caio").focus();
    act(() => (document.activeElement as HTMLElement).blur());
    fica(conhecidas[0]!);
    expect(foco()).toBe("(corpo)");
  });
});

describe("carregando, vazia e falhou são três telas", () => {
  it("antes da primeira resposta não se diz que não há conversa", () => {
    render(<DmList />);
    expect(screen.getByRole("status", { name: "Carregando as conversas" })).toBeTruthy();
    expect(screen.queryByText("Nenhuma conversa ainda")).toBeNull();
  });

  it("a consulta que falhou oferece tentar de novo, e não apaga a lista que já havia", () => {
    useDmStore.getState().listaFalhou();
    const { unmount } = render(<DmList />);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(sincronizarConversas).toHaveBeenCalledOnce();
    unmount();

    useDmStore.getState().setConversas([conversa(bia)]);
    useDmStore.getState().listaFalhou();
    render(<DmList />);
    expect(linhas()).toHaveLength(1);
  });

  it("lista vazia de verdade diz que está vazia", () => {
    useDmStore.getState().setConversas([]);
    render(<DmList />);
    expect(screen.getByText("Nenhuma conversa ainda")).toBeTruthy();
  });
});
