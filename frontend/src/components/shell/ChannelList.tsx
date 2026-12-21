import { useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { ArrowDown, ArrowUp, ChevronDown, FolderPlus, MoreHorizontal, Plus, Search, Settings } from "lucide-react";
import { cn } from "../../lib/cn";
import { ChannelListItem } from "./ChannelListItem";
import { useArrastarParaOrdenar } from "../ui/useArrastarParaOrdenar";
import {
  destinoNoPonto,
  dicaParaDescerCategoria,
  dicaParaMover,
  dicaParaMoverCategoria,
  dicaParaSubirCategoria,
  posicaoDaCategoriaNoPonto,
  type DestinoDoCanal,
  type DicaDePosicao,
} from "../../features/channels/ordemDosCanais";
import { moverCanal, moverCategoria } from "../../features/channels/moverCanal";
import { useContextMenu } from "./useContextMenu";
import { Menu, type MenuItem } from "../ui/Menu";
import { Tooltip } from "../ui/Tooltip";
import { useGestoDeContexto } from "../ui/useGestoDeContexto";
import {
  useCategories,
  useChannels,
  useCollapsedCategoryIds,
  useCommunityStore,
  useHasPermission,
} from "../../store/communityStore";
import { useHostStatus } from "../../store/connectionStore";
import { useUiStore } from "../../store/uiStore";
import { dicaSemHost } from "../../live/recusas";
import type { Category, Community } from "../../domain/types";

/**
 * §8 1.1 (emenda de 2026-12-11) — o arrasto de canais, visto de uma categoria: onde está o
 * traço de destino, que linha está levantada e como uma linha começa a arrastar.
 */
interface ArrastoDaLista {
  marca: DestinoDoCanal | null;
  levantadaId: string | null;
  movendoId: string | null;
  iniciar: (evento: ReactPointerEvent<HTMLElement>, channelId: string) => void;
}

/**
 * §8 1.1 (emenda de 2026-12-11) — o arrasto de uma categoria pelo cabeçalho. A marca é o
 * traço na fresta acima dela ("antes") ou, na última, abaixo dela ("depois").
 */
interface ArrastoDaCategoria {
  indice: number;
  iniciar: (evento: ReactPointerEvent<HTMLElement>) => void;
  levantada: boolean;
  movendo: boolean;
  marca: "antes" | "depois" | null;
}

interface CategorySectionProps {
  category: Category;
  collapsed: boolean;
  activeChannelId: string | undefined;
  canManage: boolean;
  /** §10 3.4 (emenda de 2026-12-11) — "Editar categoria", pela aba Permissões. */
  canManageRoles: boolean;
  hostOnline: boolean;
  /** Por que o "+" está desligado; começa pelo nome da comunidade, nos dois casos. */
  motivoSemHost: string;
  onToggle: () => void;
  onSelectChannel: (channelId: string) => void;
  onJoinVoice: (channelId: string) => void;
  /** Só com `gerenciar canais`; sem isso as linhas não arrastam nem recebem a marca. */
  arrasto: ArrastoDaLista | null;
  /** Idem, para o cabeçalho da categoria. */
  arrastoDaCategoria: ArrastoDaCategoria | undefined;
  /** "Mover para cima" e "Mover para baixo" do menu (3.4); ausentes quando não há para onde. */
  aoSubir: (() => void) | undefined;
  aoDescer: (() => void) | undefined;
}

function CategorySection({
  category,
  collapsed,
  activeChannelId,
  canManage,
  canManageRoles,
  hostOnline,
  motivoSemHost,
  onToggle,
  onSelectChannel,
  onJoinVoice,
  arrasto,
  arrastoDaCategoria,
  aoSubir,
  aoDescer,
}: CategorySectionProps) {
  const channels = useChannels(category.channelIds);
  // O traço desta categoria. Sem linha à vista para colar nele — recolhida ou vazia —, quem
  // marca o destino é o próprio cabeçalho.
  const marca = arrasto?.marca?.categoryId === category.id ? arrasto.marca : null;
  const marcaNoCabecalho = marca !== null && (marca.recolhida || collapsed || channels.length === 0);
  const openChannelDialog = useUiStore((state) => state.openChannelDialog);
  const menu = useContextMenu();
  // Só o cabeçalho abre o menu da categoria; os canais têm o deles.
  const temMenu = (canManage || canManageRoles) && hostOnline;
  const gesto = useGestoDeContexto(menu.abrirNoPonto, temMenu);

  // §10 3.4 — os itens de estrutura são de `gerenciar canais`; "Editar categoria" também de
  // `gerenciar cargos` (emenda de 2026-12-11), que lá dentro só vê a aba Permissões.
  const itensDoMenu: MenuItem[] = [];
  if (canManage)
    itensDoMenu.push({
      id: "create",
      label: "Criar canal aqui",
      icon: <Plus size={16} strokeWidth={2} />,
      onSelect: () =>
        openChannelDialog({
          kind: "create-channel",
          categoryId: category.id,
        }),
    });
  itensDoMenu.push({
    id: "edit",
    label: "Editar categoria",
    icon: <FolderPlus size={16} strokeWidth={2} />,
    onSelect: () =>
      openChannelDialog({
        kind: "edit-category",
        categoryId: category.id,
      }),
  });
  if (aoSubir)
    itensDoMenu.push({ id: "up", label: "Mover para cima", icon: <ArrowUp size={16} strokeWidth={2} />, onSelect: aoSubir });
  if (aoDescer)
    itensDoMenu.push({ id: "down", label: "Mover para baixo", icon: <ArrowDown size={16} strokeWidth={2} />, onSelect: aoDescer });
  if (canManage)
    itensDoMenu.push({
      id: "delete",
      label: "Excluir categoria",
      danger: true,
      onSelect: () =>
        openChannelDialog({
          kind: "delete-category",
          categoryId: category.id,
        }),
    });

  return (
    <section
      className="group/category relative mb-4 last:mb-0"
      data-alvo-secao={arrastoDaCategoria ? "" : undefined}
      data-indice-categoria={arrastoDaCategoria?.indice}
      aria-busy={arrastoDaCategoria?.movendo || undefined}
    >
      {arrastoDaCategoria?.marca && (
        <span
          aria-hidden="true"
          data-marca-de-categoria={arrastoDaCategoria.marca}
          className={cn(
            "pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-accent-default",
            arrastoDaCategoria.marca === "antes" ? "-top-[9px]" : "-bottom-[9px]",
          )}
        />
      )}
      {arrastoDaCategoria?.movendo && <span className="sr-only">Movendo {category.name}</span>}
      <div
        className={cn(
          "relative flex items-center gap-1 rounded-md pr-1",
          marcaNoCabecalho && "bg-accent-muted-bg ring-1 ring-accent-default",
          arrastoDaCategoria?.levantada && "bg-surface-elevated shadow-elevated ring-1 ring-border-strong",
          arrastoDaCategoria?.movendo && "opacity-60",
        )}
        {...gesto}
        onPointerDown={(evento) => {
          gesto.onPointerDown(evento);
          arrastoDaCategoria?.iniciar(evento);
        }}
        data-alvo-categoria={arrasto ? category.id : undefined}
        data-recolhida={arrasto ? String(collapsed) : undefined}
        data-total={arrasto ? category.channelIds.length : undefined}
      >
        <h3 className="min-w-0 flex-1">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          className={cn(
            "flex w-full items-center gap-1 rounded-sm px-1 py-1",
            "text-caption text-text-tertiary tracking-[0.08em] uppercase",
            "transition-colors duration-(--duration-fast) ease-out",
            "hover:text-text-secondary",
          )}
        >
          <ChevronDown
            size={16}
            strokeWidth={2}
            aria-hidden="true"
            className={cn(
              "shrink-0 transition-transform duration-(--duration-fast) ease-out",
              collapsed && "-rotate-90",
            )}
          />
          <span className="truncate">{category.name}</span>
        </button>
        </h3>

        {/*
          §10, 3.4 — "+" da categoria: aparece no hover no Desktop/Tablet e
          fica sempre visível no Mobile, onde não existe hover.
        */}
        {canManage && (
          <Tooltip
            label={
              hostOnline
                ? `Criar canal em ${category.name}`
                : motivoSemHost
            }
            side="top"
          >
            <button
              type="button"
              data-sem-arrasto
              disabled={!hostOnline}
              onClick={() =>
                openChannelDialog({
                  kind: "create-channel",
                  categoryId: category.id,
                })
              }
              /*
                O rótulo acessível acompanha o do tooltip quando o botão está
                inativo. Com um `aria-label` fixo, quem usa leitor de tela ouvia
                "Criar canal em Geral, indisponível" e o **porquê** ficava só no
                balão de hover — que teclado e leitor de tela não alcançam.
              */
              aria-label={
                hostOnline
                  ? `Criar canal em ${category.name}`
                  : `Criar canal em ${category.name} — ${motivoSemHost}`
              }
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-sm",
                "text-text-tertiary transition-colors duration-(--duration-fast) ease-out",
                "hover:bg-surface-primary hover:text-text-primary",
                "disabled:cursor-not-allowed disabled:text-text-disabled disabled:hover:bg-transparent",
                // Opacidade, não `invisible`: `visibility: hidden` não recebe foco, e o
                // `focus-visible` desta linha nunca acontecia.
                "tablet:opacity-0 tablet:group-hover/category:opacity-100 tablet:focus-visible:opacity-100",
              )}
            >
              <Plus size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          </Tooltip>
        )}

        {/*
          §19.4 — renomear e excluir a categoria tinham só o botão direito. O "⋯" é o
          caminho de teclado e de toque para o mesmo menu, como no item de canal.
        */}
        {temMenu && (
          <button
            type="button"
            data-sem-arrasto
            onClick={menu.toggle}
            aria-label={`Opções da categoria ${category.name}`}
            aria-haspopup="menu"
            aria-expanded={menu.open}
            className={cn(
              "grid size-6 shrink-0 place-items-center rounded-sm",
              "text-text-tertiary transition-colors duration-(--duration-fast) ease-out",
              "hover:bg-surface-primary hover:text-text-primary",
              "tablet:opacity-0 tablet:group-hover/category:opacity-100 tablet:focus-visible:opacity-100",
              menu.open && "tablet:opacity-100",
            )}
          >
            <MoreHorizontal size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        )}

        {temMenu && (
          <Menu
            open={menu.open}
            onClose={menu.close}
            side="bottom"
            ponto={menu.ponto}
            label={`Ações da categoria ${category.name}`}
            items={itensDoMenu}
          />
        )}
      </div>

      {!collapsed && (
        <ul className="mt-1 flex flex-col gap-0.5">
          {channels.map((channel, indice) => (
            <ChannelListItem
              key={channel.id}
              channel={channel}
              active={channel.id === activeChannelId}
              canManage={canManage}
              canManageRoles={canManageRoles}
              hostOnline={hostOnline}
              onSelect={() => onSelectChannel(channel.id)}
              onJoinVoice={() => onJoinVoice(channel.id)}
              arrasto={
                arrasto
                  ? {
                      categoryId: category.id,
                      indice,
                      iniciar: (evento) => arrasto.iniciar(evento, channel.id),
                      levantada: arrasto.levantadaId === channel.id,
                      movendo: arrasto.movendoId === channel.id,
                      marca:
                        marca === null || marcaNoCabecalho
                          ? null
                          : marca.posicao === indice
                            ? "antes"
                            : marca.posicao === channels.length && indice === channels.length - 1
                              ? "depois"
                              : null,
                    }
                  : undefined
              }
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export interface ChannelListProps {
  community: Community;
  /**
   * Canal aberto na área de conteúdo. Vem de fora, já resolvido, para o
   * destaque da lista nunca discordar do que está aberto — numa comunidade
   * visitada pela primeira vez o canal ainda não foi gravado na store.
   */
  activeChannelId: string | undefined;
  onSelectChannel: (channelId: string) => void;
  onJoinVoice: (channelId: string) => void;
  className?: string;
}

/**
 * Lista de canais do shell (§8, 1.1) — 240px fixos, `surface-sidebar`.
 * Nome da comunidade no topo, categorias colapsáveis (estado lembrado por
 * comunidade) e os canais na ordem do log (§14), que quem gerencia canais muda
 * arrastando (emenda de 2026-12-11).
 */
export function ChannelList({
  community,
  activeChannelId,
  onSelectChannel,
  onJoinVoice,
  className,
}: ChannelListProps) {
  const categories = useCategories(community.id);
  const collapsedIds = useCollapsedCategoryIds(community.id);
  // Um conjunto: a lista é varrida uma vez, não uma vez por categoria.
  const colapsadas = new Set(collapsedIds);
  const toggleCategoryCollapsed = useCommunityStore(
    (state) => state.toggleCategoryCollapsed,
  );
  const openSearch = useUiStore((state) => state.openSearch);
  const toggleMembersPanel = useUiStore((state) => state.toggleMembersPanel);
  const openCommunitySettings = useUiStore(
    (state) => state.openCommunitySettings,
  );
  const openChannelDialog = useUiStore((state) => state.openChannelDialog);
  const canManage = useHasPermission(community.id, "manage_channels");
  const canManageRoles = useHasPermission(community.id, "manage_roles");
  // O afinador de §19.1 derruba o host sem tocar no espelho, então a
  // verdade está no `connectionStore`, não em `community` (§12).
  const hostStatus = useHostStatus(community);
  const hostOnline = hostStatus === "online";
  // §16.3 (emenda de 2026-12-02, B15) — com o host em outra versão ele está conectado, e
  // "está offline" seria falso; o botão fica desligado do mesmo jeito.
  // §18.9 (emenda de 2026-12-02, B70) — idem com o log bifurcado.
  const motivoSemHost =
    hostStatus === "incompatible" || hostStatus === "forked"
      ? `${community.name}: a estrutura de canais ${dicaSemHost(hostStatus)}`
      : `${community.name} está offline — a estrutura de canais ${dicaSemHost(hostStatus)}`;

  // §8 1.1 (emenda de 2026-12-11) — arrastar canal. A op é síncrona (3.4): só com o host
  // conectado, e uma de cada vez — enquanto a anterior não volta, não começa outra.
  const lista = useRef<HTMLElement>(null);
  const [movendo, setMovendo] = useState<{ channelId: string; destino: DestinoDoCanal } | null>(null);

  function dicaDo(channelId: string, destino: DestinoDoCanal): DicaDePosicao | null {
    const alvo = categories.find((c) => c.id === destino.categoryId);
    for (const c of categories) {
      const indice = c.channelIds.indexOf(channelId);
      if (indice >= 0 && alvo !== undefined) {
        return dicaParaMover({ categoryId: c.id, indice }, alvo.channelIds, destino, channelId);
      }
    }
    return null;
  }

  // A categoria arrastada pelo cabeçalho (emenda de 2026-12-11): mesma regra, uma op só.
  const [categoriaMovendo, setCategoriaMovendo] = useState<{ categoryId: string; posicao: number } | null>(null);
  const idsDasCategorias = categories.map((c) => c.id);
  const nadaEmCurso = movendo === null && categoriaMovendo === null;

  const { arrasto: arrastoDeCategoria, iniciar: iniciarCategoria } = useArrastarParaOrdenar<number>({
    ativo: canManage && hostOnline && nadaEmCurso,
    rolagem: lista,
    destinoEm: (_x, y, categoryId) => {
      const posicao = lista.current ? posicaoDaCategoriaNoPonto(lista.current, y) : null;
      return posicao !== null && dicaParaMoverCategoria(idsDasCategorias, categoryId, posicao) !== null
        ? posicao
        : null;
    },
    aoSoltar: (categoryId, posicao) => {
      const dica = dicaParaMoverCategoria(idsDasCategorias, categoryId, posicao);
      if (dica === null) return;
      setCategoriaMovendo({ categoryId, posicao });
      void moverCategoria(community.id, categoryId, dica).finally(() => setCategoriaMovendo(null));
    },
  });

  function arrastoDaCategoria(category: Category, indice: number): ArrastoDaCategoria | undefined {
    if (!canManage) return undefined;
    const posicao = arrastoDeCategoria?.destino ?? categoriaMovendo?.posicao ?? null;
    const ultima = indice === categories.length - 1;
    return {
      indice,
      iniciar: (evento) => iniciarCategoria(evento, category.id),
      levantada: (arrastoDeCategoria?.id ?? categoriaMovendo?.categoryId) === category.id,
      movendo: categoriaMovendo?.categoryId === category.id,
      marca:
        posicao === indice ? "antes" : ultima && posicao === categories.length ? "depois" : null,
    };
  }

  function moverPeloMenu(categoryId: string, dica: ReturnType<typeof dicaParaSubirCategoria>) {
    if (dica === null || !hostOnline) return undefined;
    return () => void moverCategoria(community.id, categoryId, dica);
  }

  const { arrasto, iniciar } = useArrastarParaOrdenar<DestinoDoCanal>({
    ativo: canManage && hostOnline && nadaEmCurso && arrastoDeCategoria === null,
    rolagem: lista,
    // Destino que não muda nada (as frestas coladas no próprio canal) não ganha traço.
    destinoEm: (_x, y, channelId) => {
      const destino = lista.current ? destinoNoPonto(lista.current, y) : null;
      return destino !== null && dicaDo(channelId, destino) !== null ? destino : null;
    },
    aoSoltar: (channelId, destino) => {
      const dica = dicaDo(channelId, destino);
      if (dica === null) return;
      setMovendo({ channelId, destino });
      void moverCanal(community.id, channelId, destino.categoryId, dica).finally(() =>
        setMovendo(null),
      );
    },
  });

  const arrastoDaLista: ArrastoDaLista | null = canManage
    ? {
        marca: arrasto?.destino ?? movendo?.destino ?? null,
        levantadaId: arrasto?.id ?? movendo?.channelId ?? null,
        movendoId: movendo?.channelId ?? null,
        iniciar,
      }
    : null;

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col border-r border-border-subtle bg-surface-sidebar",
        // §16: 240px fixos no Desktop e no Tablet; no Mobile a lista de
        // canais é a tela inteira ao lado do rail.
        "w-full tablet:w-60 tablet:shrink-0",
        className,
      )}
    >
      {/*
        §8 (1.1) e §4 dizem que o nome da comunidade abre o painel de membros;
        §10 (3.1b) diz que ele abre as configurações. Duas seções contra uma:
        o nome segue indo para os membros e as configurações ganham botão
        próprio — o mesmo destino que o menu de contexto do ícone no rail.
      */}
      <header className="flex h-14 shrink-0 items-center border-b border-border-subtle pr-1">
        <button
          type="button"
          onClick={toggleMembersPanel}
          title="Ver membros"
          className={cn(
            "flex h-full min-w-0 flex-1 flex-col justify-center pl-4 pr-1 text-left",
            "transition-colors duration-(--duration-fast) ease-out",
            "hover:bg-surface-primary",
          )}
        >
          <h2 className="truncate text-heading-3 text-text-primary">
            {community.name}
          </h2>
          {hostOnline && community.removedReason === undefined && community.endedAt === undefined && (
            <span className="flex items-center gap-1.5 text-meta text-text-tertiary">
              <span className="size-1.5 rounded-full bg-conn-ok" aria-hidden="true" />
              {community.isHostedByMe ? "Você é o host" : "Host online"}
            </span>
          )}
        </button>

        {canManage && (
          <Tooltip
            label={
              hostOnline
                ? "Criar canal"
                : motivoSemHost
            }
            side="top"
          >
            <button
              type="button"
              disabled={!hostOnline}
              onClick={() => openChannelDialog({ kind: "create-channel" })}
              aria-label={
                hostOnline
                  ? "Criar canal"
                  : `Criar canal — ${motivoSemHost}`
              }
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-md",
                "text-text-secondary transition-colors duration-(--duration-fast) ease-out",
                "hover:bg-surface-primary hover:text-text-primary",
                "disabled:cursor-not-allowed disabled:text-text-disabled disabled:hover:bg-transparent",
              )}
            >
              <Plus size={20} strokeWidth={2} aria-hidden="true" />
            </button>
          </Tooltip>
        )}

        <button
          type="button"
          onClick={() => openCommunitySettings()}
          aria-label="Configurações da comunidade"
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-md",
            "text-text-secondary transition-colors duration-(--duration-fast) ease-out",
            "hover:bg-surface-primary hover:text-text-primary",
          )}
        >
          <Settings size={20} strokeWidth={2} aria-hidden="true" />
        </button>
      </header>

      <div className="relative mx-3 mt-3 shrink-0">
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md border border-border-default bg-surface-app px-2.5 py-2 text-meta text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary"
          onClick={() => openSearch("community")}
          aria-keyshortcuts="Control+k"
          aria-label="Buscar na comunidade"
        >
          <Search size={15} aria-hidden="true" />
          Buscar
        </button>
        <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded-sm border border-border-default bg-surface-sidebar px-1.5 text-caption tracking-normal whitespace-nowrap text-text-tertiary" aria-hidden="true">
          Ctrl K
        </kbd>
      </div>

      <nav
        ref={lista}
        aria-label="Canais"
        className="group/list flex-1 overflow-y-auto px-2 py-3"
      >
        {categories.map((category, indice) => (
          <CategorySection
            key={category.id}
            category={category}
            collapsed={colapsadas.has(category.id)}
            activeChannelId={activeChannelId}
            canManage={canManage}
            canManageRoles={canManageRoles}
            hostOnline={hostOnline}
            motivoSemHost={motivoSemHost}
            onToggle={() =>
              toggleCategoryCollapsed(community.id, category.id)
            }
            onSelectChannel={onSelectChannel}
            onJoinVoice={onJoinVoice}
            arrasto={arrastoDaLista}
            arrastoDaCategoria={arrastoDaCategoria(category, indice)}
            aoSubir={moverPeloMenu(category.id, dicaParaSubirCategoria(idsDasCategorias, category.id))}
            aoDescer={moverPeloMenu(category.id, dicaParaDescerCategoria(idsDasCategorias, category.id))}
          />
        ))}

        {canManage && hostOnline && (
          <button
            type="button"
            onClick={() => openChannelDialog({ kind: "create-category" })}
            className={cn(
              "mt-2 flex w-full items-center gap-1.5 rounded-md px-2 py-1.5",
              "text-meta text-text-tertiary",
              "transition-colors duration-(--duration-fast) ease-out",
              "hover:bg-surface-primary hover:text-text-secondary",
              // Discreto: só aparece ao passar pela lista (§10, 3.4).
              "tablet:opacity-0 tablet:group-hover/list:opacity-100 tablet:focus-visible:opacity-100",
            )}
          >
            <FolderPlus size={16} strokeWidth={2} aria-hidden="true" />
            Nova categoria
          </button>
        )}
      </nav>
    </div>
  );
}
