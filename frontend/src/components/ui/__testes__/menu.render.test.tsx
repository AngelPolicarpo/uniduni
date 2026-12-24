// @vitest-environment jsdom
/**
 * O `Menu` (§6) e os gestos que o abrem: o ponto do clique, o teclado (§19.4), as camadas
 * do `Esc` e o gatilho que alterna.
 *
 * Antes desta fatia nenhum teste tocava o menu. O "⋯" da mensagem não fechava o menu que
 * tinha aberto, o `Esc` fechava o painel de membros junto, e o foco nunca entrava nem
 * voltava — tudo medido na tela do app, nada disso pego aqui.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Menu, type MenuItem } from "../Menu";
import type { PontoDeMenu } from "../menuDeContexto";
import { LONG_PRESS_MS, useGestoDeContexto } from "../useGestoDeContexto";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function itens(onSelect: (id: string) => void = () => {}): MenuItem[] {
  return ["um", "dois", "tres"].map((id) => ({ id, label: id, onSelect: () => onSelect(id) }));
}

/** Um gatilho que alterna, como o "⋯" da mensagem. */
function ComGatilho({
  items = itens(),
  aoFechar,
}: {
  items?: MenuItem[];
  aoFechar?: () => void;
}) {
  const [aberto, setAberto] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={aberto}
        onClick={() => setAberto((a) => !a)}
      >
        gatilho
      </button>
      <Menu
        open={aberto}
        onClose={() => {
          setAberto(false);
          aoFechar?.();
        }}
        items={items}
        side="bottom-end"
      />
      <button type="button">fora</button>
    </div>
  );
}

function abrirPeloGatilho() {
  const gatilho = screen.getByRole("button", { name: "gatilho" });
  gatilho.focus();
  fireEvent.pointerDown(gatilho);
  fireEvent.click(gatilho);
  return gatilho;
}

describe("teclado (§19.4)", () => {
  it("abre com o foco no primeiro item; ↓/↑ circulam; Home/End vão às pontas", () => {
    render(<ComGatilho />);
    abrirPeloGatilho();
    const [um, dois, tres] = screen.getAllByRole("menuitem");
    expect(document.activeElement).toBe(um);

    fireEvent.keyDown(um!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(dois);
    fireEvent.keyDown(dois!, { key: "ArrowUp" });
    fireEvent.keyDown(um!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(tres);
    fireEvent.keyDown(tres!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(um);
    fireEvent.keyDown(um!, { key: "End" });
    expect(document.activeElement).toBe(tres);
    fireEvent.keyDown(tres!, { key: "Home" });
    expect(document.activeElement).toBe(um);
  });

  it("Esc fecha, devolve o foco ao gatilho e não chega a quem está por baixo", () => {
    const painel = vi.fn();
    document.addEventListener("keydown", painel);
    try {
      render(<ComGatilho />);
      const gatilho = abrirPeloGatilho();
      fireEvent.keyDown(screen.getAllByRole("menuitem")[0]!, { key: "Escape" });
      expect(screen.queryByRole("menu")).toBeNull();
      expect(document.activeElement).toBe(gatilho);
      expect(painel).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", painel);
    }
  });

  it("Tab fecha e devolve o foco ao gatilho", () => {
    render(<ComGatilho />);
    const gatilho = abrirPeloGatilho();
    fireEvent.keyDown(screen.getAllByRole("menuitem")[1]!, { key: "Tab" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(gatilho);
  });
});

describe("gatilho e clique fora", () => {
  it("o segundo clique no gatilho fecha o menu (antes, reabria)", () => {
    render(<ComGatilho />);
    abrirPeloGatilho();
    expect(screen.getByRole("menu")).toBeTruthy();
    abrirPeloGatilho();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("clique fora fecha", () => {
    const aoFechar = vi.fn();
    render(<ComGatilho aoFechar={aoFechar} />);
    abrirPeloGatilho();
    fireEvent.pointerDown(screen.getByRole("button", { name: "fora" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });

  it("escolher um item devolve o foco ao gatilho ANTES da ação — o modal que ela abre volta a ele", () => {
    let focoNaAcao: Element | null = null;
    const items: MenuItem[] = [
      { id: "a", label: "abre modal", onSelect: () => (focoNaAcao = document.activeElement) },
    ];
    render(<ComGatilho items={items} />);
    const gatilho = abrirPeloGatilho();
    fireEvent.click(screen.getByRole("menuitem", { name: "abre modal" }));
    expect(focoNaAcao).toBe(gatilho);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("sem itens, não desenha uma caixa vazia", () => {
    render(<Menu open onClose={() => {}} items={[]} />);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("item que só o momento impede (§15)", () => {
  it("fica na lista e recebe o foco, não age nem fecha o menu, e o motivo é dito uma vez", () => {
    const escolher = vi.fn();
    const parado = "Você está em timeout até 22:40";
    const [um, dois, tres] = itens(escolher);
    render(<ComGatilho items={[{ ...um!, parado }, { ...dois!, parado }, tres!]} />);
    abrirPeloGatilho();
    const [a, b, c] = screen.getAllByRole("menuitem");
    expect(document.activeElement).toBe(a);
    expect([a, b, c].map((i) => i!.getAttribute("aria-disabled"))).toEqual(["true", "true", null]);
    const motivo = screen.getByText(parado);
    expect([a, b, c].map((i) => i!.getAttribute("aria-describedby"))).toEqual([motivo.id, motivo.id, null]);

    fireEvent.click(b!);
    expect(escolher).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.click(c!);
    expect(escolher).toHaveBeenCalledWith("tres");
  });
});

describe("posição no ponto do gesto", () => {
  it("abre no ponto e vira perto das bordas", () => {
    // O menu mede o tamanho de layout (sem o `scale` da animação de entrada).
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(100);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });

    const { rerender } = render(
      <Menu open onClose={() => {}} items={itens()} ponto={{ x: 420, y: 300 }} />,
    );
    const menu = screen.getByRole("menu");
    expect(menu.style.getPropertyValue("--menu-x")).toBe("420px");
    expect(menu.style.getPropertyValue("--menu-y")).toBe("300px");

    rerender(<Menu open onClose={() => {}} items={itens()} ponto={{ x: 950, y: 700 }} />);
    expect(menu.style.getPropertyValue("--menu-x")).toBe("750px");
    expect(menu.style.getPropertyValue("--menu-y")).toBe("600px");
  });
});

/* ─── Gestos ──────────────────────────────────────────────────────────────── */

function Alvo({
  aoAbrir,
  ativo = true,
  comMenuDentro = false,
}: {
  aoAbrir: (p: PontoDeMenu) => void;
  ativo?: boolean;
  comMenuDentro?: boolean;
}) {
  const gesto = useGestoDeContexto(aoAbrir, ativo);
  return (
    <div data-testid="alvo" {...gesto}>
      linha
      {comMenuDentro && (
        <div role="menu" data-testid="menu-dentro">
          item
        </div>
      )}
    </div>
  );
}

function retanguloDoAlvo() {
  vi.spyOn(screen.getByTestId("alvo"), "getBoundingClientRect").mockReturnValue(
    new DOMRect(10, 20, 600, 40),
  );
}

describe("useGestoDeContexto", () => {
  it("botão direito entrega o ponto do clique e engole o menu do sistema", () => {
    const aoAbrir = vi.fn();
    render(<Alvo aoAbrir={aoAbrir} />);
    retanguloDoAlvo();
    const naoPrevenido = fireEvent.contextMenu(screen.getByTestId("alvo"), {
      clientX: 420,
      clientY: 35,
    });
    expect(aoAbrir).toHaveBeenCalledWith({ x: 420, y: 35 });
    expect(naoPrevenido).toBe(false);
  });

  it("pelo teclado (0, 0), ancora no canto inferior-esquerdo da linha", () => {
    const aoAbrir = vi.fn();
    render(<Alvo aoAbrir={aoAbrir} />);
    retanguloDoAlvo();
    fireEvent.contextMenu(screen.getByTestId("alvo"), { clientX: 0, clientY: 0 });
    expect(aoAbrir).toHaveBeenCalledWith({ x: 10, y: 60 });
  });

  it("inativo, deixa o evento para o sistema (o menu de Copiar da seleção)", () => {
    const aoAbrir = vi.fn();
    render(<Alvo aoAbrir={aoAbrir} ativo={false} />);
    expect(fireEvent.contextMenu(screen.getByTestId("alvo"))).toBe(true);
    expect(aoAbrir).not.toHaveBeenCalled();
  });

  it("clique direito dentro do menu já aberto não reabre a linha por trás", () => {
    const aoAbrir = vi.fn();
    render(<Alvo aoAbrir={aoAbrir} comMenuDentro />);
    fireEvent.contextMenu(screen.getByTestId("menu-dentro"));
    expect(aoAbrir).not.toHaveBeenCalled();
  });

  it("long-press de 500ms abre no ponto do toque; o contextmenu nativo do mesmo toque não reabre", () => {
    vi.useFakeTimers();
    const aoAbrir = vi.fn();
    render(<Alvo aoAbrir={aoAbrir} />);
    const alvo = screen.getByTestId("alvo");
    fireEvent.pointerDown(alvo, { pointerType: "touch", clientX: 50, clientY: 30 });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS - 1));
    expect(aoAbrir).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(aoAbrir).toHaveBeenCalledWith({ x: 50, y: 30 });

    fireEvent.contextMenu(alvo, { clientX: 50, clientY: 30 });
    expect(aoAbrir).toHaveBeenCalledTimes(1);
  });

  it("dedo que anda mais de 10px está rolando: não abre", () => {
    vi.useFakeTimers();
    const aoAbrir = vi.fn();
    render(<Alvo aoAbrir={aoAbrir} />);
    const alvo = screen.getByTestId("alvo");
    fireEvent.pointerDown(alvo, { pointerType: "touch", clientX: 50, clientY: 30 });
    fireEvent.pointerMove(alvo, { pointerType: "touch", clientX: 50, clientY: 45 });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS * 2));
    expect(aoAbrir).not.toHaveBeenCalled();
  });

  it("mouse não tem long-press", () => {
    vi.useFakeTimers();
    const aoAbrir = vi.fn();
    render(<Alvo aoAbrir={aoAbrir} />);
    fireEvent.pointerDown(screen.getByTestId("alvo"), { pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS * 2));
    expect(aoAbrir).not.toHaveBeenCalled();
  });
});
