// @vitest-environment jsdom
/**
 * Recolher uma categoria escondia o que estava acontecendo nela: a mensagem nova, a menção, o
 * canal aberto e a sala da chamada em que se está.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Channel, Community } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { ChannelList } from "../ChannelList";

const C = "c1";
const comunidade = {
  id: C,
  name: "Clã Teste",
  iconColor: "accent",
  hostPeerId: "chave-do-host",
  categoryIds: ["k1"],
  roleIds: [],
  connectionHealth: { hostStatus: "online" },
} as unknown as Community;
const canal = (id: string, patch: Partial<Channel> = {}) =>
  ({ id, communityId: C, categoryId: "k1", type: "text", name: id, unreadCount: 0, pendingMentions: 0, muted: false, ...patch }) as Channel;

const inicial = { comunidade: useCommunityStore.getState(), voz: useVoiceStore.getState() };
beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useVoiceStore.setState(inicial.voz, true);
});
afterEach(cleanup);

/** Os canais à vista e o que o cabeçalho da categoria anuncia. */
function montar(canais: Channel[], { recolhida = true, ativo = "" } = {}) {
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: comunidade },
      categories: { k1: { id: "k1", communityId: C, name: "Projetos", channelIds: canais.map((c) => c.id), collapsed: false } },
      channels: Object.fromEntries(canais.map((c) => [c.id, c])),
    },
    collapsedCategoryIds: { [C]: recolhida ? ["k1"] : [] },
  });
  render(<ChannelList community={comunidade} activeChannelId={ativo} onSelectChannel={() => undefined} onJoinVoice={() => undefined} />);
  const lista = within(screen.getByRole("navigation", { name: "Canais" }));
  return {
    cabecalho: lista.getByRole("heading").textContent,
    aVista: lista.queryAllByRole("button", { name: /^Opções de / }).map((b) => b.getAttribute("aria-label")?.slice(10)),
  };
}

it("o cabeçalho responde pelas menções e não lidas do que ficou guardado", () => {
  const canais = [canal("geral", { unreadCount: 3 }), canal("arte", { unreadCount: 2, pendingMentions: 2 }), canal("som", { pendingMentions: 1 })];
  expect(montar(canais)).toEqual({ cabecalho: "Projetos33 menções pendentes", aVista: [] });
  cleanup();
  expect(montar([canais[0]!]).cabecalho).toBe("ProjetosMensagens não lidas");
  cleanup();
  expect(montar(canais, { recolhida: false }).cabecalho).toBe("Projetos");
});

it("canal silenciado não chama pelo cabeçalho, como não chama na linha", () => {
  expect(montar([canal("geral", { unreadCount: 3, muted: true })]).cabecalho).toBe("Projetos");
});

it("o canal aberto e a sala da chamada continuam à vista", () => {
  useVoiceStore.setState({ channelId: "sala", participants: [] });
  const canais = [canal("geral", { unreadCount: 1 }), canal("arte"), canal("sala", { type: "voice" })];
  // O que já está à vista não se repete no cabeçalho.
  expect(montar(canais, { ativo: "geral" })).toEqual({ cabecalho: "Projetos", aVista: ["geral", "sala"] });
});
