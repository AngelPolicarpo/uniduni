// @vitest-environment jsdom
/** A chamada de dois na tela (§31.15, U-33): o cartão que toca, a barra na conversa e o painel. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import { Modal } from "../../../components/ui/Modal";
import { ToastViewport } from "../../../components/ui/Toast";
import type { DmConversationItem } from "../../../ipc/dto";
import { useDmCallStore } from "../../../store/dmCallStore";
import { useDmStore } from "../../../store/dmStore";
import { useToastStore } from "../../../store/toastStore";
import { useUiStore } from "../../../store/uiStore";

vi.mock("../../../live/dm", async (original) => ({
  ...(await original<typeof import("../../../live/dm")>()),
  abrirConversa: vi.fn(async () => undefined),
}));
vi.mock("../../../live/dmVoz", () => ({
  chamar: vi.fn(async () => undefined),
  definirMudo: vi.fn(),
  desligar: vi.fn(async () => undefined),
  desligarCamera: vi.fn(async () => undefined),
  iniciarTela: vi.fn(async () => undefined),
  ligarCamera: vi.fn(async () => undefined),
  pararTela: vi.fn(async () => undefined),
}));

import { chamar, definirMudo, desligar } from "../../../live/dmVoz";
import { DmBarraDaChamada } from "../DmBarraDaChamada";
import { DmCallPanel } from "../DmCallPanel";
import { DmChamadaRecebida } from "../DmChamadaRecebida";
import { DmConversationView } from "../DmConversationView";

const CONVERSA = "cc".repeat(32);
const conversa: DmConversationItem = {
  conversationId: CONVERSA,
  peer: { key: "bb".repeat(32), displayName: "Bia", handle: "@bia", avatarColor: 3 },
  state: "accepted",
  sync: "synced",
  unread: { count: 0 },
};

const inicial = { dm: useDmStore.getState(), ui: useUiStore.getState() };
beforeEach(() => {
  vi.clearAllMocks();
  useDmStore.setState({ ...inicial.dm, conversas: [conversa] }, true);
  useUiStore.setState(inicial.ui, true);
  useDmCallStore.getState().encerrou();
});
afterEach(cleanup);

const emChamada = (extra: object = {}) =>
  useDmCallStore.setState({ conversationId: CONVERSA, estado: "na-chamada", estadoDoPar: "connected", ...extra });

describe("a chamada que chega", () => {
  it("atender que falha solta os botões: dá para tentar de novo ou recusar", async () => {
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "recebendo" });
    render(<DmChamadaRecebida />);
    fireEvent.click(screen.getByRole("button", { name: "Atender" }));
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Recusar" }) as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Atender" }));
    expect(chamar).toHaveBeenCalledTimes(2);
  });

  describe("o aviso acompanha quem está por cima: embaixo ele não recebe clique", () => {
    // O jsdom não distingue `show()` de `showModal()`, e é essa diferença que decide a camada.
    const modais = new WeakSet<Element>();
    beforeEach(() => {
      const proto = HTMLDialogElement.prototype;
      const { showModal, close, matches } = proto;
      vi.spyOn(proto, "showModal").mockImplementation(function (this: HTMLDialogElement) {
        modais.add(this);
        showModal.call(this);
      });
      vi.spyOn(proto, "close").mockImplementation(function (this: HTMLDialogElement) {
        modais.delete(this);
        close.call(this);
      });
      vi.spyOn(proto, "matches").mockImplementation(function (this: HTMLDialogElement, seletor: string) {
        return seletor === ":modal" ? modais.has(this) : matches.call(this, seletor);
      });
      useToastStore.setState({ toasts: [] });
      useToastStore.getState().showToast("Não foi possível salvar", "error");
    });
    afterEach(() => {
      vi.restoreAllMocks();
      useToastStore.setState({ toasts: [] });
    });

    const app = (modal: boolean) => (
      <>
        {modal && (
          <Modal open title="Configurações" onClose={() => {}}>
            Conteúdo
          </Modal>
        )}
        <DmChamadaRecebida />
        <ToastViewport />
      </>
    );
    const tocar = () => useDmCallStore.setState({ conversationId: CONVERSA, estado: "recebendo" });
    /** O nome do diálogo em que o aviso está desenhado; `null` é a página. */
    const ondeEsta = () => {
      const dialogo = screen.getByText("Não foi possível salvar").closest("dialog");
      if (dialogo === null) return null;
      return dialogo.getAttribute("aria-label") ?? dialogo.querySelector("h2")?.textContent;
    };

    it("o telefone toca com um modal aberto: o aviso vai para o cartão, e volta quando ele sai", () => {
      render(app(true));
      expect(ondeEsta()).toBe("Configurações");
      act(tocar);
      expect(ondeEsta()).toBe("Bia");
      act(() => useDmCallStore.getState().encerrou());
      expect(ondeEsta()).toBe("Configurações");
    });

    it("o modal abre com o telefone já tocando, e depois fecha: o cartão devolve a página", async () => {
      const { rerender } = render(app(false));
      act(tocar);
      expect(ondeEsta()).toBeNull();
      rerender(app(true));
      await waitFor(() => expect(ondeEsta()).toBe("Bia"));
      rerender(app(false));
      await waitFor(() => expect(ondeEsta()).toBeNull());
    });
  });
});

describe("a barra da chamada na conversa", () => {
  it("diz em que pé a chamada está: chamar, conectar e falar são três coisas", () => {
    useDmCallStore.setState({ conversationId: CONVERSA, estado: "chamando" });
    render(<DmBarraDaChamada conversa={conversa} nome="Bia" />);
    const barra = screen.getByRole("group", { name: "Chamada" });
    expect(within(barra).getByRole("status").textContent).toBe("Chamando…");
    // Ela atendeu; o som ainda não passa.
    act(() => {
      useDmCallStore.getState().conectou();
      useDmCallStore.getState().parMudou("connecting");
    });
    expect(within(barra).getByRole("status").textContent).toBe("Conectando…");
    act(() => emChamada());
    expect(within(barra).getByRole("status").textContent).toBe("Em chamada");
    act(() => useDmCallStore.getState().falhou("Não foi possível conectar."));
    expect(within(barra).getByRole("status").textContent).toBe("Sem conexão");
    fireEvent.click(within(barra).getByRole("button", { name: "Desligar" }));
    expect(desligar).toHaveBeenCalledOnce();
  });

  it("o microfone fechado dela aparece ao lado, só com o som passando, e fora do que o leitor de tela anuncia", () => {
    emChamada({ parMudo: true });
    render(<DmBarraDaChamada conversa={conversa} nome="Bia" />);
    const barra = screen.getByRole("group", { name: "Chamada" });
    expect(within(barra).getByText("Microfone de Bia desligado")).toBeTruthy();
    expect(within(barra).getByRole("status").textContent).toBe("Em chamada");
    act(() => useDmCallStore.getState().parMudou("connecting"));
    expect(within(barra).queryByText("Microfone de Bia desligado")).toBeNull();
  });

  it("o microfone se corta ali, e o que sumiu tem saída para escolher outro", () => {
    emChamada({ erroDeMicrofone: "O microfone foi desconectado." });
    render(<DmBarraDaChamada conversa={conversa} nome="Bia" />);
    fireEvent.click(screen.getByRole("button", { name: "Silenciar microfone" }));
    expect(definirMudo).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Escolher microfone" }));
    expect(useUiStore.getState().abaDaConta).toBe("devices");
  });

  it("ligar está no cabeçalho só quando não há chamada nenhuma", () => {
    useDmStore.setState({ ativa: CONVERSA });
    render(<DmConversationView conversa={conversa} onBack={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Ligar" }));
    expect(chamar).toHaveBeenCalledWith(CONVERSA);
    act(() => useDmCallStore.setState({ conversationId: "dd".repeat(32), estado: "na-chamada" }));
    expect(screen.queryByRole("button", { name: "Ligar" })).toBeNull();
    // A chamada é de outra conversa: a barra dela não aparece nesta.
    expect(screen.queryByRole("group", { name: "Chamada" })).toBeNull();
  });
});

describe("a chamada fora da conversa", () => {
  it("o painel leva de volta, desliga e avisa do microfone que sumiu", () => {
    emChamada({ erroDeMicrofone: "O microfone foi desconectado." });
    render(<DmCallPanel />);
    const painel = screen.getByRole("group", { name: "Chamada em curso" });
    expect(within(painel).getAllByRole("status").map((s) => s.textContent)).toContain("Em chamada");
    expect(within(painel).getByRole("button", { name: "Escolher microfone" })).toBeTruthy();
    fireEvent.click(within(painel).getByRole("button", { name: /^Voltar para a conversa com Bia/ }));
    expect(useUiStore.getState().destino).toBe("dm");
  });
});
