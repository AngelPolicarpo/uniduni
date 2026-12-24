// @vitest-environment jsdom
/**
 * Emenda de 2026-12-24 a `frontend.md` §8 1.1 — com a grade aberta, microfone, áudio e
 * Configurações estavam duas vezes na tela. Tirar os da barra de usuário só vale enquanto os da
 * grade existem: nenhum estado da chamada pode ficar sem botão de microfone.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import { ChannelList } from "../../../components/shell/ChannelList";
import { UserBar } from "../../../components/shell/UserBar";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useUiStore } from "../../../store/uiStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { VoiceOverlay } from "../VoiceOverlay";

const C = "c1";
const EU = "aa".repeat(32);
const CANAL = { id: "ch-voz", communityId: C, name: "sala", type: "voice", categoryId: "cat1" };
const TEXTO = { id: "ch-texto", communityId: C, name: "geral", type: "text", categoryId: "cat1", unreadCount: 0, pendingMentions: 0, muted: false };
const inicial = {
  comunidade: useCommunityStore.getState(),
  voz: useVoiceStore.getState(),
  ui: useUiStore.getState(),
  identidade: useIdentityStore.getState(),
};

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useVoiceStore.setState(inicial.voz, true);
  useUiStore.setState(inicial.ui, true);
  useIdentityStore.setState({
    identity: { id: EU, handle: "@aaaa-aaaa", displayName: "Ana", avatarColor: "accent", publicKey: EU, presence: "idle" } as never,
  });
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: {
        [C]: {
          id: C, name: "Clã Teste", iconColor: "accent", isHostedByMe: false, categoryIds: ["cat1"],
          roleIds: [], memberCount: 1, connectionHealth: { hostStatus: "online" },
        },
      },
      order: [C],
      categories: { cat1: { id: "cat1", communityId: C, name: "Geral", channelIds: [TEXTO.id, CANAL.id], collapsed: false } },
      channels: { [TEXTO.id]: TEXTO, [CANAL.id]: { ...CANAL, speechMode: "free", queueTurnSeconds: 300 } },
      membersByCommunity: { [C]: [{
        identityId: EU, communityId: C, displayName: "Ana", handle: "@x", avatarColor: "accent", roleIds: [],
        joinedAt: "2026-01-10T12:00:00Z", presence: "idle", banned: false,
      }] },
      euId: EU,
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  } as never);
  useVoiceStore.getState().join(CANAL as never, EU);
  useVoiceStore.getState().aplicarRoster([{ keyHex: EU }]);
  useVoiceStore.setState({ stage: "connected" });
});
afterEach(() => {
  cleanup();
  useVoiceStore.getState().leave();
  useIdentityStore.setState(inicial.identidade, true);
});

/** Como o `AppShell`: a grade só existe expandida, e no destino das comunidades. */
function tela() {
  const grade = useVoiceStore.getState().expanded && useUiStore.getState().destino === "comunidade";
  render(<><UserBar />{grade && <VoiceOverlay />}</>);
  return {
    microfones: screen.getAllByRole("button", { name: /(Silenciar|Ativar) microfone/ }).length,
    naBarra: screen.queryByRole("button", { name: "Configurações de conta" }) !== null,
  };
}

it("com a grade aberta, os botões são só os dela, e a barra fica com o nome e a presença", () => {
  expect(tela()).toEqual({ microfones: 1, naBarra: false });
  expect(screen.getByRole("button", { name: /Ana.*Ausente/ })).toBeTruthy();
});

it("recolhida, eles voltam à barra: o painel da chamada não tem microfone", () => {
  useVoiceStore.getState().setExpanded(false);
  expect(tela()).toEqual({ microfones: 1, naBarra: true });
});

it("a chamada que caiu fica sem controles na grade, e a barra os tem", () => {
  useVoiceStore.setState({ stage: "failed", semChamada: { por: "falha", adiantaTentar: true } });
  expect(tela()).toEqual({ microfones: 1, naBarra: true });
});

it("nas conversas a grade não está na tela, mesmo marcada como aberta", () => {
  useUiStore.setState({ destino: "dm" });
  expect(tela()).toEqual({ microfones: 1, naBarra: true });
});

it("a lista destaca o que está na tela: a sala com a grade aberta, o canal de texto sem ela", () => {
  const comunidade = useCommunityStore.getState().remote.communities[C]!;
  render(<ChannelList community={comunidade} activeChannelId={TEXTO.id} onSelectChannel={() => {}} onJoinVoice={() => {}} />);
  const destacados = () => [...document.querySelectorAll('[aria-current="true"]')].map((e) => e.getAttribute("data-linha-da-lista"));
  expect(destacados()).toEqual([CANAL.id]);
  act(() => useVoiceStore.getState().setExpanded(false));
  expect(destacados()).toEqual([TEXTO.id]);
});
