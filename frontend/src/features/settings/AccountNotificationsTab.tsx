import { cn } from "../../lib/cn";
import { Toggle } from "../../components/ui/Toggle";
import { SettingsSection } from "./SettingsLayout";
import { useJoinedCommunities } from "../../store/communityStore";
import {
  NOTIFICATION_LABEL,
  useSettingsStore,
  type NotificationLevel,
} from "../../store/settingsStore";

const LEVELS: NotificationLevel[] = ["all", "mentions", "none"];

/** §10, 3.1 — o interruptor geral e o nível por comunidade. */
export function AccountNotificationsTab() {
  const settings = useSettingsStore();
  // A comunidade histórica (U-17) não avisa mais nada: o nível dela seria um controle sem efeito.
  const communities = useJoinedCommunities().filter(
    (c) => c.endedAt === undefined && c.removedReason === undefined,
  );

  return (
    <>
      <SettingsSection title="Geral">
        <Toggle
          checked={settings.notificationsEnabled}
          onChange={settings.setNotificationsEnabled}
          label="Notificações"
          description="Som nas mensagens novas e contador nas comunidades e conversas, só dentro do Uniduni. Chamadas sempre tocam."
        />
      </SettingsSection>

      <SettingsSection
        title="Por comunidade"
        description={
          communities.length === 0
            ? "Quando você entrar em uma comunidade, escolha aqui o que ela avisa."
            : settings.notificationsEnabled
              ? "Escolha o que cada comunidade avisa."
              : "Ligue as notificações para escolher o que cada comunidade avisa."
        }
      >
        {communities.map((community) => {
          const level =
            settings.notificationByCommunity[community.id] ?? "all";
          return (
            <div
              key={community.id}
              className="flex items-center justify-between gap-4"
            >
              <span title={community.name} className="min-w-0 truncate text-body text-text-primary">
                {community.name}
              </span>
              {/* O grupo tem nome: sem ele, o leitor de tela ouvia "Tudo, botão" sem saber de
                  qual comunidade. */}
              <div
                role="group"
                aria-label={`Notificações de ${community.name}`}
                className="flex shrink-0 gap-0.5 rounded-md border border-border-subtle bg-surface-app p-1"
              >
                {LEVELS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={level === option}
                    disabled={!settings.notificationsEnabled}
                    onClick={() =>
                      settings.setCommunityNotification(community.id, option)
                    }
                    className={cn(
                      "rounded-sm px-2.5 py-1.5 text-meta",
                      "transition-colors duration-(--duration-fast) ease-out",
                      level === option
                        ? "bg-accent-muted-bg font-semibold text-accent-readable"
                        : "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
                      !settings.notificationsEnabled &&
                        "cursor-not-allowed opacity-50",
                    )}
                  >
                    {NOTIFICATION_LABEL[option]}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </SettingsSection>
    </>
  );
}
