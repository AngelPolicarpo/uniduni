// @vitest-environment jsdom
/**
 * Os botões da janela com um modal aberto. O véu cobre a janela inteira e o resto da página fica
 * inerte: Minimizar e Maximizar pareciam borrados, e clicar neles fechava o modal. E o duplo
 * clique em Fechar chegava ao main como "insistiu", que fecha sem o aviso de quem hospeda.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import App from "../../../App";
import type { Community } from "../../../domain/types";
import { HostExitListener } from "../../../features/host/HostExitGuard";
import { PRAZO_DA_LEITURA_MS, useImpactoDoNucleo } from "../../../features/host/hostExit";
import { ESPELHO_VAZIO, useCommunityStore } from "../../../store/communityStore";
import { Modal } from "../../ui/Modal";
import { TitleBar } from "../TitleBar";

const ponte = {
  windowIsMaximized: vi.fn(async () => false),
  windowMinimize: vi.fn(),
  windowMaximize: vi.fn(),
  windowClose: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, "electron", { configurable: true, value: ponte });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "electron");
});

describe("com um modal aberto", () => {
  it("os botões da janela agem na janela, e o modal continua", () => {
    const fechar = vi.fn();
    render(
      <>
        <TitleBar />
        <Modal open onClose={fechar} title="Criar comunidade">corpo</Modal>
      </>,
    );
    // Só o que está dentro do diálogo recebe clique; o resto da página fica inerte.
    const barra = within(screen.getByRole("dialog"));
    fireEvent.click(barra.getByRole("button", { name: "Minimizar", hidden: true }));
    fireEvent.click(barra.getByRole("button", { name: "Maximizar", hidden: true }));
    expect(ponte.windowMinimize).toHaveBeenCalledOnce();
    expect(ponte.windowMaximize).toHaveBeenCalledOnce();
    expect(fechar).not.toHaveBeenCalled();
  });

  it("quem usa teclado ou leitor de tela só encontra o Fechar do diálogo", () => {
    render(
      <>
        <TitleBar />
        <Modal open onClose={vi.fn()} title="Criar comunidade">corpo</Modal>
      </>,
    );
    const dialogo = within(screen.getByRole("dialog"));
    expect(dialogo.getAllByRole("button", { name: "Fechar" })).toHaveLength(1);
    for (const b of dialogo.getAllByRole("button", { name: /Minimizar|Maximizar/, hidden: true })) {
      expect(b.tabIndex).toBe(-1);
    }
  });

  it("a barra segue o diálogo de cima, e some com ele", () => {
    const pilha = (confirmando: boolean) => (
      <>
        <TitleBar />
        <Modal open onClose={vi.fn()} title="De baixo">corpo</Modal>
        {confirmando && <Modal open onClose={vi.fn()} title="De cima">corpo</Modal>}
      </>
    );
    const naBarraDe = (nome: string) =>
      within(screen.getByRole("dialog", { name: nome })).queryAllByRole("button", { name: "Minimizar", hidden: true }).length;
    const { rerender } = render(pilha(true));
    expect([naBarraDe("De baixo"), naBarraDe("De cima")]).toEqual([0, 1]);
    rerender(pilha(false));
    expect(naBarraDe("De baixo")).toBe(1);
  });
});

it("a borda de cima redimensiona: as alças vêm depois da barra, e recortam o arrasto dela", () => {
  // O Electron junta as áreas na ordem do documento: antes da barra, o `no-drag` delas não valia.
  Object.defineProperty(window, "electron", { configurable: true, value: { ...ponte, windowSetBounds: vi.fn() } });
  const { container } = render(<App />);
  const barra = screen.getByRole("banner", { name: "Barra de título" });
  const alca = container.querySelector(".cursor-ns-resize")!;
  expect(barra.compareDocumentPosition(alca) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("o duplo clique em Fechar pede para fechar uma vez só", () => {
  render(<TitleBar />);
  const fechar = screen.getByRole("button", { name: "Fechar" });
  fireEvent.click(fechar, { detail: 1 });
  fireEvent.click(fechar, { detail: 2 });
  expect(ponte.windowClose).toHaveBeenCalledOnce();
});

/**
 * O main segura o primeiro pedido de fechar, pergunta o impacto e lê o segundo como insistência
 * (`mainWindow.on('close')`). Dois cliques separados, com o núcleo lento, fechavam sem perguntar.
 */
describe("Fechar enquanto o impacto é medido (U-06)", () => {
  /** A regra do main, sem o prazo de 10 s: quem não responde a este é o próprio teste. */
  function mainDeMentira() {
    let pedido = false;
    let avisar: () => void = () => undefined;
    const main = {
      fechou: false,
      ...ponte,
      on: vi.fn((canal: string, ouvinte: () => void) => {
        if (canal === "exit-impact") avisar = ouvinte;
      }),
      windowClose: vi.fn(async () => {
        if (pedido) main.fechou = true;
        else {
          pedido = true;
          avisar();
        }
      }),
      confirmExit: vi.fn(async () => {
        main.fechou = true;
      }),
      cancelExit: vi.fn(async () => {
        pedido = false;
      }),
    };
    Object.defineProperty(window, "electron", { configurable: true, value: main });
    return main;
  }
  const clicar = () => act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Fechar", hidden: true })[0]!, { detail: 1 }));
  const passar = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

  const inicial = { comunidade: useCommunityStore.getState(), impacto: useImpactoDoNucleo.getState() };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    useCommunityStore.setState(inicial.comunidade, true);
    useImpactoDoNucleo.setState(inicial.impacto, true);
    const comunidade = { id: "c1", name: "Oficina", iconColor: "accent", isHostedByMe: true, categoryIds: [], roleIds: [], connectionHealth: { hostStatus: "online" } } as unknown as Community;
    useCommunityStore.setState({ remote: { ...ESPELHO_VAZIO, communities: { c1: comunidade }, order: ["c1"], euId: "eu" }, joinedCommunityIds: ["c1"] });
    // O núcleo travado: a leitura não volta.
    useImpactoDoNucleo.setState({ ler: () => new Promise(() => {}) });
  });
  afterEach(() => void vi.useRealTimers());

  it("o segundo clique espera a pergunta aparecer; com o núcleo travado, quem responde fecha", async () => {
    const main = mainDeMentira();
    render(<><TitleBar /><HostExitListener /></>);
    await clicar();
    await passar(1_000);
    await clicar();
    expect(main.fechou).toBe(false);

    await passar(PRAZO_DA_LEITURA_MS);
    expect(screen.getByRole("dialog", { name: "Fechar o Uniduni agora?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fechar mesmo assim" }));
    expect(main.fechou).toBe(true);
  });

  it("enquanto isso o botão mostra que está conferindo", async () => {
    mainDeMentira();
    render(<><TitleBar /><HostExitListener /></>);
    await clicar();
    expect(screen.getByRole("status", { name: "Conferindo antes de fechar" })).toBeTruthy();
    await passar(PRAZO_DA_LEITURA_MS);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("com a pergunta na tela, Fechar volta a chegar ao main", async () => {
    const main = mainDeMentira();
    render(<><TitleBar /><HostExitListener /></>);
    await clicar();
    await passar(PRAZO_DA_LEITURA_MS);
    await clicar();
    expect(main.windowClose).toHaveBeenCalledTimes(2);
  });

  it("sem ninguém para perguntar, insistir fecha", async () => {
    const main = mainDeMentira();
    render(<TitleBar />);
    await clicar();
    await clicar();
    expect(main.fechou).toBe(true);
  });
});
