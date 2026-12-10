// @vitest-environment jsdom
/**
 * Defeitos do shell que qualquer pessoa encontra (plano de interface, fatia 2):
 *
 * - No destino de conversas a última comunidade continuava com a marca de ativa no rail, ao
 *   lado do botão de conversas: dois "ativos" ao mesmo tempo.
 * - Shift+clique no canal silenciava; §8 1.1.1 diz que é "Marcar como lido".
 * - Ctrl+K nas conversas não mostrava nada e deixava a busca aberta à espera, e ela aparecia
 *   ao voltar para a comunidade.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Channel, Community } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useUiStore } from "../../../store/uiStore";
import { CommunityRail } from "../CommunityRail";
import { ChannelListItem } from "../ChannelListItem";
import { useSearchShortcut } from "../shellHooks";

const C = "c1";
const comunidade = {
  id: C,
  name: "Clã Teste",
  iconColor: "accent",
  isHostedByMe: true,
  categoryIds: [],
  connectionHealth: { hostStatus: "online" },
} as unknown as Community;
const canal = {
  id: "ch1",
  communityId: C,
  categoryId: "cat1",
  type: "text",
  name: "geral",
  unreadCount: 3,
  pendingMentions: 0,
  muted: false,
} as Channel;

const inicial = { comunidade: useCommunityStore.getState(), ui: useUiStore.getState() };

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useUiStore.setState(inicial.ui, true);
  useCommunityStore.setState({
    remote: { ...ESPELHO_VAZIO, communities: { [C]: comunidade }, order: [C], channels: { [canal.id]: canal } },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  });
});
afterEach(cleanup);

describe("rail — um ativo por vez", () => {
  it("na comunidade, o ícone dela é o atual", () => {
    render(<CommunityRail />);
    expect(screen.getByRole("button", { name: "Clã Teste" }).getAttribute("aria-current")).toBe("true");
  });

  it("nas conversas diretas, nenhuma comunidade é a atual", () => {
    useUiStore.getState().abrirDm();
    render(<CommunityRail />);
    expect(screen.getByRole("button", { name: "Clã Teste" }).getAttribute("aria-current")).toBeNull();
  });
});

/** O botão da linha, não o "⋯" ("Opções de geral") que mora ao lado dele. */
function linhaDoCanal(nome: string) {
  return screen.getByRole("button", { name: (n) => n.includes(nome) && !n.startsWith("Opções") });
}

describe("Shift+clique no canal (§8 1.1.1)", () => {
  it("marca como lido, não silencia, e não navega", () => {
    const markChannelRead = vi.fn();
    const toggleChannelMuted = vi.fn();
    useCommunityStore.setState({ markChannelRead, toggleChannelMuted });
    const onSelect = vi.fn();
    render(
      <ul>
        <ChannelListItem channel={canal} active={false} onSelect={onSelect} />
      </ul>,
    );
    fireEvent.click(linhaDoCanal("geral"), { shiftKey: true });
    expect(markChannelRead).toHaveBeenCalledWith("ch1");
    expect(toggleChannelMuted).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("no canal de voz, Shift+clique entra, como o clique", () => {
    const markChannelRead = vi.fn();
    useCommunityStore.setState({ markChannelRead });
    const onJoinVoice = vi.fn();
    render(
      <ul>
        <ChannelListItem channel={{ ...canal, type: "voice", name: "sala" }} active={false} onJoinVoice={onJoinVoice} />
      </ul>,
    );
    fireEvent.click(linhaDoCanal("sala"), { shiftKey: true });
    expect(onJoinVoice).toHaveBeenCalled();
    expect(markChannelRead).not.toHaveBeenCalled();
  });
});

function ComAtalho() {
  useSearchShortcut();
  return null;
}

describe("Ctrl+K (§8 1.2)", () => {
  it("na comunidade, abre a busca", () => {
    render(<ComAtalho />);
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    expect(useUiStore.getState().searchScope).toBe("community");
  });

  it("nas conversas diretas, não faz nada — a busca não fica aberta à espera", () => {
    useUiStore.getState().abrirDm();
    render(<ComAtalho />);
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    expect(useUiStore.getState().searchScope).toBeNull();
  });

  it("ir para as conversas fecha a busca que estava aberta na comunidade", () => {
    useUiStore.getState().openSearch("community");
    useUiStore.getState().abrirDm();
    expect(useUiStore.getState().searchScope).toBeNull();
  });
});
