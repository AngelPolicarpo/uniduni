// @vitest-environment jsdom
/**
 * `frontend.md` §11 B7 (emenda de 2026-12-01) — recusa não é queda. Quem o host não deixou entrar
 * não está em chamada nenhuma: não há o que controlar, a pessoa não aparece na sala, e insistir só
 * é oferecido quando a resposta pode mudar.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import { AppShell } from "../../../components/shell/AppShell";
import { IpcCommandError } from "../../../ipc/frames";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import {
  useIsInVoiceChannel,
  useVoiceChannelCount,
  useVoiceChannelParticipantIds,
  useVoiceStore,
  type PortaDeMalha,
} from "../../../store/voiceStore";
import { VoiceOverlay } from "../VoiceOverlay";
import { VoicePanel } from "../VoicePanel";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CANAL = {
  id: "ch-voz", communityId: C, name: "Estúdio", type: "voice", categoryId: "cat1",
  voiceParticipantIds: [BIA], voiceParticipantCount: 1,
};
const inicial = { comunidade: useCommunityStore.getState(), voz: useVoiceStore.getState() };
const voz = () => useVoiceStore.getState();
const botao = (name: string | RegExp) => screen.queryByRole("button", { name });
const titulo = () => screen.getByRole("heading", { level: 3 }).textContent;

const membro = (identityId: string, displayName: string) => ({
  identityId, communityId: C, displayName, handle: "@x", avatarColor: "accent", roleIds: [],
  joinedAt: "2026-01-10T12:00:00Z", presence: "online", banned: false,
});

let entrar: ReturnType<typeof vi.fn>;
let sair: ReturnType<typeof vi.fn>;

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useVoiceStore.setState(inicial.voz, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: {
        [C]: {
          id: C, name: "Clã Teste", iconColor: "accent", isHostedByMe: false, categoryIds: ["cat1"],
          roleIds: [], memberCount: 2, connectionHealth: { hostStatus: "online" },
        },
      },
      order: [C],
      categories: { cat1: { id: "cat1", communityId: C, name: "Voz", channelIds: [CANAL.id], collapsed: false } },
      channels: { [CANAL.id]: { ...CANAL, speechMode: "queue", queueTurnSeconds: 300 } },
      membersByCommunity: { [C]: [membro(EU, "Ana"), membro(BIA, "Bia")] },
      euId: EU,
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  } as never);
  entrar = vi.fn(async () => undefined);
  sair = vi.fn(async () => undefined);
  voz().configurarVoz({
    entrar, sair, mudarSelf: vi.fn(), definirMudo: vi.fn(), definirSurdo: vi.fn(), definirVolume: vi.fn(),
    definirMusica: vi.fn(async () => ({ erro: null })), definirVolumeMusica: vi.fn(), fluxosParaGravacao: () => [],
  } as unknown as PortaDeMalha);
});
afterEach(() => {
  cleanup();
  voz().leave();
  voz().configurarVoz(null);
});

/** Clica no canal e o host responde com o código. */
async function recusar(code: string, tela = <VoiceOverlay />) {
  entrar.mockRejectedValueOnce(new IpcCommandError({ code, message: code }));
  voz().join(CANAL as never, EU);
  render(tela);
  await act(async () => undefined);
}

describe("o host não deixou entrar", () => {
  const definitivas: Array<[string, RegExp]> = [
    ["E_PERMISSION_DENIED", /não tem permissão para falar/],
    ["E_TIMED_OUT", /em timeout/],
    ["E_BANNED", /por banimento/],
    ["E_NOT_MEMBER", /não é mais membro/],
    ["E_CHANNEL_NOT_FOUND", /não existe mais/],
    ["E_COMMUNITY_ENDED", /foi encerrada/],
  ];
  for (const [codigo, motivo] of definitivas) {
    it(`${codigo}: diz por quê, sem oferecer o que não muda nada`, async () => {
      await recusar(codigo);
      expect(titulo()).toBe("Não foi possível entrar na chamada");
      expect(screen.getByRole("alert").textContent).toMatch(motivo);
      expect(botao("Tentar novamente")).toBeNull();
      fireEvent.click(botao("Fechar")!);
      expect(voz().channelId).toBeNull();
    });
  }

  it("com o canal cheio, tentar de novo adianta: alguém pode ter saído", async () => {
    await recusar("E_CHANNEL_FULL");
    expect(titulo()).toBe("Não foi possível entrar na chamada");
    expect(screen.getByRole("alert").textContent).toContain("O canal está cheio");
    fireEvent.click(botao("Tentar novamente")!);
    expect(entrar).toHaveBeenCalledTimes(2);
    expect(voz().stage).toBe("connecting");
    expect(voz().participants.map((p) => p.identityId)).toEqual([EU]);
    // De volta a "Conectando…", os controles da chamada voltam.
    expect(botao("Sair da chamada")).toBeTruthy();
  });

  it("não há microfone, câmera, tela nem fila a controlar, nem chamada a recolher", async () => {
    await recusar("E_CHANNEL_FULL");
    for (const nome of [/microfone/i, /câmera/i, /tela/i, /música/i, /fila/i, /chamada/i]) {
      expect(botao(nome)).toBeNull();
    }
  });

  it("e a pessoa não aparece dentro da sala na lista de canais", async () => {
    await recusar("E_CHANNEL_FULL");
    const canal = CANAL as never;
    expect(renderHook(() => useVoiceChannelParticipantIds(canal)).result.current).toEqual([BIA]);
    expect(renderHook(() => useVoiceChannelCount(canal)).result.current).toBe(1);
    expect(renderHook(() => useIsInVoiceChannel(CANAL.id)).result.current).toBe(false);
  });

  it("o roster da chamada anterior não a transforma numa chamada de pé", async () => {
    await recusar("E_CHANNEL_FULL");
    act(() => voz().aplicarRoster([{ keyHex: EU }]));
    expect(voz().stage).toBe("failed");
    expect(voz().participants).toEqual([]);
  });

  it("nem o host caindo depois a faz voltar sozinha", async () => {
    await recusar("E_BANNED");
    expect(voz().perdeuOHost()).toBe(false);
    expect(entrar).toHaveBeenCalledTimes(1);
  });

  it("quem lê e segue para outro canal não leva um painel da chamada que não houve", async () => {
    await recusar("E_CHANNEL_FULL");
    act(() => voz().setExpanded(false));
    expect(voz().channelId).toBeNull();
    expect(sair).toHaveBeenCalled();
  });

  it("recusado com a grade já recolhida, lê no painel, que também não oferece sair de onde não se entrou", async () => {
    let recusa = (_: unknown) => {};
    entrar.mockReturnValueOnce(new Promise((_, reject) => (recusa = reject)));
    voz().join(CANAL as never, EU);
    render(<VoicePanel />);
    act(() => voz().setExpanded(false));
    expect(botao("Sair da chamada")).toBeTruthy();
    await act(async () => recusa(new IpcCommandError({ code: "E_BANNED", message: "" })));
    expect(screen.getByRole("status").textContent).toContain("por banimento");
    expect(botao("Sair da chamada")).toBeNull();
    fireEvent.click(botao("Fechar aviso")!);
    expect(voz().channelId).toBeNull();
  });
});

describe("clicar de novo no canal que recusou", () => {
  it("pergunta de novo ao host: a pessoa não está nele, e a resposta pode ter mudado", async () => {
    render(<AppShell />, { wrapper: MemoryRouter });
    const canal = () => screen.getByRole("button", { name: /^Estúdio/ });
    entrar.mockRejectedValueOnce(new IpcCommandError({ code: "E_TIMED_OUT", message: "" }));
    await act(async () => fireEvent.click(canal()));
    expect(voz().stage).toBe("failed");
    await act(async () => fireEvent.click(canal()));
    expect(entrar).toHaveBeenCalledTimes(2);
    expect(voz().stage).toBe("connecting");

    // Dentro da chamada, o mesmo clique só traz a grade de volta.
    act(() => voz().setExpanded(false));
    await act(async () => fireEvent.click(canal()));
    expect(entrar).toHaveBeenCalledTimes(2);
    expect(voz().expanded).toBe(true);
  });
});

describe("o que é queda continua sendo queda", () => {
  it("o pedido que não chegou ao host oferece tentar de novo, sem controles de uma chamada que não há", async () => {
    await recusar("E_HOST_UNAVAILABLE");
    expect(titulo()).toBe("Falha na conexão");
    expect(botao("Tentar novamente")).toBeTruthy();
    expect(botao("Fechar")).toBeTruthy();
    expect(botao(/microfone/i)).toBeNull();
  });

  it("dentro da sala e sem conexão com ninguém, os controles ficam: o microfone está aberto", () => {
    voz().join(CANAL as never, EU);
    voz().falhouAoConectar("Não foi possível chegar às outras pessoas.");
    render(<VoiceOverlay />);
    expect(titulo()).toBe("Falha na conexão");
    expect(botao("Tentar novamente")).toBeTruthy();
    expect(botao("Sair da chamada")).toBeTruthy();
    expect(botao("Fechar")).toBeNull();
    expect(renderHook(() => useIsInVoiceChannel(CANAL.id)).result.current).toBe(true);
  });
});

describe("a chamada que o host encerrou", () => {
  it("com o canal excluído, não há para onde voltar", () => {
    voz().join(CANAL as never, EU);
    voz().encerradaPeloHost("O canal desta chamada foi excluído.", false);
    // O `voice.revoked` do mesmo encerramento chega depois, sem motivo, e não muda a resposta.
    voz().encerradaPeloHost();
    render(<VoiceOverlay />);
    expect(titulo()).toBe("Chamada encerrada");
    expect(botao("Tentar novamente")).toBeNull();
    expect(botao(/microfone/i)).toBeNull();
    expect(botao("Fechar")).toBeTruthy();
  });

  it("acontece sem gesto de ninguém: fica no painel até a pessoa fechar", () => {
    voz().join(CANAL as never, EU);
    voz().encerradaPeloHost("O canal desta chamada foi excluído.", false);
    voz().setExpanded(false);
    render(<VoicePanel />);
    expect(screen.getByRole("status").textContent).toBe("O canal desta chamada foi excluído.");
    expect(botao("Fechar aviso")).toBeTruthy();
  });

  it("no painel, como na grade, o vermelho é só do que quebrou", () => {
    const vermelho = () => screen.getByRole("status").parentElement!.querySelectorAll(".text-conn-failed").length > 0;
    voz().join(CANAL as never, EU);
    voz().setExpanded(false);
    render(<VoicePanel />);
    act(() => voz().falhouAoConectar("Não foi possível chegar às outras pessoas."));
    expect(vermelho()).toBe(true);
    act(() => voz().encerradaPeloHost("O canal desta chamada foi excluído.", false));
    expect(vermelho()).toBe(false);
    for (const [por, quebrou] of [["recusa", false], ["falha", true]] as const) {
      act(() => useVoiceStore.setState({ semChamada: { por, adiantaTentar: true } }));
      expect(vermelho()).toBe(quebrou);
    }
  });

  it("sem motivo que impeça, dá para tentar de novo", () => {
    voz().join(CANAL as never, EU);
    voz().encerradaPeloHost("A chamada de voz foi encerrada.");
    render(<VoiceOverlay />);
    expect(botao("Tentar novamente")).toBeTruthy();
  });
});
