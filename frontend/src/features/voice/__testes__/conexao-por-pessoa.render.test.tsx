// @vitest-environment jsdom
/**
 * `frontend.md` §9 2.3 e §11 B7 — quem não me ouve, quem está oscilando, quem está chegando e quem
 * eu silenciei são quatro coisas diferentes, e nenhuma delas é "a pessoa está calada".
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { MeshStatus } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { VoiceOverlay } from "../VoiceOverlay";

const C = "c1";
const EU = "aa".repeat(32);
const NOMES: Record<string, string> = { Bia: "bb".repeat(32), Caio: "cc".repeat(32), Davi: "dd".repeat(32), Eva: "ee".repeat(32) };
const CANAL = { id: "ch-voz", communityId: C, name: "sala", type: "voice", categoryId: "cat1" };
const inicial = { comunidade: useCommunityStore.getState(), voz: useVoiceStore.getState(), ajustes: useSettingsStore.getState() };
const voz = () => useVoiceStore.getState();

const membro = (identityId: string, displayName: string) => ({
  identityId, communityId: C, displayName, handle: "@x", avatarColor: "accent", roleIds: [],
  joinedAt: "2026-01-10T12:00:00Z", presence: "online", banned: false,
});

/** Entra na chamada com cada um no estado pedido. */
function chamadaCom(estados: Record<string, MeshStatus>) {
  voz().aplicarRoster([EU, ...Object.keys(estados).map((n) => NOMES[n]!)].map((keyHex) => ({ keyHex })));
  for (const [nome, estado] of Object.entries(estados)) voz().aplicarEstadoDoPar(NOMES[nome]!, estado);
  useVoiceStore.setState({ stage: "connected" });
  render(<VoiceOverlay />);
}
const tile = (nome: string) => screen.getByRole("button", { name: new RegExp(`^${nome}`) });

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useVoiceStore.setState(inicial.voz, true);
  useSettingsStore.setState(inicial.ajustes, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: {
        [C]: {
          id: C, name: "Clã Teste", iconColor: "accent", isFounder: false, categoryIds: ["cat1"],
          roleIds: [], memberCount: 5, connection: { status: "connected", peers: 2 },
        },
      },
      order: [C],
      categories: { cat1: { id: "cat1", communityId: C, name: "Geral", channelIds: [CANAL.id], collapsed: false } },
      channels: { [CANAL.id]: { ...CANAL, speechMode: "free", queueTurnSeconds: 300 } },
      membersByCommunity: { [C]: [membro(EU, "Ana"), ...Object.entries(NOMES).map(([n, id]) => membro(id, n))] },
      euId: EU,
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  } as never);
  voz().join(CANAL as never, EU);
});
afterEach(() => {
  cleanup();
  voz().leave();
  vi.useRealTimers();
});

describe("a chamada diz de quem se trata, e não acusa quem está chegando", () => {
  it("quem acabou de entrar aparece conectando, sem aviso de conexão instável", () => {
    chamadaCom({ Bia: "ok", Caio: "connecting" });
    expect(tile("Caio").textContent).toContain("Conectando…");
    expect(tile("Caio").getAttribute("aria-label")).toBe("Caio, conectando…");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("sem conexão e instável são avisos diferentes, com o nome de todos", () => {
    chamadaCom({ Bia: "failed", Caio: "degraded", Davi: "degraded", Eva: "ok" });
    const avisos = screen.getAllByRole("status").map((e) => e.textContent);
    expect(avisos).toEqual([
      "Sem conexão com Bia. Vocês não se ouvem nesta chamada.",
      "Conexão instável com Caio e Davi",
    ]);
    expect(tile("Bia").textContent).toContain("Sem conexão com você");
    expect(tile("Caio").textContent).toContain("Conexão instável");
  });

  it("com muita gente afetada, o aviso conta em vez de listar", () => {
    chamadaCom({ Bia: "failed", Caio: "failed", Davi: "failed", Eva: "failed" });
    expect(screen.getByRole("status").textContent).toBe(
      "Sem conexão com Bia, Caio e mais 2 pessoas. Vocês não se ouvem nesta chamada.",
    );
  });

  it("quem sumiu há pouco está voltando, e não perdido, até a sala desistir de esperar", () => {
    chamadaCom({ Bia: "ok", Caio: "failed" });
    const sala = (caio: object) => act(() => voz().aplicarRoster([{ keyHex: EU }, { keyHex: NOMES["Bia"]! }, { keyHex: NOMES["Caio"]!, ...caio }]));
    sala({ semSinal: true });
    expect(tile("Caio").textContent).toContain("Reconectando…");
    expect(screen.getByRole("status").textContent).toBe("Conexão instável com Caio");
    sala({});
    expect(tile("Caio").textContent).toContain("Sem conexão com você");
  });

  it("quem eu silenciei é dito no tile, e não parece mudo", () => {
    chamadaCom({ Bia: "ok" });
    act(() => useSettingsStore.getState().setVolumeDaPessoa(C, NOMES["Bia"]!, 0));
    expect(tile("Bia").getAttribute("aria-label")).toBe("Bia, silenciado por você");
  });
});

describe("fixar com clique duplo não abre o perfil por cima", () => {
  it("o clique simples do mouse abre o perfil depois de um instante; o duplo só fixa", () => {
    vi.useFakeTimers();
    chamadaCom({ Bia: "ok" });
    fireEvent.click(tile("Bia"), { detail: 1 });
    fireEvent.click(tile("Bia"), { detail: 2 });
    fireEvent.doubleClick(tile("Bia"));
    act(() => void vi.advanceTimersByTime(1000));
    expect(voz().fixadoId).toBe(NOMES["Bia"]);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(tile("Bia"), { detail: 1 });
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByRole("dialog", { name: "Perfil de Bia" })).toBeTruthy();
  });
});
