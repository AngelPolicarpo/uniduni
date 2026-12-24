import { useEffect, useState } from "react";
import type { RefObject } from "react";

/** O que a lista rolada esconde de um lado: se há mais, e o que nela está chamando. */
export interface LadoEscondido {
  mais: boolean;
  naoLida: boolean;
  mencoes: number;
}
export type Lado = "acima" | "abaixo";
export type ForaDaVista = Record<Lado, LadoEscondido>;

const NADA: LadoEscondido = { mais: false, naoLida: false, mencoes: 0 };

/** Pelo meio do ícone: com mais da metade à vista, o traço e o número dele já se leem. */
function ladoDe(caixa: DOMRect, item: HTMLElement): Lado | null {
  const r = item.getBoundingClientRect();
  const meio = r.top + r.height / 2;
  return meio < caixa.top ? "acima" : meio > caixa.bottom ? "abaixo" : null;
}

const itensDe = (lista: HTMLElement) => [...lista.querySelectorAll<HTMLElement>("[data-mencoes]")];

export function medirForaDaVista(lista: HTMLElement): ForaDaVista {
  const caixa = lista.getBoundingClientRect();
  const fora: ForaDaVista = {
    acima: { ...NADA, mais: lista.scrollTop > 1 },
    abaixo: { ...NADA, mais: lista.scrollTop + lista.clientHeight < lista.scrollHeight - 1 },
  };
  for (const item of itensDe(lista)) {
    const lado = ladoDe(caixa, item);
    if (lado === null) continue;
    fora[lado].mencoes += Number(item.dataset["mencoes"]);
    fora[lado].naoLida ||= item.dataset["naoLida"] === "true";
  }
  return fora;
}

/** O item mais perto que está chamando daquele lado; menção tem precedência, como no número. */
export function maisPertoChamando(lista: HTMLElement, lado: Lado): HTMLElement | undefined {
  const caixa = lista.getBoundingClientRect();
  const doLado = itensDe(lista).filter((item) => ladoDe(caixa, item) === lado);
  if (lado === "acima") doLado.reverse();
  return (
    doLado.find((item) => Number(item.dataset["mencoes"]) > 0) ??
    doLado.find((item) => item.dataset["naoLida"] === "true")
  );
}

/**
 * Acompanha o que a lista esconde enquanto ela rola, muda de tamanho ou recebe mensagem. Os
 * itens dizem o que têm em `data-mencoes` e `data-nao-lida`: quem conta é o ícone, que já sabe
 * das regras de "Não notificar", e a lista só mede.
 */
export function useForaDaVista(ref: RefObject<HTMLElement | null>): ForaDaVista {
  const [fora, setFora] = useState<ForaDaVista>({ acima: NADA, abaixo: NADA });
  useEffect(() => {
    const lista = ref.current;
    if (!lista) return;
    const medir = () => {
      const agora = medirForaDaVista(lista);
      // Rolar mede a cada quadro; redesenhar, só quando algo muda.
      setFora((antes) => (JSON.stringify(antes) === JSON.stringify(agora) ? antes : agora));
    };
    medir();
    lista.addEventListener("scroll", medir, { passive: true });
    const tamanho = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(medir);
    tamanho?.observe(lista);
    const conteudo = new MutationObserver(medir);
    conteudo.observe(lista, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-mencoes", "data-nao-lida"],
    });
    return () => {
      lista.removeEventListener("scroll", medir);
      tamanho?.disconnect();
      conteudo.disconnect();
    };
  }, [ref]);
  return fora;
}
