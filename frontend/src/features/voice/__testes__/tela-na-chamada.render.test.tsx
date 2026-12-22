// @vitest-environment jsdom
/**
 * `frontend.md` §9 2.3.1 e 2.4 (emendas de 2026-12-22) — o que a chamada diz sobre a tela:
 * o seletor aberto no painel sobrevive à grade que abre sozinha, quem apresenta sabe quem não
 * recebe, e quem assiste sabe por que ainda não há imagem.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useVoiceStore, type ActiveShare, type PortaDeTelaStore } from "../../../store/voiceStore";
import { ScreenShareStage } from "../ScreenShareStage";
import { VoiceCallBar } from "../VoiceCallBar";
import { VoiceOverlay } from "../VoiceOverlay";
import { VoicePanel } from "../VoicePanel";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CAIO = "cc".repeat(32);
const CANAL = { id: "ch-voz", communityId: C, name: "sala", type: "voice", categoryId: "cat1" };

const inicial = { comunidade: useCommunityStore.getState(), voz: useVoiceStore.getState() };
const voz = () => useVoiceStore.getState();

const membro = (identityId: string, displayName: string) => ({
  identityId, communityId: C, displayName, handle: "@x", avatarColor: "accent", roleIds: ["r1"],
  joinedAt: "", presence: "online", banned: false,
});

function transmissao(extra: Partial<ActiveShare> = {}): ActiveShare {
  return {
    sessionId: "s1", presenterId: EU, channelId: CANAL.id, viewerCount: 2, quality: "balanced",
    phase: "live", sourceLabel: "Tela 1", comAudio: false, motivoDaFalha: null, saude: [], oculto: false,
    ...extra,
  };
}

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useVoiceStore.setState(inicial.voz, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: {
        [C]: {
          id: C, name: "Clã Teste", iconColor: "accent", isHostedByMe: false, categoryIds: ["cat1"],
          roleIds: ["r1"], memberCount: 3, connectionHealth: { hostStatus: "online" },
        },
      },
      order: [C],
      categories: { cat1: { id: "cat1", communityId: C, name: "Geral", channelIds: [CANAL.id], collapsed: false } },
      channels: { [CANAL.id]: { ...CANAL, speechMode: "free", queueTurnSeconds: 300 } },
      roles: { r1: { id: "r1", communityId: C, name: "Cargo", position: 1, permissions: ["voice_share_screen", "voice_speak"] } },
      membersByCommunity: { [C]: [membro(EU, "Ana"), membro(BIA, "Bia"), membro(CAIO, "Caio")] },
      euId: EU,
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  } as never);
  voz().join(CANAL as never, EU);
  voz().setExpanded(false);
});
afterEach(() => {
  cleanup();
  voz().leave();
  voz().configurarTela(null);
  vi.unstubAllGlobals();
});

describe("a grade que abre sozinha não fecha o que a pessoa estava fazendo", () => {
  function telaDaBiaChega() {
    act(() => {
      voz().telaComecou({ sessionId: "dela", presenterKey: BIA, channelId: CANAL.id });
      voz().telaChegou("dela");
    });
    expect(voz().expanded).toBe(true);
  }

  it("o seletor de fonte aberto no painel continua, e a escolha vale", () => {
    const apresentar = vi.fn(() => new Promise(() => undefined));
    voz().configurarTela({ apresentar, parar: async () => undefined } as unknown as PortaDeTelaStore);
    vi.stubGlobal("electron", undefined);
    render(<VoicePanel />);
    fireEvent.click(screen.getByRole("button", { name: "Tela" }));
    const seletor = screen.getByRole("dialog");

    telaDaBiaChega();
    expect(screen.queryByRole("button", { name: "Tela" })).toBeNull();
    // O MESMO diálogo, e não um novo: a escolha feita dentro dele não se perde.
    expect(screen.getByRole("dialog")).toBe(seletor);
    fireEvent.click(screen.getByRole("button", { name: "Compartilhar" }));
    expect(apresentar).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["VoicePanel", VoicePanel],
    ["VoiceCallBar", VoiceCallBar],
  ])("a confirmação de saída do %s também", (_nome, Superficie) => {
    act(() => useVoiceStore.setState({ shares: [transmissao()] }));
    render(<Superficie />);
    fireEvent.click(screen.getByRole("button", { name: "Sair da chamada" }));
    telaDaBiaChega();
    expect(screen.getByText(/Sair também encerra o compartilhamento/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sair da chamada" })).toBeNull();
  });
});

describe("Modo Música entre o clique e o som", () => {
  it("o painel diz que está ligando", () => {
    render(<VoicePanel />);
    expect(screen.getByRole("button", { name: "Música" })).toBeTruthy();
    act(() => useVoiceStore.setState({ musicaPendente: true }));
    expect(screen.queryByRole("button", { name: "Música" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ligando…" })).toBeTruthy();
  });
});

describe("quem não recebe a tela (§17.3)", () => {
  const palco = (share: ActiveShare, isPresenter: boolean) =>
    render(<ScreenShareStage communityId={C} share={share} isPresenter={isPresenter} />);

  it("quem apresenta lê o nome de quem ficou sem ela", () => {
    const { rerender } = palco(transmissao({ semCaminho: [BIA] }), true);
    expect(screen.getByText(/^Bia não recebe sua tela: a conexão entre vocês não é direta/)).toBeTruthy();
    rerender(<ScreenShareStage communityId={C} share={transmissao({ semCaminho: [BIA, CAIO] })} isPresenter />);
    expect(screen.getByText(/^Bia e Caio não recebem sua tela/)).toBeTruthy();
    rerender(<ScreenShareStage communityId={C} share={transmissao({ semCaminho: [] })} isPresenter />);
    expect(screen.queryByText(/recebem? sua tela/)).toBeNull();
  });

  it("quem assiste lê a espera no lugar do giro, com como tentar de novo", () => {
    palco(transmissao({ presenterId: BIA, phase: "starting" }), false);
    expect(screen.getByText("Preparando compartilhamento…")).toBeTruthy();
    cleanup();
    palco(transmissao({ presenterId: BIA, phase: "starting", espera: "A imagem ainda não chegou." }), false);
    expect(screen.queryByText("Preparando compartilhamento…")).toBeNull();
    expect(screen.getByText("A imagem ainda não chegou.")).toBeTruthy();
    // Não é erro: nada aqui é `alert`.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeTruthy();
  });
});

describe("o botão de compartilhar enquanto a minha tela ainda está começando", () => {
  it.each([
    ["o painel", () => <VoicePanel />, "Tela", "Parar tela"],
    ["a grade", () => <VoiceOverlay />, "Compartilhar tela", "Parar compartilhamento"],
  ])("%s oferece parar, e parar cancela a tentativa", (_onde, tela, compartilhar, parar) => {
    const pararNaEstrela = vi.fn(async () => undefined);
    voz().configurarTela({
      apresentar: () => new Promise(() => undefined), parar: pararNaEstrela,
    } as unknown as PortaDeTelaStore);
    render(tela());
    expect(screen.getByRole("button", { name: compartilhar })).toBeTruthy();
    act(() => {
      voz().startShare({ kind: "screen" });
      voz().setExpanded(false);
    });
    expect(voz().shares[0]?.phase).toBe("starting");
    expect(screen.queryByRole("button", { name: compartilhar })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: parar })[0]!);
    expect(pararNaEstrela).toHaveBeenCalled();
    expect(voz().shares).toEqual([]);
    expect(screen.getByRole("button", { name: compartilhar })).toBeTruthy();
  });

  it("a que falhou não conta: o botão volta a oferecer compartilhar", () => {
    render(<VoicePanel />);
    act(() => useVoiceStore.setState({ shares: [transmissao({ phase: "failed", motivoDaFalha: "x" })] }));
    expect(screen.getByRole("button", { name: "Tela" })).toBeTruthy();
  });
});
