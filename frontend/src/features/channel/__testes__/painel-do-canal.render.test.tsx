// @vitest-environment jsdom
/** Painel do canal (§9 2.1.2): fixados, arquivos e links do canal inteiro, e não só do trecho carregado. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const irAte = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../../live/irAteMensagem", async (original) => ({
  ...(await original<typeof import("../../../live/irAteMensagem")>()),
  useIrAteMensagem: () => ({ indoPara: null, ir: irAte, desistir: () => {} }),
}));

import type { Channel, Community, Role } from "../../../domain/types";
import { api } from "../../../ipc/api";
import type { FileItem, MessageDto, UserRef } from "../../../ipc/dto";
import { mensagem } from "../../../live/adaptadores";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useMessageStore } from "../../../store/messageStore";
import { ChannelInfoPanel } from "../ChannelInfoPanel";

const C = "c1";
const EU = "aa".repeat(32);

const canal = { id: "ch1", communityId: C, categoryId: "cat1", type: "text", name: "portfólio" } as Channel;
const comunidade = { id: C, name: "Estúdio Norte", connectionHealth: { hostStatus: "online" } } as Community;
const CARGO = {
  id: "r1",
  communityId: C,
  name: "Membro",
  position: 1,
  permissions: ["send_messages", "pin_messages"],
} as unknown as Role;

/** Não está na lista de membros: já saiu da comunidade. */
const HELENA = { key: "cc".repeat(32), displayName: "Helena Duarte", handle: "@hq2m-9xkp", avatarColor: 3, collision: false } as unknown as UserRef;

function dto(seq: number, content: string, extra: Partial<MessageDto> = {}): MessageDto {
  const quando = Date.UTC(2026, 10, 7, 12, seq);
  return {
    id: `m${seq}`,
    seq,
    channelId: canal.id,
    author: HELENA,
    content,
    authorTs: quando,
    hostTs: quando,
    clockSkewed: false,
    pinned: true,
    mentions: { identityKeys: [], roleIds: [], everyone: false },
    mentionsMe: false,
    hasAttachment: false,
    deleted: false,
    hiddenByBan: false,
    ...extra,
  };
}

const pagina = <T,>(items: T[], nextCursor?: string) => ({
  items,
  hasMore: nextCursor !== undefined,
  ...(nextCursor !== undefined ? { nextCursor } : {}),
});

const inicial = {
  comunidade: useCommunityStore.getState(),
  mensagens: useMessageStore.getState(),
  identidade: useIdentityStore.getState(),
};

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useMessageStore.setState(inicial.mensagens, true);
  useIdentityStore.setState(inicial.identidade, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      euId: EU,
      channels: { [canal.id]: canal },
      roles: { [CARGO.id]: CARGO },
      membersByCommunity: {
        [C]: [{ identityId: EU, communityId: C, displayName: "Lia", handle: "@lia", avatarColor: "accent", roleIds: [CARGO.id] }],
      },
    },
  } as never);
  useIdentityStore.setState({ identity: { id: EU, displayName: "Lia", avatarColor: "accent" } } as never);
  irAte.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const abrir = () => render(<ChannelInfoPanel community={comunidade} channel={canal} onClose={() => {}} />);

describe("painel do canal", () => {
  it("mostra a fixada que não está no trecho carregado, com o nome de quem já saiu", async () => {
    vi.spyOn(api, "pinned").mockResolvedValue(pagina([dto(3, "As **regras** do canal")]));
    abrir();
    const item = await screen.findByRole("button", { name: /Helena Duarte.*As regras do canal/ });
    fireEvent.click(item);
    expect(irAte).toHaveBeenCalledWith({ communityId: C, channelId: canal.id, messageId: "m3" }, expect.any(Function));
  });

  it("o que a tela já sabe vence a resposta: a desafixada sai e a recém-fixada entra", async () => {
    vi.spyOn(api, "pinned").mockResolvedValue(pagina([dto(3, "antiga"), dto(90, "desafixada agora")]));
    useMessageStore.setState({
      remoteMessages: {
        [canal.id]: [
          mensagem(dto(90, "desafixada agora", { pinned: false }), null),
          mensagem(dto(91, "fixada agora"), null),
        ],
      },
    });
    abrir();
    await screen.findByText("antiga");
    expect(screen.queryByText("desafixada agora")).toBeNull();
    const textos = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(textos[0]).toContain("fixada agora");
    expect(textos[1]).toContain("antiga");
  });

  it("“Carregar mais” traz o lote seguinte e some quando acaba", async () => {
    const pinned = vi.spyOn(api, "pinned").mockImplementation(async ({ cursor }) =>
      cursor === undefined ? pagina([dto(9, "nona")], "x") : pagina([dto(2, "segunda")]),
    );
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Carregar mais" }));
    await screen.findByText("segunda");
    expect(screen.getByText("nona")).toBeTruthy();
    expect(pinned).toHaveBeenLastCalledWith({ communityId: C, channelId: canal.id, cursor: "x" });
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();
  });

  it("falha não vira “nenhuma fixada”, e tentar de novo relê", async () => {
    const pinned = vi.spyOn(api, "pinned").mockRejectedValueOnce(new Error("caiu"));
    abrir();
    expect((await screen.findByRole("alert")).textContent).toBe("Não foi possível carregar as mensagens fixadas.");
    expect(screen.queryByText("Nenhuma mensagem fixada")).toBeNull();
    pinned.mockResolvedValue(pagina([dto(3, "voltou")]));
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await screen.findByText("voltou");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("mensagem nova no canal refaz a lista", async () => {
    const pinned = vi.spyOn(api, "pinned").mockResolvedValue(pagina([]));
    abrir();
    await screen.findByText("Nenhuma mensagem fixada");
    pinned.mockResolvedValue(pagina([dto(3, "fixada por outra pessoa")]));
    act(() => useMessageStore.setState({ remoteMessages: { [canal.id]: [] } }));
    await screen.findByText("fixada por outra pessoa");
  });

  it("o filtro de arquivos procura além do primeiro lote", async () => {
    const arquivo = (n: number, name: string): FileItem => ({
      messageId: `m${n}`,
      at: Date.UTC(2026, 10, 7, 12, n),
      author: HELENA,
      attachment: {
        blobsCoreKey: "k",
        blobId: { byteOffset: n, blockOffset: 0, blockLength: 1, byteLength: 9 },
        name,
        sizeBytes: 9,
        kind: 4,
        hash: `h${n}`,
        state: "remote",
        progress: 0,
        availablePeers: 0,
        hostAvailable: true,
        revealMode: "open",
      },
    });
    vi.spyOn(api, "files").mockImplementation(async ({ cursor }) =>
      cursor === undefined ? pagina([arquivo(9, "cartaz.png")], "x") : pagina([arquivo(1, "Orçamento.pdf")]),
    );
    vi.spyOn(api, "pinned").mockResolvedValue(pagina([]));
    abrir();
    fireEvent.click(screen.getByRole("tab", { name: "Arquivos" }));
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "orcamento" } });
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(screen.getByRole("listitem").textContent).toContain("Helena Duarte");
  });

  it("o link sai sem a pontuação da frase e abre fora do aplicativo", async () => {
    vi.spyOn(api, "pinned").mockResolvedValue(pagina([]));
    vi.spyOn(api, "links").mockResolvedValue(
      pagina([
        { messageId: "m4", at: Date.UTC(2026, 10, 7), author: HELENA, url: "https://exemplo.org/a,", host: "exemplo.org" },
      ]),
    );
    abrir();
    fireEvent.click(screen.getByRole("tab", { name: "Links" }));
    const link = await screen.findByRole("link", { name: /exemplo\.org/ });
    expect(link.getAttribute("href")).toBe("https://exemplo.org/a");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(within(screen.getByRole("listitem")).getByRole("button", { name: "Copiar link de exemplo.org" })).toBeTruthy();
  });
});
