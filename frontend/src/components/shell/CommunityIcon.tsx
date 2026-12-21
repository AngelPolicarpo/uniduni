import { useState } from "react";
import { Bell, BellOff, CheckCheck, LogOut, Settings, UserPlus } from "lucide-react";
import { cn } from "../../lib/cn";
import { mencoesPendentes } from "../../lib/format";
import { AVATAR_BG_CLASS } from "../../lib/avatar";
import { Badge } from "../ui/Badge";
import { Monogram } from "../ui/Monogram";
import { Menu } from "../ui/Menu";
import type { PontoDeMenu } from "../ui/Menu";
import { Tooltip } from "../ui/Tooltip";
import { useGestoDeContexto } from "../ui/useGestoDeContexto";
import { useHostStatus } from "../../store/connectionStore";
import { useCommunityUnread, useHasPermission } from "../../store/communityStore";
import { useSettingsStore, type NotificationLevel } from "../../store/settingsStore";
import { marcarComunidadeLida } from "../../live/sincronizacao";
import { SairDaComunidadeModal } from "../../features/settings/SairDaComunidadeModal";
import type { Community } from "../../domain/types";
import type { MenuItem } from "../ui/Menu";

const NOTIFICAR: { nivel: NotificationLevel; rotulo: string }[] = [
  { nivel: "all", rotulo: "Notificar todas as mensagens" },
  { nivel: "mentions", rotulo: "Notificar só menções" },
  { nivel: "none", rotulo: "Não notificar" },
];

/**
 * O nome acessível do ícone diz o que o desenho diz: o estado da comunidade, a não-lida e
 * as menções. Antes eram `aria-hidden` (ponto, traço) ou ficavam fora do botão (badge), e o
 * leitor de tela, no Tab pelo rail, ouvia só o nome.
 */
function rotuloDoIcone(
  community: Community,
  estado: { offline: boolean; unread: boolean; mentions: number },
): string {
  const partes = [community.name];
  if (community.endedAt !== undefined) partes.push("encerrada");
  else if (community.removedReason !== undefined) partes.push("somente leitura");
  else if (estado.offline) partes.push("host offline");
  if (estado.mentions > 0) partes.push(mencoesPendentes(estado.mentions));
  else if (estado.unread) partes.push("mensagens não lidas");
  return partes.join(", ");
}

export interface CommunityIconProps {
  community: Community;
  active: boolean;
  onSelect: () => void;
  /**
   * Menu de contexto do ícone (§8 1.1, emenda de 2026-12-11) → Configurações da comunidade
   * (§10, 3.1b); com `"convite"`, já no formulário de convite.
   */
  onOpenSettings?: (destino?: "convite") => void;
}

/**
 * Ícone de comunidade no rail (§8, 1.1).
 *
 * Ativo ganha barra vertical `accent-default` de 4px à esquerda, e o ícone
 * deixa de ser circular para virar `radius-lg` — convenção do gênero: só o
 * ativo "quadra". Host offline reduz a saturação e sobrepõe um dot
 * `conn-offline` (estado estável, sem animação — §12).
 */
export function CommunityIcon({
  community,
  active,
  onSelect,
  onOpenSettings,
}: CommunityIconProps) {
  // O host pode voltar durante a sessão (§11, B4) — o rail acompanha.
  const hostStatus = useHostStatus(community);
  const offline = hostStatus === "offline";
  // U-17 / §18.4 passo 5 — a réplica histórica fica em tons de cinza.
  // O host offline pode voltar, por isso o ícone conserva parte da cor.
  const historica = community.endedAt !== undefined || community.removedReason !== undefined;
  // Sem isto, não-lida e menção só existem dentro da comunidade já aberta
  // — e a premissa 7 põe as duas no v1 (§8, 1.1).
  const { unread, mentions } = useCommunityUnread(community.id);
  const [menu, setMenu] = useState<{ ponto: PontoDeMenu } | null>(null);
  const gesto = useGestoDeContexto((ponto) => setMenu({ ponto }), onOpenSettings !== undefined);
  const [saindo, setSaindo] = useState(false);
  const podeConvidar = useHasPermission(community.id, "create_invite");
  const notificacoesLigadas = useSettingsStore((s) => s.notificationsEnabled);
  const nivel = useSettingsStore((s) => s.notificationByCommunity[community.id] ?? "all");
  const setNivel = useSettingsStore((s) => s.setCommunityNotification);

  /**
   * §8 1.1 (emenda de 2026-12-11) — o menu do ícone era só "Configurações", e sair ficava a
   * três passos. Conteúdo primeiro, destrutivo por último (§15). A comunidade histórica fica
   * só com Configurações: não há o que ler, notificar, convidar nem de onde sair — a saída dela
   * é "Remover do rail", na tela de U-17.
   */
  const itens: MenuItem[] = [];
  if (onOpenSettings) {
    if (!historica && unread)
      itens.push({
        id: "mark-read",
        label: "Marcar como lida",
        icon: <CheckCheck size={20} strokeWidth={2} />,
        onSelect: () => marcarComunidadeLida(community.id),
      });
    // Desligadas em Minha conta, o nível daqui não faz nada (§15: não oferecer o inerte).
    if (!historica && notificacoesLigadas)
      for (const { nivel: n, rotulo } of NOTIFICAR)
        itens.push({
          id: `notify-${n}`,
          label: rotulo,
          icon: n === "none" ? <BellOff size={20} strokeWidth={2} /> : <Bell size={20} strokeWidth={2} />,
          marcado: nivel === n,
          divisorAntes: n === "all",
          onSelect: () => setNivel(community.id, n),
        });
    if (!historica && podeConvidar)
      itens.push({
        id: "invite",
        label: "Convidar pessoas",
        icon: <UserPlus size={20} strokeWidth={2} />,
        divisorAntes: true,
        onSelect: () => onOpenSettings("convite"),
      });
    itens.push({
      id: "settings",
      label: "Configurações da comunidade",
      icon: <Settings size={20} strokeWidth={2} />,
      divisorAntes: !podeConvidar || historica,
      onSelect: () => onOpenSettings(),
    });
    // Quem hospeda não sai, encerra — e encerrar fica nas configurações, com a dupla
    // confirmação de 3.1b.
    if (!historica && !community.isHostedByMe)
      itens.push({
        id: "leave",
        label: "Sair da comunidade",
        icon: <LogOut size={20} strokeWidth={2} />,
        danger: true,
        onSelect: () => setSaindo(true),
      });
  }

  return (
    <div className="relative flex w-full justify-center">
      <span
        className={cn(
          "absolute top-1/2 left-0 w-1 -translate-y-1/2 rounded-r-full",
          "transition-all duration-(--duration-base) ease-out",
          active
            ? "h-8 bg-accent-default opacity-100"
            : unread
              // Comprimento é a gramática: ativo > não-lido > nada (§8, 1.1).
              ? "h-2 bg-text-primary opacity-100"
              : "h-0 opacity-0",
        )}
        aria-hidden="true"
      />

      <Tooltip
        label={
          community.endedAt !== undefined
            ? `${community.name} — encerrada`
            : community.removedReason !== undefined
              ? `${community.name} — somente leitura`
              : offline
                ? `${community.name} — host offline`
                : mentions > 0
                  ? `${community.name} — ${mencoesPendentes(mentions)}`
                  : community.name
        }
      >
        <button
          type="button"
          onClick={onSelect}
          {...gesto}
          // Sem isto o nome acessível do botão é o que estiver desenhado —
          // as iniciais, ou pior, só o emoji do ícone.
          aria-label={rotuloDoIcone(community, { offline, unread, mentions })}
          aria-current={active ? "true" : undefined}
          className={cn(
            "group relative grid size-12 place-items-center",
            "text-heading-3 text-surface-app select-none",
            "transition-all duration-(--duration-base) ease-out",
            AVATAR_BG_CLASS[community.iconColor],
            active ? "rounded-lg ring-2 ring-accent-readable ring-offset-2 ring-offset-surface-app" : "rounded-full hover:rounded-lg",
            offline && "grayscale-[35%]",
            historica && "grayscale",
          )}
        >
          {community.iconEmoji ? (
            <span className="text-[22px]">{community.iconEmoji}</span>
          ) : (
            <Monogram name={community.name} />
          )}

          {/* O ponto de conexão não vale numa comunidade histórica: não há host de quem
              esperar, e o ponto laranja sugeriria que sim. */}
          {offline && !historica && (
            <span
              className="absolute right-0 bottom-0 size-3 rounded-full border-2 border-surface-app bg-conn-offline"
              aria-hidden="true"
            />
          )}
        </button>
      </Tooltip>

      {/* Fora do <button> e escondido do leitor: as menções já estão no nome do botão. */}
      {mentions > 0 && (
        <span className="pointer-events-none absolute right-2 bottom-0 rounded-full ring-2 ring-surface-app" aria-hidden="true">
          <Badge
            count={mentions}
            srLabel={`${mencoesPendentes(mentions)} em ${community.name}`}
          />
        </span>
      )}

      {onOpenSettings && (
        <Menu
          open={menu !== null}
          onClose={() => setMenu(null)}
          ponto={menu?.ponto ?? null}
          label={`Ações de ${community.name}`}
          items={itens}
        />
      )}
      {saindo && (
        <SairDaComunidadeModal
          community={community}
          semHost={hostStatus !== "online"}
          onClose={() => setSaindo(false)}
          onSaiu={() => setSaindo(false)}
        />
      )}
    </div>
  );
}
