import { Bell, BellOff, ChevronLeft, Hash, MoreHorizontal, Pin, Search, Users, Volume2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "../../lib/cn";
import { Tooltip } from "../../components/ui/Tooltip";
import { Menu } from "../../components/ui/Menu";
import { useContextMenu } from "../../components/shell/useContextMenu";
import { useUiStore } from "../../store/uiStore";
import { useCommunityStore } from "../../store/communityStore";
import type { Channel } from "../../domain/types";

/** Ícone de ação do cabeçalho (§9, 2.1). A dica desce: para cima, cobriria a barra de título. */
function HeaderAction({
  label,
  icon: Icon,
  onSelect,
  active = false,
}: {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  active?: boolean;
}) {
  return (
    <Tooltip label={label} side="bottom">
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={active}
        className={cn(
          "grid size-9 place-items-center rounded-md",
          "transition-colors duration-(--duration-fast) ease-out",
          active
            ? "bg-accent-muted-bg text-accent-readable"
            : "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
        )}
      >
        <Icon size={20} strokeWidth={2} aria-hidden="true" />
        <span className="sr-only">{label}</span>
      </button>
    </Tooltip>
  );
}

/** Mesmas ações, ordem e estados nas salas privadas e nos canais de texto. */
export function FerramentasDoCanal({ channel, sala = false }: { channel: Channel; sala?: boolean }) {
  const menu = useContextMenu();
  const acervo = useUiStore(s => s.rightPanel?.kind === "channel-info");
  const busca = useUiStore(s => s.searchScope === "channel");
  const acoes = [
    {
      id: "notificacoes",
      label: sala ? (channel.muted ? "Reativar notificações da sala" : "Silenciar notificações da sala")
        : (channel.muted ? "Reativar notificações" : "Silenciar canal"),
      icon: channel.muted ? BellOff : Bell, active: channel.muted,
      onSelect: () => useCommunityStore.getState().toggleChannelMuted(channel.id),
    },
    { id: "acervo", label: "Fixados, arquivos e links", icon: Pin, active: acervo,
      onSelect: () => useUiStore.getState().toggleChannelInfoPanel() },
    { id: "buscar", label: "Buscar", icon: Search, active: busca,
      onSelect: () => useUiStore.getState().openSearch("channel") },
  ];
  const botoes = acoes.map(({ id, ...props }) => <HeaderAction key={id} {...props} />);
  if (!sala) return <>{botoes}</>;
  return <>
    <div className="hidden gap-1 @min-[420px]:flex">{botoes}</div>
    <div className="relative @min-[420px]:hidden">
      <button type="button" aria-label="Mais opções da sala" aria-haspopup="menu" aria-expanded={menu.open}
        className="grid size-9 place-items-center rounded-md text-text-secondary hover:bg-surface-elevated hover:text-text-primary"
        onClick={menu.toggle}><MoreHorizontal size={20}/></button>
      <Menu open={menu.open} onClose={menu.close} label="Mais opções da sala" side="bottom-end"
        items={acoes.map(({ id, label, icon: Icon, onSelect }) => ({ id, label, icon: <Icon size={16}/>, onSelect }))}/>
    </div>
  </>;
}

export interface ChannelHeaderProps {
  channel: Channel;
  /** §16, Mobile: volta para a lista de canais. */
  onBack: () => void;
}

/** Cabeçalho do canal (§9, 2.1) — nome, tópico e ícones de ação. */
export function ChannelHeader({ channel, onBack }: ChannelHeaderProps) {
  const ChannelIcon = channel.type === "voice" ? Volume2 : Hash;
  const rightPanel = useUiStore((state) => state.rightPanel);
  const toggleMembersPanel = useUiStore((state) => state.toggleMembersPanel);

  return (
    <header className="shell-header gap-2 px-4">
      <button
        type="button"
        onClick={onBack}
        className={cn(
          "-ml-2 grid size-9 shrink-0 place-items-center rounded-md",
          "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
          "transition-colors duration-(--duration-fast) ease-out",
          "tablet:hidden",
        )}
      >
        <ChevronLeft size={20} strokeWidth={2} aria-hidden="true" />
        <span className="sr-only">Voltar para a lista de canais</span>
      </button>

      <ChannelIcon
        size={20}
        strokeWidth={2}
        aria-hidden="true"
        className="shrink-0 text-accent-readable"
      />
      <h1 title={channel.name} className="min-w-0 max-w-[calc(100%-174px)] truncate tablet:max-w-[min(50%,calc(100%-214px))] tablet:shrink-0 text-heading-3 text-text-primary">
        {channel.name}
      </h1>

      {channel.topic && (
        <>
          <span
            className="hidden h-4 w-px shrink-0 bg-border-default tablet:block"
            aria-hidden="true"
          />
          <p title={channel.topic} className="hidden min-w-0 truncate text-meta text-text-secondary tablet:block">
            {channel.topic}
          </p>
        </>
      )}

      <div className="ml-auto flex shrink-0 items-center gap-0.5 tablet:gap-1">
        <FerramentasDoCanal channel={channel} />
        <HeaderAction
          label="Membros"
          icon={Users}
          onSelect={toggleMembersPanel}
          active={rightPanel?.kind === "members"}
        />
      </div>
    </header>
  );
}
