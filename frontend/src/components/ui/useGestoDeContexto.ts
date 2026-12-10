import { useEffect, useRef } from "react";
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { pontoDoEvento, type PontoDeMenu } from "./menuDeContexto";

/** §9, 2.1 — o long-press do toque abre o menu de contexto depois de 500ms. */
export const LONG_PRESS_MS = 500;
/** Dedo que andou mais que isto está rolando a lista, não pedindo o menu. */
export const TOLERANCIA_DO_TOQUE_PX = 10;
/**
 * O Chromium dispara o `contextmenu` nativo no fim do mesmo toque longo. Sem esta janela o
 * menu, já aberto pelo long-press, abria de novo no ponto do evento nativo.
 */
const JANELA_DO_CONTEXTMENU_NATIVO_MS = 800;

/**
 * Evento que nasceu dentro de uma camada aninhada no alvo — o próprio menu (montado dentro
 * da linha que o abriu) ou um `<dialog>` (o popover de perfil, o modal de deletar). Abrir o
 * menu da linha por trás deles era abrir um menu que ninguém pediu.
 */
function vemDeCamadaAninhada(evento: { target: EventTarget; currentTarget: EventTarget }): boolean {
  const alvo = evento.target;
  if (!(alvo instanceof Element)) return false;
  const camada = alvo.closest('[role="menu"], dialog');
  return camada !== null && (evento.currentTarget as Element).contains(camada);
}

/**
 * Os gestos que abrem um menu de contexto (§6, §19.4): botão direito, tecla Menu/Shift+F10
 * e long-press no toque, todos entregando o **ponto** onde o menu deve abrir.
 *
 * Espalhe o retorno no elemento: `<li {...gesto}>`. O gatilho mais interno vence — quem
 * trata o gesto para a propagação, e a linha de participante dentro do item de canal abre o
 * menu da pessoa, não o do canal.
 *
 * `ativo = false` não engole o evento: o `contextmenu` segue para o navegador, e o menu de
 * edição do sistema (copiar a seleção) continua disponível onde não há menu do produto.
 */
export function useGestoDeContexto(
  aoAbrir: (ponto: PontoDeMenu) => void,
  ativo = true,
) {
  const timer = useRef<number | undefined>(undefined);
  const inicio = useRef<PontoDeMenu | null>(null);
  const abriuPeloToqueEm = useRef(0);

  // A linha pode sair da tela com o dedo ainda nela (a lista re-renderizou).
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function cancelar() {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    inicio.current = null;
  }

  return {
    onContextMenu(evento: ReactMouseEvent<HTMLElement>) {
      if (!ativo || vemDeCamadaAninhada(evento)) return;
      evento.preventDefault();
      evento.stopPropagation();
      if (Date.now() - abriuPeloToqueEm.current < JANELA_DO_CONTEXTMENU_NATIVO_MS) return;
      aoAbrir(pontoDoEvento(evento));
    },
    onPointerDown(evento: ReactPointerEvent<HTMLElement>) {
      if (!ativo || evento.pointerType !== "touch" || vemDeCamadaAninhada(evento)) return;
      evento.stopPropagation();
      cancelar();
      const ponto = { x: evento.clientX, y: evento.clientY };
      inicio.current = ponto;
      timer.current = window.setTimeout(() => {
        timer.current = undefined;
        inicio.current = null;
        abriuPeloToqueEm.current = Date.now();
        aoAbrir(ponto);
      }, LONG_PRESS_MS);
    },
    onPointerMove(evento: ReactPointerEvent<HTMLElement>) {
      const p = inicio.current;
      if (p === null) return;
      if (Math.hypot(evento.clientX - p.x, evento.clientY - p.y) > TOLERANCIA_DO_TOQUE_PX) {
        cancelar();
      }
    },
    onPointerUp: cancelar,
    onPointerCancel: cancelar,
    onPointerLeave: cancelar,
  };
}
