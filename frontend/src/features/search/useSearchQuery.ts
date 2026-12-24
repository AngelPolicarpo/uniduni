import { useEffect, useMemo, useState } from "react";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { resultadoDeBusca } from "../../live/adaptadores";
import { useFindMembers } from "../../store/communityStore";
import { useMessageStore } from "../../store/messageStore";
import {
  RESULTS_MAX_PER_GROUP,
  RESULTS_PER_GROUP,
  hasFilters,
  palavrasDaBusca,
  pessoasDaBusca,
} from "./searchIndex";
import type { PessoaAchada, SearchFilters } from "./searchIndex";
import type { BuscaResults, Channel, SearchPartialReason } from "../../domain/types";

/** §8, 1.2 — debounce da digitação. */
const DEBOUNCE_MS = 250;

/** As três listas da tela, já cortadas, e em quais delas existe mais do que se mostra. */
export type Resultados = Pick<BuscaResults, "messages" | "channels"> & {
  pessoas: PessoaAchada[];
  mais: { messages: boolean; channels: boolean; pessoas: boolean };
};

const NADA: Resultados = {
  messages: [],
  channels: [],
  pessoas: [],
  mais: { messages: false, channels: false, pessoas: false },
};

export interface SearchQueryParams {
  communityId: string;
  query: string;
  filters: SearchFilters;
  scope: "channel" | "community" | null;
  activeChannel: Channel | undefined;
}

/**
 * A consulta em si (§23.1): debounce, ida ao núcleo e o corte de cada lista. Quem busca é o
 * núcleo (FTS sobre view.db) — a tela só pergunta, e completa as pessoas com o roster.
 *
 * Resposta, falha e expansão guardam **para qual consulta** valem. O que está na tela sai da
 * comparação com a consulta de agora, no mesmo desenho: não há quadro em que a resposta velha
 * apareça sob o termo novo, nem efeito que pergunte duas vezes a mesma coisa.
 */
export function useSearchQuery({ communityId, query, filters, scope, activeChannel }: SearchQueryParams) {
  const [debounced, setDebounced] = useState("");
  const [tentativa, setTentativa] = useState(0);
  const [resposta, setResposta] = useState<{ chave: string; expandida: boolean; dados: BuscaResults } | null>(null);
  const [falha, setFalha] = useState<{ chave: string; codigo: string } | null>(null);
  const [expandidoPara, setExpandidoPara] = useState<string | null>(null);
  // O que esta sessão apagou/editou e o índice do núcleo ainda não sabe: a op pode
  // estar na fila (§11.3) e o FTS só deixa de responder a mensagem quando o
  // tombstone é projetado. Até lá o resultado mostraria o texto antigo — e uma
  // mensagem que a pessoa acabou de mandar apagar.
  const deletedIds = useMessageStore((state) => state.deletedIds);
  const overrides = useMessageStore((state) => state.overrides);
  const membros = useFindMembers()(communityId);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  const termo = debounced.trim();
  const pedido =
    palavrasDaBusca(termo).length === 0 && !hasFilters(filters)
      ? null
      : {
          communityId,
          query: termo,
          filters: {
            ...(filters.authorId ? { authorKey: filters.authorId } : {}),
            ...(filters.channelId ? { channelId: filters.channelId } : {}),
            ...(filters.date ? { date: filters.date } : {}),
            ...(filters.kind ? { kind: filters.kind } : {}),
          },
          // O canal escolhido nos filtros tem precedência sobre o canal ativo.
          ...(scope === "channel" && activeChannel && !filters.channelId ? { scopeChannelId: activeChannel.id } : {}),
        };
  const chave = JSON.stringify([pedido, tentativa]);
  const expandida = expandidoPara === chave;

  useEffect(() => {
    if (pedido === null) return;
    // O token `vivo` descarta a resposta de uma consulta velha que voltou depois da nova.
    let vivo = true;
    api
      // B12 — 21 fechado: a que sobra diz que há mais. Expandido, o teto de §23.1.
      .search({ ...pedido, limitPerGroup: expandida ? RESULTS_MAX_PER_GROUP : RESULTS_PER_GROUP + 1 })
      .then((r) => {
        if (vivo) setResposta({ chave, expandida, dados: resultadoDeBusca(r) });
      })
      .catch((e: unknown) => {
        if (vivo) setFalha({ chave, codigo: codigoDoErro(e) });
      });
    return () => {
      vivo = false;
    };
    // `chave` é o conteúdo de `pedido`, que muda de identidade sem mudar de pergunta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave, expandida]);

  const atual = resposta?.chave === chave ? resposta : null;
  const erro = falha?.chave === chave ? falha.codigo : null;

  const resultados = useMemo<Resultados>(() => {
    if (atual === null) return NADA;
    const { messages, channels, members } = atual.dados;
    const corte = atual.expandida ? RESULTS_MAX_PER_GROUP : RESULTS_PER_GROUP;
    const apagadas = new Set(deletedIds);
    // O roster está aqui inteiro: a lista de pessoas não depende da expansão.
    const pessoas = pessoasDaBusca(members, membros, termo);
    return {
      // A janela local por cima do índice: o que foi apagado sai, o que foi editado aparece
      // com o texto novo. Sem isso a busca contradizia a conversa.
      messages: messages
        .slice(0, corte)
        .filter((m) => !apagadas.has(m.id))
        .map((m) => ({ ...m, content: overrides[m.id]?.content ?? m.content })),
      channels: channels.slice(0, corte),
      pessoas: pessoas.slice(0, RESULTS_MAX_PER_GROUP),
      mais: {
        // Expandida, a lista cheia parou no teto do núcleo, que não diz quantas ficaram.
        messages: messages.length > corte || messages.length === RESULTS_MAX_PER_GROUP,
        channels: channels.length > corte,
        pessoas: pessoas.length > RESULTS_MAX_PER_GROUP,
      },
    };
  }, [atual, deletedIds, membros, overrides, termo]);

  return {
    debounced,
    resultados,
    motivoParcial: atual?.dados.partial ? (atual.dados.partialReason ?? "stalled") : (null as SearchPartialReason | null),
    erro,
    /** Sem resposta para o que está digitado agora: a lista anterior não vale mais. */
    carregando: query !== debounced || (pedido !== null && atual === null && erro === null),
    expandida: atual?.expandida === true,
    /** "Ver todos" foi pedido e o resto ainda não chegou: os primeiros continuam na tela. */
    ampliando: expandida && atual?.expandida === false && erro === null,
    expandir: () => setExpandidoPara(chave),
    tentarDeNovo: () => setTentativa((n) => n + 1),
  };
}
