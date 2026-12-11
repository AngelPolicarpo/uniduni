import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";

/** O mouse anda isto com o botão pressionado antes de virar arrasto; abaixo disso é clique. */
export const LIMIAR_DO_ARRASTO_PX = 4;
/** Faixa perto da borda da caixa de rolagem em que a lista rola sozinha durante o arrasto. */
export const BORDA_DE_ROLAGEM_PX = 32;
const PASSO_DE_ROLAGEM_PX = 8;

/**
 * Onde o gesto começou e não deve virar arrasto: o "⋯" da linha, o menu aberto dentro
 * dela, um diálogo aninhado. Igual ao `vemDeCamadaAninhada` do gesto de contexto.
 */
const FORA_DO_ARRASTO = '[data-sem-arrasto], [role="menu"], dialog';

export interface Arrasto<D> {
  id: string;
  /** Onde o item cairia se fosse solto agora; `null` fora de qualquer destino. */
  destino: D | null;
}

export interface OpcoesDoArrasto<D> {
  /** Desligado, o `pointerdown` não faz nada e o clique segue normal. */
  ativo: boolean;
  /** O destino sob o ponteiro, calculado pelos retângulos reais das linhas. */
  destinoEm: (x: number, y: number, id: string) => D | null;
  /** Chamado uma única vez, ao soltar com um destino; nunca ao cancelar. */
  aoSoltar: (id: string, destino: D) => void;
  /** A caixa que rola sozinha quando o ponteiro chega perto da borda dela. */
  rolagem?: RefObject<HTMLElement | null>;
}

/**
 * Engole o clique que o navegador dispara no fim de um arrasto: sem isto, soltar um canal
 * sobre outro abria o canal de baixo. O `click` sai na mesma tarefa do `pointerup`, então
 * a escuta só vive até a próxima volta do laço de eventos.
 */
function engolirOProximoClique() {
  const engolir = (evento: MouseEvent) => {
    evento.preventDefault();
    evento.stopPropagation();
  };
  window.addEventListener("click", engolir, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener("click", engolir, { capture: true }), 0);
}

/**
 * Reordenar arrastando (`frontend.md` §8 1.1, emenda de 2026-12-11), por eventos de
 * ponteiro e não pela API HTML5, que não sobrevive a teste com entrada real (§10 3.2).
 *
 * - Só mouse e caneta: no toque o long-press é o menu, e arrastar com o dedo é rolar.
 * - Começa depois de `LIMIAR_DO_ARRASTO_PX`, então o clique na linha continua sendo clique.
 * - O destino vem de `destinoEm`, pelos retângulos reais: as linhas não têm altura fixa (a
 *   sala de voz carrega a lista de quem está nela).
 * - `Esc` cancela sem chegar aos painéis atrás (o `SlidePanel` fecha no `Esc`).
 * - Ao soltar, **um** `aoSoltar`: quem chama manda uma op só, como a lista de cargos.
 *
 * Espalhe `iniciar` no `onPointerDown` da linha: `onPointerDown={(e) => iniciar(e, id)}`.
 */
export function useArrastarParaOrdenar<D>(opcoes: OpcoesDoArrasto<D>) {
  const [arrasto, setArrasto] = useState<Arrasto<D> | null>(null);
  // As escutas vivem na janela durante o gesto inteiro e leem sempre as opções da última
  // renderização: o destino depende da lista, que pode mudar no meio do arrasto.
  const ops = useRef(opcoes);
  useEffect(() => {
    ops.current = opcoes;
  });
  const encerrarAtual = useRef<(() => void) | null>(null);
  useEffect(() => () => encerrarAtual.current?.(), []);

  function iniciar(evento: ReactPointerEvent<HTMLElement>, id: string) {
    if (!ops.current.ativo || encerrarAtual.current !== null) return;
    if (evento.button !== 0 || evento.pointerType === "touch") return;
    const alvo = evento.target instanceof Element ? evento.target.closest(FORA_DO_ARRASTO) : null;
    if (alvo !== null && evento.currentTarget.contains(alvo)) return;

    const pointerId = evento.pointerId;
    const inicio = { x: evento.clientX, y: evento.clientY };
    let ultimo = inicio;
    let arrastando = false;
    let destino: D | null = null;
    let chave = "";
    let quadro = 0;

    const atualizar = () => {
      destino = ops.current.destinoEm(ultimo.x, ultimo.y, id);
      // Uma renderização por destino novo, não por pixel andado.
      const nova = JSON.stringify(destino);
      if (nova === chave) return;
      chave = nova;
      setArrasto({ id, destino });
    };

    const rolar = () => {
      quadro = 0;
      const caixa = ops.current.rolagem?.current;
      if (!arrastando || !caixa) return;
      const r = caixa.getBoundingClientRect();
      const passo =
        ultimo.y < r.top + BORDA_DE_ROLAGEM_PX
          ? -PASSO_DE_ROLAGEM_PX
          : ultimo.y > r.bottom - BORDA_DE_ROLAGEM_PX
            ? PASSO_DE_ROLAGEM_PX
            : 0;
      if (passo === 0) return;
      const antes = caixa.scrollTop;
      caixa.scrollTop += passo;
      if (caixa.scrollTop === antes) return;
      atualizar();
      quadro = window.requestAnimationFrame(rolar);
    };

    const aoMover = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      ultimo = { x: e.clientX, y: e.clientY };
      if (!arrastando) {
        if (Math.hypot(ultimo.x - inicio.x, ultimo.y - inicio.y) < LIMIAR_DO_ARRASTO_PX) return;
        arrastando = true;
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
      }
      e.preventDefault();
      atualizar();
      if (quadro === 0) quadro = window.requestAnimationFrame(rolar);
    };

    const aoSoltar = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const eraArrasto = arrastando;
      const solto = destino;
      encerrar();
      if (!eraArrasto) return;
      engolirOProximoClique();
      if (solto !== null) ops.current.aoSoltar(id, solto);
    };

    const aoCancelar = (e: PointerEvent) => {
      if (e.pointerId === pointerId) encerrar();
    };

    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !arrastando) return;
      e.preventDefault();
      e.stopPropagation();
      encerrar();
    };

    function encerrar() {
      window.removeEventListener("pointermove", aoMover);
      window.removeEventListener("pointerup", aoSoltar);
      window.removeEventListener("pointercancel", aoCancelar);
      window.removeEventListener("keydown", aoTeclar, true);
      if (quadro !== 0) window.cancelAnimationFrame(quadro);
      quadro = 0;
      if (arrastando) {
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }
      arrastando = false;
      encerrarAtual.current = null;
      setArrasto(null);
    }

    window.addEventListener("pointermove", aoMover);
    window.addEventListener("pointerup", aoSoltar);
    window.addEventListener("pointercancel", aoCancelar);
    window.addEventListener("keydown", aoTeclar, true);
    encerrarAtual.current = encerrar;
  }

  return { arrasto, iniciar };
}
