import { create } from "zustand";

/**
 * Toasts (§6, §15) — canto inferior direito, empilha até 3 (o 4º substitui
 * o mais antigo), 4s de duração exceto erro, que fica até ser dispensado.
 * Nunca usado para erro de validação de formulário — isso é inline (§12).
 *
 * O "mais antigo" que sai é o mais antigo **que não é erro**: o erro fica até alguém o
 * dispensar, e um quarto toast de sucesso o derrubava em silêncio antes de ser lido.
 */
export type ToastVariant = "success" | "info" | "warning" | "error";

export interface Toast {
  id: string;
  message: string;
  variant: ToastVariant;
  /** Quando ele sai sozinho (`Date.now()`). Fica aqui: abrir um modal redesenha a pilha, e o prazo recomeçava. */
  venceEm: number;
}

const MAX_VISIBLE = 3;
export const TOAST_DURATION_MS = 4000;

interface ToastState {
  toasts: Toast[];
  /**
   * A variante é obrigatória: com `"success"` por padrão, recusa e falha saíam como toast
   * verde que some em 4s — "Não foi possível revogar" passava por confirmação.
   */
  showToast: (message: string, variant: ToastVariant) => string;
  dismissToast: (id: string) => void;
  /** Quem parou no aviso para ler volta a ter o prazo inteiro. */
  adiarToast: (id: string) => void;
}

/** Põe o novo na pilha; acima de `MAX_VISIBLE`, sai o mais antigo que não é erro. */
export function empilhar(pilha: readonly Toast[], novo: Toast): Toast[] {
  const anteriores = [...pilha];
  while (anteriores.length >= MAX_VISIBLE) {
    const i = anteriores.findIndex((t) => t.variant !== "error");
    // Só erros na pilha: aí sim sai o mais antigo deles, para o novo aparecer.
    anteriores.splice(i === -1 ? 0 : i, 1);
  }
  return [...anteriores, novo];
}

export const useToastStore = create<ToastState>()((set) => ({
  toasts: [],

  showToast: (message, variant) => {
    const id = crypto.randomUUID();
    set((state) => ({ toasts: empilhar(state.toasts, { id, message, variant, venceEm: Date.now() + TOAST_DURATION_MS }) }));
    return id;
  },

  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

  adiarToast: (id) =>
    set((state) => ({
      toasts: state.toasts.map((t) => (t.id === id ? { ...t, venceEm: Date.now() + TOAST_DURATION_MS } : t)),
    })),
}));
