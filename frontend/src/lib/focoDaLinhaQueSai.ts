import { useLayoutEffect, useRef, useState } from "react";
import type { FocusEvent, RefObject } from "react";

/**
 * Excluir um canal, mudar o cargo de alguém, aceitar um pedido: a linha que tem o foco sai do lugar,
 * e ele caía no corpo da página, onde a seta seguinte não fazia nada. Vai com o item, se ele continua
 * na lista (`data-linha-da-lista` leva o id dele); senão, fica com a linha que tomou o lugar.
 *
 * Só recolhe o foco que se perdeu: `onde` é nulo quando ele está fora da lista. A caixa que a linha
 * abriu ainda conta como a linha, porque é ao fechar que ela devolve o foco a quem já pode ter saído.
 * Enquanto ela está aberta, nada se recolhe: "Remover timeout" sai do cartão, e o foco ia para a
 * linha atrás dele.
 *
 * Devolve os eventos da lista. São os do React, que se cala enquanto tira a linha do DOM: ouvindo
 * direto, a saída do foco pela remoção apagaria a posição que se quer guardar.
 */
export function useFocoDaLinhaQueSai(
  lista: RefObject<HTMLElement | null>,
  seletor: string,
): { onFocus: (evento: FocusEvent) => void; onBlur: (evento: FocusEvent) => void } {
  const onde = useRef<{ id: string | undefined; indice: number } | null>(null);
  /** As caixas que a linha abriu: o cartão da pessoa e, por cima dele, uma confirmação. */
  const [caixas] = useState(() => new Set<HTMLDialogElement>());
  const linhas = () => [...(lista.current?.querySelectorAll<HTMLElement>(seletor) ?? [])];

  function anotar(foco: Element | null) {
    const dialogo = foco?.closest("dialog");
    // No celular a lista inteira mora num diálogo: esse não é uma caixa que ela abriu.
    if (onde.current !== null && dialogo && !dialogo.contains(lista.current)) {
      if (!caixas.has(dialogo)) dialogo.addEventListener("close", aoFechar, { once: true });
      caixas.add(dialogo);
      if (!lista.current?.contains(dialogo)) return;
    }
    const todas = linhas();
    // O `li` inteiro: o foco pode estar numa ação, no menu ou na caixa que a linha abriu. O último,
    // porque quem está na sala de voz é uma linha dentro da linha da sala.
    const indice = todas.findLastIndex((l) => (l.closest("li, section") ?? l).contains(foco));
    onde.current = indice === -1 ? null : { id: todas[indice]?.dataset.linhaDaLista, indice };
  }

  function aoFechar(evento: Event) {
    caixas.delete(evento.target as HTMLDialogElement);
    recolher();
  }

  function recolher() {
    if (onde.current !== null && document.activeElement === document.body) {
      if ([...caixas].some((c) => c.isConnected && c.open)) return;
      const { id, indice } = onde.current;
      const todas = linhas();
      const alvo = todas.find((l) => l.dataset.linhaDaLista === id) ?? todas[Math.min(indice, todas.length - 1)];
      // Com o mouse a lista não anda: quem clicou em "Aceitar" vai ao pedido seguinte.
      alvo?.focus({ preventScroll: true });
      if (alvo?.matches(":focus-visible")) alvo.scrollIntoView?.({ block: "nearest" });
    }
    anotar(document.activeElement);
  }

  useLayoutEffect(recolher);
  return {
    onFocus: (evento) => anotar(evento.target),
    onBlur: (evento) => {
      // O botão que se desabilita ao confirmar também solta o foco, e ninguém foi a lugar nenhum.
      if (evento.relatedTarget === null && (!evento.target.isConnected || evento.target.matches(":disabled"))) return;
      anotar(evento.relatedTarget);
    },
  };
}
