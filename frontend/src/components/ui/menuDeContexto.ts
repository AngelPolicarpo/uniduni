/**
 * Geometria do menu de contexto (§6) — funções puras, para o `Menu` e para quem abre um.
 *
 * Duas âncoras: o **ponto** do gesto (botão direito, long-press), que é onde a pessoa está
 * olhando, e o **contêiner** do gatilho (o "⋯", o "+" do rail), para menus de botão. O menu
 * de mensagem abria sob o "⋯" do canto direito da linha mesmo com o clique do outro lado da
 * tela: a âncora era sempre o contêiner, e o gesto não tinha como dizer onde aconteceu.
 */

export interface PontoDeMenu {
  x: number;
  y: number;
}

interface Tamanho {
  width: number;
  height: number;
}

interface Retangulo {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type LadoDoMenu = "right" | "bottom" | "bottom-end";

/** Distância entre o gatilho e o menu, e margem mínima da viewport. */
export const GAP = 8;
export const EDGE = 8;

/**
 * Altura da `TitleBar`. O que flutua para abaixo dela: a barra arrasta a janela mesmo com algo
 * por cima, e o clique ali nunca chega ao item do menu.
 */
export const BARRA_DE_TITULO = 32;

function prender(valor: number, tamanho: number, limite: number, inicio = EDGE): number {
  return Math.min(Math.max(inicio, valor), Math.max(inicio, limite - tamanho - EDGE));
}

function prenderNaVertical(top: number, menu: Tamanho, viewport: Tamanho): number {
  return prender(top, menu.height, viewport.height, BARRA_DE_TITULO + EDGE);
}

/**
 * Abre no ponto, como o menu do sistema: para a direita e para baixo do cursor. Sem espaço,
 * vira para o outro lado do mesmo ponto, e só então encosta na margem.
 */
export function posicaoNoPonto(
  ponto: PontoDeMenu,
  menu: Tamanho,
  viewport: Tamanho,
): { left: number; top: number } {
  let left = ponto.x;
  let top = ponto.y;
  if (left + menu.width + EDGE > viewport.width) left = ponto.x - menu.width;
  if (top + menu.height + EDGE > viewport.height) top = ponto.y - menu.height;
  return {
    left: prender(left, menu.width, viewport.width),
    top: prenderNaVertical(top, menu, viewport),
  };
}

/**
 * Ancorado no contêiner do gatilho. `right` (o rail) vira para a esquerda quando não cabe;
 * os outros deslizam pela margem. Não cabe embaixo: vira para cima.
 */
export function posicaoNaAncora(
  lado: LadoDoMenu,
  ancora: Retangulo,
  menu: Tamanho,
  viewport: Tamanho,
): { left: number; top: number } {
  let left =
    lado === "right"
      ? ancora.right + GAP
      : lado === "bottom-end"
        ? ancora.right - menu.width
        : ancora.left;
  if (lado === "right" && left + menu.width + EDGE > viewport.width) {
    left = ancora.left - GAP - menu.width;
  }
  let top = lado === "right" ? ancora.top : ancora.bottom + (lado === "bottom" ? GAP : 4);
  if (top + menu.height + EDGE > viewport.height) top = ancora.top - GAP - menu.height;
  return {
    left: prender(left, menu.width, viewport.width),
    top: prenderNaVertical(top, menu, viewport),
  };
}

/**
 * O ponto de um `contextmenu`. Pelo teclado (Shift+F10, tecla Menu) o evento não traz um
 * ponto de ponteiro: chega em (0, 0) ou fora do alvo. Aí o menu ancora no canto
 * inferior-esquerdo do próprio alvo, que é onde o foco está.
 */
export function pontoDoEvento(evento: {
  clientX: number;
  clientY: number;
  currentTarget: Element;
}): PontoDeMenu {
  const r = evento.currentTarget.getBoundingClientRect();
  const { clientX: x, clientY: y } = evento;
  const dentro = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  if (dentro && !(x === 0 && y === 0)) return { x, y };
  return { x: r.left, y: r.bottom };
}
