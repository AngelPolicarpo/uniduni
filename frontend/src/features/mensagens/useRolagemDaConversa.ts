import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Quantos pixels do fim ainda contam como "estou no fim". Uma linha e pouco: o suficiente para o
 * arredondamento da rolagem e para quem parou em cima da última mensagem.
 */
export const PERTO_DO_FIM = 80;
/** Perto do topo pede a página anterior (§9 2.1, "infinite scroll"). */
export const PERTO_DO_TOPO = 200;

export const distanciaDoFim = (lista: HTMLElement): number =>
  lista.scrollHeight - lista.scrollTop - lista.clientHeight;

/** Cada linha leva o id da mensagem em `data-mensagem`: é por ele que a leitura não sai do lugar. */
const linhasDe = (lista: HTMLElement) => lista.querySelectorAll<HTMLElement>("[data-mensagem]");

const topoNaLista = (lista: HTMLElement, linha: HTMLElement): number =>
  linha.getBoundingClientRect().top - lista.getBoundingClientRect().top;

interface Ancora {
  readonly id: string;
  readonly topo: number;
}

/** A primeira mensagem que começa dentro da área visível; numa que a ocupa inteira, ela mesma. */
function linhaNoAlto(lista: HTMLElement): Ancora | null {
  const linhas = linhasDe(lista);
  let inicio = 0;
  let fim = linhas.length;
  while (inicio < fim) {
    const meio = (inicio + fim) >> 1;
    if (topoNaLista(lista, linhas[meio]!) >= 0) fim = meio;
    else inicio = meio + 1;
  }
  const visivel = linhas[inicio];
  const linha =
    visivel !== undefined && topoNaLista(lista, visivel) < lista.clientHeight ? visivel : linhas[inicio - 1];
  return linha === undefined ? null : { id: linha.dataset["mensagem"]!, topo: topoNaLista(lista, linha) };
}

export interface RolagemDaConversa {
  /** O elemento que rola. */
  readonly lista: RefObject<HTMLDivElement | null>;
  /** O que cresce dentro dele. Precisa existir em todos os estados da lista. */
  readonly conteudo: RefObject<HTMLDivElement | null>;
  /** Se a leitura está no fim. */
  readonly noFim: RefObject<boolean>;
  /** Chamar no `onScroll` da lista. Rolagem feita por código é medida igual, no próximo ajuste. */
  readonly aoRolar: () => void;
  readonly irAoFim: () => void;
}

/**
 * A rolagem de uma conversa: abre no fim, segue o fim enquanto a pessoa está nele e, quando ela
 * lê mais acima, não deixa nada do que chega tirar a leitura do lugar.
 *
 * Se a pessoa está no fim é medido quando ela **rola**, não depois do render: com a lista nova já
 * no DOM, a medida seria sempre "não está". E o tamanho é observado dos dois lados: o campo de
 * escrita encolhe a lista, e o anexo e as reações, que vêm depois da mensagem, esticam o conteúdo.
 */
export function useRolagemDaConversa({
  conversa,
  enviada,
  suspensa = false,
}: {
  /** Trocar de conversa sempre leva ao fim. */
  conversa: string;
  /** A última mensagem, quando é a que a pessoa acabou de enviar: leva até ela. */
  enviada?: string | undefined;
  /** A lista está sendo refeita: a posição guardada espera as mensagens voltarem. */
  suspensa?: boolean;
}): RolagemDaConversa {
  const lista = useRef<HTMLDivElement>(null);
  const conteudo = useRef<HTMLDivElement>(null);
  const noFim = useRef(true);
  const ancora = useRef<Ancora | null>(null);
  /** A posição na última medida. Outra posição sem medida nova é rolagem de quem lê: vale ela. */
  const posicao = useRef(0);

  function aoRolar() {
    const node = lista.current;
    if (node === null || suspensa) return;
    noFim.current = distanciaDoFim(node) <= PERTO_DO_FIM;
    ancora.current = noFim.current ? null : linhaNoAlto(node);
    posicao.current = node.scrollTop;
  }

  function irAoFim() {
    const node = lista.current;
    if (node === null) return;
    noFim.current = true;
    node.scrollTop = node.scrollHeight;
    posicao.current = node.scrollTop;
  }

  function assentar() {
    const node = lista.current;
    if (node === null || suspensa) return;
    if (node.scrollTop !== posicao.current) return aoRolar();
    if (noFim.current) return irAoFim();
    const guardada = ancora.current;
    const linha = Array.from(linhasDe(node)).find((l) => l.dataset["mensagem"] === guardada?.id);
    if (guardada !== null && linha !== undefined) {
      const desvio = topoNaLista(node, linha) - guardada.topo;
      if (Math.abs(desvio) >= 1) node.scrollTop += desvio;
    }
    aoRolar();
  }

  const antes = useRef({ conversa, enviada, suspensa });
  useLayoutEffect(() => {
    const { conversa: anterior, enviada: ultima, suspensa: parada } = antes.current;
    // Na lista que está sendo refeita a última some e volta: não é envio novo.
    antes.current = { conversa, enviada: suspensa ? ultima : enviada, suspensa };
    if (anterior !== conversa || (!suspensa && enviada !== undefined && enviada !== ultima)) return irAoFim();
    // A lista encolheu e voltou: a posição que mudou nesse meio não foi escolha de quem lê.
    if (parada && lista.current !== null) posicao.current = lista.current.scrollTop;
    assentar();
  });

  const assentarAgora = useRef(assentar);
  assentarAgora.current = assentar;
  useLayoutEffect(() => {
    // O navegador também segura a posição quando algo cresce acima, e `assentar` tomava esse passo
    // por rolagem de quem lê: com reações e anexo chegando juntos, o canal parava antes do fim.
    if (lista.current !== null) lista.current.style.overflowAnchor = "none";
    if (typeof ResizeObserver === "undefined") return;
    const observador = new ResizeObserver(() => assentarAgora.current());
    if (lista.current !== null) observador.observe(lista.current);
    if (conteudo.current !== null) observador.observe(conteudo.current);
    return () => observador.disconnect();
  }, []);

  return {
    lista,
    conteudo,
    noFim,
    aoRolar,
    irAoFim,
  };
}
