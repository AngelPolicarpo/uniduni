import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, KeyboardEvent as ReactKeyboardEvent, SetStateAction } from "react";
import { Search, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { Tooltip } from "../../components/ui/Tooltip";
import { useRecentChannels } from "../../store/communityStore";
import { useUiStore } from "../../store/uiStore";
import { useIrAteMensagem } from "../../live/irAteMensagem";
import { LISTAS_IDS, avisoDaBusca, hasFilters, opcaoId, palavrasDaBusca } from "./searchIndex";
import type { SearchFilters } from "./searchIndex";
import { SearchFilterBar } from "./SearchFilterBar";
import { SearchResults } from "./SearchResults";
import type { Selectable } from "./SearchResults";
import { useSearchQuery } from "./useSearchQuery";
import type { Channel, Community } from "../../domain/types";
import { useHostStatus } from "../../store/connectionStore";

export interface SearchPanelProps {
  community: Community;
  activeChannel: Channel | undefined;
  /** Os mesmos caminhos da lista de canais: o de voz entra na chamada, o de texto abre. */
  onSelectChannel: (channelId: string) => void;
  onJoinVoice: (channelId: string) => void;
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
export function SearchPanel({ community, activeChannel, onSelectChannel, onJoinVoice }: SearchPanelProps) {
  const hostStatus = useHostStatus(community);
  const scope = useUiStore((state) => state.searchScope);
  const closeSearch = useUiStore((state) => state.closeSearch);

  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<SearchFilters>({});
  const [selected, setSelected] = useState(0);
  /** Digitar, escolher outra coisa ou fechar desiste da mensagem antiga que está vindo. */
  const { indoPara, ir, desistir } = useIrAteMensagem();
  const [reserva, setReserva] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDialogElement>(null);
  const corpoRef = useRef<HTMLDivElement>(null);

  const busca = useSearchQuery({ communityId: community.id, query, filters, scope, activeChannel });
  const { resultados, motivoParcial } = busca;

  // `show()` e não `showModal()`: o fechamento por clique fora mora no véu ao lado deste
  // `<dialog>`, e o top layer do modal deixaria o véu inert — o clique fora pararia de fechar
  // a busca. O `<dialog>` dá a semântica ao leitor de tela; `Esc` e o clique fora são nossos.
  useLayoutEffect(() => {
    const gatilho = document.activeElement;
    containerRef.current?.show();
    return () => {
      if (gatilho instanceof HTMLElement && gatilho.isConnected) gatilho.focus();
    };
  }, []);

  // O foco mora no campo: ao abrir, e de novo quando um filtro entra ou sai. O botão que o
  // mudou pode ter sumido, e sem o foco no campo as setas não moviam mais nada.
  useLayoutEffect(() => inputRef.current?.focus(), [filters, scope]);

  // A seleção volta ao topo em quem a invalida — digitar e mexer em filtro —, e não num
  // efeito depois da pintura: ali o Enter apertado no mesmo quadro ainda abria o resultado
  // apontado pela lista anterior.
  function recomecar() {
    desistir();
    setSelected(0);
    // O esqueleto ocupa o lugar da lista que saiu: a cada letra o painel encolhia e crescia.
    setReserva(corpoRef.current?.offsetHeight ?? 0);
  }

  function digitar(texto: string) {
    recomecar();
    setQuery(texto);
    inputRef.current?.focus();
  }

  const aplicarFiltros: Dispatch<SetStateAction<SearchFilters>> = (acao) => {
    recomecar();
    setFilters(acao);
  };

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      // Uma camada por `Esc`: a escolha de autor ou de canal, por cima, fecha antes.
      if (containerRef.current?.querySelector("dialog[open]")) return;
      closeSearch();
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

  const comFiltros = hasFilters(filters);
  // Olha a digitação viva, não a debounced: senão o estado vazio ("canais
  // recentes") pisca por 250ms no lugar do skeleton a cada primeira busca.
  const asked = query.trim() !== "" || comFiltros;
  // §23.1 — só palavras de uma letra: não há o que perguntar, e nem esperar.
  const curta = !comFiltros && palavrasDaBusca(query).length === 0;
  const searching = asked && !curta && busca.carregando;

  const recentes = useRecentChannels(community.id);
  // A lista que recebe Enter deve ser exatamente a que está visível. Durante
  // o debounce, a consulta anterior ainda existe mas o painel mostra o esqueleto.
  const flat = useMemo<Selectable[]>(() => {
    if (!asked) return recentes.map((channel) => ({ type: "channel", channel }));
    if (searching || curta) return [];
    return [
      ...resultados.messages.map((message) => ({ type: "message" as const, message })),
      ...resultados.channels.map((channel) => ({ type: "channel" as const, channel })),
      ...resultados.pessoas.map((pessoa) => ({ type: "member" as const, pessoa })),
    ];
  }, [asked, searching, curta, recentes, resultados]);

  const listas = LISTAS_IDS.filter((_, i) => flat.some((item) => ["message", "channel", "member"][i] === item.type));

  useLayoutEffect(() => {
    // O primeiro leva junto o título do grupo, que `nearest` deixaria escondido em cima.
    if (selected === 0) corpoRef.current?.scrollTo?.({ top: 0 });
    else if (selected < flat.length)
      document.getElementById(opcaoId(selected))?.scrollIntoView?.({ block: "nearest" });
  }, [selected, flat.length]);

  function activate(item: Selectable) {
    if (item.type === "message") {
      const { id, channelId } = item.message;
      ir({ communityId: community.id, channelId, messageId: id }, () => {
        useUiStore.getState().closeRightPanel();
        onSelectChannel(channelId);
        closeSearch();
      });
      return;
    }
    if (item.type === "member") {
      // A escolha de uma pessoa deve funcionar mesmo se a lista já estiver aberta.
      useUiStore.setState({ rightPanel: { kind: "members", filtro: item.pessoa.nome } });
    } else if (item.channel.type === "voice") {
      onJoinVoice(item.channel.id);
    } else {
      onSelectChannel(item.channel.id);
      useUiStore.getState().abrirParaEscrever(item.channel.id);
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
      ).filter((el) => el.tabIndex >= 0 && (el.getClientRects().length > 0 || el === document.activeElement));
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
    const passo = PASSO[event.key];
    if (passo !== undefined) {
      event.preventDefault();
      // Lista vazia não tem "próximo": sem a guarda, o clamp devolvia -1.
      if (flat.length > 0) setSelected((index) => Math.max(0, Math.min(index + passo, flat.length - 1)));
    }
    if (event.key === "Enter" && flat[selected]) {
      event.preventDefault();
      activate(flat[selected]);
    }
  }

  const aviso =
    motivoParcial !== null && !searching && !curta ? avisoDaBusca(motivoParcial, hostStatus, community) : null;
  const escolhido = flat[selected];
  const entraNaChamada = escolhido?.type === "channel" && escolhido.channel.type === "voice";

  return (
    <div className="search-palette absolute inset-0 z-50 flex flex-col tablet:items-center tablet:pt-[8vh]">
      {/* Ao lado do diálogo, e não em volta: o desfoque de um ancestral vira a referência de
          posição dos menus `fixed` de dentro, e eles abririam deslocados. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-surface-overlay-scrim backdrop-blur-[3px]"
        onPointerDown={closeSearch}
      />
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
          // em `Modal`: aqui quem posiciona é o flex de fora.
          "relative m-0 max-h-none max-w-none p-0",
          "tablet:h-auto tablet:max-h-[76vh] tablet:w-[600px]",
          "tablet:rounded-lg tablet:border tablet:border-border-default tablet:shadow-elevated",
          "animate-modal-in",
        )}
      >
        <div className="flex h-14 shrink-0 items-center gap-1.5 border-b border-border-default bg-surface-elevated pr-4 focus-within:border-accent-readable">
          {/* `label`, para a lupa e a margem também focarem o campo. */}
          <label className="flex h-full min-w-0 flex-1 cursor-text items-center gap-3 pl-4">
            <Search size={20} strokeWidth={2} aria-hidden="true" className="shrink-0 text-accent-readable" />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => digitar(event.target.value)}
              // O foco fica no campo e as setas movem a seleção na lista: quem diz ao leitor
              // de tela QUAL resultado está apontado é o `aria-activedescendant`.
              role="combobox"
              aria-expanded={flat.length > 0}
              aria-controls={flat.length ? listas.join(" ") : undefined}
              aria-autocomplete="list"
              aria-activedescendant={escolhido === undefined ? undefined : opcaoId(selected)}
              placeholder={
                scope === "channel" && activeChannel
                  ? `Buscar em #${activeChannel.name}`
                  : `Buscar em ${community.name}`
              }
              aria-label="Buscar"
              autoComplete="off"
              spellCheck={false}
              className="h-full min-w-0 flex-1 bg-transparent text-message text-text-primary outline-none placeholder:text-text-tertiary"
            />
          </label>
          {query !== "" && (
            <Tooltip label="Limpar busca" side="bottom">
              <button
                type="button"
                onClick={() => digitar("")}
                aria-label="Limpar busca"
                className="grid size-7 place-items-center rounded-md text-text-tertiary hover:text-text-primary"
              >
                <X size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </Tooltip>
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

        {aviso !== null && <StatusBanner tone={aviso.tone}>{aviso.texto}</StatusBanner>}

        <div
          ref={corpoRef}
          className="min-h-0 flex-1 overflow-y-auto p-2"
          style={searching ? { minHeight: reserva } : undefined}
        >
          <SearchResults
            communityId={community.id}
            debounced={busca.debounced}
            resultados={resultados}
            asked={asked}
            curta={curta}
            comFiltros={comFiltros}
            canalDoEscopo={scope === "channel" && !filters.channelId ? activeChannel?.name : undefined}
            searching={searching}
            erro={busca.erro}
            expandida={busca.expandida}
            ampliando={busca.ampliando}
            indoPara={indoPara}
            recentes={recentes}
            selected={selected}
            onHover={setSelected}
            onActivate={activate}
            onExpandir={() => {
              // O botão some com a lista inteira na tela. A seleção fica na última já vista: a
              // próxima seta para baixo entra no que acabou de chegar.
              setSelected(resultados.messages.length - 1);
              busca.expandir();
              inputRef.current?.focus();
            }}
            onTentarDeNovo={() => {
              recomecar();
              busca.tentarDeNovo();
              inputRef.current?.focus();
            }}
            onLimparFiltros={() => aplicarFiltros({})}
            onBuscarEmTudo={() => useUiStore.getState().setSearchScope("community")}
          />
        </div>
        {(escolhido !== undefined || searching) && (
          <div
            aria-hidden="true"
            className="hidden shrink-0 items-center gap-5 border-t border-border-subtle bg-surface-sidebar/60 px-4 py-2.5 text-meta text-text-secondary tablet:flex [@media(max-height:500px)]:hidden"
          >
            <span className="flex items-center gap-1"><kbd>↑</kbd><kbd>↓</kbd> Navegar</span>
            <span className="flex items-center gap-1.5"><kbd>Enter</kbd> {entraNaChamada ? "Entrar na chamada" : "Abrir"}</span>
          </div>
        )}
      </dialog>
    </div>
  );
}

const PASSO: Record<string, number | undefined> = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 };
