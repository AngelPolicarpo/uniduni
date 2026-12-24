import { useRef, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Calendar, Check, Hash, Paperclip, User, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { Avatar } from "../../components/ui/Avatar";
import { FilterField } from "../../components/ui/FilterField";
import { Menu } from "../../components/ui/Menu";
import type { MenuItem } from "../../components/ui/Menu";
import { Popover } from "../../components/ui/Popover";
import { Tooltip } from "../../components/ui/Tooltip";
import { normalize } from "../../lib/normalize";
import { rotuloDoMembro, useFindMembers, useTextChannels } from "../../store/communityStore";
import { useUiStore } from "../../store/uiStore";
import { andarPelasSetas } from "../../lib/andarPelasSetas";
import type { DateFilter, KindFilter, SearchFilters } from "./searchIndex";
import type { Channel, Community } from "../../domain/types";

const DATE_LABEL: Record<DateFilter, string> = {
  today: "Hoje",
  "7d": "Últimos 7 dias",
  "30d": "Últimos 30 dias",
};

const KIND_LABEL: Record<KindFilter, string> = {
  attachment: "Anexo",
  link: "Link",
  pinned: "Fixado",
};

/** O chip de um filtro: abre a escolha e, com valor, tem ao lado o botão que o remove. */
function Chip({
  label,
  value,
  icon,
  haspopup,
  aberto,
  onAbrir,
  onClear,
}: {
  label: string;
  value?: string;
  icon: ReactNode;
  haspopup: "menu" | "dialog";
  aberto: boolean;
  onAbrir: (gatilho: DOMRect) => void;
  onClear: () => void;
}) {
  return (
    <div
      className={cn(
        "flex h-7 max-w-64 items-center rounded-full border text-meta",
        value === undefined
          ? "border-border-default text-text-secondary hover:border-border-strong hover:text-text-primary"
          : "border-accent-default bg-accent-muted-bg text-accent-readable",
      )}
    >
      <button
        type="button"
        onClick={(evento) => onAbrir(evento.currentTarget.getBoundingClientRect())}
        aria-haspopup={haspopup}
        aria-expanded={aberto}
        className={cn("flex h-full min-w-0 items-center gap-1.5 rounded-full pl-2.5", value === undefined ? "pr-3" : "pr-1")}
      >
        {icon}
        <span className="truncate">{value === undefined ? label : `${label}: ${value}`}</span>
      </button>
      {value !== undefined && (
        <Tooltip label="Remover filtro" side="bottom">
          <button
            type="button"
            onClick={onClear}
            aria-label={`Remover filtro ${label}`}
            className="grid size-6.5 place-items-center rounded-full hover:text-text-primary"
          >
            <X size={14} strokeWidth={2} aria-hidden="true" />
          </button>
        </Tooltip>
      )}
    </div>
  );
}

interface OpcaoDeEscolha {
  id: string;
  label: string;
  description?: string;
  icon?: ReactNode;
}

/** Até este tanto, a lista se lê de uma vez e o campo de filtro só atrapalharia. */
const SEM_CAMPO_ATE = 8;

/**
 * A escolha de um filtro que pode ter centenas de opções: pessoas e canais da comunidade. O
 * `Menu` mostrava todas, de uma ponta à outra da janela, sem jeito de procurar.
 */
function EscolhaComBusca({
  anchor,
  titulo,
  opcoes,
  escolhida,
  vazio,
  onEscolher,
  onClose,
}: {
  anchor: DOMRect;
  /** "Buscar autor" — o nome do campo e da lista. */
  titulo: string;
  opcoes: readonly OpcaoDeEscolha[];
  escolhida: string | undefined;
  /** O que dizer quando nenhuma opção casa com o filtro. */
  vazio: string;
  onEscolher: (id: string) => void;
  onClose: () => void;
}) {
  const [filtro, setFiltro] = useState("");
  const agulha = normalize(filtro.trim());
  const visiveis = opcoes.filter((opcao) =>
    [opcao.label, opcao.description].some((texto) => texto !== undefined && normalize(texto).includes(agulha)),
  );

  return (
    <Popover anchor={anchor} onClose={onClose} label={titulo} width={280} placement="below">
      <div
        className="flex max-h-80 flex-col gap-1.5 p-1.5"
        onKeyDown={(evento) => {
          // O Esc é do `Popover`, que ouve no documento.
          if (evento.key === "Escape") return;
          // As setas daqui não movem os resultados da busca, e Enter no campo pega o primeiro.
          evento.stopPropagation();
          if (evento.key === "Enter" && evento.target instanceof HTMLInputElement && visiveis[0]) {
            evento.preventDefault();
            onEscolher(visiveis[0].id);
          } else andarPelasSetas(evento, '[role="option"]');
        }}
      >
        {opcoes.length > SEM_CAMPO_ATE && <FilterField label={titulo} value={filtro} onChange={setFiltro} />}
        <div role="listbox" aria-label={titulo} className="min-h-0 overflow-y-auto overscroll-contain">
          {visiveis.map((opcao) => (
            <button
              key={opcao.id}
              type="button"
              role="option"
              aria-selected={opcao.id === escolhida}
              // Um Tab por opção tornaria a lista intransitável: dentro dela andam as setas.
              tabIndex={-1}
              onClick={() => onEscolher(opcao.id)}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left",
                "hover:bg-accent-muted-bg focus-visible:bg-accent-muted-bg focus-visible:outline-none",
              )}
            >
              {opcao.icon}
              <span className="min-w-0 flex-1 truncate text-body text-text-primary" title={opcao.label}>
                {opcao.label}
              </span>
              {opcao.description !== undefined && (
                <span className="shrink-0 text-meta text-text-tertiary">{opcao.description}</span>
              )}
              {opcao.id === escolhida && (
                <Check size={16} strokeWidth={2} aria-hidden="true" className="shrink-0 text-accent-readable" />
              )}
            </button>
          ))}
        </div>
        {visiveis.length === 0 && (
          <p role="status" className="px-2 pt-1 pb-2 text-body text-text-secondary">
            {vazio}
          </p>
        )}
      </div>
    </Popover>
  );
}

type ChipProps = { label: string; value?: string; icon: ReactNode; onClear: () => void };

/** Poucas opções fixas: o menu basta. */
function FiltroDeMenu({ items, ...chip }: ChipProps & { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative shrink-0">
      <Chip {...chip} haspopup="menu" aberto={open} onAbrir={() => setOpen((aberto) => !aberto)} />
      <Menu open={open} onClose={() => setOpen(false)} items={items} side="bottom" label={chip.label} />
    </div>
  );
}

/** Tantas opções quantas a comunidade tiver: com campo para procurar. */
function FiltroComBusca({
  titulo,
  opcoes,
  escolhida,
  vazio,
  onEscolher,
  ...chip
}: ChipProps & {
  titulo: string;
  opcoes: () => OpcaoDeEscolha[];
  escolhida: string | undefined;
  vazio: string;
  onEscolher: (id: string) => void;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const fechar = useRef(() => setAnchor(null)).current;
  return (
    <div className="shrink-0">
      <Chip
        {...chip}
        haspopup="dialog"
        aberto={anchor !== null}
        onAbrir={(gatilho) => setAnchor((atual) => (atual === null ? gatilho : null))}
      />
      {anchor !== null && (
        <EscolhaComBusca
          anchor={anchor}
          titulo={titulo}
          opcoes={opcoes()}
          escolhida={escolhida}
          vazio={vazio}
          onEscolher={(id) => {
            onEscolher(id);
            fechar();
          }}
          onClose={fechar}
        />
      )}
    </div>
  );
}

export interface SearchFilterBarProps {
  community: Community;
  activeChannel: Channel | undefined;
  scope: "channel" | "community" | null;
  filters: SearchFilters;
  setFilters: Dispatch<SetStateAction<SearchFilters>>;
}

/** Escopo e os quatro filtros de §8, 1.2 — autor, canal, data e tipo. */
export function SearchFilterBar({
  community,
  activeChannel,
  scope,
  filters,
  setFilters,
}: SearchFilterBarProps) {
  const members = useFindMembers()(community.id);
  const setSearchScope = useUiStore((state) => state.setSearchScope);
  const textChannels = useTextChannels(community.id);

  const autor = members.find((member) => member.identityId === filters.authorId);
  const canal = textChannels.find((channel) => channel.id === filters.channelId);

  return (
    <div role="group" aria-label="Filtros" className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border-subtle px-4 py-2">
      {scope === "channel" && activeChannel && (
        <Tooltip label="Buscar em toda a comunidade" side="bottom">
          <button
            type="button"
            onClick={() => setSearchScope("community")}
            aria-label={`Em #${activeChannel.name}. Buscar em toda a comunidade`}
            className="flex h-7 max-w-56 items-center gap-1.5 rounded-full border border-accent-default bg-accent-muted-bg pr-2 pl-2.5 text-meta text-accent-readable hover:text-text-primary"
          >
            <span className="truncate">Em #{activeChannel.name}</span>
            <X size={14} strokeWidth={2} aria-hidden="true" className="shrink-0" />
          </button>
        </Tooltip>
      )}

      <FiltroComBusca
        label="Autor"
        // Quem saiu da comunidade depois da escolha some da lista, e o filtro continua valendo.
        value={filters.authorId === undefined ? undefined : autor ? rotuloDoMembro(autor) : "alguém que saiu"}
        icon={<User size={14} strokeWidth={2} aria-hidden="true" className="shrink-0" />}
        onClear={() => setFilters((f) => ({ ...f, authorId: undefined }))}
        titulo="Buscar autor"
        vazio="Ninguém com esse nome."
        escolhida={filters.authorId}
        onEscolher={(authorId) => setFilters((f) => ({ ...f, authorId }))}
        opcoes={() =>
          members
            .map((member) => ({
              id: member.identityId,
              label: rotuloDoMembro(member),
              // Duas pessoas com o mesmo nome no filtro só se separam pelo `handle` (L-5).
              description: member.handle,
              icon: (
                <Avatar
                  name={rotuloDoMembro(member)}
                  color={member.avatarColor}
                  rgb={member.avatarRgb}
                  imageId={member.avatarImageId}
                  size="sm"
                />
              ),
            }))
            .sort((a, b) => a.label.localeCompare(b.label, "pt-BR") || a.description.localeCompare(b.description))
        }
      />
      <FiltroComBusca
        label="Canal"
        value={filters.channelId === undefined ? undefined : canal ? `#${canal.name}` : "canal excluído"}
        icon={<Hash size={14} strokeWidth={2} aria-hidden="true" className="shrink-0" />}
        onClear={() => setFilters((f) => ({ ...f, channelId: undefined }))}
        titulo="Buscar canal"
        vazio="Nenhum canal com esse nome."
        escolhida={filters.channelId}
        onEscolher={(channelId) => setFilters((f) => ({ ...f, channelId }))}
        opcoes={() =>
          textChannels.map((channel) => ({
            id: channel.id,
            label: channel.name,
            icon: <Hash size={16} strokeWidth={2} aria-hidden="true" className="shrink-0 text-text-tertiary" />,
          }))
        }
      />
      <FiltroDeMenu
        label="Data"
        value={filters.date ? DATE_LABEL[filters.date] : undefined}
        icon={<Calendar size={14} strokeWidth={2} aria-hidden="true" className="shrink-0" />}
        onClear={() => setFilters((f) => ({ ...f, date: undefined }))}
        items={(["today", "7d", "30d"] as DateFilter[]).map((date) => ({
          id: date,
          label: DATE_LABEL[date],
          marcado: filters.date === date,
          onSelect: () => setFilters((f) => ({ ...f, date })),
        }))}
      />
      <FiltroDeMenu
        label="Tipo"
        value={filters.kind ? KIND_LABEL[filters.kind] : undefined}
        icon={<Paperclip size={14} strokeWidth={2} aria-hidden="true" className="shrink-0" />}
        onClear={() => setFilters((f) => ({ ...f, kind: undefined }))}
        items={(["attachment", "link", "pinned"] as KindFilter[]).map((kind) => ({
          id: kind,
          label: KIND_LABEL[kind],
          marcado: filters.kind === kind,
          onSelect: () => setFilters((f) => ({ ...f, kind })),
        }))}
      />
    </div>
  );
}
