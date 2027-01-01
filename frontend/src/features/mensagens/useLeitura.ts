import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useIsMobile } from "../../lib/useMediaQuery";
import { useUiStore } from "../../store/uiStore";
import { useGradeNaTela } from "../voice/controlesNaGrade";

/** Janela atrás de outra não lê nada: o que chega aí continua não lido até a pessoa voltar. */
export const janelaNaFrente = (): boolean => document.visibilityState === "visible" && document.hasFocus();

interface Corte<P> {
  readonly conversa: string;
  readonly onde: P | undefined;
  /** A mensagem, quando ela já está na tela. A posição muda quando entra outra antes; a mensagem, não. */
  readonly id?: string;
}

/**
 * Ler uma conversa, de canal ou direta: no fim dela, com a janela na frente, tudo está lido.
 *
 * O divisor "Novas mensagens" fica onde a leitura parou: ao abrir, ou enquanto a pessoa olhava outra janela
 * ou outro trecho. Ele não segue o núcleo, que esquece a posição assim que se lê, e só dá lugar a outro
 * depois de lido. O que é escrito enquanto se lê no fim é lido na hora, e ali um divisor seria ruído.
 */
export function useLeitura<P>({
  conversa,
  pronta,
  naoLidas,
  mensagens,
  noFim,
  marcar,
  parouEm,
  acha,
}: {
  conversa: string;
  /** A página está na tela. Sem ela não há o que ler. */
  pronta: boolean;
  naoLidas: number;
  /** Quantas há na tela: a leitura espera a mensagem aparecer. */
  mensagens: number;
  noFim: RefObject<boolean>;
  marcar: () => void;
  /** Onde a leitura parou, como o núcleo diz agora. `undefined`: está tudo lido. */
  parouEm: P | undefined;
  /** A primeira não lida a partir dali, se já está na tela, e quando foi escrita. */
  acha: (onde: P) => { readonly id: string; readonly em: number } | "a-caminho" | undefined;
}): { readonly primeiraNova: string | undefined; readonly lerSeNoFim: () => void } {
  // A conversa continua montada sob a chamada. Em janela estreita, recolher
  // também pode devolver a pessoa à lista, com o histórico ainda oculto.
  const grade = useGradeNaTela();
  const mobile = useIsMobile();
  const naLista = useUiStore((s) => s.mobilePane === "channels");
  const visivel = pronta && !grade && !(mobile && naLista);
  const lendo = () => visivel && noFim.current && janelaNaFrente();
  const abertaEm = useRef(Date.now());
  /** O que o divisor marca já foi lido. */
  const lido = useRef(false);

  function lerSeNoFim() {
    if (naoLidas === 0 || !lendo()) return;
    lido.current = true;
    marcar();
  }
  const ler = useRef(lerSeNoFim);
  ler.current = lerSeNoFim;
  // Antes da pintura: a mensagem que chega na conversa que se está lendo passa por "não lida"
  // entre o evento e esta leitura, e num efeito comum a lista de conversas piscava a cada uma.
  useLayoutEffect(() => {
    ler.current();
  }, [conversa, naoLidas, visivel, mensagens]);
  useEffect(() => {
    const aoVoltar = () => ler.current();
    window.addEventListener("focus", aoVoltar);
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      window.removeEventListener("focus", aoVoltar);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, []);

  const lidaNaHora = (onde: P): boolean => {
    if (!lendo()) return false;
    const primeira = acha(onde);
    return primeira === "a-caminho" || (primeira !== undefined && primeira.em >= abertaEm.current);
  };

  const [corte, setCorte] = useState<Corte<P>>({ conversa, onde: parouEm });
  const achada = corte.onde === undefined || corte.id !== undefined ? undefined : acha(corte.onde);
  if (corte.conversa !== conversa) {
    lido.current = false;
    abertaEm.current = Date.now();
    setCorte({ conversa, onde: parouEm });
  } else if (
    parouEm !== undefined &&
    (corte.onde === undefined || (lido.current && corte.onde !== parouEm)) &&
    !lidaNaHora(parouEm)
  ) {
    lido.current = false;
    setCorte({ conversa, onde: parouEm });
  } else if (typeof achada === "object") {
    setCorte({ ...corte, id: achada.id });
  }

  return { primeiraNova: corte.conversa === conversa ? corte.id : undefined, lerSeNoFim };
}
