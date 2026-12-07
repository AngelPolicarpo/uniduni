// @vitest-environment jsdom
/**
 * B20 — render das telas de conversa direta que §129.6 declarou "cálculo coberto,
 * renderização não": o divisor de "Novas mensagens", o painel de chamada, o cartão de anexo e
 * o trecho da lista. O que se prende aqui é a LIGAÇÃO entre a regra pura (`dmRegras.ts`, já
 * testada) e o controle — um `disabled` ou um `&&` esquecido passa por toda a suíte de regra.
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DmConversationItem, DmMessageDto, DmPeerRef } from "../../../ipc/dto";
import { useDmCallStore } from "../../../store/dmCallStore";
import { useDmStore, type DmAnexo } from "../../../store/dmStore";
import { useDownloadStore } from "../../../store/downloadStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useUiStore } from "../../../store/uiStore";

// Nada aqui pode falar com o núcleo: as ações de `live/` viram espiões.
vi.mock("../../../live/dm", async (original) => ({
  ...(await original<typeof import("../../../live/dm")>()),
  abrirConversa: vi.fn(async () => undefined),
  carregarAnexo: vi.fn(async () => undefined),
}));
vi.mock("../../../live/dmVoz", async (original) => ({
  ...(await original<typeof import("../../../live/dmVoz")>()),
  desligar: vi.fn(async () => undefined),
}));

import { carregarAnexo } from "../../../live/dm";
import { desligar } from "../../../live/dmVoz";
import { DmAttachmentCard } from "../DmAttachmentCard";
import { DmCallPanel } from "../DmCallPanel";
import { DmConversationView } from "../DmConversationView";
import { DmList } from "../DmList";

const EU = "aa".repeat(32);
const PAR = "bb".repeat(32);
const CONVERSA = "cc".repeat(32);
const par: DmPeerRef = { key: PAR, displayName: "Bia", handle: "@bia", avatarColor: 3 };
const eu: DmPeerRef = { key: EU, displayName: "Ana", handle: "@ana", avatarColor: 1 };

function conversa(extra: Partial<DmConversationItem> = {}): DmConversationItem {
  return {
    conversationId: CONVERSA,
    peer: par,
    state: "accepted",
    sync: "synced",
    unread: { count: 0 },
    ...extra,
  };
}

function mensagem(id: string, ordSum: number, autor: DmPeerRef, content: string): DmMessageDto {
  return {
    id,
    ordSum,
    conversationId: CONVERSA,
    author: autor,
    content,
    ts: 1_700_000_000_000 + ordSum * 60_000,
    clockSkewed: false,
    ackAhead: false,
    hasAttachment: false,
    deleted: false,
  } as DmMessageDto;
}

const estadoInicial = {
  dm: useDmStore.getState(),
  chamada: useDmCallStore.getState(),
  download: useDownloadStore.getState(),
  identidade: useIdentityStore.getState(),
  ui: useUiStore.getState(),
};

beforeEach(() => {
  useDmStore.setState(estadoInicial.dm, true);
  useDmCallStore.setState(estadoInicial.chamada, true);
  useDownloadStore.setState(estadoInicial.download, true);
  useUiStore.setState(estadoInicial.ui, true);
  useIdentityStore.setState({
    ...estadoInicial.identidade,
    identity: {
      id: EU,
      handle: "@ana",
      displayName: "Ana",
      avatarColor: 1,
      publicKey: EU,
      presence: "online",
    } as never,
  });
  vi.mocked(carregarAnexo).mockClear();
  vi.mocked(desligar).mockClear();
});
afterEach(cleanup);

describe("divisor de \"Novas mensagens\" (U-33)", () => {
  function abrirCom(corte: { ordSum: number; authorKey: string } | undefined) {
    const mensagens = [
      mensagem("m1", 1, par, "primeira, já lida"),
      mensagem("m2", 2, eu, "minha resposta"),
      mensagem("m3", 3, par, "esta é nova"),
      mensagem("m4", 4, par, "esta também"),
    ];
    useDmStore.setState({
      conversas: [conversa()],
      ativa: CONVERSA,
      porConversa: { [CONVERSA]: { mensagens, temMais: false, recarregando: false } },
      cortes: corte === undefined ? {} : { [CONVERSA]: corte },
    });
    return render(<DmConversationView conversa={conversa()} onBack={() => {}} />);
  }

  it("aparece uma vez, logo antes da primeira mensagem do par depois do corte", () => {
    const { container } = abrirCom({ ordSum: 2, authorKey: EU });
    const divisores = screen.getAllByRole("separator").filter((s) => s.textContent?.includes("Novas mensagens"));
    expect(divisores).toHaveLength(1);
    const texto = container.textContent ?? "";
    const posDivisor = texto.indexOf("Novas mensagens");
    expect(posDivisor).toBeGreaterThan(texto.indexOf("minha resposta"));
    expect(posDivisor).toBeLessThan(texto.indexOf("esta é nova"));
  });

  it("sem corte (nada não lido na abertura), não aparece", () => {
    abrirCom(undefined);
    expect(screen.queryByText("Novas mensagens")).toBeNull();
  });
});

describe("chamada que falhou não oferece câmera nem tela (§129.1, `acoesDeVideo`)", () => {
  function naChamada(falha: string | null) {
    useDmStore.setState({ conversas: [conversa()], ativa: CONVERSA });
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "na-chamada", falha });
    render(<DmConversationView conversa={conversa()} onBack={() => {}} />);
  }

  it("chamada de pé: câmera e tela estão no cabeçalho", () => {
    naChamada(null);
    expect(screen.getByRole("button", { name: "Ligar a câmera" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Compartilhar a tela" })).toBeTruthy();
  });

  it("chamada que não fechou: nem câmera nem tela, e desligar continua", () => {
    naChamada("Não foi possível conectar com a outra pessoa.");
    expect(screen.queryByRole("button", { name: "Ligar a câmera" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Compartilhar a tela" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Desligar" }).length).toBeGreaterThan(0);
  });
});

describe("painel de chamada fora da conversa (§31.15, U-33)", () => {
  it("em chamada com o app noutra tela: mostra o estado e o botão de desligar, que desliga", () => {
    useDmStore.setState({ conversas: [conversa()], ativa: null });
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "na-chamada" });
    useUiStore.setState({ destino: "comunidade" });
    render(<DmCallPanel />);
    const painel = screen.getByRole("status");
    expect(within(painel).getByText("Em chamada")).toBeTruthy();
    fireEvent.click(within(painel).getByRole("button", { name: /Desligar/ }));
    expect(desligar).toHaveBeenCalledTimes(1);
  });

  it("a conversa esquecida não leva o botão de desligar junto", () => {
    useDmStore.setState({ conversas: [], ativa: null });
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "chamando" });
    render(<DmCallPanel />);
    expect(screen.getByText("Conversa direta")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Desligar/ })).toBeTruthy();
  });

  it("chamada chegando é do cartão próprio, e a conversa aberta já tem o cabeçalho: o painel some", () => {
    useDmStore.setState({ conversas: [conversa()], ativa: CONVERSA });
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "recebendo" });
    const { container, rerender } = render(<DmCallPanel />);
    expect(container.textContent).toBe("");
    useDmCallStore.setState({ estado: "na-chamada" });
    useUiStore.setState({ destino: "dm" });
    rerender(<DmCallPanel />);
    expect(container.textContent).toBe("");
  });
});

describe("cartão de anexo da conversa direta é o cartão de §13 (§129.1)", () => {
  const HASH = "ab".repeat(32);
  const BLOB = HASH.slice(0, 32);
  function anexo(extra: Partial<DmAnexo> = {}): DmAnexo {
    return {
      blobsCoreKey: "dd".repeat(32),
      blobId: { byteOffset: 0, blockOffset: 0, blockLength: 1, byteLength: 2048 },
      name: "foto.png",
      sizeBytes: 2048,
      kind: 1,
      hash: HASH,
      state: "remote",
      progress: 0,
      availablePeers: 1,
      hostAvailable: true,
      revealMode: "open",
      ownerKey: PAR,
      ...extra,
    } as DmAnexo;
  }

  it("o progresso do `downloadStore` chega ao cartão, e concluir oferece abrir e mostrar na pasta", () => {
    useDmStore.setState({ anexos: { m1: anexo() } });
    const { rerender } = render(<DmAttachmentCard conversationId={CONVERSA} messageId="m1" />);
    expect(screen.getByRole("button", { name: "Baixar" })).toBeTruthy();

    useDownloadStore.setState({ emCursoById: { [BLOB]: true }, progressById: { [BLOB]: 40 } });
    rerender(<DmAttachmentCard conversationId={CONVERSA} messageId="m1" />);
    expect(screen.getByRole("progressbar", { name: "Baixando foto.png" }).getAttribute("aria-valuenow")).toBe("40");

    useDownloadStore.getState().aplicarConcluido(BLOB);
    rerender(<DmAttachmentCard conversationId={CONVERSA} messageId="m1" />);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("button", { name: "Abrir" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mostrar na pasta" })).toBeTruthy();
  });

  it("o arquivo já baixado numa sessão anterior não reaparece como \"Baixar\"", () => {
    useDmStore.setState({ anexos: { m1: anexo({ state: "completed", progress: 1, localPath: "/tmp/foto.png" }) } });
    render(<DmAttachmentCard conversationId={CONVERSA} messageId="m1" />);
    expect(screen.queryByRole("button", { name: "Baixar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Mostrar na pasta" })).toBeTruthy();
  });

  it("consulta que falhou não pulsa para sempre: diz o que houve e oferece tentar de novo", () => {
    useDmStore.setState({ anexos: { m1: null } });
    render(<DmAttachmentCard conversationId={CONVERSA} messageId="m1" />);
    expect(screen.getByText("Não foi possível carregar este anexo.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(carregarAnexo).toHaveBeenCalledWith(CONVERSA, "m1");
  });
});

describe("trecho da última mensagem na lista (U-33)", () => {
  it("a linha traz o trecho, e a mensagem apagada tem frase própria", () => {
    const outra = "ee".repeat(32);
    useDmStore.setState({
      conversas: [
        conversa({ lastMessage: { ordSum: 4, ts: 1_700_000_000_000, excerpt: "vamos amanhã?", author: par } }),
        conversa({
          conversationId: outra,
          peer: { ...par, key: "ff".repeat(32), displayName: "Caio", handle: "@caio" },
          lastMessage: { ordSum: 2, ts: 1_700_000_000_000, excerpt: null, author: par },
        }),
      ],
    });
    render(<DmList />);
    const linhaBia = screen.getByText("vamos amanhã?").closest("button");
    expect(linhaBia?.textContent).toContain("Bia");
    const linhaCaio = screen.getByText("Mensagem apagada").closest("button");
    expect(linhaCaio?.textContent).toContain("Caio");
  });
});
