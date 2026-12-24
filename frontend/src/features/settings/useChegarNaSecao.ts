import { useEffect } from "react";
import type { RefObject } from "react";

/**
 * Configurações abertas já numa seção (`openAccountSettings("contas")`): ela vem à vista, com o
 * foco no que se veio fazer. Onde só há o que ler, o foco vai para o próprio texto.
 */
export function useChegarNaSecao(conteudo: RefObject<HTMLElement | null>, chegar: boolean): void {
  useEffect(() => {
    if (!chegar) return;
    // No próximo quadro: na abertura, o diálogo ainda não está na tela, e ele também foca.
    const quadro = requestAnimationFrame(() => {
      const secao = conteudo.current?.closest("section");
      secao?.scrollIntoView({ block: "start" });
      (secao?.querySelector<HTMLElement>("button:enabled") ?? conteudo.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(quadro);
  }, [conteudo, chegar]);
}
