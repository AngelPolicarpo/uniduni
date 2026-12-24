/**
 * Geometria do menu de contexto: abrir no ponto do gesto, virar na borda, e o ponto do
 * `contextmenu` que vem do teclado.
 */
import { describe, expect, it } from "vitest";
import {
  BARRA_DE_TITULO,
  EDGE,
  GAP,
  pontoDoEvento,
  posicaoNaAncora,
  posicaoNoPonto,
} from "../menuDeContexto";

const VIEWPORT = { width: 1200, height: 800 };
const MENU = { width: 240, height: 300 };

describe("posicaoNoPonto — o menu abre onde foi o clique", () => {
  it("com espaço, abre à direita e abaixo do ponto", () => {
    expect(posicaoNoPonto({ x: 420, y: 200 }, MENU, VIEWPORT)).toEqual({ left: 420, top: 200 });
  });

  it("perto da borda direita, vira para a esquerda do mesmo ponto", () => {
    expect(posicaoNoPonto({ x: 1100, y: 200 }, MENU, VIEWPORT).left).toBe(1100 - MENU.width);
  });

  it("perto da borda de baixo, vira para cima do mesmo ponto", () => {
    expect(posicaoNoPonto({ x: 420, y: 700 }, MENU, VIEWPORT).top).toBe(700 - MENU.height);
  });

  it("no canto inferior direito, vira nos dois eixos", () => {
    expect(posicaoNoPonto({ x: 1190, y: 790 }, MENU, VIEWPORT)).toEqual({
      left: 1190 - MENU.width,
      top: 790 - MENU.height,
    });
  });

  it("menu maior que o espaço dos dois lados encosta na margem, nunca sai da janela", () => {
    const alto = { width: 240, height: 700 };
    const { top } = posicaoNoPonto({ x: 100, y: 400 }, alto, VIEWPORT);
    expect(top).toBeGreaterThanOrEqual(EDGE);
    expect(top + alto.height).toBeLessThanOrEqual(VIEWPORT.height - EDGE);
  });

  // Medido a 800×600: o menu da mensagem parava a 8px do topo, com a primeira ação sob a barra.
  it("virado para cima, para abaixo da barra de título, que arrasta a janela e não passa o clique", () => {
    const janela = { width: 800, height: 600 };
    const menu = { width: 240, height: 343 };
    const ancora = { left: 300, top: 320, right: 332, bottom: 352 };
    expect(posicaoNoPonto({ x: 300, y: 330 }, menu, janela).top).toBe(BARRA_DE_TITULO + EDGE);
    expect(posicaoNaAncora("bottom", ancora, menu, janela).top).toBe(BARRA_DE_TITULO + EDGE);
  });
});

describe("posicaoNaAncora — menus de botão", () => {
  const ancora = { left: 1000, top: 100, right: 1048, bottom: 148 };

  it("`right` sem espaço à direita vira para a esquerda do gatilho", () => {
    expect(posicaoNaAncora("right", ancora, MENU, VIEWPORT).left).toBe(1000 - GAP - MENU.width);
  });

  it("`right` com espaço continua à direita", () => {
    const rail = { left: 12, top: 100, right: 60, bottom: 148 };
    expect(posicaoNaAncora("right", rail, MENU, VIEWPORT)).toEqual({ left: 60 + GAP, top: 100 });
  });

  it("`bottom-end` alinha a borda direita do menu à do gatilho", () => {
    expect(posicaoNaAncora("bottom-end", ancora, MENU, VIEWPORT)).toEqual({
      left: 1048 - MENU.width,
      top: 148 + 4,
    });
  });
});

describe("pontoDoEvento", () => {
  function alvo(r: { left: number; top: number; right: number; bottom: number }) {
    return { getBoundingClientRect: () => r } as unknown as Element;
  }
  const linha = { left: 300, top: 400, right: 1100, bottom: 440 };

  it("do ponteiro: o ponto do clique", () => {
    expect(pontoDoEvento({ clientX: 420, clientY: 415, currentTarget: alvo(linha) })).toEqual({
      x: 420,
      y: 415,
    });
  });

  it("do teclado (0, 0): o canto inferior-esquerdo do alvo", () => {
    expect(pontoDoEvento({ clientX: 0, clientY: 0, currentTarget: alvo(linha) })).toEqual({
      x: 300,
      y: 440,
    });
  });

  it("ponto fora do alvo também ancora no alvo", () => {
    expect(pontoDoEvento({ clientX: 5, clientY: 5, currentTarget: alvo(linha) })).toEqual({
      x: 300,
      y: 440,
    });
  });
});
