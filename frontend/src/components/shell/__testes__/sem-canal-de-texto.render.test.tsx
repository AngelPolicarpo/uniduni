// @vitest-environment jsdom
/**
 * Comunidade sem canal de texto: só salas de voz, ou os canais ainda não chegaram. O shell só
 * desenhava a área de conteúdo com um canal aberto, então a tela ficava preta: sem explicação,
 * sem como criar o canal e, na encerrada, sem o aviso nem o "Excluir" de U-17.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Channel, Community, Role } from "../../../domain/types";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useConnectionStore } from "../../../store/connectionStore";
import { useUiStore } from "../../../store/uiStore";
import { AppShell } from "../AppShell";
import { ChannelList } from "../ChannelList";
import { SemCanalDeTexto } from "../SemCanalDeTexto";

const C = "c1";
const EU = "aa".repeat(32);
const comunidade = {
  id: C,
  name: "Clã Teste",
  iconColor: "accent",
  hostPeerId: "chave-do-host",
  isHostedByMe: true,
  categoryIds: [],
  roleIds: ["r1"],
  connectionHealth: { hostStatus: "online" },
} as unknown as Community;
const sala = { id: "v1", communityId: C, categoryId: "k1", type: "voice", name: "Sala" } as Channel;

const inicial = {
  comunidade: useCommunityStore.getState(),
  conexao: useConnectionStore.getState(),
  ui: useUiStore.getState(),
};

/** `gerencia`: o cargo de quem olha pode criar canais. */
function montar(patch: Partial<Community> = {}, canais: Channel[] = [], gerencia = true) {
  const c = { ...comunidade, ...patch };
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [C]: c },
      order: [C],
      channels: Object.fromEntries(canais.map((ch) => [ch.id, ch])),
      roles: { r1: { id: "r1", communityId: C, permissions: gerencia ? ["manage_channels"] : [] } as unknown as Role },
      membersByCommunity: { [C]: [{ identityId: EU, communityId: C, displayName: "Ana", roleIds: ["r1"] }] as never },
      euId: EU,
    },
    joinedCommunityIds: [C],
    activeCommunityId: C,
  });
  return render(<SemCanalDeTexto community={c} />);
}

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useConnectionStore.setState(inicial.conexao, true);
  useUiStore.setState(inicial.ui, true);
});
afterEach(cleanup);

describe("área de conteúdo sem canal de texto", () => {
  it("o shell desenha a explicação no lugar do canal", () => {
    montar({}, [sala], false);
    cleanup();
    render(<AppShell />, { wrapper: MemoryRouter });
    expect(screen.getByRole("heading", { name: "Só canais de voz por aqui" })).toBeTruthy();
  });

  it("quem gerencia canais cria o primeiro dali mesmo", () => {
    montar();
    expect(screen.getByRole("heading").textContent).toBe("Nenhum canal ainda");
    fireEvent.click(screen.getByRole("button", { name: "Criar canal de texto" }));
    expect(useUiStore.getState().channelDialog).toEqual({ kind: "create-channel" });
  });

  it("só com salas de voz, diz onde está a chamada", () => {
    montar({}, [sala], false);
    expect(screen.getByRole("heading").textContent).toBe("Só canais de voz por aqui");
    expect(screen.getByText("Escolha uma sala na lista para entrar na chamada.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("com o host fora, não manda entrar numa sala que não abre, e a ação fica à vista desligada", () => {
    montar({ connectionHealth: { hostStatus: "offline" } }, [sala]);
    expect(screen.getByText("Voz precisa do host conectado.")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Criar canal de texto" }).disabled).toBe(true);
  });

  it("encerrada: o aviso de U-17 e o botão de excluir continuam alcançáveis", () => {
    montar({ endedAt: Date.UTC(2026, 11, 1, 12), connectionHealth: { hostStatus: "offline" } }, [sala]);
    expect(screen.getByText(/Esta comunidade foi encerrada em/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Excluir cópia" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Criar canal de texto" })).toBeNull();
  });

  it("antes da primeira leitura não afirma que está vazia, e a lista mostra que carrega", () => {
    const naoLida = { hostPeerId: C };
    montar(naoLida);
    expect(screen.queryByRole("heading")).toBeNull();
    cleanup();
    const nada = () => undefined;
    const lista = { activeChannelId: undefined, onSelectChannel: nada, onJoinVoice: nada };
    const { rerender } = render(<ChannelList {...lista} community={{ ...comunidade, ...naoLida }} />);
    expect(screen.getByRole("status", { name: "Carregando os canais" })).toBeTruthy();
    rerender(<ChannelList {...lista} community={comunidade} />);
    expect(screen.queryByRole("status", { name: "Carregando os canais" })).toBeNull();
  });
});
