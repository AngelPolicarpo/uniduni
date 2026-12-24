import { createContext, useContext, useState, type SetStateAction } from "react";
import { createStore, useStore } from "zustand";
import type { AnexoDoRascunho } from "../features/channel/composerAttachment";
import type { Channel, Message } from "../domain/types";

interface Campos {
  texto: string;
  resposta: Pick<Message, "id" | "authorId" | "autor"> | null;
  respostaDm: string | null;
  mencoes: Array<{ token: string; id: string }>;
  anexo: AnexoDoRascunho | null;
  enviando: boolean;
}

const vazio: Campos = {
  texto: "", resposta: null, respostaDm: null, mencoes: [], anexo: null, enviando: false,
};

export function destinoCanal(canal: Pick<Channel, "communityId" | "id">, threadId?: string) {
  return JSON.stringify(["canal", canal.communityId, canal.id, threadId]);
}

export function destinoDm(id: string) {
  return JSON.stringify(["dm", id]);
}

// A sessão possui os rascunhos. Nenhum texto, ticket ou destinatário vai para o disco.
// Uma resposta assíncrona da conta anterior só alcança o mapa daquela sessão.
export function criarRascunhos() {
  return createStore<Record<string, Campos>>(() => ({}));
}

export const ContextoRascunhos = createContext<ReturnType<typeof criarRascunhos> | null>(null);

function useRascunhos() {
  const conta = useContext(ContextoRascunhos);
  // Um compositor montado isoladamente mantém o mesmo contrato de estado local.
  const [store] = useState(() => conta ?? criarRascunhos());
  return store;
}

export function useTemRascunho(destino: string) {
  return useStore(useRascunhos(), (mapa) => {
    const r = mapa[destino];
    return Boolean(r && (r.texto.trim() || r.anexo));
  });
}

/** O destino deixou de existir (a conversa esquecida, L-25): texto, resposta e anexo vão junto. */
export function useApagarRascunho() {
  const store = useRascunhos();
  return (destino: string) => {
    const { [destino]: _apagado, ...restantes } = store.getState();
    store.setState(restantes, true);
  };
}

export function useCampoRascunho<K extends keyof Campos>(destino: string, campo: K) {
  const store = useRascunhos();
  const valor = useStore(store, (mapa) => (mapa[destino] ?? vazio)[campo]);

  function alterar(acao: SetStateAction<Campos[K]>) {
    const mapa = store.getState();
    const antes = mapa[destino] ?? vazio;
    const proximo = typeof acao === "function" ? acao(antes[campo]) : acao;
    if (antes[campo] === proximo) return;
    const rascunho = { ...antes, [campo]: proximo };
    if (campo === "texto" && !rascunho.texto) rascunho.mencoes = [];
    if (
      rascunho.texto || rascunho.mencoes.length || rascunho.resposta || rascunho.respostaDm ||
      rascunho.anexo || rascunho.enviando
    ) {
      store.setState({ [destino]: rascunho });
    } else {
      const restantes = { ...mapa };
      delete restantes[destino];
      store.setState(restantes, true);
    }
  }

  return [valor, alterar] as const;
}
