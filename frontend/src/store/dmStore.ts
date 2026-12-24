import { create } from "zustand";

import {
  descartarFaixaReordenada,
  mesclarMensagens,
} from "../features/dm/dmRegras";
import { paginaEncosta } from "./paginaEncosta";
import type {
  DmConversationDetail,
  DmConversationItem,
  DmMessageDto,
  DmMessageFull,
  SharedCommunity,
} from "../ipc/dto";

/** §31.16.3 — o anexo completo, que só `query.dmMessage` devolve. */
export type DmAnexo = NonNullable<DmMessageFull["attachment"]>;

/** §31.16.3 — as reações e a citação, que também só `query.dmMessage` devolve. */
export type DmComplemento = Pick<DmMessageFull, "reactions" | "replyTo">;

/**
 * §31.16.3 — o corte do divisor de "Novas mensagens" (**U-33**), **congelado na abertura**.
 *
 * Ele é o `ordKey` de §31.6 do watermark de `dm_local_read_state`, e os dois eixos importam:
 * `ordSum` empata, e `naoLidas` desempata pela chave do autor. Um corte que usasse só o
 * primeiro discordaria do selo em exatamente o caso do empate — "1 não lida" com divisor
 * nenhum na tela.
 *
 * **Congelado** porque abrir a conversa marca como lida logo em seguida (§31.16.1): um corte
 * que acompanhasse o watermark sumiria no mesmo quadro em que apareceu.
 */
export interface CorteDeNaoLidas {
  readonly ordSum: number;
  /** Hex; `''` quando a conversa nunca foi marcada — aí tudo acima de `ordSum` é novo. */
  readonly authorKey: string;
}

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

/** §31.16.3 — a página de mensagens de uma conversa, com o cursor opaco. */
export interface ConversaCarregada {
  readonly mensagens: DmMessageDto[];
  /** `base64url({ordSum, authorKey, id})` — para trás, rumo ao começo da conversa. */
  readonly cursorAnterior?: string;
  readonly temMais: boolean;
  /**
   * §31.13 — a faixa foi descartada por `dm.reordered` e ainda não voltou. A tela mostra
   * o carregando naquela faixa em vez de uma história que não é mais a corrente.
   */
  readonly recarregando: boolean;
}

interface DmState {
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
  /**
   * §31.14 — o anexo de cada mensagem que tem um, por `messageId`.
   *
   * Separado das mensagens de propósito: a lista de §31.16.3 traz só `hasAttachment`, e o
   * anexo inteiro vem de `query.dmMessage`, uma mensagem por vez. Guardá-lo dentro da
   * mensagem faria cada recarga da página apagar o que já se sabia.
   */
  anexos: Record<string, DmAnexo | null>;
  /** As reações e a citação de cada mensagem, por `messageId`, pela mesma razão de `anexos`. */
  complementos: Record<string, DmComplemento>;
  /** §31.16.3 — o corte do divisor, por conversa. Ausente = conversa nunca aberta aqui. */
  cortes: Record<string, CorteDeNaoLidas>;

  setConversas: (conversas: DmConversationItem[]) => void;
  /** A consulta falhou. Lista que já respondeu continua na tela como estava. */
  listaFalhou: () => void;
  setDetalhe: (detalhe: DmConversationDetail | null) => void;
  setAtiva: (conversationId: string | null) => void;
  setContactPolicy: (policy: "anyone" | "shared-community") => void;
  setEmComum: (emComum: Record<string, SharedCommunity[]>) => void;
  setDigitando: (conversationId: string, on: boolean) => void;
  /** `null` = a consulta não devolveu anexo; o cartão para de pulsar e oferece tentar de novo. */
  setAnexo: (messageId: string, anexo: DmAnexo | null) => void;
  setComplemento: (messageId: string, complemento: DmComplemento) => void;
  aplicarPagina: (
    conversationId: string,
    mensagens: DmMessageDto[],
    pagina: {
      /** O cursor que esta página respondeu. Sem ele, é a página mais nova. */
      cursor?: string;
      cursorAnterior?: string;
      temMais: boolean;
      corte?: CorteDeNaoLidas;
    },
  ) => void;
  setFalhouAoCarregar: (conversationId: string, falhou: boolean) => void;
  /** Troca o que já está carregado. O que não está fica de fora: entraria com um buraco em volta. */
  aplicarMensagens: (conversationId: string, mensagens: readonly DmMessageDto[]) => void;
  reordenar: (conversationId: string, fromOrdSum: number) => void;
  limpar: (conversationId: string) => void;
}

const VAZIA: ConversaCarregada = { mensagens: [], temMais: false, recarregando: false };

/**
 * A página mais nova é relida a cada mensagem e a cada entrega. O que a pessoa carregou
 * rolando para cima fica, e o cursor é o DESSE trecho: com o da página nova, "Carregar
 * mensagens anteriores" voltava para quem já tinha tudo, e cada clique relia o que está na tela.
 *
 * A página nova pode não encostar no que havia: chegaram mais de 50 de uma vez, ou a ordem
 * mudou lá atrás (§31.13). Guardar o trecho antigo esconderia um buraco no meio da conversa;
 * então fica só a página nova, e o resto volta pelo botão.
 */
function juntarPagina(
  atual: ConversaCarregada,
  mensagens: readonly DmMessageDto[],
  pagina: { cursor?: string; cursorAnterior?: string; temMais: boolean },
): Omit<ConversaCarregada, "recarregando"> {
  const daPagina = {
    ...(pagina.cursorAnterior !== undefined ? { cursorAnterior: pagina.cursorAnterior } : {}),
    temMais: pagina.temMais,
  };
  const juntas = mesclarMensagens(atual.mensagens, mensagens);
  const primeira = mensagens[0];
  if (pagina.cursor !== undefined || primeira === undefined) return { mensagens: juntas, ...daPagina };

  if (!paginaEncosta(atual.mensagens, mensagens, pagina.temMais))
    return { mensagens: [...mensagens], ...daPagina };

  if (juntas[0]?.id === primeira.id) return { mensagens: juntas, ...daPagina };
  return {
    mensagens: juntas,
    ...(atual.cursorAnterior !== undefined ? { cursorAnterior: atual.cursorAnterior } : {}),
    temMais: atual.temMais,
  };
}

export const useDmStore = create<DmState>()((set) => ({
  conversas: [],
  lista: "carregando",
  detalhe: null,
  ativa: null,
  ultima: null,
  porConversa: {},
  falhouAoCarregar: {},
  contactPolicy: "anyone",
  emComum: {},
  digitando: {},
  anexos: {},
  complementos: {},
  cortes: {},

  setConversas: (conversas) => set({ conversas, lista: "pronta" }),
  listaFalhou: () => set((s) => (s.lista === "pronta" ? s : { lista: "falhou" })),
  setDetalhe: (detalhe) => set({ detalhe }),

  setAtiva: (conversationId) =>
    set((s) => {
      // Trocar de conversa larga o detalhe da anterior: ele é de UMA conversa, e mantê-lo
      // faria a faixa de sincronização da antiga aparecer sobre a nova por um quadro.
      if (s.ativa === conversationId) return s;
      // O corte da que se fecha vai junto. Ele é congelado enquanto a conversa está aberta
      // (senão sumiria ao marcar como lida) e precisa ser recalculado na próxima abertura,
      // do watermark de então — senão o divisor voltaria no lugar da visita anterior.
      const cortes = { ...s.cortes };
      if (s.ativa !== null) delete cortes[s.ativa];
      return { ativa: conversationId, ultima: conversationId ?? s.ativa, detalhe: null, cortes };
    }),

  setContactPolicy: (contactPolicy) => set({ contactPolicy }),
  setEmComum: (emComum) => set({ emComum }),

  setDigitando: (conversationId, on) =>
    set((s) => ({ digitando: { ...s.digitando, [conversationId]: on } })),

  setAnexo: (messageId, anexo) =>
    set((s) => ({ anexos: { ...s.anexos, [messageId]: anexo } })),

  setFalhouAoCarregar: (conversationId, falhou) =>
    set((s) => ({ falhouAoCarregar: { ...s.falhouAoCarregar, [conversationId]: falhou } })),

  setComplemento: (messageId, complemento) =>
    set((s) => ({ complementos: { ...s.complementos, [messageId]: complemento } })),

  aplicarPagina: (conversationId, mensagens, pagina) =>
    set((s) => {
      const atual = s.porConversa[conversationId] ?? VAZIA;
      // A lista andou enquanto esta página vinha: ela já não continua de onde a tela está.
      if (pagina.cursor !== undefined && pagina.cursor !== atual.cursorAnterior) return s;
      // Primeira página desta abertura fixa o corte; as seguintes (`dm.appended`, "carregar
      // anteriores") não o movem.
      const cortes =
        pagina.corte === undefined || s.cortes[conversationId] !== undefined
          ? s.cortes
          : { ...s.cortes, [conversationId]: pagina.corte };
      return {
        cortes,
        falhouAoCarregar: { ...s.falhouAoCarregar, [conversationId]: false },
        porConversa: {
          ...s.porConversa,
          [conversationId]: { ...juntarPagina(atual, mensagens, pagina), recarregando: false },
        },
      };
    }),

  aplicarMensagens: (conversationId, mensagens) =>
    set((s) => {
      const atual = s.porConversa[conversationId];
      const novas = new Map(mensagens.map((m) => [m.id, m]));
      if (atual === undefined || !atual.mensagens.some((m) => novas.has(m.id))) return s;
      return {
        porConversa: {
          ...s.porConversa,
          [conversationId]: { ...atual, mensagens: atual.mensagens.map((m) => novas.get(m.id) ?? m) },
        },
      };
    }),

  /**
   * §31.13 — a faixa a partir de `fromOrdSum` deixou de ser a corrente. Descartar é
   * obrigatório, e `recarregando` é o que impede a tela de mostrar o buraco como se a
   * conversa tivesse encolhido.
   */
  reordenar: (conversationId, fromOrdSum) =>
    set((s) => {
      const atual = s.porConversa[conversationId];
      if (atual === undefined) return s;
      return {
        porConversa: {
          ...s.porConversa,
          [conversationId]: {
            ...atual,
            mensagens: descartarFaixaReordenada(atual.mensagens, fromOrdSum),
            recarregando: true,
          },
        },
      };
    }),

  limpar: (conversationId) =>
    set((s) => {
      const { [conversationId]: removida, ...porConversa } = s.porConversa;
      const { [conversationId]: _corte, ...cortes } = s.cortes;
      const { [conversationId]: _digitando, ...digitando } = s.digitando;
      const { [conversationId]: _falhou, ...falhouAoCarregar } = s.falhouAoCarregar;
      // Estes dois são por mensagem: o nome do arquivo e o trecho citado também são dela.
      const anexos = { ...s.anexos };
      const complementos = { ...s.complementos };
      for (const { id } of removida?.mensagens ?? []) {
        delete anexos[id];
        delete complementos[id];
      }
      return {
        porConversa,
        cortes,
        digitando,
        falhouAoCarregar,
        anexos,
        complementos,
        ativa: s.ativa === conversationId ? null : s.ativa,
        ultima: s.ultima === conversationId ? null : s.ultima,
        detalhe: s.ativa === conversationId ? null : s.detalhe,
      };
    }),
}));

/**
 * §31.16.3 promete "mais recente primeiro", e o núcleo ordena por `ordSum` — que é posição
 * DENTRO de uma conversa e não se compara entre duas: uma conversa longa parada há meses
 * ficava acima de uma curta que acabou de receber mensagem. O que se compara entre conversas é
 * o `ts`, o mesmo que a linha mostra. Conversa sem mensagem nenhuma vai para o fim.
 */
function maisRecentePrimeiro(a: DmConversationItem, b: DmConversationItem): number {
  return (b.lastMessage?.ts ?? 0) - (a.lastMessage?.ts ?? 0);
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
