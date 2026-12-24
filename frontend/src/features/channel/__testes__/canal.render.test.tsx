// @vitest-environment jsdom
/**
 * B20 — render das três superfícies que §134.7 deixou "cobertas pelo dado que as alimenta,
 * não pelo JSX": o divisor de não lidas do canal, o botão de reconectar do guarda de conexão e
 * o indicador de digitação.
 *
 * Foi este último que o teste achou: o delta de `typing.changed` é o conjunto inteiro de quem
 * digita, mandado igual a todo assinante do canal (§17.6) — inclusive a quem está digitando.
 * O indicador não tirava a identidade local, e quem escrevia lia o próprio nome no rodapé.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { Channel, Member, Message } from "../../../domain/types";
import { useSessao } from "../../../live/sessao";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useMessageStore } from "../../../store/messageStore";
import { useVoiceStore } from "../../../store/voiceStore";

const estadoDaVoz = useVoiceStore.getState();

let soltarReconexao: () => void = () => {};
vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  iniciarSincronizacao: vi.fn(async () => undefined),
  abrirComunidade: vi.fn(async () => undefined),
  sincronizarMensagens: vi.fn(async () => undefined),
  assinarTypingDoCanal: vi.fn(),
  reconectarSincronizacao: vi.fn(
    () =>
      new Promise<void>((r) => {
        soltarReconexao = r;
      }),
  ),
}));

import { assinarTypingDoCanal, reconectarSincronizacao } from "../../../live/sincronizacao";
import { Sincronizador } from "../../../live/Sincronizador";
import { MessageList } from "../MessageList";
import { TypingIndicator } from "../TypingIndicator";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CAIO = "cc".repeat(32);

const canal: Channel = {
  id: "ch1",
  communityId: C,
  categoryId: "cat1",
  type: "text",
  name: "geral",
  unreadCount: 2,
  pendingMentions: 0,
  muted: false,
} as Channel;

function mensagem(seq: number, autor: string, content: string): Message {
  return {
    id: `m${seq}`,
    seq,
    channelId: canal.id,
    authorId: autor,
    content,
    timestamp: new Date(Date.UTC(2026, 11, 7, 12, seq)).toISOString(),
    edited: false,
    pinned: false,
    reactions: [],
    attachments: [],
    mentions: [],
    deliveryState: "sent",
  } as Message;
}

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

const estadoInicial = {
  comunidade: useCommunityStore.getState(),
  mensagens: useMessageStore.getState(),
  identidade: useIdentityStore.getState(),
  sessao: useSessao.getState(),
};

beforeEach(() => {
  useCommunityStore.setState(estadoInicial.comunidade, true);
  useMessageStore.setState(estadoInicial.mensagens, true);
  useIdentityStore.setState(estadoInicial.identidade, true);
  useSessao.setState(estadoInicial.sessao, true);
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      channels: { [canal.id]: canal },
      membersByCommunity: { [C]: [membro(EU, "Ana"), membro(BIA, "Bia"), membro(CAIO, "Caio")] },
      euId: EU,
    },
  });
  useIdentityStore.setState({
    identity: { id: EU, handle: "@ana", displayName: "Ana", avatarColor: "accent", publicKey: EU, presence: "online" } as never,
  });
  vi.mocked(assinarTypingDoCanal).mockClear();
  vi.mocked(reconectarSincronizacao).mockClear();
});
afterEach(cleanup);

/* ─── Divisor de não lidas ────────────────────────────────────────────────── */

describe("divisor de não lidas do canal (§134.3, `firstUnreadSeq`)", () => {
  function lista(firstUnreadSeq: number | undefined) {
    useMessageStore.setState({
      remoteMessages: {
        [canal.id]: [mensagem(1, BIA, "bom dia"), mensagem(2, EU, "oi"), mensagem(3, CAIO, "novidade"), mensagem(4, BIA, "outra")],
      },
    });
    return render(<MessageList channel={{ ...canal, firstUnreadSeq }} readOnly={false} onReply={() => {}} />);
  }

  it("ancora na posição do log: uma vez, logo antes da mensagem de `seq` igual", () => {
    const { container } = lista(3);
    expect(screen.getAllByText("Novas mensagens")).toHaveLength(1);
    const texto = container.textContent ?? "";
    expect(texto.indexOf("Novas mensagens")).toBeGreaterThan(texto.indexOf("oi"));
    expect(texto.indexOf("Novas mensagens")).toBeLessThan(texto.indexOf("novidade"));
  });

  it("sem `firstUnreadSeq`, não há divisor", () => {
    lista(undefined);
    expect(screen.queryByText("Novas mensagens")).toBeNull();
  });
});

/* ─── Indicador de digitação ──────────────────────────────────────────────── */

describe("indicador de digitação (§134.3, §17.6)", () => {
  function digitando(ids: string[]) {
    useMessageStore.getState().setTyping(canal.id, ids);
    return render(<TypingIndicator channelId={canal.id} communityId={C} />);
  }

  it("nomeia quem digita, pelo nome do membro", () => {
    digitando([BIA]);
    expect(screen.getByText("Bia está digitando…")).toBeTruthy();
  });

  it("junta dois nomes com \"e\"", () => {
    digitando([BIA, CAIO]);
    expect(screen.getByText("Bia e Caio estão digitando…")).toBeTruthy();
  });

  it("quem está digitando não lê o próprio nome — o host manda o conjunto inteiro a todo assinante", () => {
    const { container } = digitando([EU]);
    expect(container.textContent).toBe("");
  });

  it("comigo e mais uma pessoa, só a outra aparece", () => {
    digitando([BIA, EU.toUpperCase()]);
    expect(screen.getByText("Bia está digitando…")).toBeTruthy();
  });
});

/* ─── Guarda de conexão ───────────────────────────────────────────────────── */

describe("guarda de conexão — o botão de reconectar (§134.1)", () => {
  it("falhou: diz que o núcleo não respondeu e oferece refazer o aperto de mão, uma vez por vez", async () => {
    useSessao.setState({ estado: "falhou", motivo: "O núcleo não voltou depois de três reinícios." } as never);
    render(
      <Sincronizador>
        <p>conteúdo</p>
      </Sincronizador>,
    );
    expect(screen.getByText("O Uniduni não respondeu")).toBeTruthy();
    expect(screen.queryByText("conteúdo")).toBeNull();
    const botao = screen.getByRole("button", { name: "Tentar novamente" });
    fireEvent.click(botao);
    expect(reconectarSincronizacao).toHaveBeenCalledTimes(1);
    // O rótulo continua no lugar e o botão ocupado não aceita outro clique (§17).
    expect(botao.getAttribute("aria-busy")).toBe("true");
    expect(botao.hasAttribute("disabled")).toBe(true);
    fireEvent.click(botao);
    expect(reconectarSincronizacao).toHaveBeenCalledTimes(1);
    await act(async () => soltarReconexao());
    expect(screen.getByRole("button", { name: "Tentar novamente" }).hasAttribute("disabled")).toBe(false);
  });

  it("reconectando: a tela continua, com a faixa por cima — não volta à tela de conexão", () => {
    useSessao.setState({ estado: "reconectando" } as never);
    render(
      <Sincronizador>
        <p>conteúdo</p>
      </Sincronizador>,
    );
    expect(screen.getByText("conteúdo")).toBeTruthy();
    expect(screen.getByText("Reconectando… Você pode continuar lendo.")).toBeTruthy();
  });

  it("pronto: declara interesse de digitação no canal aberto e troca quando o canal troca", () => {
    useSessao.setState({ estado: "pronto" } as never);
    useCommunityStore.setState({ activeCommunityId: C, activeChannelByCommunity: { [C]: "ch1" } });
    render(
      <Sincronizador>
        <p>conteúdo</p>
      </Sincronizador>,
    );
    expect(assinarTypingDoCanal).toHaveBeenLastCalledWith(C, "ch1");
    act(() => {
      useCommunityStore.setState({ activeChannelByCommunity: { [C]: "ch2" } });
    });
    expect(assinarTypingDoCanal).toHaveBeenLastCalledWith(C, "ch2");
  });
});

/* ─── Menu da mensagem no ponto do clique ─────────────────────────────────── */

describe("menu da mensagem (§6, fatia de menus)", () => {
  function comRetangulos() {
    // jsdom não faz layout: a linha ocupa a largura, o menu é uma caixa de 200×100.
    const espioes = [
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
        new DOMRect(0, 0, 1000, 50),
      ),
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200),
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(100),
    ];
    return { mockRestore: () => espioes.forEach((e) => e.mockRestore()) };
  }

  it("clique direito abre no ponto do clique, não sob o \"⋯\" do canto", () => {
    useMessageStore.setState({ remoteMessages: { [canal.id]: [mensagem(1, BIA, "bom dia")] } });
    const { container } = render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
    const espiao = comRetangulos();
    try {
      const linha = container.querySelector("#msg-m1")!;
      expect(fireEvent.contextMenu(linha, { clientX: 420, clientY: 45 })).toBe(false);
      const menu = screen.getByRole("menu", { name: "Ações da mensagem" });
      expect(menu.style.getPropertyValue("--menu-x")).toBe("420px");
      expect(menu.style.getPropertyValue("--menu-y")).toBe("45px");
      expect(screen.getByRole("menuitem", { name: "Copiar texto" })).toBeTruthy();
    } finally {
      espiao.mockRestore();
    }
  });

  it("clique direito no nome do autor abre o menu da PESSOA, no ponto — não o da mensagem (U-33)", () => {
    useMessageStore.setState({ remoteMessages: { [canal.id]: [mensagem(1, BIA, "bom dia")] } });
    render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
    const espiao = comRetangulos();
    try {
      const nome = screen.getByRole("button", { name: "Bia" });
      expect(fireEvent.contextMenu(nome, { clientX: 120, clientY: 30 })).toBe(false);
      const menu = screen.getByRole("menu", { name: "Ações de Bia" });
      expect(menu.style.getPropertyValue("--menu-x")).toBe("120px");
      expect(screen.queryByRole("menu", { name: "Ações da mensagem" })).toBeNull();
      expect(screen.getByRole("menuitem", { name: "Enviar pedido de conversa" })).toBeTruthy();
    } finally {
      espiao.mockRestore();
    }
  });

  it("o perfil aberto pelo autor leva as ações de chamada quando os dois estão nela (U-37)", () => {
    useMessageStore.setState({ remoteMessages: { [canal.id]: [mensagem(1, BIA, "bom dia")] } });
    const participante = (identityId: string) => ({
      identityId,
      speaking: false,
      muted: false,
      deafened: false,
      cameraOn: false,
      sharingScreen: false,
      connectionToMe: "ok" as const,
    });
    render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Bia" }));
    expect(screen.queryByRole("button", { name: "Fixar como principal" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    cleanup();

    useVoiceStore.setState({ communityId: C, localId: EU, participants: [participante(EU), participante(BIA)] });
    // Quem modera a voz vê "Silenciar nesta chamada" também no menu do autor.
    useCommunityStore.setState((s) => ({
      remote: {
        ...s.remote,
        roles: { mod: { id: "mod", communityId: C, name: "Mod", position: 1, permissions: ["voice_mute_others"] } as never },
        membersByCommunity: {
          [C]: s.remote.membersByCommunity[C]!.map((m) => (m.identityId === EU ? { ...m, roleIds: ["mod"] } : m)),
        },
      },
    }));
    const espiao = comRetangulos();
    try {
      render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: "Bia" }));
      expect(screen.getByRole("button", { name: "Fixar como principal" })).toBeTruthy();
      fireEvent.keyDown(document, { key: "Escape" });
      cleanup();
      render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
      fireEvent.contextMenu(screen.getByRole("button", { name: "Bia" }), { clientX: 120, clientY: 30 });
      expect(screen.getByRole("menuitem", { name: /Silenciar nesta chamada/ })).toBeTruthy();
    } finally {
      espiao.mockRestore();
      useVoiceStore.setState(estadoDaVoz, true);
    }
  });

  it("mensagem apagada não tem menu, e o clique direito segue para o sistema", () => {
    useMessageStore.setState({
      remoteMessages: { [canal.id]: [{ ...mensagem(1, BIA, ""), deleted: true }] },
    });
    const { container } = render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
    expect(fireEvent.contextMenu(container.querySelector("#msg-m1")!)).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
