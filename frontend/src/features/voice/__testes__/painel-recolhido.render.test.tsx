// @vitest-environment jsdom
/**
 * `frontend.md` §9 2.3.1 — com a grade recolhida, o painel é a única coisa que diz em que pé a
 * chamada está. Uma chamada que caiu não pode parecer de pé, e o que ele mesmo não conseguiu ligar
 * precisa dizer por quê.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useUiStore } from "../../../store/uiStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { VoicePanel } from "../VoicePanel";

const C = "c1";
const EU = "aa".repeat(32);
const CANAL = { id: "ch-voz", communityId: C, name: "Estúdio", type: "voice", categoryId: "cat1" };
const inicial = { comunidade: useCommunityStore.getState(), voz: useVoiceStore.getState(), ui: useUiStore.getState() };
const voz = () => useVoiceStore.getState();
const botao = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useVoiceStore.setState(inicial.voz, true);
  useUiStore.setState(inicial.ui, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: {
        [C]: {
          id: C, name: "Clã Teste", iconColor: "accent", isHostedByMe: true, categoryIds: ["cat1"],
          roleIds: ["r1"], memberCount: 1, connectionHealth: { hostStatus: "online" },
        },
      },
      order: [C],
      channels: { [CANAL.id]: { ...CANAL, speechMode: "free", queueTurnSeconds: 300 } },
      roles: { r1: { id: "r1", communityId: C, name: "Cargo", position: 1, permissions: ["voice_share_screen", "voice_speak"] } },
      membersByCommunity: {
        [C]: [{
          identityId: EU, communityId: C, displayName: "Ana", handle: "@x", avatarColor: "accent",
          roleIds: ["r1"], joinedAt: "", presence: "online", banned: false,
        }],
      },
      euId: EU,
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  } as never);
  voz().join(CANAL as never, EU);
  voz().aplicarRoster([{ keyHex: EU }]);
  voz().setExpanded(false);
  render(<VoicePanel />);
});
afterEach(() => {
  cleanup();
  voz().leave();
});

describe("o estado da chamada no painel recolhido", () => {
  it("de pé, não diz nada além de onde ela é", () => {
    expect(botao("Expandir chamada em Estúdio")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("em outra comunidade, o foco revela os dois nomes e o botão ainda abre a grade", async () => {
    expect(screen.queryByText("Clã Teste")).toBeNull();
    act(() => useCommunityStore.setState({ activeCommunityId: "c2" }));
    const nome = "Expandir chamada em Estúdio, Clã Teste";
    const expandir = botao(nome);
    expect(expandir.contains(screen.getByText("Clã Teste"))).toBe(true);
    act(() => expandir.focus());
    expect((await screen.findByRole("tooltip")).textContent).toBe(nome);
    fireEvent.click(expandir);
    expect(voz().expanded).toBe(true);
  });

  it("no karaokê, diz o lugar na fila e a hora da vez", () => {
    const vez = (turn: string, espera: string[]) =>
      act(() =>
        voz().aplicarFila({
          channelId: CANAL.id, open: true, turn: { keyHex: turn, endsAt: 1 },
          items: espera.map((keyHex) => ({ keyHex, queuedAt: 1 })),
        }),
      );
    const { remote } = useCommunityStore.getState();
    act(() =>
      useCommunityStore.setState({
        remote: { ...remote, channels: { [CANAL.id]: { ...remote.channels[CANAL.id], speechMode: "queue" } } },
      } as never),
    );
    vez("bb".repeat(32), [EU]);
    expect(screen.getByText("Você é o nº 1 da fila")).toBeTruthy();
    vez(EU, []);
    expect(screen.getByText("É a sua vez, o palco é seu!")).toBeTruthy();
  });

  it("sem a permissão da tela, não oferece a tela nem a música, que cobra a mesma", () => {
    expect(botao("Música")).toBeTruthy();
    const { remote } = useCommunityStore.getState();
    act(() =>
      useCommunityStore.setState({
        remote: { ...remote, roles: { r1: { ...remote.roles.r1!, permissions: ["voice_speak"] } } },
      } as never),
    );
    expect(screen.queryByRole("button", { name: "Música" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tela" })).toBeNull();
    expect(botao("Câmera")).toBeTruthy();
  });

  it("reconectando, diz isso e não liga câmera nem tela numa sessão que não existe", () => {
    const toggleCamera = vi.fn();
    act(() => useVoiceStore.setState({ stage: "reconnecting", toggleCamera }));
    expect(screen.getByRole("status").textContent).toBe("Reconectando…");
    fireEvent.click(botao("Câmera"));
    expect(toggleCamera).not.toHaveBeenCalled();
    expect(botao("Câmera").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(botao("Tela"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("encerrada enquanto a pessoa estava num canal de texto, diz por quê", () => {
    act(() => voz().encerradaPeloHost("O canal desta chamada foi excluído."));
    expect(screen.getByRole("status").textContent).toBe("O canal desta chamada foi excluído.");
    expect(screen.queryByRole("button", { name: "Câmera" })).toBeNull();
  });
});

describe("ligar mídia pelo painel", () => {
  it("distingue duas capturas pendentes e só aceita outro clique depois da resposta", () => {
    const toggleMusica = vi.fn();
    const toggleCamera = vi.fn();
    act(() => useVoiceStore.setState({ musicaPendente: true, cameraPendente: true, toggleMusica, toggleCamera }));
    const aguardando = screen.getAllByRole("button", { name: "Ligando…", busy: true });
    expect(aguardando.map((b) => b.getAttribute("aria-description"))).toEqual([
      "Ligando Modo Música…", "Ligando câmera…",
    ]);
    for (const b of aguardando) {
      expect(b.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(b);
    }
    expect(toggleMusica).not.toHaveBeenCalled();
    expect(toggleCamera).not.toHaveBeenCalled();
    act(() => useVoiceStore.setState({ cameraPendente: false }));
    fireEvent.click(botao("Câmera"));
    expect(toggleCamera).toHaveBeenCalledOnce();
    expect(botao("Ligando…").getAttribute("aria-description")).toBe("Ligando Modo Música…");
  });

  it("o rótulo não cresce com o estado: quem diz ligado é `aria-pressed`, o ícone e o fundo", () => {
    act(() =>
      useVoiceStore.setState({
        musicaAtiva: true,
        participants: voz().participants.map((p) => ({ ...p, cameraOn: true })),
      }),
    );
    expect(botao("Câmera").getAttribute("aria-pressed")).toBe("true");
    expect(botao("Música").getAttribute("aria-pressed")).toBe("true");
    // "Parar tela" já é o que o clique faz: anunciar "pressionado" junto diria o contrário.
    expect(botao("Tela").hasAttribute("aria-pressed")).toBe(false);
  });

  it("a câmera negada leva aos dispositivos, e a música que não ligou diz o motivo", () => {
    const openAccountSettings = vi.fn();
    act(() => {
      useUiStore.setState({ openAccountSettings });
      useVoiceStore.setState({ erroDeCamera: "O sistema não autorizou a câmera.", musicaErro: "A música não ligou." });
    });
    expect(screen.getByText("A música não ligou.")).toBeTruthy();
    fireEvent.click(botao("Escolher câmera"));
    expect(openAccountSettings).toHaveBeenCalledWith("devices");
  });
});
