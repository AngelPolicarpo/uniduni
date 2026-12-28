import { create } from "zustand";
import { api } from "../ipc/api";
import { codigoDoErro } from "../ipc/frames";
import type { Attachment } from "../domain/types";

/**
 * Download de anexo (§13.4). O que está aqui é o que o núcleo diz em `blob.*`, por `blobIdHex`.
 *
 * O gatilho é o clique em "Baixar" (§11, B8 passo 2): receber a mensagem com o anexo não pede nada
 * ao núcleo, e quem recebe decide se e quando gasta banda e disco. A partir daí o núcleo cuida
 * sozinho: o que ninguém tinha, ou ficou pelo meio quando o app fechou, continua quando alguém com
 * o arquivo aparecer. Por isso um `blob.progress` sem pedido daqui também é um download em curso.
 */
interface DownloadState {
  /** Baixando agora — guarda contra re-pedido e estado do card. */
  emCursoById: Record<string, true>;
  /** 0 a 100. */
  progressById: Record<string, number>;
  /** Quantas pessoas ligadas têm o arquivo. */
  peersById: Record<string, number>;
  /** "1 pessoa desconectou, continuando com 2" (§11, B8, exceções) — de `blob.peerLost`. */
  noticeById: Record<string, string>;
  /** `blob.unavailable` — ninguém ligado tem o arquivo; o núcleo volta a tentar sozinho. */
  indisponivelById: Record<string, true>;
  /** `attachment.corrupt` — o que chegou não é o que a mensagem prometia (A-5). */
  corrompidoById: Record<string, string>;
  /** O arquivo está no disco. O caminho nunca cruza o fio: quem abre é o main. */
  caminhoById: Record<string, true>;
  /** Cancelado nesta sessão (§13.4 `blob.cancel`) — o card oferece baixar de novo. */
  canceladoById: Record<string, true>;
  /** O código de por que o download não começou, ou parou, por causa deste computador. */
  falhaById: Record<string, string>;

  /** Dispara `blob.download` a pedido de quem baixa; não re-pede o que está em voo. */
  iniciar: (attachment: Attachment) => void;
  /** Desiste do download, em curso ou à espera de alguém. O núcleo apaga o que já tinha vindo. */
  cancelar: (attachment: Attachment) => void;
  /** Eventos de §15.5 — chamados pelo sincronizador. */
  aplicarProgresso: (blobIdHex: string, progress: number, peers: number) => void;
  aplicarPeerLost: (blobIdHex: string, remaining: number) => void;
  aplicarConcluido: (blobIdHex: string) => void;
  aplicarIndisponivel: (blobIdHex: string) => void;
  aplicarCorrompido: (blobIdHex: string, causa: string) => void;
  aplicarFalha: (blobIdHex: string, code: string) => void;
  /**
   * §15.2 4d — o núcleo reiniciou, e o novo volta sozinho ao que ficou pelo meio. Até ele achar
   * alguém com o arquivo não chega evento nenhum: sem isto, o card ficava parado em "baixando N %".
   */
  interromperEmVoo: () => void;
  reset: () => void;
}

function sem<T>(mapa: Record<string, T>, chave: string): Record<string, T> {
  if (!(chave in mapa)) return mapa;
  const { [chave]: _fora, ...resto } = mapa;
  return resto;
}

const VAZIO = {
  emCursoById: {},
  progressById: {},
  peersById: {},
  noticeById: {},
  indisponivelById: {},
  corrompidoById: {},
  caminhoById: {},
  canceladoById: {},
  falhaById: {},
};

export const useDownloadStore = create<DownloadState>()((set, get) => ({
  ...VAZIO,

  iniciar: (attachment) => {
    const { id, origem } = attachment;
    if (origem === undefined || get().emCursoById[id] === true) return;
    if (attachment.downloadProgress >= 100) return;
    // Um pedido novo limpa as marcas do anterior: o card volta a "baixando", e o fio diz o resto.
    set((state) => ({
      emCursoById: { ...state.emCursoById, [id]: true },
      canceladoById: sem(state.canceladoById, id),
      indisponivelById: sem(state.indisponivelById, id),
      corrompidoById: sem(state.corrompidoById, id),
      falhaById: sem(state.falhaById, id),
      noticeById: sem(state.noticeById, id),
    }));
    void api.blobDownload(origem).catch((e: unknown) => get().aplicarFalha(id, codigoDoErro(e)));
  },

  cancelar: ({ id, origem, downloadProgress }) => {
    if (origem === undefined || downloadProgress >= 100) return;
    void api.blobCancel({ blobsCoreKey: origem.blobsCoreKey, blobId: origem.blobId }).catch(() => {});
    set((state) => ({
      emCursoById: sem(state.emCursoById, id),
      canceladoById: { ...state.canceladoById, [id]: true },
      indisponivelById: sem(state.indisponivelById, id),
      progressById: { ...state.progressById, [id]: 0 },
      peersById: sem(state.peersById, id),
      noticeById: sem(state.noticeById, id),
    }));
  },

  aplicarProgresso: (blobIdHex, progress, peers) =>
    set((state) => {
      // O último aviso de um download que a pessoa acabou de cancelar.
      if (state.canceladoById[blobIdHex] === true) return state;
      return {
        emCursoById: { ...state.emCursoById, [blobIdHex]: true },
        progressById: { ...state.progressById, [blobIdHex]: progress },
        peersById: { ...state.peersById, [blobIdHex]: peers },
        // O aviso da queda vale até a contagem mudar de novo.
        noticeById: peers === state.peersById[blobIdHex] ? state.noticeById : sem(state.noticeById, blobIdHex),
        indisponivelById: sem(state.indisponivelById, blobIdHex),
        falhaById: sem(state.falhaById, blobIdHex),
      };
    }),

  aplicarPeerLost: (blobIdHex, remaining) =>
    set((state) => ({
      peersById: { ...state.peersById, [blobIdHex]: remaining },
      noticeById:
        remaining > 0
          ? { ...state.noticeById, [blobIdHex]: `1 pessoa desconectou, continuando com ${remaining}` }
          : sem(state.noticeById, blobIdHex),
    })),

  aplicarConcluido: (blobIdHex) =>
    set((state) => ({
      emCursoById: sem(state.emCursoById, blobIdHex),
      indisponivelById: sem(state.indisponivelById, blobIdHex),
      progressById: { ...state.progressById, [blobIdHex]: 100 },
      caminhoById: { ...state.caminhoById, [blobIdHex]: true },
    })),

  aplicarIndisponivel: (blobIdHex) =>
    set((state) => ({
      emCursoById: sem(state.emCursoById, blobIdHex),
      indisponivelById: { ...state.indisponivelById, [blobIdHex]: true },
      peersById: { ...state.peersById, [blobIdHex]: 0 },
      noticeById: sem(state.noticeById, blobIdHex),
    })),

  aplicarCorrompido: (blobIdHex, causa) =>
    set((state) => ({
      emCursoById: sem(state.emCursoById, blobIdHex),
      indisponivelById: sem(state.indisponivelById, blobIdHex),
      corrompidoById: { ...state.corrompidoById, [blobIdHex]: causa },
      // §13.4 passo 6 — o que chegou foi descartado. Com o 100% de pé, o card daria o arquivo
      // por baixado e não ofereceria tentar de novo.
      progressById: { ...state.progressById, [blobIdHex]: 0 },
    })),

  aplicarFalha: (blobIdHex, code) =>
    set((state) => {
      const emCursoById = sem(state.emCursoById, blobIdHex);
      // Quem cancelou já viu o desfecho que pediu (§13.4).
      return code === "E_CANCELLED" ? { emCursoById } : { emCursoById, falhaById: { ...state.falhaById, [blobIdHex]: code } };
    }),

  interromperEmVoo: () =>
    set((state) => {
      const ids = Object.keys(state.emCursoById);
      if (ids.length === 0) return state;
      const peersById = { ...state.peersById };
      const noticeById = { ...state.noticeById };
      const indisponivelById = { ...state.indisponivelById };
      for (const id of ids) {
        delete peersById[id];
        delete noticeById[id];
        indisponivelById[id] = true;
      }
      return { emCursoById: {}, peersById, noticeById, indisponivelById };
    }),

  reset: () => set(VAZIO),
}));

/** Anexo com o que os eventos de §15.5 já disseram por cima do DTO. */
export function useLiveAttachment(attachment: Attachment): Attachment {
  const progress = useDownloadStore((state) => state.progressById[attachment.id]);
  return progress === undefined ? attachment : { ...attachment, downloadProgress: progress };
}
