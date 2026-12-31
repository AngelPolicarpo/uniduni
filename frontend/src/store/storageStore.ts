import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Attachment } from "../domain/types";
import type { Copia } from "./arquivoLocal";
import { armazenamentoPorConta } from "./persistenciaPorConta";

export const TIPOS = { image: "Imagens", video: "Vídeos", file: "Outros arquivos", avatar: "Avatares e ícones", history: "Histórico de mensagens" };
export type Tipo = keyof typeof TIPOS;
export type Midia = "image" | "video";
export const MB = 1024 * 1024;
export const MAX_PREVIA_MB = 128;
export const useCopias = create<{ itens: Map<string, Copia> | null }>(() => ({ itens: null }));
type Regra = { automatico: boolean; limite: number };
type Opcoes = Record<string, boolean>;
type Preferencias = {
  midia: Record<Midia, Regra>;
  exibir: Opcoes;
  preservar: Opcoes;
  ocultoAte: Record<string, number>;
};

type Estado = Preferencias & {
  configurar: (tipo: Midia, ajuste: Partial<Regra>) => void;
  definir: (campo: "exibir" | "preservar", id: string, valor: boolean | null) => void;
};

export const useStorageStore = create<Estado>()(persist((set) => ({
  midia: { image: { automatico: false, limite: 10 }, video: { automatico: false, limite: 50 } },
  exibir: {}, preservar: {}, ocultoAte: {},
  configurar(tipo, ajuste) {
    set((s) => {
      const regra = { ...s.midia[tipo], ...ajuste };
      if (!Number.isInteger(regra.limite) || regra.limite < 1 || regra.limite > 10240) return s;
      return { midia: { ...s.midia, [tipo]: regra } };
    });
  },
  definir(campo, id, valor) {
    set((s) => {
      const regras = { ...s[campo] };
      if (valor === null) delete regras[id]; else regras[id] = valor;
      if (campo === "exibir" && (id === "history" || id.startsWith("chat."))) {
        const datas = { ...s.ocultoAte };
        if (valor === false) datas[id] = Date.now(); else delete datas[id];
        return { exibir: regras, ocultoAte: datas };
      }
      return { [campo]: regras };
    });
  },
}), {
  name: "comunidade-p2p:recursos",
  storage: armazenamentoPorConta<Preferencias>({ globais: [] }),
  partialize: ({ midia, exibir, preservar, ocultoAte }) => ({ midia, exibir, preservar, ocultoAte }),
}));

export function opcao(regras: Opcoes, tipo: Tipo, id: string, padrao: boolean, conversa?: string) {
  return regras[id] ?? (conversa ? regras[conversa] : undefined) ?? regras[tipo] ?? padrao;
}
export function chaveAnexo(a: Attachment) { return (a.origem?.blobsCoreKey ?? "") + "." + a.id; }
export function tipoAnexo(a: Attachment) {
  return a.kind === "image" || a.kind === "video" ? a.kind : "file";
}
export const chaveConversa = (id: string) => "chat." + id;
export const chaveMensagem = (conversa: string, id: string) => "msg." + conversa + "." + id;

export function mostrarMensagem(s: Pick<Estado, "exibir" | "ocultoAte">, conversa: string, id: string, data: number) {
  return exibirRegistro(s, chaveConversa(conversa), chaveMensagem(conversa, id), data);
}

export function exibirRegistro(s: Pick<Estado, "exibir" | "ocultoAte">, chat: string, id: string, data: number) {
  const porItem = s.exibir[id];
  if (porItem !== undefined) return porItem;
  const regra = s.exibir[chat] !== undefined ? chat : "history";
  return s.exibir[regra] !== false || data > (s.ocultoAte[regra] ?? Infinity);
}
