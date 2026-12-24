import { useLayoutEffect } from "react";
import type { KeyboardEvent, RefObject } from "react";

/**
 * As paradas da lista na ordem da tela, cada uma com o item de que ela é: as ações de um item
 * ("+", "⋯") vêm logo depois dele.
 */
function paradasDe(lista: HTMLElement, seletor: string, acoes?: string) {
  let item: HTMLElement | undefined;
  const todas = lista.querySelectorAll<HTMLElement>(acoes === undefined ? seletor : `${seletor}, ${acoes}`);
  return Array.from(todas, (el) => {
    if (el.matches(seletor)) item = el;
    return { el, item };
  });
}

/**
 * ↑/↓, Home e End entre os itens de uma lista que tem (ou não) um campo de filtro em cima. Do
 * campo, ↓ entra na lista; do primeiro item, ↑ volta ao campo. Os itens são os que casam com
 * `seletor`, na ordem da tela; de uma das `acoes`, as setas partem do item dela.
 */
export function andarPelasSetas(evento: KeyboardEvent<HTMLElement>, seletor: string, acoes?: string): void {
  // Com modificador é outra coisa: Shift e seta estendem a seleção do texto.
  if (evento.shiftKey || evento.ctrlKey || evento.altKey || evento.metaKey) return;
  // O menu, os diálogos e o campo de uma linha são filhos dela no React, e as setas deles são deles.
  const camada = (evento.target as HTMLElement).closest('dialog, [role="menu"], textarea');
  if (evento.defaultPrevented || (camada !== null && evento.currentTarget.contains(camada))) return;
  const itens = Array.from(evento.currentTarget.querySelectorAll<HTMLElement>(seletor));
  const foco = document.activeElement;
  const naLista = foco?.matches(acoes === undefined ? seletor : `${seletor}, ${acoes}`) === true;
  // De uma ação, o item é o último que começa antes dela: procurar as ações todas a cada tecla
  // pesa numa conversa comprida.
  const atual = naLista
    ? itens.findLastIndex((i) => i === foco || (i.compareDocumentPosition(foco) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
    : -1;
  let alvo: HTMLElement | null | undefined;
  if (evento.key === "ArrowDown") alvo = itens[atual + 1];
  else if (evento.key === "ArrowUp" && atual !== -1)
    alvo = atual === 0 ? evento.currentTarget.querySelector("input") : itens[atual - 1];
  // No campo, Home e End são do texto.
  else if (evento.key === "Home" && atual !== -1) alvo = itens[0];
  else if (evento.key === "End" && atual !== -1) alvo = itens.at(-1);
  else return;
  evento.preventDefault();
  alvo?.focus();
}

/**
 * Uma parada de Tab na lista inteira (§6, emenda de 2026-12-23): o último item focado; sem ele, o
 * ativo (`aria-current`); sem ativo, o primeiro. As ações entram no Tab só no item da parada, como
 * na lista de cargos. Entre os itens quem anda são as setas (`andarPelasSetas`).
 *
 * `deBaixo` é a lista em que se entra pelo fim, com o campo de escrever embaixo: a parada é o
 * último item, e as ações dele esperam o foco chegar a ele. Sem isso, o Shift+Tab vindo do campo
 * cairia no último botão, e não no item.
 *
 * No DOM, e não por propriedade: itens nascem e somem sem a lista redesenhar (alguém sai da sala
 * de voz), e a parada que sumisse com o item deixaria a lista fora do Tab.
 */
export function useParadaUnica(
  lista: RefObject<HTMLElement | null>,
  seletor: string,
  acoes?: string,
  deBaixo = false,
): void {
  useLayoutEffect(() => {
    const el = lista.current;
    if (el === null) return;
    let paradas: ReturnType<typeof paradasDe> = [];
    let focado: HTMLElement | undefined;
    let ativo: HTMLElement | undefined;
    let comAcoes = !deBaixo;

    const marcar = () => {
      const parada = paradas.find((p) => p.el === focado)?.item ?? ativo ?? paradas.at(deBaixo ? -1 : 0)?.item;
      for (const p of paradas) {
        const indice = p.item === parada && (comAcoes || p.el === p.item) ? 0 : -1;
        // Uma conversa tem milhares: escrever de novo o mesmo valor custa mais que procurá-las.
        if (p.el.tabIndex !== indice) p.el.tabIndex = indice;
      }
    };
    const arrumar = () => {
      paradas = paradasDe(el, seletor, acoes);
      const ativoAgora = paradas.find((p) => p.el.getAttribute("aria-current") === "true")?.el;
      // Abriu outro: a parada vai com ele.
      if (ativoAgora !== ativo) focado = undefined;
      ativo = ativoAgora;
      marcar();
    };
    const aoFocar = (evento: FocusEvent) => {
      const alvo = () => paradas.find((p) => p.el === evento.target);
      // O que nasce já com o foco chega aqui antes do observador.
      if (alvo() === undefined) arrumar();
      const item = alvo()?.item;
      if (item === undefined || (item === focado && comAcoes)) return;
      focado = item;
      comAcoes = true;
      marcar();
    };
    const aoSair = ({ target, relatedTarget }: FocusEvent) => {
      if (el.contains(relatedTarget as Node | null)) return;
      // A ação que some ao ser usada (baixar o arquivo, tirar a reação) deixa o foco no item dela.
      queueMicrotask(() => {
        if (!(target as Node).isConnected && document.activeElement === document.body)
          focado?.focus({ preventScroll: true });
      });
      if (!deBaixo) return;
      comAcoes = false;
      marcar();
    };

    arrumar();
    const observador = new MutationObserver(arrumar);
    observador.observe(el, { subtree: true, childList: true, attributeFilter: ["aria-current"] });
    el.addEventListener("focusin", aoFocar);
    el.addEventListener("focusout", aoSair);
    return () => {
      observador.disconnect();
      el.removeEventListener("focusin", aoFocar);
      el.removeEventListener("focusout", aoSair);
    };
  }, [lista, seletor, acoes, deBaixo]);
}
