/**
 * §17.5 (emenda de 2026-12-22) — por que a captura de tela não aconteceu.
 *
 * O `getDisplayMedia` não sabe dizer: toda recusa do main chega como o mesmo `AbortError`,
 * da pessoa que fechou a caixa do sistema à janela que sumiu entre escolher e capturar. Lido
 * como desistência, o clique em "Compartilhar" piscava "Preparando…" e não explicava nada. O
 * motivo vem do main, por `captureOutcome`, e aqui vira a frase que a tela mostra.
 */

import { inserirAudioIsolado } from "./audioPipeWire";
import { codigoDoErro } from "../ipc/frames";

/** A captura que o shell recusou, ou que falhou depois de concedida. */
export class CapturaRecusada extends Error {
  /** `DesfechoDaCaptura` do main; `null` = o pedido falhou sem chegar a ele. */
  readonly desfecho: string | null;

  constructor(desfecho: string | null, causa: unknown) {
    super(`captura recusada: ${desfecho ?? "sem desfecho do main"}`, { cause: causa });
    this.name = "CapturaRecusada";
    this.desfecho = desfecho;
  }
}

/**
 * `getDisplayMedia` com o motivo junto. Fora do Electron, ou num shell anterior a
 * `captureOutcome`, o erro do navegador passa intacto.
 */
export async function capturarTela(opcoes: DisplayMediaStreamOptions): Promise<MediaStream> {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia(opcoes);
    // O main autoriza uma porta só para tela inteira ou Modo Música. A imagem
    // continua útil se o dispositivo isolado falhar. Nunca pedir um monitor.
    if (window.electron?.audioPipeWire) {
      const pedido = !!opcoes.audio && "systemAudio" in opcoes && opcoes.systemAudio === "include";
      await inserirAudioIsolado(stream, pedido);
    }
    for (const trilha of stream.getAudioTracks()) trilha.contentHint = "music";
    return stream;
  } catch (e) {
    const perguntar = window.electron?.captureOutcome;
    if (perguntar === undefined) throw e;
    throw new CapturaRecusada(await perguntar().catch(() => null), e);
  }
}

/**
 * A transmissão foi parada antes de começar: a caixa do sistema ainda estava aberta, ou o
 * pedido ainda esperava a vez. `AbortError` porque é desistência, e `motivoDaFalhaDeCaptura`
 * já sabe calá-la.
 */
export function desistencia(): Error {
  return Object.assign(new Error("a transmissão foi parada antes de começar"), { name: "AbortError" });
}

const NAO_AUTORIZADA = "A captura de tela não foi autorizada. Tente de novo.";

const FRASES: Record<string, string> = {
  "sem-sessao": NAO_AUTORIZADA,
  "nucleo-negou": NAO_AUTORIZADA,
  "fonte-nao-autorizada": NAO_AUTORIZADA,
  "janela-sem-fonte": "Nenhuma janela foi escolhida. Compartilhe de novo e escolha uma.",
  // "Tentar de novo" repete a MESMA fonte, e ela não volta: a saída é escolher outra.
  "fonte-sumiu": "O que você escolheu não está mais aberto. Compartilhe de novo e escolha outra fonte.",
  "sem-fonte": "O sistema não ofereceu nada para transmitir.",
};

/**
 * A frase da falha, ou `null` quando não há falha: a pessoa desistiu na caixa do sistema (ou
 * do navegador), e mostrar erro para uma desistência seria mentira.
 */
export function motivoDaFalhaDeCaptura(e: unknown): string | null {
  if (codigoDoErro(e) === "E_PERMISSION_DENIED") return "Seu cargo não tem permissão para compartilhar a tela nesta chamada.";
  if (e instanceof CapturaRecusada) {
    if (e.desfecho === "seletor-cancelado") return null;
    return FRASES[e.desfecho ?? ""] ?? "O sistema não conseguiu iniciar a captura de tela.";
  }
  const nome = (e as { name?: string } | null)?.name;
  if (nome === "NotAllowedError" || nome === "AbortError") return null;
  return "Não foi possível iniciar a transmissão de tela.";
}
