import { create } from "zustand";

import type { DmCallState } from "../features/dm/dmRegras";

/**
 * O estado da chamada de uma conversa direta (§31.15), que `live/dmVoz.ts` escreve e a tela lê.
 *
 * É uma só, e não uma por conversa: voz é uma só (§15.4). E não há aqui lista de participantes, ocupação,
 * fila nem audiência, porque numa chamada de dois nada disso existe.
 */
export interface DmCallStore {
  /** A conversa em chamada, ou `null`. */
  conversationId: string | null;
  estado: DmCallState;
  /** A ligação com a outra pessoa, medida aqui. `null`: ainda não há com quem ligar. */
  estadoDoPar: "connecting" | "connected" | "failed" | null;
  /** Por que o som não passa (`textoDaFalhaNaDireta`). A chamada continua, e continua tentando. */
  falha: string | null;
  /** O microfone fechado: o espelho de `voiceStore.selfMuted` (`frontend.md` §8, 1.1), que é quem manda. */
  mudo: boolean;
  /** A outra pessoa fechou o microfone dela. */
  parMudo: boolean;
  /** Não há microfone aberto, e por quê. A chamada segue, só ouvindo. */
  erroDeMicrofone: string | null;
  cameraLigada: boolean;
  /** Por que a câmera não ligou, ou caiu (§20.1). */
  erroDeCamera: string | null;
  /** A imagem dela está chegando. Ninguém avisa que ligou a câmera: é a trilha que diz. */
  parComCamera: boolean;
  telaLigada: boolean;
  parComTela: boolean;
  erroDeTela: string | null;
  /** Sobe a cada imagem nova em `live/cameraStreams` e `live/telaStreams`: é a ordem de ir buscá-la. */
  videoSeq: number;

  chamando(conversationId: string): void;
  recebendo(conversationId: string): void;
  /** A outra pessoa está na chamada, ou o som dela voltou a passar. */
  conectou(): void;
  parMudou(estado: "connecting" | "connected" | "failed"): void;
  falhou(motivo: string): void;
  encerrou(): void;
  definirMudo(mudo: boolean): void;
  parSeCalou(parMudo: boolean): void;
  microfoneFalhou(motivo: string | null): void;
  cameraMudou(ligada: boolean): void;
  cameraFalhou(motivo: string): void;
  cameraDoPar(ligada: boolean): void;
  telaMudou(ligada: boolean): void;
  /** `null`: outra tentativa começa, e o erro da anterior sai da tela. */
  telaFalhou(motivo: string | null): void;
  telaDoPar(ligada: boolean): void;
}

const VAZIO = {
  conversationId: null,
  estado: "fora" as DmCallState,
  estadoDoPar: null,
  falha: null,
  mudo: false,
  parMudo: false,
  erroDeMicrofone: null,
  cameraLigada: false,
  erroDeCamera: null,
  parComCamera: false,
  telaLigada: false,
  parComTela: false,
  erroDeTela: null,
};

export const useDmCallStore = create<DmCallStore>((set) => ({
  ...VAZIO,
  videoSeq: 0,
  chamando: (conversationId) => set({ ...VAZIO, conversationId, estado: "chamando" }),
  recebendo: (conversationId) => set({ ...VAZIO, conversationId, estado: "recebendo" }),
  conectou: () => set((s) => (s.conversationId === null ? s : { estado: "na-chamada", falha: null })),
  parMudou: (estadoDoPar) => set({ estadoDoPar }),
  falhou: (falha) => set({ falha }),
  // `videoSeq` só sobe: voltar a zero faria a primeira imagem da próxima chamada parecer já buscada.
  encerrou: () => set((s) => ({ ...VAZIO, videoSeq: s.videoSeq + 1 })),
  definirMudo: (mudo) => set({ mudo }),
  parSeCalou: (parMudo) => set({ parMudo }),
  microfoneFalhou: (erroDeMicrofone) => set({ erroDeMicrofone }),
  // Apagar também é novidade: o quadro precisa soltar a imagem.
  cameraMudou: (cameraLigada) =>
    set((s) => ({ cameraLigada, videoSeq: s.videoSeq + 1, ...(cameraLigada ? { erroDeCamera: null } : {}) })),
  cameraFalhou: (erroDeCamera) => set({ erroDeCamera, cameraLigada: false }),
  cameraDoPar: (parComCamera) => set((s) => ({ parComCamera, videoSeq: s.videoSeq + 1 })),
  telaMudou: (telaLigada) =>
    set((s) => ({ telaLigada, videoSeq: s.videoSeq + 1, ...(telaLigada ? { erroDeTela: null } : {}) })),
  telaFalhou: (erroDeTela) => set({ erroDeTela, telaLigada: false }),
  telaDoPar: (parComTela) => set((s) => ({ parComTela, videoSeq: s.videoSeq + 1 })),
}));
