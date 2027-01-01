// @vitest-environment jsdom
/**
 * `frontend.md` §9 2.3.1 e 2.4 — o que a chamada diz sobre a tela:
 * o seletor aberto no painel sobrevive à grade que abre sozinha, quem apresenta sabe quem não
 * recebe, e quem assiste sabe por que ainda não há imagem.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { useVoiceStore, type ActiveShare, type PortaDeTelaStore } from "../../../store/voiceStore";
import { ScreenShareStage } from "../ScreenShareStage";
import { destaque } from "../../../live/distribuicao/visibilidade";
import { VoiceCallBar } from "../VoiceCallBar";
import { VoiceOverlay } from "../VoiceOverlay";
import { VoicePanel } from "../VoicePanel";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CAIO = "cc".repeat(32);
const CANAL = { id: "ch-voz", communityId: C, name: "sala", type: "voice", categoryId: "cat1" };

const inicial = { comunidade: useCommunityStore.getState(), voz: useVoiceStore.getState(), ajustes: useSettingsStore.getState() };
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
          id: C, name: "Clã Teste", iconColor: "accent", isFounder: false, categoryIds: ["cat1"],
          roleIds: ["r1"], memberCount: 3, connection: { status: "connected", peers: 2 },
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
  useSettingsStore.setState(inicial.ajustes, true);
  voz().leave();
  voz().configurarTela(null);
  vi.unstubAllGlobals();
});

describe("a grade que abre sozinha não fecha o que a pessoa estava fazendo", () => {
  function telaDaBiaChega() {
    act(() => {
      voz().telaComecou({ sessionId: "dela", presenterKey: BIA, channelId: CANAL.id });
      voz().alternarVideoRecebido("dela");
      voz().telaChegou("dela");
    });
    expect(voz().expanded).toBe(true);
  }

  it("o seletor de fonte aberto no painel continua, e a escolha vale", () => {
    const apresentar = vi.fn(() => new Promise(() => undefined));
    voz().configurarTela({ apresentar, assistir: async () => ({ erro: null }), parar: async () => undefined } as unknown as PortaDeTelaStore);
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
    expect(screen.getByText(/O compartilhamento da sua tela também será encerrado/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sair da chamada" })).toBeNull();
  });
});

describe("de quem é cada tela", () => {
  it("o anúncio não abre a grade, e só pede a transmissão que a pessoa escolheu", () => {
    const assistir = vi.fn(async () => ({ erro: null }));
    const deixarDeAssistir = vi.fn(async () => undefined);
    voz().configurarTela({ assistir, deixarDeAssistir, parar: async () => undefined } as unknown as PortaDeTelaStore);
    function Chamada() {
      const expanded = useVoiceStore(s => s.expanded);
      return <><VoicePanel />{expanded && <VoiceOverlay />}</>;
    }
    render(<Chamada />);
    act(() => {
      voz().telaComecou({ sessionId: "b", presenterKey: BIA, channelId: CANAL.id });
      voz().telaComecou({ sessionId: "c", presenterKey: CAIO, channelId: CANAL.id });
    });
    expect(assistir).not.toHaveBeenCalled();
    expect(voz().expanded).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Assistir · Tela de Bia" }));
    expect(assistir).toHaveBeenCalledExactlyOnceWith("b");
    expect(voz().expanded).toBe(true);
    expect(screen.getByRole("button", { name: "Assistir · Tela de Caio" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    act(() => voz().telaChegou("b"));
    expect(deixarDeAssistir).toHaveBeenCalledExactlyOnceWith("b");
    expect(screen.queryByLabelText("Tela de Bia")).toBeNull();
    expect(screen.getByRole("button", { name: "Assistir · Tela de Bia" })).toBeTruthy();
  });

  it("cada tela tem seu volume, com a saída geral e os silenciamentos respeitados", () => {
    useSettingsStore.setState({ outputVolume: 80, volumePorPessoa: { [C]: { [BIA]: 25 } } });
    render(<>
      <ScreenShareStage communityId={C} share={transmissao({ presenterId: BIA })} isPresenter={false} />
      <ScreenShareStage communityId={C} share={transmissao({ sessionId: "s2", presenterId: CAIO })} isPresenter={false} />
      <ScreenShareStage communityId={C} share={transmissao({ sessionId: "s3" })} isPresenter />
    </>);
    const tela = (nome: string) => screen.getByLabelText("Tela de " + nome) as HTMLVideoElement;
    expect(screen.getAllByRole("button", { name: /^Volume da transmissão de / })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Volume da transmissão de Bia" }));
    fireEvent.change(screen.getByRole("slider"), { target: { value: "50" } });
    expect(tela("Bia").volume).toBeCloseTo(0.4);
    expect(tela("Caio").volume).toBeCloseTo(0.8);
    expect(useSettingsStore.getState().volumePorPessoa[C]![BIA]).toBe(25);
    act(() => useSettingsStore.setState({ volumePorPessoa: { [C]: { [BIA]: 0 } } }));
    expect(tela("Bia").muted).toBe(true);
    expect(tela("Caio").muted).toBe(false);
  });

  /** O selo some com os controles; fixo, não. */
  const some = (texto: string) => /opacity-(0|100)/.test(screen.getByText(texto).className);

  it("com duas no palco, o nome fica; com uma, some junto com os controles", () => {
    act(() => useVoiceStore.setState({ expanded: true, shares: [transmissao({ sessionId: "b", presenterId: BIA })] }));
    render(<VoiceOverlay />);
    expect(some("Tela de Bia")).toBe(true);
    act(() => useVoiceStore.setState({ shares: [...voz().shares, transmissao({ sessionId: "eu" })] }));
    expect(some("Tela de Bia")).toBe(false);
    expect(some("Sua tela")).toBe(false);
  });

  it("quem apresenta lê a conexão de quem assiste numa lista com nome", () => {
    act(() => useVoiceStore.setState({
      expanded: true,
      shares: [transmissao({ saude: [{ key: BIA, rttMs: 12, lossPct: 0, quality: "high" }] })],
    }));
    render(<VoiceOverlay />);
    expect(screen.queryByRole("list", { name: "Conexão de quem assiste" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Detalhes da transmissão/ }));
    const lista = screen.getByRole("list", { name: "Conexão de quem assiste" });
    expect(lista.textContent).toContain("Bia");
    expect(lista.textContent).toContain("12 ms · 0,0% · Alta");
    const distribuicao = { kbps: 500, teto: 1200, atendidos: [BIA], colaboradores: [CAIO] };
    act(() => useVoiceStore.setState({ shares: [{ ...voz().shares[0], distribuicao }] }));
    expect(lista.textContent).toContain("Via colaborador");
    expect(lista.textContent).not.toContain("12 ms");
    const troca = { ...distribuicao, atendidos: [CAIO], colaboradores: [BIA] };
    act(() => useVoiceStore.setState({ shares: [{ ...voz().shares[0], distribuicao: troca }] }));
    expect(lista.textContent).toContain("Colaborando");
    expect(lista.textContent).not.toContain("Via colaborador");
  });
});

it("os avisos do canto ficam acima dos controles da chamada", () => {
  const altura = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const topo = this.querySelector(":scope > div > button, :scope > div > span > button") !== null ? window.innerHeight - 76 : window.innerHeight;
    return { top: topo } as DOMRect;
  });
  const reserva = () => document.documentElement.style.getPropertyValue("--reserva-inferior");
  act(() => useVoiceStore.setState({ expanded: true }));
  const { unmount } = render(<VoiceOverlay />);
  expect(reserva()).toBe("76px");
  unmount();
  expect(reserva()).toBe("0px");
  altura.mockRestore();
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

it("Só enquanto assisto desconsidera a tela na bandeja, mesmo com o vídeo montado", () => {
  let visivel = true;
  vi.stubGlobal("electron", { windowIsVisible: () => visivel });
  render(<ScreenShareStage communityId={C} share={transmissao({ presenterId: BIA })} isPresenter={false} />);
  const video = screen.getByLabelText("Tela de Bia");
  Object.defineProperties(video, { clientWidth: { value: 920 }, clientHeight: { value: 520 } });
  expect(destaque("s1")).toBe(2);
  visivel = false;
  expect(destaque("s1")).toBe(0);
  visivel = true;
  expect(destaque("s1")).toBe(2);
});

describe("quem não recebe a tela (§17.3)", () => {
  const palco = (share: ActiveShare, isPresenter: boolean) =>
    render(<ScreenShareStage communityId={C} share={share} isPresenter={isPresenter} />);

  it("quem apresenta lê o nome de quem ficou sem ela", () => {
    const { rerender } = palco(transmissao({ semCaminho: [BIA] }), true);
    expect(screen.getByText(/^Bia não recebe sua tela: a ligação de vocês passa pelo computador de outra pessoa/)).toBeTruthy();
    rerender(<ScreenShareStage communityId={C} share={transmissao({ semCaminho: [BIA, CAIO] })} isPresenter />);
    expect(screen.getByText(/^Bia e Caio não recebem sua tela: a ligação com cada uma passa/)).toBeTruthy();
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
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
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
