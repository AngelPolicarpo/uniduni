// @vitest-environment jsdom
/**
 * B20 — render da saída do host e da montagem na raiz, que §132.5 e §132.6 corrigiram e
 * deixaram "`montarImpacto` coberta, JSX não".
 *
 * O `smoke:fechamento` mede o ciclo contra o preload real; ele não distingue o ouvinte que
 * decide sobre uma leitura que nunca veio, nem o ouvinte montado dentro do guarda de conexão.
 * É isso que se prende aqui: a saída só se confirma sozinha com leitura COMPLETA do núcleo,
 * a falta de leitura aparece no diálogo em vez de virar zero, e o ouvinte e a mensagem de
 * deep link continuam vivos enquanto o `Sincronizador` não renderiza nada.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";
import type { Community } from "../../../domain/types";
import { useDeeplinks } from "../../../live/deeplink";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useImpactoDoNucleo } from "../hostExit";

let pedidoDeSaida: (() => void) | null = null;
vi.mock("../../../ipc/bridge", async (original) => ({
  ...(await original<typeof import("../../../ipc/bridge")>()),
  ouvirPedidoDeSaida: vi.fn((handler: () => void) => {
    pedidoDeSaida = handler;
    return () => {
      if (pedidoDeSaida === handler) pedidoDeSaida = null;
    };
  }),
  confirmarSaida: vi.fn(async () => undefined),
  cancelarSaida: vi.fn(async () => undefined),
}));
// O guarda de conexão num estado que não renderiza os filhos (`conectando`, `falhou`…).
vi.mock("../../../live/Sincronizador", () => ({ Sincronizador: () => null }));

import App from "../../../App";
import { cancelarSaida, confirmarSaida } from "../../../ipc/bridge";
import { HostExitListener } from "../HostExitGuard";

const comunidade = {
  id: "c1",
  name: "Oficina",
  iconColor: "accent",
  hostPeerId: "eu",
  isHostedByMe: true,
  memberCount: 1,
  categoryIds: [],
  roleIds: [],
  connectionHealth: { hostStatus: "online" },
} as Community;

type Linha = { communityId: string; onlineCount: number; inCallCount: number; pendingReplication: number };

function nucleoResponde(linhas: Linha[] | "nunca") {
  const ler =
    linhas === "nunca"
      ? vi.fn(() => new Promise<null>(() => {}))
      : vi.fn(async () => new Map(linhas.map((l) => [l.communityId, l])));
  useImpactoDoNucleo.setState({ ler } as never);
  return ler;
}

const estadoInicial = {
  comunidade: useCommunityStore.getState(),
  impacto: useImpactoDoNucleo.getState(),
  deeplinks: useDeeplinks.getState(),
};

beforeEach(() => {
  pedidoDeSaida = null;
  useCommunityStore.setState(estadoInicial.comunidade, true);
  useImpactoDoNucleo.setState(estadoInicial.impacto, true);
  useDeeplinks.setState(estadoInicial.deeplinks, true);
  useCommunityStore.setState({
    remote: { ...ESPELHO_VAZIO, communities: { c1: comunidade }, order: ["c1"], euId: "eu" },
    joinedCommunityIds: ["c1"],
  });
  vi.mocked(confirmarSaida).mockClear();
  vi.mocked(cancelarSaida).mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function pedirSaida() {
  expect(pedidoDeSaida).not.toBeNull();
  await act(async () => {
    pedidoDeSaida!();
  });
}

describe("ouvinte da saída do host (§132.5, §18.7)", () => {
  it("leitura completa sem ninguém afetado: confirma sozinho, sem diálogo", async () => {
    nucleoResponde([{ communityId: "c1", onlineCount: 0, inCallCount: 0, pendingReplication: 0 }]);
    render(<HostExitListener />);
    await pedirSaida();
    expect(confirmarSaida).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sem leitura no prazo: não confirma, e o diálogo diz que não deu para conferir", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    nucleoResponde("nunca");
    render(<HostExitListener />);
    await pedirSaida();
    await act(async () => {
      vi.advanceTimersByTime(2_500);
    });
    expect(confirmarSaida).not.toHaveBeenCalled();
    expect(screen.getByText(/Não foi possível conferir se tudo já chegou a outro computador/)).toBeTruthy();
  });

  it("o que falta replicar vira o título, e \"Cancelar\" não fecha nada", async () => {
    nucleoResponde([{ communityId: "c1", onlineCount: 0, inCallCount: 0, pendingReplication: 3 }]);
    render(<HostExitListener />);
    await pedirSaida();
    expect(screen.getByText("3 mudanças ainda estão só neste computador")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(confirmarSaida).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("\"Fechar mesmo assim\" confirma — não é o mesmo botão que cancelar", async () => {
    nucleoResponde([{ communityId: "c1", onlineCount: 2, inCallCount: 0, pendingReplication: 0 }]);
    render(<HostExitListener />);
    await pedirSaida();
    expect(screen.getByText("Fechar o Uniduni desconecta 2 pessoas")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fechar mesmo assim" }));
    expect(confirmarSaida).toHaveBeenCalledTimes(1);
  });

  // O main fecha a janela 10 s depois do pedido se ninguém responder (`prazoDeSaida`), e só
  // `cancelExit`/`confirmExit` desarmam o prazo. Quem lia o aviso com calma via o app fechar.
  it("com o aviso na tela, o prazo do main é desarmado antes de qualquer clique", async () => {
    nucleoResponde([{ communityId: "c1", onlineCount: 2, inCallCount: 0, pendingReplication: 0 }]);
    render(<HostExitListener />);
    await pedirSaida();
    expect(cancelarSaida).toHaveBeenCalledTimes(1);
    expect(confirmarSaida).not.toHaveBeenCalled();
  });

  it("pedir para fechar de novo com o aviso aberto relê o impacto e desarma o prazo novo", async () => {
    nucleoResponde([{ communityId: "c1", onlineCount: 2, inCallCount: 0, pendingReplication: 0 }]);
    render(<HostExitListener />);
    await pedirSaida();
    act(() => {
      nucleoResponde([{ communityId: "c1", onlineCount: 5, inCallCount: 0, pendingReplication: 0 }]);
    });
    await pedirSaida();
    expect(screen.getByText("Fechar o Uniduni desconecta 5 pessoas")).toBeTruthy();
    expect(cancelarSaida).toHaveBeenCalledTimes(2);
    expect(confirmarSaida).not.toHaveBeenCalled();
  });
});

describe("montagem na raiz, fora do guarda de conexão (§132.6)", () => {
  it("com o `Sincronizador` sem renderizar nada, o pedido de saída e o deep link ainda têm tela", async () => {
    nucleoResponde([{ communityId: "c1", onlineCount: 1, inCallCount: 0, pendingReplication: 0 }]);
    render(<App />);
    await pedirSaida();
    expect(screen.getByText("Fechar o Uniduni desconecta 1 pessoa")).toBeTruthy();

    act(() => {
      useDeeplinks.setState({ mensagem: { ref: "r".repeat(86), resultado: null } });
    });
    expect(screen.getByText("Abrindo o link…")).toBeTruthy();
  });
});
