// @vitest-environment jsdom
/** A conversa aberta (U-33): o que aparece sem mensagens, o rodapé de cada estado e o cabeçalho. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import type { DmConversationItem, DmPeerRef } from "../../../ipc/dto";
import { useDmCallStore } from "../../../store/dmCallStore";
import { useUiStore } from "../../../store/uiStore";
import { useDmStore } from "../../../store/dmStore";
import { useVoiceStore } from "../../../store/voiceStore";

vi.mock("../../../live/dm", async (original) => ({
  ...(await original<typeof import("../../../live/dm")>()),
  abrirConversa: vi.fn(async () => undefined),
  avisarDigitacao: vi.fn(async () => undefined),
  desbloquearConversa: vi.fn(async () => undefined),
  esquecerConversa: vi.fn(async () => undefined),
}));

import { abrirConversa, desbloquearConversa, esquecerConversa } from "../../../live/dm";
import { DmConversationView } from "../DmConversationView";

const CONVERSA = "cc".repeat(32);
const bia: DmPeerRef = { key: "bb".repeat(32), displayName: "Bia", handle: "@bia", avatarColor: 3 };

function conversa(extra: Partial<DmConversationItem> = {}): DmConversationItem {
  return {
    conversationId: CONVERSA,
    peer: bia,
    state: "accepted",
    sync: "synced",
    unread: { count: 0 },
    ...extra,
  };
}

function mostrar(extra: Partial<DmConversationItem> = {}) {
  const c = conversa(extra);
  useDmStore.setState({ conversas: [c], ativa: CONVERSA });
  return render(<DmConversationView conversa={c} onBack={() => {}} />);
}
const comPagina = (mensagens: never[] = []) =>
  useDmStore.setState({ porConversa: { [CONVERSA]: { mensagens, temMais: false } } });

const inicial = useDmStore.getState();
beforeEach(() => {
  useDmStore.setState(inicial, true);
  vi.mocked(abrirConversa).mockClear();
});
afterEach(cleanup);

describe("sem mensagens na tela", () => {
  it("carregando, falhou e vazia não são a mesma tela em branco", () => {
    const { unmount } = mostrar();
    expect(screen.getByRole("status", { name: "Carregando a conversa com Bia" })).toBeTruthy();
    unmount();

    useDmStore.setState({ falhouAoCarregar: { [CONVERSA]: true } });
    const segunda = mostrar();
    expect(screen.getByRole("alert").textContent).toBe("Não foi possível carregar a conversa com Bia.");
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(abrirConversa).toHaveBeenCalledWith(CONVERSA);
    segunda.unmount();

    comPagina();
    mostrar();
    expect(screen.getByText("Diga oi para Bia")).toBeTruthy();
  });

  it("a releitura que falha não apaga a página que já está na tela", () => {
    comPagina([
      { id: "m1", ordSum: 1, conversationId: CONVERSA, author: bia, content: "já li isto", ts: 1, reactions: [], deleted: false } as never,
    ]);
    useDmStore.setState({ falhouAoCarregar: { [CONVERSA]: true } });
    mostrar();
    expect(screen.getByText("já li isto")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).toBeNull();
  });
});

describe("o foco ao abrir", () => {
  it("selecionar de novo a mesma conversa devolve o foco à caixa", () => {
    comPagina();
    mostrar();
    screen.getByRole("button", { name: "Ações da conversa" }).focus();
    act(() => useUiStore.setState({ dmParaEscrever: CONVERSA }));
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
    expect(useUiStore.getState().dmParaEscrever).toBeNull();
  });

  it("vai para o composer, e não é tomado de quem já está noutro lugar", () => {
    comPagina();
    const { rerender } = mostrar({ state: "pending-in" });
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Conversa com Bia" }));

    // O botão "Aceitar" sai da tela com o foco: quem recolhe é o composer que chegou.
    screen.getByRole("button", { name: "Aceitar" }).focus();
    rerender(<DmConversationView conversa={conversa()} onBack={() => {}} />);
    expect(document.activeElement).toBe(screen.getByRole("textbox"));

    // A conversa que volta a aceitar escrita não rouba o foco do menu, do filtro, da lista.
    rerender(<DmConversationView conversa={conversa({ sync: "desynced" })} onBack={() => {}} />);
    screen.getByRole("button", { name: "Ações da conversa" }).focus();
    rerender(<DmConversationView conversa={conversa()} onBack={() => {}} />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ações da conversa" }));
  });
});

describe("em chamada", () => {
  afterEach(() => {
    useDmCallStore.getState().encerrou();
    useVoiceStore.setState({ selfMuted: false, selfDeafened: false });
  });

  it("atender não põe o cursor no composer: ali a tecla de falar é ignorada", () => {
    comPagina();
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "chamando" });
    mostrar();
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Conversa com Bia" }));
  });

  it("ligar e desligar não perdem o foco: o botão some, e ele fica na conversa", () => {
    comPagina();
    mostrar();
    screen.getByRole("button", { name: "Ligar" }).focus();
    act(() => useDmCallStore.setState({ conversationId: CONVERSA, estado: "chamando" }));
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Conversa com Bia" }));
    screen.getByRole("button", { name: "Desligar" }).focus();
    act(() => useDmCallStore.getState().encerrou());
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
  });

  it("com o áudio desligado, a conversa diz por que não se ouve ninguém, e reativa ali mesmo", () => {
    comPagina();
    useVoiceStore.setState({ selfMuted: true, selfDeafened: true });
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "na-chamada" });
    mostrar();
    expect(screen.getByText("Seu áudio está desligado. Você não ouve Bia, e Bia não ouve você.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reativar áudio" }));
    expect(useVoiceStore.getState().selfDeafened).toBe(false);
    expect(screen.queryByText(/Seu áudio está desligado/)).toBeNull();
  });
});

describe("o rodapé diz o que dá para fazer em cada estado", () => {
  it("bloqueada: desbloquear está à mão, e a faixa não culpa a conexão", () => {
    comPagina();
    mostrar({ state: "blocked", sync: "unauthorized" });
    fireEvent.click(screen.getByRole("button", { name: "Desbloquear" }));
    expect(desbloquearConversa).toHaveBeenCalledWith(CONVERSA);
    expect(screen.queryByText(/Sem conexão/)).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("pedido recebido: as três ações estão na conversa aberta, e recusar pede confirmação", () => {
    comPagina();
    mostrar({ state: "pending-in" });
    for (const nome of ["Aceitar", "Bloquear"]) expect(screen.getByRole("button", { name: nome })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Recusar" }));
    const dialogo = screen.getByRole("dialog", { name: "Recusar o pedido de Bia?" });
    fireEvent.click(within(dialogo).getByRole("button", { name: "Recusar pedido" }));
    expect(esquecerConversa).toHaveBeenCalledWith(CONVERSA);
  });

  it("registro de versão mais nova desliga o composer e diz para atualizar", () => {
    comPagina();
    const c = conversa();
    useDmStore.setState({
      conversas: [c],
      ativa: CONVERSA,
      detalhe: { ...c, partialInterpretation: true, sync: "synced" } as never,
    });
    render(<DmConversationView conversa={c} onBack={() => {}} />);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByText("Atualize o Uniduni para voltar a escrever")).toBeTruthy();
  });
});

describe("um lado da conversa quebrou (§31.7.4): a tela diz qual metade", () => {
  /** Como `query.dmConversation` descreve a conversa aberta. */
  function abrirCom(detalhe: { selfInvalid?: boolean; peerInvalid?: boolean; partialInterpretation?: boolean }) {
    comPagina();
    const c = conversa();
    useDmStore.setState({
      conversas: [c],
      ativa: CONVERSA,
      detalhe: { ...c, selfInvalid: false, peerInvalid: false, partialInterpretation: false, ...detalhe } as never,
    });
    render(<DmConversationView conversa={c} onBack={() => {}} />);
    return screen.getByRole<HTMLTextAreaElement>("textbox");
  }

  it("o meu: o núcleo escreveria e a mensagem sumiria, então o campo fica parado e diz por quê", () => {
    expect(abrirCom({ selfInvalid: true }).disabled).toBe(true);
    expect(
      screen.getByText(
        "Esta conversa não aceita mais mensagens suas: o seu lado está com defeito. As de Bia não são afetadas.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Não dá mais para escrever nesta conversa")).toBeTruthy();
    // Vazia, ela não convida a escrever.
    expect(screen.queryByText("Diga oi para Bia")).toBeNull();
  });

  it("o da outra pessoa: eu continuo escrevendo, e sei por que ela não aparece", () => {
    expect(abrirCom({ peerInvalid: true }).disabled).toBe(false);
    expect(
      screen.getByText(
        "As mensagens novas de Bia não aparecem mais aqui: o lado dessa pessoa nesta conversa está com defeito. As suas não são afetadas.",
      ),
    ).toBeTruthy();
  });

  it("os dois: nada novo aparece", () => {
    expect(abrirCom({ selfInvalid: true, peerInvalid: true }).disabled).toBe(true);
    expect(
      screen.getByText("Mensagens novas não aparecem mais nesta conversa: os dois lados estão com defeito."),
    ).toBeTruthy();
  });

  it("não promete que atualizar devolve a escrita que não volta", () => {
    abrirCom({ selfInvalid: true, partialInterpretation: true });
    expect(screen.queryByText(/Atualize o Uniduni/)).toBeNull();
  });
});
