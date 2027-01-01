// @vitest-environment jsdom
/** Os três controles pessoais permanecem junto ao perfil em todos os estados da chamada. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import { AppShell } from "../../../components/shell/AppShell";
import { ChannelList } from "../../../components/shell/ChannelList";
import { UserBar } from "../../../components/shell/UserBar";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useDmStore } from "../../../store/dmStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useUiStore } from "../../../store/uiStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { VoiceOverlay } from "../VoiceOverlay";

const C = "c1";
const EU = "aa".repeat(32);
const CANAL = { id: "ch-voz", communityId: C, name: "sala", type: "voice", categoryId: "cat1", unreadCount: 0, pendingMentions: 0 };
const TEXTO = { id: "ch-texto", communityId: C, name: "geral", type: "text", categoryId: "cat1", unreadCount: 0, pendingMentions: 0, muted: false };
const inicial = {
  comunidade: useCommunityStore.getState(),
  dm: useDmStore.getState(),
  voz: useVoiceStore.getState(),
  ui: useUiStore.getState(),
  identidade: useIdentityStore.getState(),
};

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useDmStore.setState(inicial.dm, true);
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
          id: C, name: "Clã Teste", iconColor: "accent", isFounder: false, categoryIds: ["cat1"],
          roleIds: [], memberCount: 1, connection: { status: "connected", peers: 2 },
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

function tela() {
  const grade = useVoiceStore.getState().expanded;
  render(<><UserBar />{grade && <VoiceOverlay />}</>);
  return {
    microfones: screen.getAllByRole("button", { name: /(Silenciar|Ativar) microfone|Aguardando sua vez/ }).length,
    naBarra: screen.queryByRole("button", { name: "Configurações de conta" }) !== null,
  };
}

it("com a grade aberta, os controles pessoais continuam ao lado do nome e da presença", () => {
  expect(tela()).toEqual({ microfones: 1, naBarra: true });
  const perfil = within(screen.getByRole("group", { name: "Controles do usuário" }));
  const chamada = within(screen.getByRole("group", { name: "Controles da chamada" }));
  for (const name of ["Silenciar microfone", "Ensurdecer", "Configurações de conta"]) {
    expect(perfil.getByRole("button", { name })).toBeTruthy();
    expect(chamada.queryByRole("button", { name })).toBeNull();
  }
  expect(chamada.queryByRole("button", { name: "Dispositivos" })).toBeNull();
  fireEvent.click(perfil.getByRole("button", { name: "Silenciar microfone" }));
  expect(useVoiceStore.getState().selfMuted).toBe(true);
  fireEvent.click(perfil.getByRole("button", { name: "Ensurdecer" }));
  expect(useVoiceStore.getState().selfDeafened).toBe(true);
  expect(screen.getByRole("button", { name: /Ana.*Ausente/ })).toBeTruthy();
});

it("o perfil explica a espera no karaokê e impede abrir o microfone fora de hora", () => {
  const { remote } = useCommunityStore.getState();
  useCommunityStore.setState({ remote: { ...remote,
    channels: { ...remote.channels, [CANAL.id]: { ...remote.channels[CANAL.id]!, speechMode: "queue" } },
  } });
  tela();
  const perfil = within(screen.getByRole("group", { name: "Controles do usuário" }));
  const microfone = perfil.getByRole("button", { name: "Aguardando sua vez na fila" });
  expect(microfone.getAttribute("aria-disabled")).toBe("true");
  const anterior = useVoiceStore.getState().acaoMicrofone;
  fireEvent.click(microfone);
  expect(useVoiceStore.getState().acaoMicrofone).toBe(anterior);
});

it("ao recolher, eles continuam na barra de usuário", () => {
  useVoiceStore.getState().setExpanded(false);
  expect(tela()).toEqual({ microfones: 1, naBarra: true });
});

it("a chamada que caiu fica sem controles na grade, e a barra os tem", () => {
  useVoiceStore.setState({ stage: "failed", semChamada: { por: "falha", adiantaTentar: true } });
  expect(tela()).toEqual({ microfones: 1, naBarra: true });
});

it("expande sobre as conversas diretas e devolve a mesma nota e os controles ao recolher", async () => {
  useVoiceStore.getState().setExpanded(false);
  useUiStore.setState({ destino: "dm", mobilePane: "content" });
  useDmStore.setState({ notasAbertas: true });
  await act(async () => { render(<AppShell />, { wrapper: MemoryRouter }); });
  const nota = screen.getByRole("textbox", { name: "Escrever nota" });
  const expandir = () => screen.getByRole("button", { name: "Expandir chamada em sala" });
  const chamada = () => screen.queryByRole("region", { name: "Chamada em sala" });
  fireEvent.click(expandir());
  expect(chamada()).toBe(document.activeElement);
  expect(nota.closest("[inert]")).toBeTruthy();
  expect(screen.getByRole("group", { name: "Controles da chamada" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Sair da chamada" })).toBeTruthy();
  expect(useUiStore.getState().destino).toBe("dm");
  fireEvent.click(screen.getByRole("button", { name: "Recolher chamada" }));
  expect(chamada()).toBeNull();
  expect(nota.closest("[inert]")).toBeNull();
  expect(screen.getByRole("textbox", { name: "Escrever nota" })).toBe(nota);
  fireEvent.click(expandir());
  fireEvent.click(screen.getByRole("button", { name: "Notas" }));
  expect(chamada()).toBeNull();
  expect(expandir()).toBeTruthy();
  expect(useVoiceStore.getState().channelId).toBe(CANAL.id);
});

it("a barra inferior expande a sala privada nas DMs usando o nome da sala", async () => {
  const { remote } = useCommunityStore.getState();
  const sala = { ...remote.communities[C]!, room: { leader: EU, activity: Date.now(), mutedText: [], mutedVoice: [] } };
  useCommunityStore.setState({ remote: { ...remote, communities: { [C]: sala } } });
  useVoiceStore.getState().setExpanded(false);
  useUiStore.setState({ destino: "dm", mobilePane: "content" });
  await act(async () => { render(<AppShell />, { wrapper: MemoryRouter }); });
  fireEvent.click(screen.getByText("Expandir chamada em Clã Teste"));
  const chamada = screen.getByRole("region", { name: "Chamada em Clã Teste" });
  // Uma troca no espelho de comunidades em segundo plano não é navegação nas DMs.
  act(() => useCommunityStore.setState({ activeCommunityId: null }));
  expect(document.activeElement).toBe(chamada);
  fireEvent.click(screen.getByRole("button", { name: "Sala privada Clã Teste" }));
  expect(chamada.isConnected).toBe(false);
  expect(screen.getByRole("region", { name: "Sala Clã Teste" })).toBeTruthy();
  expect(useVoiceStore.getState().channelId).toBe(CANAL.id);
});

it("mantém o painel compacto se ainda faltam dados para exibir a chamada", async () => {
  useUiStore.setState({ destino: "dm" });
  useVoiceStore.setState({ localId: null, expanded: true });
  await act(async () => { render(<AppShell />, { wrapper: MemoryRouter }); });
  expect(screen.getByRole("button", { name: "Sair da chamada" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Chamada em sala" })).toBeNull();
  act(() => useVoiceStore.setState({ localId: EU }));
  expect(screen.getByRole("region", { name: "Chamada em sala" })).toBeTruthy();
});

it("a lista destaca o que está na tela: a sala com a grade aberta, o canal de texto sem ela", () => {
  const comunidade = useCommunityStore.getState().remote.communities[C]!;
  render(<ChannelList community={comunidade} activeChannelId={TEXTO.id} onSelectChannel={() => {}} onJoinVoice={() => {}} />);
  const destacados = () => [...document.querySelectorAll('[aria-current="true"]')].map((e) => e.getAttribute("data-linha-da-lista"));
  expect(destacados()).toEqual([CANAL.id]);
  act(() => useVoiceStore.getState().setExpanded(false));
  expect(destacados()).toEqual([TEXTO.id]);
});
