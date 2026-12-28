// @vitest-environment jsdom
/**
 * O painel de busca do texto ao destino (§8, 1.2): quem o resultado mostra, o que o Enter faz
 * com cada tipo, o que a tela diz quando não há resposta, e o foco, que mora no campo.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import type { Channel, Community, Member } from "../../../domain/types";
import { api } from "../../../ipc/api";
import type { SearchResult } from "../../../ipc/dto";
import { IpcCommandError } from "../../../ipc/frames";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useMessageStore } from "../../../store/messageStore";
import { useUiStore } from "../../../store/uiStore";
import { SearchPanel } from "../SearchPanel";

const comunidade: Community = {
  id: "c", name: "Oficina", iconColor: "accent",
  isFounder: false, memberCount: 2, categoryIds: [], roleIds: [],
  connection: { status: "connected", peers: 2 },
};
const geral: Channel = {
  id: "g", name: "geral", communityId: "c", categoryId: "cat", type: "text",
  unreadCount: 0, pendingMentions: 0, muted: false, speechMode: "free", queueTurnSeconds: 300,
};
const SOFIA = "ab".repeat(32);
const sofia: Member = {
  identityId: SOFIA, communityId: "c", displayName: "Sofia Prado", nickname: "sofi", handle: "@k3f9-2mqa",
  avatarColor: "accent", roleIds: [], joinedAt: "2026-01-01T00:00:00.000Z", presence: "online", banned: false,
};
const VAZIO: SearchResult = { messages: [], channels: [], members: [], partial: false };
const mensagem = (id: string, content: string): SearchResult["messages"][number] => ({
  id, seq: 1, channelId: "g", channelName: "geral", authorKeyHex: SOFIA, content, snippet: "",
  authorTs: 1_700_000_000_000, hostTs: 1_700_000_000_000, clockSkewed: false, editedAt: null, pinned: false, threadId: null,
});

const abrirCanal = vi.fn();
const entrarNaVoz = vi.fn();

function buscar(texto: string, community = comunidade): HTMLElement {
  useUiStore.getState().openSearch("community");
  render(
    <SearchPanel community={community} activeChannel={geral} onSelectChannel={abrirCanal} onJoinVoice={entrarNaVoz} />,
  );
  const campo = screen.getByRole("combobox");
  if (texto !== "") fireEvent.change(campo, { target: { value: texto } });
  return campo;
}

beforeEach(() => {
  useCommunityStore.setState({
    remote: { ...ESPELHO_VAZIO, channels: { g: geral }, membersByCommunity: { c: [sofia] } },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  abrirCanal.mockReset();
  entrarNaVoz.mockReset();
  useCommunityStore.setState(useCommunityStore.getInitialState(), true);
  useUiStore.setState(useUiStore.getInitialState(), true);
  useMessageStore.setState(useMessageStore.getInitialState(), true);
});

describe("o que o Enter faz com cada resultado", () => {
  it("canal de voz entra na chamada; antes virava um canal de texto com campo de escrever", async () => {
    vi.spyOn(api, "search").mockResolvedValue({
      ...VAZIO, channels: [{ id: "v", name: "Estúdio", type: 1, categoryId: "cat" }],
    });
    const campo = buscar("estúdio");
    expect((await screen.findByRole("option")).textContent).toContain("Canal de voz");
    fireEvent.keyDown(campo, { key: "Enter" });
    expect(entrarNaVoz).toHaveBeenCalledExactlyOnceWith("v");
    expect(abrirCanal).not.toHaveBeenCalled();
    expect(useUiStore.getState().searchScope).toBeNull();
  });

  it("mensagem fora das 50 mais novas é trazida para o canal antes do salto", async () => {
    vi.spyOn(api, "search").mockResolvedValue({ ...VAZIO, messages: [mensagem("antiga", "a gráfica fechou")] });
    const dto = (id: string, seq: number) => ({
      id, seq, channelId: "g", content: id, author: { key: SOFIA, displayName: "Sofia", handle: "@k3f9-2mqa" },
      authorTs: seq, hostTs: seq, mentions: { identityKeys: [], roleIds: [], everyone: false }, reactions: [],
    });
    const paginas = vi.spyOn(api, "messages").mockImplementation((async ({ cursor }: { cursor?: string }) =>
      cursor === undefined
        ? { messages: [dto("nova", 90)], hasMore: true, nextCursor: "p2", replication: "synced" }
        : { messages: [dto("antiga", 10)], hasMore: false, replication: "synced" }) as never);
    vi.spyOn(api, "threadUnread").mockResolvedValue({ items: [], hasMore: false } as never);

    const campo = buscar("gráfica");
    await screen.findByRole("option");
    fireEvent.keyDown(campo, { key: "Enter" });
    await waitFor(() => expect(useUiStore.getState().searchScope).toBeNull());
    expect(paginas).toHaveBeenCalledTimes(2);
    expect(abrirCanal).toHaveBeenCalledExactlyOnceWith("g");
    expect(useUiStore.getState().highlightedMessageId).toBe("antiga");
  });

  it("voltar a digitar desiste da mensagem que ainda estava chegando", async () => {
    vi.spyOn(api, "search").mockResolvedValue({ ...VAZIO, messages: [mensagem("antiga", "a gráfica fechou")] });
    let responder: (v: never) => void = () => {};
    vi.spyOn(api, "messages").mockReturnValue(new Promise((r) => (responder = r)) as never);
    const campo = buscar("gráfica");
    await screen.findByRole("option");
    fireEvent.keyDown(campo, { key: "Enter" });
    fireEvent.change(campo, { target: { value: "gráficas" } });
    await act(async () => responder({ messages: [], hasMore: false, replication: "synced" } as never));
    expect(abrirCanal).not.toHaveBeenCalled();
    expect(useUiStore.getState().searchScope).toBe("community");
  });
});

describe("quem o resultado mostra", () => {
  it.each([["@k3f9"], ["prado"], ["sofi"]])("acha a pessoa por %s, com o identificador à vista", async (texto) => {
    // O núcleo só procura no apelido; o nome e o identificador são do roster.
    vi.spyOn(api, "search").mockResolvedValue(VAZIO);
    buscar(texto);
    const opcao = await screen.findByRole("option");
    expect(opcao.textContent).toContain("sofi");
    expect(opcao.textContent).toContain("Sofia Prado");
    expect(opcao.textContent).toContain("@k3f9-2mqa");
  });

  it("a mensagem só com anexo diz o nome do arquivo", async () => {
    vi.spyOn(api, "search").mockResolvedValue({ ...VAZIO, messages: [mensagem("m1", "")] });
    vi.spyOn(api, "message").mockResolvedValue({ attachment: { name: "mapa.pdf" } } as never);
    buscar("mapa");
    expect(await screen.findByText("mapa.pdf")).toBeTruthy();
  });
});

describe("o que a tela diz sem resultado", () => {
  it("com uma letra só, pede mais uma em vez de afirmar que não há nada", () => {
    const search = vi.spyOn(api, "search");
    buscar("a");
    expect(screen.getByText("Digite pelo menos duas letras")).toBeTruthy();
    expect(search).not.toHaveBeenCalled();
  });

  it("a falha se explica sem código, e tentar de novo pergunta outra vez", async () => {
    const search = vi
      .spyOn(api, "search")
      .mockRejectedValueOnce(new IpcCommandError({ code: "E_INTERNAL", message: "x" } as never))
      .mockResolvedValue({ ...VAZIO, messages: [mensagem("m1", "a gráfica fechou")] });
    const campo = buscar("gráfica");
    fireEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }));
    expect(document.body.textContent).not.toMatch(/E_INTERNAL|Nada encontrado/);
    expect(await screen.findByRole("option")).toBeTruthy();
    expect(search).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(campo);
  });

  it("diz por que pode faltar resultado: ninguém online, ou o histórico ainda chegando", async () => {
    const search = vi.spyOn(api, "search").mockResolvedValue({ ...VAZIO, partial: true, partialReason: "offline" });
    buscar("gráfica", { ...comunidade, connection: { status: "alone", peers: 0 } });
    expect(
      await screen.findByText("Buscando só no histórico salvo neste computador. Ninguém mais de Oficina está online agora."),
    ).toBeTruthy();
    cleanup();
    search.mockResolvedValue({ ...VAZIO, partial: true, partialReason: "catching-up" });
    buscar("gráfica");
    expect(await screen.findByText("O histórico ainda está chegando. Podem aparecer mais resultados.")).toBeTruthy();
  });
});

it("limpar o campo e escolher um filtro devolvem o foco ao campo, onde as setas funcionam", async () => {
  vi.spyOn(api, "search").mockResolvedValue(VAZIO);
  const campo = buscar("gráfica");
  fireEvent.click(screen.getByRole("button", { name: "Limpar busca" }));
  expect(document.activeElement).toBe(campo);
  fireEvent.click(screen.getByRole("button", { name: "Autor" }));
  fireEvent.click(screen.getByRole("option", { name: /sofi/ }));
  expect(screen.getByRole("button", { name: "Autor: sofi" })).toBeTruthy();
  expect(document.activeElement).toBe(campo);
  expect(await screen.findByText("Nada encontrado com estes filtros")).toBeTruthy();
});

it("Esc dentro da escolha de autor fecha só a escolha", () => {
  buscar("");
  fireEvent.click(screen.getByRole("button", { name: "Autor" }));
  fireEvent.keyDown(screen.getByRole("option", { name: /sofi/ }), { key: "Escape" });
  expect(screen.queryByRole("option", { name: /sofi/ })).toBeNull();
  expect(useUiStore.getState().searchScope).toBe("community");
});
