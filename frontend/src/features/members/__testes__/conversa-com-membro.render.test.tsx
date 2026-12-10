// @vitest-environment jsdom
/**
 * U-33 (emenda de 2026-12-10) — a conversa direta a partir da comunidade: o item do menu de
 * membro e o botão do popover de perfil, com o rótulo pelo estado da conversa, a confirmação
 * antes de `dm.open` e a garantia de que um pedido recebido nunca é aceito por este caminho.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Member } from "../../../domain/types";
import type { DmConversationItem, DmConvState } from "../../../ipc/dto";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useDmStore } from "../../../store/dmStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useUiStore } from "../../../store/uiStore";

vi.mock("../../../live/dm", async (original) => ({
  ...(await original<typeof import("../../../live/dm")>()),
  abrirConversa: vi.fn(async () => undefined),
  abrirConversaCom: vi.fn(async () => "c-bia"),
}));

import { abrirConversa, abrirConversaCom } from "../../../live/dm";
import { DmPedidoDeConversa } from "../../dm/DmPedidoDeConversa";
import { MemberContextMenu } from "../MemberContextMenu";
import { ProfilePopover } from "../ProfilePopover";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CONVERSA = "cc".repeat(32);

function membro(identityId: string, displayName: string): Member {
  return {
    identityId,
    communityId: C,
    displayName,
    handle: `@${displayName.toLowerCase()}`,
    avatarColor: "accent",
    roleIds: [],
    joinedAt: "2026-12-01T00:00:00.000Z",
    presence: "online",
    banned: false,
  } as Member;
}

function conversaComBia(state: DmConvState): DmConversationItem {
  return {
    conversationId: CONVERSA,
    peer: { key: BIA, displayName: "Bia", handle: "@bia", avatarColor: 2 },
    state,
    sync: "synced",
    unread: { count: 0 },
  };
}

const estadoInicial = {
  comunidade: useCommunityStore.getState(),
  dm: useDmStore.getState(),
  identidade: useIdentityStore.getState(),
  ui: useUiStore.getState(),
};

beforeEach(() => {
  useCommunityStore.setState(estadoInicial.comunidade, true);
  useDmStore.setState(estadoInicial.dm, true);
  useIdentityStore.setState(estadoInicial.identidade, true);
  useUiStore.setState(estadoInicial.ui, true);
  useCommunityStore.setState({
    remote: { ...ESPELHO_VAZIO, membersByCommunity: { [C]: [membro(EU, "Ana"), membro(BIA, "Bia")] }, euId: EU },
  });
  useIdentityStore.setState({
    identity: { id: EU, handle: "@ana", displayName: "Ana", avatarColor: "accent", publicKey: EU, presence: "online" } as never,
  });
  vi.mocked(abrirConversa).mockClear();
  vi.mocked(abrirConversaCom).mockClear();
  vi.mocked(abrirConversaCom).mockResolvedValue("c-bia");
});
afterEach(cleanup);

function menuDe(identityId: string) {
  render(
    <MemberContextMenu
      communityId={C}
      identityId={identityId}
      open
      onClose={() => {}}
      onOpenProfile={() => {}}
      ponto={{ x: 10, y: 10 }}
    />,
  );
}

describe("o menu de membro oferece falar com a pessoa", () => {
  it("o rótulo segue o estado da conversa, logo depois de \"Ver perfil\"", () => {
    menuDe(BIA);
    const itens = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(itens[0]).toContain("Ver perfil");
    expect(itens[1]).toContain("Enviar pedido de conversa");
    cleanup();

    useDmStore.setState({ conversas: [conversaComBia("pending-out")] });
    menuDe(BIA);
    const item = screen.getByRole("menuitem", { name: /Ver pedido enviado/ });
    expect(item.textContent).toContain("Aguardando resposta");
    cleanup();

    useDmStore.setState({ conversas: [conversaComBia("accepted")] });
    menuDe(BIA);
    expect(screen.getByRole("menuitem", { name: /Enviar mensagem/ })).toBeTruthy();
  });

  it("no próprio membro não há item de conversa", () => {
    menuDe(EU);
    expect(screen.queryByRole("menuitem", { name: /conversa|mensagem|pedido/i })).toBeNull();
  });

  it("pedir só abre a confirmação: nada de dm.open, e a tela não sai da comunidade", () => {
    menuDe(BIA);
    fireEvent.click(screen.getByRole("menuitem", { name: /Enviar pedido de conversa/ }));
    expect(useUiStore.getState().pedidoDeConversa).toEqual({ peerKey: BIA, communityId: C });
    expect(abrirConversaCom).not.toHaveBeenCalled();
    expect(useUiStore.getState().destino).toBe("comunidade");
  });

  it("um pedido recebido só é aberto para ler — dm.open o aceitaria (§31.9 regra 1)", () => {
    useDmStore.setState({ conversas: [conversaComBia("pending-in")] });
    menuDe(BIA);
    fireEvent.click(screen.getByRole("menuitem", { name: /Ver pedido recebido/ }));
    expect(abrirConversaCom).not.toHaveBeenCalled();
    expect(abrirConversa).toHaveBeenCalledWith(CONVERSA);
    expect(useUiStore.getState().destino).toBe("dm");
    expect(useUiStore.getState().pedidoDeConversa).toBeNull();
  });
});

describe("a confirmação do pedido", () => {
  function confirmacao() {
    useUiStore.getState().pedirConversa({ peerKey: BIA, communityId: C });
    render(<DmPedidoDeConversa />);
    return screen.getByRole("dialog");
  }

  it("mostra a pessoa e o que acontece; cancelar não manda nada", () => {
    const modal = confirmacao();
    expect(modal.textContent).toContain("Enviar pedido de conversa a Bia?");
    expect(modal.textContent).toContain("@bia");
    expect(modal.textContent).toContain("Bia vai receber um pedido e decide se aceita");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(abrirConversaCom).not.toHaveBeenCalled();
    expect(useUiStore.getState().pedidoDeConversa).toBeNull();
  });

  it("mandar chama dm.open e só então vai para as conversas", async () => {
    confirmacao();
    fireEvent.click(screen.getByRole("button", { name: "Mandar pedido" }));
    expect(abrirConversaCom).toHaveBeenCalledWith(BIA);
    await waitFor(() => expect(useUiStore.getState().destino).toBe("dm"));
    expect(useUiStore.getState().pedidoDeConversa).toBeNull();
  });

  it("se dm.open falha, a tela fica na comunidade (o motivo vai no toast)", async () => {
    vi.mocked(abrirConversaCom).mockResolvedValue(null);
    confirmacao();
    fireEvent.click(screen.getByRole("button", { name: "Mandar pedido" }));
    await waitFor(() => expect(useUiStore.getState().pedidoDeConversa).toBeNull());
    expect(useUiStore.getState().destino).toBe("comunidade");
  });

  it("um pedido DELA que chega com a confirmação aberta não é aceito ao confirmar", () => {
    confirmacao();
    useDmStore.setState({ conversas: [conversaComBia("pending-in")] });
    fireEvent.click(screen.getByRole("button", { name: /Mandar pedido|Ver pedido recebido/ }));
    expect(abrirConversaCom).not.toHaveBeenCalled();
    expect(abrirConversa).toHaveBeenCalledWith(CONVERSA);
  });

  it("conversa esquecida: \"Voltar a conversar\", com os dois desfechos", () => {
    useDmStore.setState({ conversas: [conversaComBia("left")] });
    const modal = confirmacao();
    expect(modal.textContent).toContain("Voltar a conversar com Bia?");
    expect(modal.textContent).toContain("como um pedido seu");
    expect(screen.getByRole("button", { name: "Voltar a conversar" })).toBeTruthy();
  });

  it("com a política restrita, a nota é da política desta conta", () => {
    useDmStore.setState({ contactPolicy: "shared-community" });
    expect(confirmacao().textContent).toContain("Sua política de contato");
  });
});

describe("o popover de perfil tem o mesmo caminho", () => {
  function perfil(identityId: string, onClose = vi.fn()) {
    render(
      <ProfilePopover
        communityId={C}
        identityId={identityId}
        anchor={new DOMRect(10, 10, 10, 10)}
        onClose={onClose}
      />,
    );
    return onClose;
  }

  it("de outra pessoa: o botão fecha o popover e abre a confirmação", () => {
    const onClose = perfil(BIA);
    fireEvent.click(screen.getByRole("button", { name: "Enviar pedido de conversa" }));
    expect(onClose).toHaveBeenCalled();
    expect(useUiStore.getState().pedidoDeConversa).toEqual({ peerKey: BIA, communityId: C });
    expect(abrirConversaCom).not.toHaveBeenCalled();
  });

  it("pedido já enviado: diz que aguarda, e só abre", () => {
    useDmStore.setState({ conversas: [conversaComBia("pending-out")] });
    perfil(BIA);
    expect(screen.getByText("Aguardando resposta")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ver pedido enviado" }));
    expect(abrirConversa).toHaveBeenCalledWith(CONVERSA);
    expect(useUiStore.getState().destino).toBe("dm");
  });

  it("no próprio perfil não há botão de conversa", () => {
    perfil(EU);
    expect(screen.queryByRole("button", { name: /conversa|mensagem|pedido/i })).toBeNull();
  });
});
