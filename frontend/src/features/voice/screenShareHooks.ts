import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { aoMudarDispositivos, tocarNaSaida } from "../../live/dispositivos";
import { amplificarTela, limitarVolume } from "../../live/ganho";
import { useSettingsStore } from "../../store/settingsStore";

/**
 * Quanto tempo os controles ficam sobre a imagem depois do último movimento.
 *
 * Assistir é o modo normal desta tela, e o que se assiste está **debaixo** dos botões: o
 * chip de espectadores cobre o canto de cima, a fileira de ações cobre o de baixo, e nada
 * disso some. Numa apresentação de slides ou num editor, é justamente onde o conteúdo mora.
 *
 * Três segundos é o intervalo em que a mão parada já significa "estou vendo, não mexendo".
 */
const CONTROLES_SOMEM_EM_MS = 3_000;

export function useVolumeDaTela(pessoa: string, comunidade?: string) {
  const chave = JSON.stringify([comunidade ?? null, pessoa.toLowerCase()]);
  const valor = useSettingsStore((s) => s.volumePorTela[chave] ?? 100);
  const mudar = useSettingsStore((s) => s.setVolumeDaTela);
  return { volume: limitarVolume(valor), definir: (v: number) => mudar(chave, v) };
}

export type ControleDeVolume = ReturnType<typeof useVolumeDaTela> & {
  nome?: string;
  aviso?: string;
};

/** A mesma reprodução na comunidade e na chamada direta. O fluxo original é da malha. */
export function useVideoDaChamada(
  ref: RefObject<HTMLVideoElement | null>,
  stream: MediaStream | null,
  { mudo, volume = 100 }: { mudo: boolean; volume?: number },
) {
  const outputId = useSettingsStore((s) => s.outputId);
  const outputVolume = useSettingsStore((s) => s.outputVolume);
  const reforco = useRef<ReturnType<typeof amplificarTela>>(null);
  const [revisao, atualizar] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const acerta = () => tocarNaSaida(el);
    acerta();
    return aoMudarDispositivos(acerta);
  }, [ref, outputId, stream]);

  // A linha de áudio pode chegar depois da imagem. Só recrie o grafo se a
  // origem mudar, nunca em cada passo do controle ou ao entrar em tela cheia.
  useEffect(() => {
    const mudou = () => atualizar((n) => n + 1);
    stream?.addEventListener?.("addtrack", mudou);
    stream?.addEventListener?.("removetrack", mudou);
    return () => {
      stream?.removeEventListener?.("addtrack", mudou);
      stream?.removeEventListener?.("removetrack", mudou);
      reforco.current?.fechar();
      reforco.current = null;
    };
  }, [stream, revisao]);

  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const nivel = limitarVolume(volume);
    if (stream && nivel > 100 && !reforco.current) {
      reforco.current = amplificarTela(stream, nivel);
    } else {
      reforco.current?.ajustar(Math.max(100, nivel));
    }
    el.muted = mudo || nivel === 0;
    el.volume = mudo ? 0 : Math.min(100, nivel) * Math.max(0, Math.min(100, outputVolume)) / 10_000;
    const fonte = reforco.current?.stream ?? stream;
    if (el.srcObject === fonte) return;
    el.srcObject = fonte;
    if (fonte !== null) void el.play().catch(() => undefined);
  }, [ref, stream, revisao, mudo, volume, outputVolume]);

  useEffect(() => {
    const el = ref.current;
    return () => {
      if (el !== null) el.srcObject = null;
    };
  }, [ref]);
}

/**
 * Os controles somem sozinhos sobre a imagem e voltam ao primeiro gesto.
 *
 * `podeSumir` é a condição inteira: só há o que cobrir quando existe imagem, e
 * nunca enquanto um popover está aberto. `sobreControles` é `ref` e não estado
 * porque nada renderiza a partir dele — mirar um botão e hesitar não pode
 * fazê-lo sumir debaixo do cursor.
 */
export function useAutoHideControls(podeSumir: boolean) {
  const [controles, setControles] = useState(true);
  const relogio = useRef<number | undefined>(undefined);
  const sobreControles = useRef(false);

  const acordar = useCallback(() => {
    setControles(true);
    window.clearTimeout(relogio.current);
    if (!podeSumir || sobreControles.current) return;
    relogio.current = window.setTimeout(() => setControles(false), CONTROLES_SOMEM_EM_MS);
  }, [podeSumir]);

  // O relógio recomeça a cada mudança do que o torna possível: sair do popover ou a imagem
  // chegar precisa armá-lo, e o contrário precisa desarmá-lo na hora.
  useEffect(() => {
    acordar();
    return () => window.clearTimeout(relogio.current);
  }, [acordar]);

  return {
    controles,
    acordar,
    esconder: () => podeSumir && setControles(false),
    sobreControles,
  };
}

/**
 * §17.5 — sair da tela cheia pelo Esc. Sem isto o único jeito de voltar era achar o botão
 * "Reduzir", que é exatamente o que acabou de sumir com o resto dos controles: a pessoa
 * ficava presa numa tela sem saída visível, apertando a tecla que o resto do sistema
 * inteiro usa para isto.
 */
export function useEscapeExitsFullscreen(fullscreen: boolean, sair: () => void) {
  useEffect(() => {
    if (!fullscreen) return;
    const aoTeclar = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      e.stopPropagation();
      sair();
    };
    window.addEventListener("keydown", aoTeclar, true);
    return () => window.removeEventListener("keydown", aoTeclar, true);
    // `sair` é estável na prática (setState); a dependência é o modo.
  }, [fullscreen, sair]);
}
