import { create } from "zustand";

import type { DmConversationDetail, DmConversationItem, DmMessageDto, SharedCommunity } from "../ipc/dto";

/**
 * O espelho local da conversa direta (§31.16) — U-33.
 *
 * Ele guarda o que as 5 queries devolvem e **nada derivado**: contagem de não lidas,
 * entrega e `sync` vêm do núcleo, que é quem tem a projeção. Recalcular qualquer um deles
 * aqui produziria um segundo número, e o de §31.11 é o único com fonte.
 *
 * Não há fila de envio. `dm.send` é síncrono com o registro já no log (§31.10), então não
 * existe `pending`/`sending`/`failed` neste store — os cinco estados de outbox não são
 * declarados em §31.11 porque não podem ocorrer, e uma store que os tivesse convidaria a
 * tela a inventá-los.
 */

/** O trecho de uma conversa que a tela tem: sempre seguido, e até o fim dela. */
export interface ConversaCarregada {
  readonly mensagens: readonly DmMessageDto[];
  /** Por onde a conversa continua para trás. Opaco (§31.16.3). */
  readonly cursorAnterior?: string | undefined;
  readonly temMais: boolean;
}

interface DmState {
  filtro: "todas" | "favoritas" | "bloqueadas";
  /** `query.dmConversations`. A ordem de exibição é de `selecionarConversas`. */
  conversas: DmConversationItem[];
  /**
   * A lista já respondeu alguma vez? Sem isto, "ainda carregando" e "a consulta falhou" eram os
   * dois `[]`, e a tela dizia "Nenhuma conversa ainda" para quem tem dez.
   */
  lista: "carregando" | "pronta" | "falhou";
  /** `query.dmConversation` da conversa aberta — `lag`, `deliveredUpTo`, invalidez. */
  detalhe: DmConversationDetail | null;
  /** A conversa aberta. `null` = a lista, sem conversa nenhuma. */
  ativa: string | null;
  notasAbertas: boolean;
  /**
   * A última que esteve aberta: voltar às conversas volta a ela. É outro campo, e não `ativa`
   * mantida, porque `ativa` quer dizer "na tela", e é ela que marca mensagem como lida.
   */
  ultima: string | null;
  porConversa: Record<string, ConversaCarregada>;
  /** A primeira página não veio. Sem isto a conversa ficava em branco, igual a uma vazia. */
  falhouAoCarregar: Record<string, boolean>;
  /** §31.9 regra 5 — preferência local, com o custo declarado na tela. */
  contactPolicy: "anyone" | "shared-community";
  /**
   * §31.16.3 `query.sharedCommunities` (emenda de 2026-12-10) — as comunidades em comum com
   * cada par, por chave de identidade. Ausente = ainda não perguntado; `[]` = nenhuma.
   */
  emComum: Record<string, SharedCommunity[]>;
  /** §31.16.1 `dm.typing`, TTL de 5 s — por conversa. */
  digitando: Record<string, boolean>;
  /** Até que mensagem da outra pessoa já se leu, como `authorSeq`. Ausente = conversa ainda não lida do núcleo. */
  leuAte: Record<string, number>;
  /** §31.11 — das minhas, até esta (`authorSeq`) chegaram à outra pessoa. */
  entregueAte: Record<string, number>;
  /** As que entraram antes de outras já na tela, por conversa. A tela avisa até a pessoa as ver. */
  atrasadas: Record<string, readonly string[]>;

  setConversas: (conversas: DmConversationItem[]) => void;
  /** A consulta falhou. Lista que já respondeu continua na tela como estava. */
  listaFalhou: () => void;
  setDetalhe: (detalhe: DmConversationDetail | null) => void;
  setAtiva: (conversationId: string | null) => void;
  setContactPolicy: (policy: "anyone" | "shared-community") => void;
  setEmComum: (emComum: Record<string, SharedCommunity[]>) => void;
  setDigitando: (conversationId: string, on: boolean) => void;
  setFalhouAoCarregar: (conversationId: string, falhou: boolean) => void;
  /** O trecho que a tela passa a ter. */
  setCarregada: (conversationId: string, carregada: ConversaCarregada) => void;
  /** Troca o que já está carregado. O que não está fica de fora: entraria com um buraco em volta. */
  aplicarMensagem: (conversationId: string, mensagem: DmMessageDto) => void;
  /** Os dois só avançam: a página pedida antes de um deles mudar chega dizendo onde se estava. */
  avancarLeitura: (conversationId: string, ate: number) => void;
  avancarEntrega: (conversationId: string, ate: number) => void;
  avisarAtrasadas: (conversationId: string, messageIds: readonly string[]) => void;
  tirarAtrasadas: (conversationId: string, messageIds: readonly string[]) => void;
  /** Leu-se tudo o que está na tela. A contagem do núcleo vem depois e confirma. */
  marcarLida: (conversationId: string) => void;
  limpar: (conversationId: string) => void;
}

function sem<T>(mapa: Readonly<Record<string, T>>, chave: string): Record<string, T> {
  const { [chave]: _, ...resto } = mapa;
  return resto;
}

const avanca = (mapa: Readonly<Record<string, number>>, chave: string, ate: number): Record<string, number> =>
  ate > (mapa[chave] ?? -1) ? { ...mapa, [chave]: ate } : mapa;

export const useDmStore = create<DmState>()((set) => ({
  filtro: "todas",
  conversas: [],
  lista: "carregando",
  detalhe: null,
  ativa: null,
  notasAbertas: false,
  ultima: null,
  porConversa: {},
  falhouAoCarregar: {},
  contactPolicy: "anyone",
  emComum: {},
  digitando: {},
  leuAte: {},
  entregueAte: {},
  atrasadas: {},

  setConversas: (conversas) => set({ conversas, lista: "pronta" }),
  listaFalhou: () => set((s) => (s.lista === "pronta" ? s : { lista: "falhou" })),
  setDetalhe: (detalhe) => set({ detalhe }),

  setAtiva: (conversationId) =>
    set((s) => {
      // Trocar de conversa larga o detalhe da anterior: ele é de UMA conversa, e mantê-lo
      // faria a faixa de sincronização da antiga aparecer sobre a nova por um quadro.
      if (s.ativa === conversationId) return s;
      return { ativa: conversationId, ultima: conversationId ?? s.ativa, detalhe: null, notasAbertas: false };
    }),

  setContactPolicy: (contactPolicy) => set({ contactPolicy }),
  setEmComum: (emComum) => set({ emComum }),

  setDigitando: (conversationId, on) =>
    set((s) => ({ digitando: { ...s.digitando, [conversationId]: on } })),

  setFalhouAoCarregar: (conversationId, falhou) =>
    set((s) => ({ falhouAoCarregar: { ...s.falhouAoCarregar, [conversationId]: falhou } })),

  setCarregada: (conversationId, carregada) =>
    set((s) => ({
      porConversa: { ...s.porConversa, [conversationId]: carregada },
      falhouAoCarregar: sem(s.falhouAoCarregar, conversationId),
    })),
  aplicarMensagem: (conversationId, mensagem) =>
    set((s) => {
      const atual = s.porConversa[conversationId];
      if (atual?.mensagens.some((m) => m.id === mensagem.id) !== true) return s;
      const mensagens = atual.mensagens.map((m) => (m.id === mensagem.id ? mensagem : m));
      return { porConversa: { ...s.porConversa, [conversationId]: { ...atual, mensagens } } };
    }),
  avancarLeitura: (conversationId, ate) => set((s) => ({ leuAte: avanca(s.leuAte, conversationId, ate) })),
  avancarEntrega: (conversationId, ate) => set((s) => ({ entregueAte: avanca(s.entregueAte, conversationId, ate) })),

  avisarAtrasadas: (conversationId, messageIds) =>
    set((s) => ({
      atrasadas: { ...s.atrasadas, [conversationId]: [...new Set([...(s.atrasadas[conversationId] ?? []), ...messageIds])] },
    })),
  tirarAtrasadas: (conversationId, messageIds) =>
    set((s) => {
      const antes = s.atrasadas[conversationId] ?? [];
      const restam = antes.filter((id) => !messageIds.includes(id));
      if (restam.length === antes.length) return s;
      return { atrasadas: restam.length === 0 ? sem(s.atrasadas, conversationId) : { ...s.atrasadas, [conversationId]: restam } };
    }),

  marcarLida: (conversationId) =>
    set((s) => {
      const par = s.conversas.find((c) => c.conversationId === conversationId)?.peer.key;
      const ultima = s.porConversa[conversationId]?.mensagens.findLast((m) => m.author.key === par);
      return {
        conversas: s.conversas.map((c) =>
          c.conversationId === conversationId && c.unread.count > 0 ? { ...c, unread: { count: 0 } } : c,
        ),
        ...(ultima === undefined ? {} : { leuAte: avanca(s.leuAte, conversationId, ultima.authorSeq) }),
      };
    }),

  limpar: (conversationId) =>
    set((s) => ({
      porConversa: sem(s.porConversa, conversationId),
      leuAte: sem(s.leuAte, conversationId),
      entregueAte: sem(s.entregueAte, conversationId),
      atrasadas: sem(s.atrasadas, conversationId),
      digitando: sem(s.digitando, conversationId),
      falhouAoCarregar: sem(s.falhouAoCarregar, conversationId),
      ativa: s.ativa === conversationId ? null : s.ativa,
      ultima: s.ultima === conversationId ? null : s.ultima,
      detalhe: s.ativa === conversationId ? null : s.detalhe,
    })),
}));

const NENHUMA_ATRASADA: readonly string[] = [];
export const useAtrasadasDaConversa = (conversationId: string): readonly string[] =>
  useDmStore((s) => s.atrasadas[conversationId] ?? NENHUMA_ATRASADA);

/**
 * §31.16.3 promete "mais recente primeiro", e o núcleo ordena por `ordSum` — que é posição
 * DENTRO de uma conversa e não se compara entre duas: uma conversa longa parada há meses
 * ficava acima de uma curta que acabou de receber mensagem. O que se compara entre conversas é
 * o `ts`, o mesmo que a linha mostra. Conversa sem mensagem nenhuma vai para o fim.
 */
function maisRecentePrimeiro(a: DmConversationItem, b: DmConversationItem): number {
  return (b.activity ?? b.lastMessage?.ts ?? 0) - (a.activity ?? a.lastMessage?.ts ?? 0);
}

/** A seção de pedidos do topo da lista (§31.9): `pending-in` **não** é conversa ainda. */
export function selecionarPedidos(conversas: readonly DmConversationItem[]): DmConversationItem[] {
  return conversas.filter((c) => c.state === "pending-in").sort(maisRecentePrimeiro);
}

/** O resto da lista. `left` não aparece: esquecer tira a conversa de vista (§31.19). */
export function selecionarConversas(
  conversas: readonly DmConversationItem[],
): DmConversationItem[] {
  return conversas
    .filter((c) => c.state !== "pending-in" && c.state !== "left")
    .sort(maisRecentePrimeiro);
}
