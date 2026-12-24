import { create } from "zustand";
import type { AvatarColor, Identity, PresenceStatus } from "../domain/types";
import { codigoDoErro } from "../ipc/frames";
import { motivoDaRecusa } from "../live/recusas";
import { useToastStore } from "./toastStore";

/**
 * Identidade no renderer — espelho de `query.identity` (§15.6).
 *
 * A fonte da verdade é o NÚCLEO: o par de chaves nasce e vive no cofre
 * (`identity.create`, §15.4), e quem enche esta store é o sincronizador.
 * Nada aqui persiste — uma identidade que só existe no localStorage
 * enquanto o núcleo diz `awaiting-identity` é um fantasma que faz a rota
 * `/` abrir um shell sem núcleo (foi exatamente o que o smoke achou).
 *
 * **Editar aqui É escrever no núcleo.** `identity.update` (§15.4) enfileira uma op por
 * comunidade e `identity.setPresence` fixa o status que o refresh de §17.6 publica; sem
 * essa ponte, nome, cor e presença viviam só neste objeto e o primeiro
 * `sincronizarIdentidade` — resync de epoch, `community.changed`, recarga — os apagava sem
 * dizer nada, e ninguém do outro lado via a mudança. Por isso o otimismo aqui é revertido
 * quando o núcleo recusa: a store não pode afirmar o que o log não vai carregar.
 */
export interface CreateIdentityInput {
  displayName: string;
  avatarColor: AvatarColor;
}

/**
 * O canal de escrita de §15.4 injetado pelo sincronizador. `null` é "sem núcleo": a edição
 * continua desenhando na tela, mas quem a pediu é avisado de que ela não saiu daqui.
 */
export interface CanalDeIdentidade {
  /**
   * A cor vai como token do tema; quem a traduz para o `u8` de §6.4.2 é o sincronizador. A cor
   * livre (`#rrggbb`) vai junto, e é ele também quem acha a curada mais próxima que a leva.
   */
  atualizar(patch: PatchDeIdentidade): Promise<unknown>;
  definirPresenca(presence: PresenceStatus): Promise<unknown>;
}

/**
 * §6.4.2 (emenda de 2026-12-08) — a edição. `avatarRgb: null` limpa a cor livre (a curada
 * passa a valer); `avatarImage` é o WebP em base64, e `null` remove a foto.
 */
export interface PatchDeIdentidade {
  displayName?: string;
  avatarColor?: AvatarColor;
  avatarRgb?: string | null;
  avatarImage?: string | null;
}

interface IdentityState {
  identity: Identity | null;
  /** Escrita de presença; otimista na tela, `identity.setPresence` no fio. */
  setPresence: (presence: PresenceStatus) => void;
  updateIdentity: (patch: PatchDeIdentidade) => void;
  /** "Sair desta identidade" (§10, 3.1) — não há recuperação. */
  clearIdentity: () => void;
  /** Injeção do transporte pelo sincronizador; `null` volta ao estado sem núcleo. */
  configurarEscrita: (canal: CanalDeIdentidade | null) => void;
  /** Espelho de `query.identity` — não é edição, e por isso não escreve no fio. */
  aplicarRemoto: (identity: Identity | null) => void;
}

let portaDeIdentidade: CanalDeIdentidade | null = null;

/** Devolve o valor anterior quando o núcleo recusa, e diz por quê (§20.1). */
function reverter(anterior: Identity, efeito: string, e: unknown): void {
  useIdentityStore.setState((state) =>
    state.identity === null || state.identity.id !== anterior.id ? state : { identity: anterior },
  );
  useToastStore.getState().showToast(`${efeito}. ${motivoDaRecusa(codigoDoErro(e))}`, "error");
}

export const useIdentityStore = create<IdentityState>()((set) => ({
  identity: null,

  configurarEscrita: (canal) => {
    portaDeIdentidade = canal;
  },

  aplicarRemoto: (identity) => set({ identity }),

  setPresence: (presence) =>
    set((state) => {
      if (!state.identity) return state;
      const anterior = state.identity;
      if (anterior.presence === presence) return state;
      const porta = portaDeIdentidade;
      if (porta === null) {
        useToastStore.getState().showToast("Sua presença não mudou: o Uniduni ainda está se reconectando.", "error");
        return state;
      }
      void porta.definirPresenca(presence).catch((e: unknown) => reverter(anterior, "Sua presença não mudou", e));
      return { identity: { ...anterior, presence } };
    }),

  updateIdentity: (patch) =>
    set((state) => {
      if (!state.identity) return state;
      const anterior = state.identity;
      const displayName = patch.displayName?.trim();
      const porta = portaDeIdentidade;
      if (porta === null) {
        useToastStore.getState().showToast("A alteração não foi salva: o Uniduni ainda está se reconectando.", "error");
        return state;
      }
      // §15.4 `identity.update` aceita os dois campos juntos. O `handle` sai da **chave**
      // (§6.1, L-5), não do nome: renomear não o muda, e a tela não o toca.
      void porta
        .atualizar({
          ...(displayName !== undefined && displayName !== "" ? { displayName } : {}),
          ...(patch.avatarColor !== undefined ? { avatarColor: patch.avatarColor } : {}),
          ...(patch.avatarRgb !== undefined ? { avatarRgb: patch.avatarRgb } : {}),
          ...(patch.avatarImage !== undefined ? { avatarImage: patch.avatarImage } : {}),
        })
        .catch((e: unknown) => reverter(anterior, "A alteração não foi salva", e));
      // Otimismo: nome e cor mudam já. A foto não — o id dela é o hash que o núcleo calcula, e
      // quem o traz de volta é o `query.identity` que o sincronizador relê depois de salvar.
      const proxima: Identity = { ...anterior };
      // Antes o otimismo recalculava o handle do primeiro nome ("Ana Teste" → "@ana"), e o
      // identificador mostrado em Minha conta deixava de ser o da chave até recarregar.
      if (displayName) proxima.displayName = displayName;
      if (patch.avatarColor !== undefined) {
        proxima.avatarColor = patch.avatarColor;
        // A curada sozinha limpa a cor livre (§6.4.2 regra 2).
        if (patch.avatarRgb === undefined) delete proxima.avatarRgb;
      }
      if (patch.avatarRgb === null) delete proxima.avatarRgb;
      else if (patch.avatarRgb !== undefined) proxima.avatarRgb = patch.avatarRgb;
      if (patch.avatarImage === null) delete proxima.avatarImageId;
      return { identity: proxima };
    }),

  clearIdentity: () => set({ identity: null }),
}));
