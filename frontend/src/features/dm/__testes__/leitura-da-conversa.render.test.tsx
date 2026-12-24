// @vitest-environment jsdom
/**
 * Ler uma conversa direta (U-33, emenda de 2026-12-10): "a mensagem da conversa direta tem a
 * anatomia inteira do canal".
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { DmConversationItem, DmMessageDto, DmPeerRef } from "../../../ipc/dto";
import { useDmStore } from "../../../store/dmStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useUiStore } from "../../../store/uiStore";

vi.mock("../../../live/dm", async (original) => ({
  ...(await original<typeof import("../../../live/dm")>()),
  carregarMensagens: vi.fn(async () => true),
  carregarAnexo: vi.fn(async () => undefined),
  carregarComplemento: vi.fn(async () => undefined),
  apagarMensagem: vi.fn(async () => undefined),
  editarMensagem: vi.fn(async () => true),
  reagir: vi.fn(async () => undefined),
}));

import { carregarComplemento, carregarMensagens, editarMensagem, reagir } from "../../../live/dm";
import { DmMessageList } from "../DmMessageList";

const EU = "aa".repeat(32);
const PAR = "bb".repeat(32);
const CONVERSA = "cc".repeat(32);
const par: DmPeerRef = { key: PAR, displayName: "Bia", handle: "@bbbb-bbbb", avatarColor: 3 };
const eu: DmPeerRef = { key: EU, displayName: "Ana", handle: "@aaaa-aaaa", avatarColor: 1 };

/** 7 dez 2026, 12:00 em São Paulo; cada `ordSum` é um minuto. */
const BASE = Date.UTC(2026, 11, 7, 15, 0);

function mensagem(ordSum: number, autor: DmPeerRef, content: string, extra: Partial<DmMessageDto> = {}): DmMessageDto {
  return {
    id: `m${ordSum}`,
    ordSum,
    conversationId: CONVERSA,
    author: autor,
    content,
    ts: BASE + ordSum * 60_000,
    clockSkewed: false,
    ackAhead: false,
    hasAttachment: false,
    deleted: false,
    ...extra,
  } as DmMessageDto;
}

const inicial = {
  dm: useDmStore.getState(),
  identidade: useIdentityStore.getState(),
  ui: useUiStore.getState(),
};

function mostrar(mensagens: DmMessageDto[], pagina: { temMais?: boolean; somenteLeitura?: boolean } = {}) {
  useDmStore.setState({
    conversas: [
      { conversationId: CONVERSA, peer: par, state: "accepted", sync: "synced", unread: { count: 0 } } as DmConversationItem,
    ],
    ativa: CONVERSA,
    porConversa: {
      [CONVERSA]: {
        mensagens,
        temMais: pagina.temMais ?? false,
        ...(pagina.temMais === true ? { cursorAnterior: "antes" } : {}),
        recarregando: false,
      },
    },
  });
  return render(
    <DmMessageList
      conversationId={CONVERSA}
      nomeDe={(autor) => autor.displayName}
      onResponder={() => {}}
      onAbrirPar={() => {}}
      somenteLeitura={pagina.somenteLeitura ?? false}
    />,
  );
}

const linha = (id: string) => document.querySelector<HTMLElement>(`[data-mensagem="${id}"]`)!;

beforeEach(() => {
  vi.clearAllMocks();
  useDmStore.setState(inicial.dm, true);
  useUiStore.setState(inicial.ui, true);
  useIdentityStore.setState({
    ...inicial.identidade,
    identity: { id: EU, handle: "@aaaa-aaaa", displayName: "Ana", publicKey: EU } as never,
  });
});
afterEach(cleanup);

describe("o começo da conversa", () => {
  it("toda carregada: o topo traz a pessoa e diz que ali é o início", () => {
    mostrar([mensagem(1, par, "oi")]);
    const titulo = screen.getByRole("heading", { name: "Bia" });
    expect(titulo.parentElement?.textContent).toContain("Este é o início da conversa de vocês.");
  });

  it("com página anterior a carregar, não afirma que é o início", () => {
    mostrar([mensagem(60, par, "oi")], { temMais: true });
    expect(screen.queryByText(/Este é o início/)).toBeNull();
  });
});

describe("carregar o histórico (§9 2.1)", () => {
  const lista = () => linha("m60").closest(".overflow-y-auto")!;

  it("rolar até perto do topo pede a página anterior uma vez, com esqueleto; a falha oferece tentar de novo", async () => {
    let responder!: (ok: boolean) => void;
    vi.mocked(carregarMensagens).mockImplementation(() => new Promise((r) => { responder = r; }));
    mostrar([mensagem(60, par, "oi")], { temMais: true });
    expect(screen.getByRole("button", { name: "Carregar mensagens anteriores" })).toBeTruthy();
    fireEvent.scroll(lista());
    fireEvent.scroll(lista());
    expect(vi.mocked(carregarMensagens).mock.calls).toEqual([[CONVERSA, "antes"]]);
    expect(screen.getByRole("status", { name: "Carregando mensagens anteriores" })).toBeTruthy();

    await act(async () => responder(false));
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível carregar as mensagens anteriores.");
    // Rolar não insiste sozinho no que acabou de falhar.
    fireEvent.scroll(lista());
    expect(carregarMensagens).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(carregarMensagens).toHaveBeenCalledTimes(2);
    await act(async () => responder(true));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("a mesma anatomia do canal (U-33, §9 2.1)", () => {
  const DIA = 24 * 60;
  const divisores = () => screen.getAllByRole("separator").map((d) => d.textContent);

  it("separa os dias e carimba com a data, não só com a hora", () => {
    vi.useFakeTimers({ now: BASE + 2 * DIA * 60_000, toFake: ["Date"] });
    mostrar([mensagem(1, par, "primeira"), mensagem(2, par, "segunda"), mensagem(DIA + 1, par, "no outro dia")]);
    expect(divisores()).toEqual(["segunda-feira, 7 de dezembro", "Ontem"]);
    // O dia que vira também abre um bloco, com o autor de novo.
    expect(screen.getAllByText(/^(7 dez|ontem) \d\d:\d\d$/)).toHaveLength(2);
    vi.useRealTimers();
  });

  it("o horário incoerente não abre um dia fora do lugar", () => {
    mostrar([
      mensagem(1, par, "a"),
      mensagem(2, par, "b", { ts: BASE - 9 * DIA * 60_000, clockSkewed: true }),
      mensagem(3, par, "c"),
    ]);
    expect(divisores()).toHaveLength(1);
  });

  it("o texto passa pelo renderizador do canal: negrito, código e link que se clica", () => {
    mostrar([mensagem(1, par, "ficou **ótimo**, veja https://exemplo.org/a")]);
    expect(screen.getByText("ótimo").tagName).toBe("STRONG");
    expect(screen.getByRole("link", { name: /exemplo\.org/ }).getAttribute("href")).toBe("https://exemplo.org/a");
  });

  it("o identificador não se repete em cada mensagem: fica no `title` do nome", () => {
    mostrar([mensagem(1, par, "oi")]);
    expect(document.body.textContent).not.toContain("@bbbb-bbbb");
    expect(screen.getByRole("button", { name: "Bia" }).title).toBe("@bbbb-bbbb");
  });

  it("\"Entregue\" vale para o que veio antes, então só a última entregue diz; a não entregue sempre diz", () => {
    const entregue = { delivery: "delivered" } as const;
    const escrita = { delivery: "written" } as const;
    mostrar([
      mensagem(1, eu, "a", entregue),
      mensagem(2, eu, "b", entregue),
      mensagem(3, eu, "c", escrita),
      mensagem(4, eu, "d", escrita),
    ]);
    const rotulos = [1, 2, 3, 4].map((n) => /Entregue|Não entregue/.exec(linha(`m${n}`).textContent ?? "")?.[0]);
    expect(rotulos).toEqual([undefined, "Entregue", "Não entregue", "Não entregue"]);
  });

  it("editar usa o editor do canal: Esc cancela, Enter salva, e a edição recusada fica no campo", async () => {
    mostrar([mensagem(1, eu, "olá")]);
    const editar = () => {
      fireEvent.contextMenu(linha("m1"), { clientX: 10, clientY: 10 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Editar mensagem" }));
      return screen.getByRole("textbox", { name: "Editar mensagem" });
    };
    fireEvent.keyDown(editar(), { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    const campo = editar() as HTMLTextAreaElement;
    fireEvent.change(campo, { target: { value: "olá!" } });
    vi.mocked(editarMensagem).mockResolvedValueOnce(false);
    await act(async () => void fireEvent.keyDown(campo, { key: "Enter" }));
    expect(campo.isConnected && campo.value).toBe("olá!");
    await act(async () => void fireEvent.keyDown(campo, { key: "Enter" }));
    expect(editarMensagem).toHaveBeenLastCalledWith(CONVERSA, "m1", "olá!");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("Enter duas vezes ao salvar escreve uma edição só", async () => {
    mostrar([mensagem(1, eu, "olá")]);
    fireEvent.contextMenu(linha("m1"), { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Editar mensagem" }));
    const campo = screen.getByRole("textbox", { name: "Editar mensagem" }) as HTMLTextAreaElement;
    fireEvent.change(campo, { target: { value: "olá!" } });
    let responder = (_escrita: boolean) => {};
    vi.mocked(editarMensagem).mockReturnValueOnce(new Promise((ok) => (responder = ok)));
    fireEvent.keyDown(campo, { key: "Enter" });
    fireEvent.keyDown(campo, { key: "Enter" });
    expect(editarMensagem).toHaveBeenCalledTimes(1);
    expect(campo.readOnly).toBe(true);
    // Desistir agora não desfaria nada: a edição já saiu.
    fireEvent.keyDown(campo, { key: "Escape" });
    expect(campo.isConnected).toBe(true);
    await act(async () => responder(true));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("onde não se escreve (bloqueada, pedido, divergida), sobra copiar o texto", () => {
    useDmStore.setState({
      complementos: { m1: { reactions: [{ emoji: "👍", count: 1, mine: false, reactors: [par] }] } },
    });
    mostrar([mensagem(1, eu, "olá")], { somenteLeitura: true });
    expect(screen.queryByRole("button", { name: "Reagir" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Responder" })).toBeNull();
    expect((screen.getByRole("button", { name: /reagiu com 👍/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Copiar texto"]);
  });
});

describe("reações e resposta, que só `query.dmMessage` traz (§31.16.3)", () => {
  it("a linha pede as dela, uma vez por mensagem", () => {
    mostrar([mensagem(1, par, "oi"), mensagem(2, eu, "olá")]);
    expect(vi.mocked(carregarComplemento).mock.calls).toEqual([[CONVERSA, "m1"], [CONVERSA, "m2"]]);
  });

  it("os chips dizem quem reagiu, e clicar no meu tira a reação", () => {
    useDmStore.setState({
      complementos: { m1: { reactions: [
        { emoji: "👍", count: 2, mine: true, reactors: [par, eu] },
        { emoji: "🎉", count: 1, mine: false, reactors: [par] },
      ] } },
    });
    mostrar([mensagem(1, par, "fechado")]);
    const joinha = screen.getByRole("button", { name: /Bia e Ana reagiram com 👍/ });
    expect(joinha.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(joinha);
    expect(reagir).toHaveBeenLastCalledWith(CONVERSA, "m1", "👍", false);
    fireEvent.click(screen.getByRole("button", { name: /Bia reagiu com 🎉/ }));
    expect(reagir).toHaveBeenLastCalledWith(CONVERSA, "m1", "🎉", true);
  });

  it("a resposta cita a original, e quem responde começa um bloco", () => {
    useDmStore.setState({
      complementos: { m3: { reactions: [], replyTo: { messageId: "m1", author: par, excerpt: "que horas?", deleted: false } } },
    });
    mostrar([mensagem(1, par, "que horas?"), mensagem(2, eu, "deixa eu ver"), mensagem(3, eu, "às nove")]);
    expect(linha("m3").textContent).toContain("respondendo aBiaque horas?");
    // O bloco novo repete o autor; a m2 e a m3 são minhas e do mesmo minuto.
    expect(within(linha("m3")).getAllByText("Ana").length).toBeGreaterThan(0);
  });

  it("a original que está na tela manda no trecho: apagada, a citação diz isso", () => {
    useDmStore.setState({
      complementos: { m2: { reactions: [], replyTo: { messageId: "m1", author: par, excerpt: "segredo", deleted: false } } },
    });
    mostrar([mensagem(1, par, "", { content: null, deleted: true }), mensagem(2, eu, "ué")]);
    expect(linha("m2").textContent).toContain("Mensagem apagada");
    expect(document.body.textContent).not.toContain("segredo");
  });
});
