// @vitest-environment jsdom
/**
 * §9 2.1 e 2.2 (emendas de 2026-12-10) — as ações da thread, a bolha que ainda não saiu, os
 * estados da lista, o lido, o teclado do composer e o seletor que vira.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const anexoFalso = vi.hoisted(() => ({ atual: null as unknown }));
vi.mock("../composerAttachment", () => ({
  useAttachmentStaging: () => ({ anexo: anexoFalso.atual, anexar: vi.fn(), limpar: vi.fn() }),
}));
vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarMensagens: vi.fn(async () => undefined),
  carregarMensagensAnteriores: vi.fn(async () => undefined),
  marcarCanalLido: vi.fn(),
  avisarQueEstouDigitando: vi.fn(),
}));

import { RascunhosDaConta } from "../../../components/shell/RascunhosDaConta";
import { ShellRightPanel } from "../../../components/shell/ShellRightPanel";
import type { Channel, Community, Message, Role } from "../../../domain/types";
import { carregarMensagensAnteriores, marcarCanalLido, sincronizarMensagens } from "../../../live/sincronizacao";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { useIdentityStore } from "../../../store/identityStore";
import { useMessageStore } from "../../../store/messageStore";
import { useUiStore } from "../../../store/uiStore";
import { Composer } from "../Composer";
import { EmojiPicker } from "../EmojiPicker";
import { MessageList } from "../MessageList";
import { MessageRow } from "../MessageRow";

const C = "c1";
const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);

const canal = {
  id: "ch1",
  communityId: C,
  categoryId: "cat1",
  type: "text",
  name: "geral",
  unreadCount: 0,
  pendingMentions: 0,
  muted: false,
} as Channel;

const CARGO = {
  id: "r1",
  communityId: C,
  name: "Membro",
  position: 1,
  permissions: ["send_messages", "add_reactions", "pin_messages"],
} as unknown as Role;

function mensagem(seq: number | undefined, autor: string, content: string, extra: Partial<Message> = {}): Message {
  return {
    id: seq === undefined ? "bolha-1" : `m${seq}`,
    ...(seq === undefined ? {} : { seq }),
    channelId: canal.id,
    authorId: autor,
    content,
    timestamp: new Date(Date.UTC(2026, 11, 7, 12, seq ?? 59)).toISOString(),
    edited: false,
    pinned: false,
    reactions: [],
    attachments: [],
    mentions: [],
    deliveryState: "sent",
    ...extra,
  } as Message;
}

const inicial = {
  comunidade: useCommunityStore.getState(),
  mensagens: useMessageStore.getState(),
  identidade: useIdentityStore.getState(),
  ui: useUiStore.getState(),
};

beforeEach(() => {
  useCommunityStore.setState(inicial.comunidade, true);
  useMessageStore.setState(inicial.mensagens, true);
  useIdentityStore.setState(inicial.identidade, true);
  useUiStore.setState(inicial.ui, true);
  anexoFalso.atual = null;
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      channels: { [canal.id]: canal },
      roles: { [CARGO.id]: CARGO },
      membersByCommunity: {
        [C]: [EU, BIA].map((id) => ({
          identityId: id,
          communityId: C,
          displayName: id === EU ? "Ana" : "Bia",
          handle: id === EU ? "@aaaa-aaaa" : "@bbbb-bbbb",
          avatarColor: "accent",
          roleIds: [CARGO.id],
          joinedAt: "2026-12-01T00:00:00.000Z",
          presence: "online",
          banned: false,
        })) as never,
      },
      euId: EU,
    },
  });
  useIdentityStore.setState({
    identity: { id: EU, handle: "@aaaa-aaaa", displayName: "Ana", avatarColor: "accent", publicKey: EU, presence: "online" } as never,
  });
  vi.mocked(marcarCanalLido).mockClear();
  vi.mocked(carregarMensagensAnteriores).mockClear();
  vi.mocked(sincronizarMensagens).mockClear();
});
afterEach(cleanup);

describe("§9 2.2 — a thread tem ações, sem responder dentro dela", () => {
  it("reagir existe; Responder e Responder em thread não", () => {
    render(<MessageRow message={mensagem(1, BIA, "oi")} communityId={C} groupStart readOnly={false} onReply={() => {}} naThread />);
    expect(screen.getByRole("button", { name: "Reagir" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Responder" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    const itens = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(itens.some((t) => t?.includes("Adicionar reação"))).toBe(true);
    expect(itens.some((t) => t?.includes("Responder"))).toBe(false);
  });

  it("no canal, as duas continuam", () => {
    render(<MessageRow message={mensagem(1, BIA, "oi")} communityId={C} groupStart readOnly={false} onReply={() => {}} />);
    expect(screen.getByRole("button", { name: "Responder" })).toBeTruthy();
  });
});

describe("a mensagem que ainda não saiu", () => {
  it("o menu da bolha tem só copiar e descartar; descartar chama a store", () => {
    const descartarEnvio = vi.fn();
    useMessageStore.setState({ descartarEnvio });
    render(
      <MessageRow
        message={mensagem(undefined, EU, "na fila", { deliveryState: "queued" })}
        communityId={C}
        groupStart
        readOnly={false}
        onReply={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "Reagir" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mais opções" }));
    const itens = screen.getAllByRole("menuitem").map((i) => i.textContent ?? "");
    expect(itens).toHaveLength(2);
    expect(itens[0]).toContain("Copiar texto");
    expect(itens[1]).toContain("Descartar mensagem");
    fireEvent.click(screen.getAllByRole("menuitem")[1]!);
    expect(descartarEnvio).toHaveBeenCalledWith("bolha-1");
  });

  it("a falha diz o motivo em frase e oferece descartar ao lado de tentar de novo", () => {
    const descartarEnvio = vi.fn();
    useMessageStore.setState({ descartarEnvio, errosPorRef: { "bolha-1": "E_CHANNEL_READ_ONLY" } });
    render(
      <MessageRow
        message={mensagem(undefined, EU, "x", { deliveryState: "failed" })}
        communityId={C}
        groupStart
        readOnly={false}
        onReply={() => {}}
      />,
    );
    expect(document.body.textContent).toContain("(este canal é somente leitura para o seu cargo)");
    expect(document.body.textContent).not.toContain("E_CHANNEL_READ_ONLY");
    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    expect(descartarEnvio).toHaveBeenCalledWith("bolha-1");
  });

  it("só oferece tentar de novo quando há o que reenviar: da recuperada e descartada só o texto voltou", () => {
    const linha = (
      <MessageRow
        message={mensagem(undefined, EU, "x", { deliveryState: "failed" })}
        communityId={C}
        groupStart
        readOnly={false}
        onReply={() => {}}
      />
    );
    useMessageStore.setState({ errosPorRef: { "bolha-1": "descartada (expired)" } });
    render(linha);
    expect(document.body.textContent).toContain("Não foi possível enviar");
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    expect(screen.getByRole("button", { name: "Descartar" })).toBeTruthy();
    cleanup();
    useMessageStore.setState({ opIdPorRef: { "bolha-1": "op-1" } });
    render(linha);
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  });
});

describe("§9 2.1 — a lista do canal", () => {
  it("sem página ainda: skeleton, não \"ninguém enviou mensagem\"", () => {
    render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
    expect(screen.getByRole("status", { name: "Carregando mensagens de #geral" })).toBeTruthy();
    expect(document.body.textContent).not.toContain(`Este é o início de #${canal.name}`);
  });

  it("a primeira leitura falhou: diz e oferece de novo", () => {
    useMessageStore.setState({ paginaPorCanal: { [canal.id]: { estado: "erro" } } });
    render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível carregar as mensagens de #geral");
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(sincronizarMensagens).toHaveBeenCalledWith(C, canal.id);
  });

  it("canal lido de verdade vazio continua dizendo que é o início", () => {
    useMessageStore.setState({ remoteMessages: { [canal.id]: [] }, paginaPorCanal: { [canal.id]: { estado: "ok", temMais: false } } });
    render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
    expect(document.body.textContent).toContain(`Este é o início de #${canal.name}`);
  });

  it("com histórico antes: o botão do teclado pede a página anterior", () => {
    useMessageStore.setState({
      remoteMessages: { [canal.id]: [mensagem(51, BIA, "oi")] },
      paginaPorCanal: { [canal.id]: { estado: "ok", temMais: true, cursorAnterior: "c" } },
    });
    render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Carregar mensagens anteriores" }));
    expect(carregarMensagensAnteriores).toHaveBeenCalledWith(C, canal.id);
  });

  it("aberto no fim com a janela em foco: marca como lido; o divisor fica onde estava", () => {
    const foco = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      useMessageStore.setState({
        remoteMessages: { [canal.id]: [mensagem(1, BIA, "velha"), mensagem(2, BIA, "nova")] },
        paginaPorCanal: { [canal.id]: { estado: "ok", temMais: false } },
      });
      const comNaoLidas = { ...canal, unreadCount: 1, firstUnreadSeq: 2 };
      const { rerender } = render(<MessageList channel={comNaoLidas} readOnly={false} onReply={() => {}} />);
      expect(marcarCanalLido).toHaveBeenCalledWith(C, canal.id);
      // O núcleo respondeu: sem não-lidas, sem `firstUnreadSeq`. O divisor continua.
      rerender(<MessageList channel={{ ...canal, unreadCount: 0 }} readOnly={false} onReply={() => {}} />);
      expect(document.body.textContent).toContain("Novas mensagens");
    } finally {
      foco.mockRestore();
    }
  });

  it("janela sem foco não lê nada", () => {
    const foco = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      useMessageStore.setState({
        remoteMessages: { [canal.id]: [mensagem(1, BIA, "nova")] },
        paginaPorCanal: { [canal.id]: { estado: "ok", temMais: false } },
      });
      render(<MessageList channel={{ ...canal, unreadCount: 1, firstUnreadSeq: 1 }} readOnly={false} onReply={() => {}} />);
      expect(marcarCanalLido).not.toHaveBeenCalled();
    } finally {
      foco.mockRestore();
    }
  });

  it("Esc no fim marca como lido; com painel aberto, o Esc é do painel", () => {
    useMessageStore.setState({
      remoteMessages: { [canal.id]: [mensagem(1, BIA, "nova")] },
      paginaPorCanal: { [canal.id]: { estado: "ok", temMais: false } },
    });
    render(<MessageList channel={canal} readOnly={false} onReply={() => {}} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(marcarCanalLido).toHaveBeenCalledTimes(1);
    act(() => useUiStore.setState({ rightPanel: { kind: "members" } }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(marcarCanalLido).toHaveBeenCalledTimes(1);
  });
});

describe("§9 2.1 — o teclado e o anexo no composer", () => {
  it("↑ com o campo vazio abre em edição a última mensagem própria projetada", () => {
    useMessageStore.setState({
      remoteMessages: {
        [canal.id]: [mensagem(1, EU, "minha velha"), mensagem(2, EU, "minha última"), mensagem(3, BIA, "dela")],
      },
    });
    render(
      <>
        <MessageList channel={canal} readOnly={false} onReply={() => {}} />
        <Composer channel={canal} />
      </>,
    );
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Conversar em #geral" }), { key: "ArrowUp" });
    const editor = screen.getAllByRole("textbox").find((t) => (t as HTMLTextAreaElement).value === "minha última");
    expect(editor).toBeTruthy();
  });

  it("Esc desfaz o \"respondendo a\"; Responder leva o foco ao campo", () => {
    const cancelar = vi.fn();
    const { rerender } = render(<Composer channel={canal} onCancelReply={cancelar} />);
    const campo = screen.getByRole("textbox", { name: "Conversar em #geral" });
    expect(document.activeElement).not.toBe(campo);
    rerender(<Composer channel={canal} replyTo={mensagem(3, BIA, "dela")} onCancelReply={cancelar} />);
    expect(document.activeElement).toBe(campo);
    fireEvent.keyDown(campo, { key: "Escape" });
    expect(cancelar).toHaveBeenCalled();
  });

  it("o anexo pronto diz que falta texto, ou que está pronto", () => {
    anexoFalso.atual = { fase: "pronto", ticketId: "t", nome: "a.png", tamanho: 1, guardado: { kind: 1, hash: "h" } };
    render(<Composer channel={canal} />);
    const campo = screen.getByRole("textbox", { name: "Conversar em #geral" });
    expect(document.body.textContent).toContain("escreva algo para enviar");
    expect(document.body.textContent).not.toContain("pronto para enviar");
    fireEvent.change(campo, { target: { value: "olha" } });
    expect(document.body.textContent).toContain("pronto para enviar");
    expect(document.body.textContent).not.toContain("escreva algo");
    expect(document.body.textContent).not.toContain("§13.2");
  });
});

describe("o seletor de emoji vira quando não cabe", () => {
  it("perto do fim do que rola, abre para cima", () => {
    const rolagem = document.createElement("div");
    rolagem.style.overflowY = "auto";
    const ancora = document.createElement("div");
    rolagem.appendChild(ancora);
    document.body.appendChild(rolagem);
    const espiao = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this === rolagem) return new DOMRect(0, 0, 800, 600);
      if (this === ancora) return new DOMRect(0, 560, 100, 28);
      return new DOMRect(0, 0, 256, 120);
    });
    try {
      const { container } = render(<EmojiPicker onPick={() => {}} onClose={() => {}} />, { container: ancora });
      expect(container.querySelector("dialog")!.className).toContain("bottom-[calc(100%+8px)]");
    } finally {
      espiao.mockRestore();
      rolagem.remove();
    }
  });

  it("com espaço, fica do lado preferido", () => {
    const { container } = render(<EmojiPicker onPick={() => {}} onClose={() => {}} />);
    expect(container.querySelector("dialog")!.className).toContain("top-[calc(100%+8px)]");
  });
});

describe("Troca de conversa na mesma sessão", () => {
  it("separa canal, comunidade, thread e conta e apaga o texto depois do envio", () => {
    const send = vi.fn(async () => undefined);
    useMessageStore.setState({ send });
    function tela(id: string, comunidade = C, conta = EU, threadId?: string) {
      const destino = { ...canal, id, communityId: comunidade };
      return (
        <RascunhosDaConta key={conta}>
          <Composer key={id + comunidade + threadId} channel={destino} {...(threadId ? { threadId } : {})} />
        </RascunhosDaConta>
      );
    }
    const { rerender } = render(tela("a"));
    const campo = () => screen.getByRole("textbox") as HTMLTextAreaElement;
    const escrever = (value: string) => fireEvent.change(campo(), { target: { value } });
    escrever("para o canal");
    rerender(tela("b"));
    expect(campo().value).toBe("");
    escrever("segunda conversa");
    rerender(tela("a", "outra"));
    expect(campo().value).toBe("");
    rerender(tela("a", C, EU, "thread"));
    expect(campo().value).toBe("");
    escrever("só na thread");
    rerender(tela("a"));
    expect(campo().value).toBe("para o canal");
    fireEvent.keyDown(campo(), { key: "Enter" });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ content: "para o canal", channelId: "a" }));
    rerender(tela("a", C, EU, "thread"));
    expect(campo().value).toBe("só na thread");
    rerender(tela("a"));
    expect(campo().value).toBe("");
    rerender(tela("b"));
    expect(campo().value).toBe("segunda conversa");
    rerender(tela("b", C, BIA));
    expect(campo().value).toBe("");
    rerender(tela("b"));
    expect(campo().value).toBe("");
  });

  it("não mistura a thread aberta com o canal de destino", () => {
    useUiStore.getState().openThreadPanel("m1", "outro", C);
    render(
      <ShellRightPanel
        activeChannel={canal}
        activeChannelReadOnly={false}
        community={{ id: C } as Community}
      />,
    );
    expect(useUiStore.getState().rightPanel).toBeNull();
    expect(screen.queryByLabelText("Responder na thread")).toBeNull();
  });

  it("devolve o foco ao campo após editar pelo teclado", () => {
    useMessageStore.setState({ remoteMessages: { [canal.id]: [mensagem(1, EU, "Olá")] } });
    render(
      <>
        <MessageList channel={canal} readOnly={false} onReply={() => {}} />
        <Composer channel={canal} />
      </>,
    );
    const campo = screen.getByRole("textbox", { name: "Conversar em #geral" });
    campo.focus();
    fireEvent.keyDown(campo, { key: "ArrowUp" });
    const editor = screen.getByRole("textbox", { name: "Editar mensagem" });
    expect(document.activeElement).toBe(editor);
    fireEvent.keyDown(editor, { key: "Escape" });
    expect(document.activeElement).toBe(campo);
  });
});
