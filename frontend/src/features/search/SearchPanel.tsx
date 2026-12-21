import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  Dispatch,
  KeyboardEvent as ReactKeyboardEvent,
  SetStateAction,
} from "react";
import { Search, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { useCommunityStore, useRecentChannels } from "../../store/communityStore";
import { useUiStore } from "../../store/uiStore";
import { LISTAS_IDS, hasFilters, opcaoId } from "./searchIndex";
import type { SearchFilters } from "./searchIndex";
import { SearchFilterBar } from "./SearchFilterBar";
import { SearchResults } from "./SearchResults";
import type { Selectable } from "./SearchResults";
import { useSearchQuery } from "./useSearchQuery";
import type { Channel, Community } from "../../domain/types";
import { useHostStatus } from "../../store/connectionStore";

/** Uma frase por causa de `partial` (§23.1/RT-11) — o fio nomeia, a tela explica. */
const MOTIVO_PARCIAL: Record<string, string> = {
  "host-offline": "Buscando só no histórico salvo neste dispositivo — o host está offline",
  "catching-up": "Resultado parcial — ainda sincronizando o histórico desta comunidade",
  "stalled": "Resultado parcial — esta réplica está sem avançar há um tempo",
  "partial-interpretation": "Resultado parcial — parte do log ainda não foi interpretada",
};

/**
 * §16.3 (emenda de 2026-12-02, B15) — o núcleo diz `host-offline` para todo host que não está
 * `online`, e com o host em outra versão ele está conectado: "o host está offline" seria falso.
 */
const MOTIVO_HOST_EM_OUTRA_VERSAO =
  "Buscando só no histórico salvo neste dispositivo — este aplicativo e o de quem hospeda usam versões diferentes";

/**
 * §18.9 (emenda de 2026-12-02, B70) — a réplica bifurcada parou de trocar o log, e o núcleo
 * responde `stalled`. "Sem avançar há um tempo" não diz por quê nem que espera uma escolha.
 */
const MOTIVO_COPIAS_DIVERGENTES =
  "Buscando só no que esta cópia já tinha — as cópias desta comunidade divergiram e esperam uma escolha";

export interface SearchPanelProps {
  community: Community;
  activeChannel: Channel | undefined;
}

/**
 * Painel de busca (§8, 1.2) — overlay centralizado no topo, não painel
 * lateral: §15 lista a busca junto dos painéis do slot direito, mas §8 e §6
 * a descrevem como command palette, e é a descrição da tela que vale.
 *
 * Um motor, dois pontos de entrada: a lupa do cabeçalho abre no canal atual,
 * `Cmd/Ctrl+K` abre na comunidade inteira, e o escopo troca sem fechar.
 *
 * Aqui ficam o campo, a navegação por teclado e o que cada resultado faz ao
 * ser ativado; a consulta é de `useSearchQuery`, os filtros de
 * `SearchFilterBar` e a lista de `SearchResults`.
 */
export function SearchPanel({ community, activeChannel }: SearchPanelProps) {
  const hostStatus = useHostStatus(community);
  const scope = useUiStore((state) => state.searchScope);
  const closeSearch = useUiStore((state) => state.closeSearch);
  const highlightMessage = useUiStore((state) => state.highlightMessage);
  const closeRightPanel = useUiStore((state) => state.closeRightPanel);
  const setMobilePane = useUiStore((state) => state.setMobilePane);
  const setActiveChannel = useCommunityStore((state) => state.setActiveChannel);

  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<SearchFilters>({});
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDialogElement>(null);

  const {
    debounced,
    results,
    carregando,
    erro,
    expandMessages,
    setExpandMessages,
    visibleMessages,
  } = useSearchQuery({
    communityId: community.id,
    query,
    filters,
    scope,
    activeChannel,
  });

  // `show()` e não `showModal()`: o fechamento por clique fora mora no scrim
  // que envolve este `<dialog>`, e o top layer do modal deixaria esse scrim
  // inert — o clique fora pararia de fechar a busca. O `<dialog>` dá a
  // semântica ao leitor de tela; `Esc` e o clique fora continuam nossos.
  useLayoutEffect(() => {
    const gatilho = document.activeElement;
    containerRef.current?.show();
    return () => {
      if (gatilho instanceof HTMLElement && gatilho.isConnected) gatilho.focus();
    };
  }, []);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // A seleção volta ao topo em quem a invalida — digitar e mexer em filtro —, e não num
  // efeito depois da pintura: ali o Enter apertado no mesmo quadro ainda abria o resultado
  // apontado pela lista anterior.
  function digitar(texto: string) {
    setQuery(texto);
    setSelected(0);
  }

  const aplicarFiltros: Dispatch<SetStateAction<SearchFilters>> = (acao) => {
    setFilters(acao);
    setSelected(0);
  };

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeSearch();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [closeSearch]);

  // Trocar o escopo é trocar a consulta: manter o índice apontaria para um
  // resultado da lista anterior.
  const escopoAnterior = useRef(scope);
  if (escopoAnterior.current !== scope) {
    escopoAnterior.current = scope;
    if (selected !== 0) setSelected(0);
  }

  const searching = carregando || query !== debounced;
  // Olha a digitação viva, não a debounced: senão o estado vazio ("canais
  // recentes") pisca por 250ms no lugar do skeleton a cada primeira busca.
  const asked = query.trim() !== "" || hasFilters(filters);

  const recentes = useRecentChannels(community.id);
  // A lista que recebe Enter deve ser exatamente a que está visível. Durante
  // o debounce, a consulta anterior ainda existe mas o painel mostra o esqueleto.
  const flat = useMemo<Selectable[]>(() => {
    if (!asked) return recentes.map((channel) => ({ type: "channel", channel }));
    if (searching) return [];
    return [
      ...visibleMessages.map((message) => ({ type: "message" as const, message })),
      ...results.channels.map((channel) => ({ type: "channel" as const, channel })),
      ...results.members.map((member) => ({ type: "member" as const, member })),
    ];
  }, [asked, searching, recentes, visibleMessages, results.channels, results.members]);

  const listas = [
    asked && visibleMessages.length && LISTAS_IDS[0],
    (asked ? results.channels.length : recentes.length) && LISTAS_IDS[1],
    asked && results.members.length && LISTAS_IDS[2],
  ].filter(Boolean).join(" ");

  useLayoutEffect(() => {
    if (selected < flat.length) {
      document.getElementById(opcaoId(selected))?.scrollIntoView?.({ block: "nearest" });
    }
  }, [selected, flat.length]);

  function openChannel(channelId: string) {
    setActiveChannel(community.id, channelId);
    useUiStore.getState().abrirParaEscrever(channelId);
  }

  function activate(item: Selectable) {
    if (item.type === "message") {
      closeRightPanel();
      setActiveChannel(community.id, item.message.channelId);
      setMobilePane("content");
      highlightMessage(item.message.id);
    } else if (item.type === "channel") {
      openChannel(item.channel.id);
    } else {
      // A escolha de uma pessoa deve funcionar mesmo se a lista já estiver aberta.
      const filtro = item.member.nickname ?? item.member.displayName;
      useUiStore.setState({ rightPanel: { kind: "members", filtro } });
    }
    closeSearch();
  }

  function handleKeyDown(event: ReactKeyboardEvent) {
    // `show()` não prende o foco como `showModal()`: o Tab saía do painel para o canal atrás
    // do scrim, onde nada se via. Ele dá a volta aqui dentro (emenda de 2026-12-11, §19.4).
    if (event.key === "Tab" && containerRef.current) {
      const focaveis = Array.from(
        containerRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.getClientRects().length > 0 || el === document.activeElement);
      const primeiro = focaveis[0];
      const ultimo = focaveis[focaveis.length - 1];
      if (primeiro && ultimo) {
        if (event.shiftKey && document.activeElement === primeiro) {
          event.preventDefault();
          ultimo.focus();
        } else if (!event.shiftKey && document.activeElement === ultimo) {
          event.preventDefault();
          primeiro.focus();
        }
      }
      return;
    }
    if (event.target !== inputRef.current || event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      // Lista vazia não tem "próximo": sem a guarda, o clamp devolvia -1.
      if (flat.length > 0) setSelected((index) => Math.min(index + 1, flat.length - 1));
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((index) => Math.max(index - 1, 0));
    }
    if (event.key === "Enter" && flat[selected]) {
      event.preventDefault();
      activate(flat[selected]);
    }
  }

  return (
    <div
      className="search-palette fixed inset-0 z-50 flex flex-col bg-surface-overlay-scrim backdrop-blur-[3px] tablet:items-center tablet:pt-[10vh]"
      onPointerDown={(event) => {
        if (!containerRef.current?.contains(event.target as Node)) closeSearch();
      }}
    >
      <dialog
        ref={containerRef}
        aria-label="Buscar"
        onKeyDown={handleKeyDown}
        className={cn(
          // `hidden open:flex` e não `flex`: um utilitário de `display` vence a
          // regra `dialog:not([open])` do agente de usuário, e o painel
          // apareceria antes do `show()`.
          "hidden h-full w-full min-h-0 flex-col overflow-hidden open:flex",
          "bg-surface-primary text-text-primary",
          // Zera o estilo de agente de usuário do `<dialog>` (posição
          // absoluta, margem automática, padding e limites de tamanho), como
          // em `Modal`: aqui quem posiciona é o flex do scrim.
          "static m-0 max-h-none max-w-none p-0",
          "tablet:h-auto tablet:max-h-[70vh] tablet:w-[600px]",
          "tablet:rounded-lg tablet:border tablet:border-border-default tablet:shadow-elevated",
          "animate-modal-in",
        )}
      >
        <div className="flex shrink-0 items-center gap-3 border-b border-border-default bg-surface-elevated px-4 py-4 focus-within:border-accent-readable">
          <Search
            size={20}
            strokeWidth={2}
            aria-hidden="true"
            className="shrink-0 text-accent-readable"
          />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => digitar(event.target.value)}
            // O foco fica no campo e as setas movem a seleção na lista: quem diz ao leitor
            // de tela QUAL resultado está apontado é o `aria-activedescendant`.
            role="combobox"
            aria-expanded={flat.length > 0}
            aria-controls={flat.length ? listas : undefined}
            aria-autocomplete="list"
            aria-activedescendant={
              flat[selected] === undefined ? undefined : opcaoId(selected)
            }
            placeholder={
              scope === "channel" && activeChannel
                ? `Buscar em #${activeChannel.name}`
                : `Buscar em ${community.name}`
            }
            aria-label="Buscar"
            className="min-w-0 flex-1 bg-transparent text-body text-text-primary outline-none placeholder:text-text-tertiary"
          />
          {query !== "" && (
            <button
              type="button"
              onClick={() => digitar("")}
              className="shrink-0 rounded-sm text-text-tertiary hover:text-text-primary"
            >
              <X size={16} strokeWidth={2} aria-hidden="true" />
              <span className="sr-only">Limpar busca</span>
            </button>
          )}
          <button
            type="button"
            onClick={closeSearch}
            aria-label="Fechar busca, Esc"
            aria-keyshortcuts="Escape"
            className="rounded-sm border border-border-default px-2 py-1 text-meta text-text-secondary hover:text-text-primary"
          >
            Esc
          </button>
        </div>

        <SearchFilterBar
          community={community}
          activeChannel={activeChannel}
          scope={scope}
          filters={filters}
          setFilters={aplicarFiltros}
        />

        {erro !== null && (
          <StatusBanner tone="offline">
            Não foi possível buscar agora ({erro})
          </StatusBanner>
        )}

        {erro === null && results.partial && results.partialReason !== undefined && (
          <StatusBanner tone={results.partialReason === "host-offline" ? "offline" : "reconnecting"}>
            {(hostStatus === "forked"
              ? MOTIVO_COPIAS_DIVERGENTES
              : results.partialReason === "host-offline" && hostStatus === "incompatible"
                ? MOTIVO_HOST_EM_OUTRA_VERSAO
                : MOTIVO_PARCIAL[results.partialReason]) ?? "Resultado parcial desta réplica"}
          </StatusBanner>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <SearchResults
            community={community}
            debounced={debounced}
            filters={filters}
            results={results}
            visibleMessages={visibleMessages}
            asked={asked}
            searching={searching}
            selected={selected}
            onHover={setSelected}
            onActivate={activate}
            expandMessages={expandMessages}
            onExpandMessages={() => setExpandMessages(true)}
            recentChannels={recentes}
          />
        </div>
        {flat.length > 0 && (
          <div
            aria-hidden="true"
            className="hidden shrink-0 items-center gap-5 border-t border-border-subtle bg-surface-sidebar/60 px-4 py-2.5 text-meta text-text-secondary tablet:flex [@media(max-height:500px)]:hidden"
          >
            <span className="flex items-center gap-1"><kbd>↑</kbd><kbd>↓</kbd> Navegar</span>
            <span className="flex items-center gap-1.5"><kbd>Enter</kbd> Abrir</span>
          </div>
        )}
      </dialog>
    </div>
  );
}
