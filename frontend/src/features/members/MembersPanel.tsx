import { useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ChevronRight, Search, Volume2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { Avatar } from "../../components/ui/Avatar";
import { SlidePanel } from "../../components/ui/SlidePanel";
import type { PontoDeMenu } from "../../components/ui/menuDeContexto";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import { MemberContextMenu } from "./MemberContextMenu";
import { NomeDeMembro } from "./NomeDeMembro";
import { Skeleton } from "../../components/ui/Skeleton";
import { ProfilePopover } from "./ProfilePopover";
import { corDoCargoComoTexto } from "../../lib/role";
import { selectRole, useCommunityStore, useMemberLabel } from "../../store/communityStore";
import { useBans } from "../../store/moderationStore";
import { useVoiceStore } from "../../store/voiceStore";
import type {
  Channel, Community, Member, Role } from "../../domain/types";

/**
 * A ordem dentro do grupo é a do nome que a linha MOSTRA (apelido, senão nome), com o `handle`
 * desempatando — a mesma de `query.members` (§15.6). Ordenar pelo nome de exibição e mostrar o
 * apelido punha "Zé" antes de "Ana" sem motivo visível.
 */
function porRotulo(a: Member, b: Member): number {
  return (
    (a.nickname ?? a.displayName).localeCompare(b.nickname ?? b.displayName, "pt-BR") ||
    a.handle.localeCompare(b.handle)
  );
}

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * Quem está em algum canal de voz desta comunidade agora (§8, 1.3).
 *
 * A ocupação vem de `query.structure`, que dá `voice.count` e as primeiras pessoas por canal
 * (§15.6, fecha RT-05) — não há varredura de fixture. `first` é um recorte, então esta lista
 * é "quem dá para nomear", não o roster completo da chamada.
 */
function inVoiceIds(communityId: string, channels: Record<string, Channel>): Set<string> {
  const ids = new Set<string>();
  for (const channel of Object.values(channels)) {
    if (channel.communityId !== communityId) continue;
    for (const id of channel.voiceParticipantIds ?? []) ids.add(id);
  }
  return ids;
}

interface MemberRowProps {
  member: Member;
  role: Role | undefined;
  inVoice: boolean;
  inCall?: boolean;
  onOpenProfile: (identityId: string, anchor: DOMRect) => void;
  /** Botão direito / long-press: o menu de contexto de membro de §6, no ponto do gesto. */
  menuPonto: PontoDeMenu | null;
  onOpenMenu: (ponto: PontoDeMenu) => void;
  onCloseMenu: () => void;
}

function MemberRow({
  member,
  role,
  inVoice,
  inCall,
  onOpenProfile,
  menuPonto,
  onOpenMenu,
  onCloseMenu,
}: MemberRowProps) {
  const gesto = useGestoDeContexto(onOpenMenu);
  // Apelido definido nesta sessão vence o que o núcleo respondeu (§8, 1.4).
  const label = useMemberLabel(member.communityId, member.identityId);
  // "Ver perfil" no menu abre o popover ancorado na MESMA linha que abriu o menu.
  const linha = useRef<HTMLButtonElement>(null);
  const ancoraDoMenu = () =>
    linha.current?.getBoundingClientRect() ?? new DOMRect(0, 0, 0, 0);
  return (
    <li className="relative">
      <button
        ref={linha}
        type="button"
        onClick={(event) =>
          onOpenProfile(
            member.identityId,
            event.currentTarget.getBoundingClientRect(),
          )
        }
        {...gesto}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left",
          "transition-colors duration-(--duration-fast) ease-out",
          "hover:bg-surface-primary",
        )}
      >
        <Avatar
          name={label}
          color={member.avatarColor}
          rgb={member.avatarRgb}
          imageId={member.avatarImageId}
          size="md"
          presence={member.presence}
          presenceRingClass="border-surface-sidebar"
        />
        <NomeDeMembro
          communityId={member.communityId}
          identityId={member.identityId}
          className="flex-1 text-body"
          nomeClassName={role ? corDoCargoComoTexto(role).className : "text-text-secondary"}
          {...(role ? { nomeStyle: corDoCargoComoTexto(role).style } : {})}
        />
        {inVoice && (
          <Volume2
            size={14}
            strokeWidth={2}
            role="img"
            aria-label="Em uma chamada"
            className="shrink-0 text-text-tertiary"
          />
        )}
      </button>

      {/* §6 sempre previu o menu de contexto "em membro"; o painel era a única superfície
          de gente que não tinha o gatilho, e o clique esquerdo continua abrindo o perfil
          (1.4), que é o caminho equivalente de §19.4 para quem não tem botão direito. */}
      <MemberContextMenu
        communityId={member.communityId}
        identityId={member.identityId}
        open={menuPonto !== null}
        ponto={menuPonto}
        onClose={onCloseMenu}
        inCall={inCall}
        onOpenProfile={() => onOpenProfile(member.identityId, ancoraDoMenu())}
      />
    </li>
  );
}

export interface MembersPanelProps {
  community: Community;
  onClose: () => void;
}

/**
 * Painel de membros (§8, 1.3) — agrupado por cargo, do topo da hierarquia
 * para baixo, com dot de presença e busca rápida por nome.
 *
 * O grupo "Offline" fica no fim, recolhido por padrão (emenda de 2026-12-10): `query.members`
 * devolve cada membro, online ou não, e a contagem é a deles. Este comentário dizia que §2 só
 * dava um agregador — era o desenho do mock, e escondia os offline no grupo do cargo.
 */
export function MembersPanel({ community, onClose }: MembersPanelProps) {
  const [query, setQuery] = useState("");
  const [profile, setProfile] = useState<{
    identityId: string;
    anchor: DOMRect;
  } | null>(null);
  const [menu, setMenu] = useState<{ identityId: string; ponto: PontoDeMenu } | null>(null);

  const roles = useCommunityStore(
    useShallow((state) =>
      community.roleIds
        .map((roleId) => selectRole(state, roleId))
        .filter((role): role is Role => role !== undefined)
        .sort((a, b) => b.position - a.position),
    ),
  );

  const bans = useBans(community.id);
  const roster = useCommunityStore((state) => state.remote.membersByCommunity);
  const { porCargo: groups, offline } = useMemo(() => {
    const banned = new Set(bans.map((ban) => ban.identityId));
    const members = (roster[community.id] ?? []).filter(
      (member) => !banned.has(member.identityId),
    );
    const needle = normalize(query.trim());
    const visible = needle
      ? members.filter((member) =>
          normalize(member.nickname ?? member.displayName).includes(needle) ||
          normalize(member.displayName).includes(needle),
        )
      : members;

    // Cada membro aparece uma vez, sob o cargo mais alto que tem (§8, 1.3).
    //
    // Uma passada sobre os membros, e não uma por cargo: `roles` já vem do topo
    // da hierarquia para baixo, então o menor índice é o cargo mais alto e o
    // `sort` por membro deixa de existir. A versão anterior reordenava os
    // cargos de CADA membro uma vez para CADA cargo — e como a busca está nas
    // dependências deste `useMemo`, isso acontecia a cada tecla digitada.
    const ordem = new Map(roles.map((role, i) => [role.id, i]));
    const cargoBase = roles.find((r) => r.isDefault) ?? roles[roles.length - 1];
    const cargoDe = (member: Member): Role | undefined => {
      let maisAlto = -1;
      for (const roleId of member.roleIds) {
        const i = ordem.get(roleId);
        // Empate de `position` fica com a ordem da hierarquia da comunidade, e
        // não com a ordem em que ESTE membro recebeu os cargos.
        if (i !== undefined && (maisAlto === -1 || i < maisAlto)) maisAlto = i;
      }
      // Membro com cargo ainda não sincronizado ou com referência residual cai
      // no cargo base da comunidade para não ser descartado silenciosamente do roster.
      return maisAlto === -1 ? cargoBase : roles[maisAlto];
    };

    // §8 1.3 — "offline agrupados no fim sob OFFLINE — N, colapsado por padrão". O núcleo
    // devolve cada membro, online ou não (`presence` ausente é offline, §6.1), e eles iam
    // para o grupo do cargo, misturados com quem está aqui.
    const porCargo = new Map<string, Member[]>();
    const offline: { member: Member; role: Role | undefined }[] = [];
    for (const member of visible) {
      const role = cargoDe(member);
      if (member.presence === "offline") {
        offline.push({ member, role });
        continue;
      }
      if (role === undefined) continue;
      const lista = porCargo.get(role.id);
      if (lista === undefined) porCargo.set(role.id, [member]);
      else lista.push(member);
    }

    return {
      porCargo: roles
        .map((role) => ({ role, members: (porCargo.get(role.id) ?? []).sort(porRotulo) }))
        .filter((group) => group.members.length > 0),
      offline: offline.sort((a, b) => porRotulo(a.member, b.member)),
    };
  }, [community.id, roles, query, bans, roster]);

  const canais = useCommunityStore((state) => state.remote.channels);
  const voiceIds = useMemo(() => inVoiceIds(community.id, canais), [community.id, canais]);
  const inCallParticipantIds = useVoiceStore(
    useShallow((state) =>
      state.communityId === community.id
        ? new Set(state.participants.map((p) => p.identityId))
        : new Set<string>(),
    ),
  );
  const [offlineAberto, setOfflineAberto] = useState(false);
  // Buscando, o grupo abre sozinho: achar alguém e não mostrar porque está offline seria
  // um "nenhum resultado" mentiroso.
  const buscando = query.trim() !== "";
  const mostrarOffline = offlineAberto || buscando;
  // §8 1.3 "Estados: carregando (skeleton)" — o roster desta comunidade ainda não chegou.
  const carregando = roster[community.id] === undefined;

  return (
    <SlidePanel title="Membros" onClose={onClose} width={280}>
      {/*
        `px-4` na caixa de busca e `px-2` na lista abaixo: é o mesmo par da lista
        de canais (`ChannelList`), e é o que põe título do painel, campo de busca,
        rótulo de grupo e nome de membro todos na mesma vertical de 16px. Com
        `px-3` nos dois, cada um desses quatro caía num lugar diferente — 16, 12,
        20 e 20.
      */}
      <div className="shrink-0 px-4 pt-3">
        {/* O `input` interno leva `outline-none`; o foco tem de aparecer na caixa,
            senão o campo não tem estado de foco nenhum (§6). */}
        <div
          className={cn(
            "flex items-center gap-2 rounded-md border border-border-default bg-surface-primary px-2",
            "transition-colors duration-(--duration-fast) ease-out",
            "focus-within:border-accent-default",
          )}
        >
          <Search
            size={16}
            strokeWidth={2}
            aria-hidden="true"
            className="shrink-0 text-text-tertiary"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar membro"
            aria-label="Buscar membro"
            className="h-9 min-w-0 flex-1 bg-transparent text-body text-text-primary outline-none placeholder:text-text-tertiary"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        {carregando && (
          <ul aria-label="Carregando membros" className="flex flex-col gap-2 px-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <li key={i} className="flex items-center gap-2 py-1">
                <Skeleton className="size-8 rounded-full" />
                <Skeleton className="h-3 flex-1" />
              </li>
            ))}
          </ul>
        )}

        {groups.length === 0 && offline.length === 0 && buscando && (
          <p className="px-2 text-body text-text-tertiary">
            Nenhum membro encontrado para "{query.trim()}"
          </p>
        )}

        {groups.map(({ role, members }) => (
          <section key={role.id} className="mb-4 last:mb-0">
            <h3 className="px-2 pb-2 text-caption tracking-[0.08em] text-text-tertiary uppercase">
              {role.name} — {members.length}
            </h3>
            <ul className="flex flex-col gap-0.5">
              {members.map((member) => (
                <MemberRow
                  key={member.identityId}
                  member={member}
                  role={role}
                  inVoice={voiceIds.has(member.identityId)}
                  inCall={inCallParticipantIds.has(member.identityId)}
                  onOpenProfile={(identityId, anchor) => {
                    setMenu(null);
                    setProfile({ identityId, anchor });
                  }}
                  menuPonto={menu?.identityId === member.identityId ? menu.ponto : null}
                  onOpenMenu={(ponto) => setMenu({ identityId: member.identityId, ponto })}
                  onCloseMenu={() => setMenu(null)}
                />
              ))}
            </ul>
          </section>
        ))}

        {offline.length > 0 && (
          <section className="mb-4 last:mb-0">
            <h3>
              <button
                type="button"
                aria-expanded={mostrarOffline}
                disabled={buscando}
                onClick={() => setOfflineAberto((v) => !v)}
                className={cn(
                  "flex w-full items-center gap-1 rounded-sm px-2 pb-1 text-left text-caption tracking-[0.08em] text-text-tertiary uppercase",
                  "transition-colors duration-(--duration-fast) ease-out hover:text-text-secondary",
                )}
              >
                <ChevronRight
                  size={12}
                  strokeWidth={2}
                  aria-hidden="true"
                  className={cn("shrink-0 transition-transform", mostrarOffline && "rotate-90")}
                />
                Offline — {offline.length}
              </button>
            </h3>
            {mostrarOffline && (
              <ul className="flex flex-col gap-0.5">
                {offline.map(({ member, role }) => (
                  <MemberRow
                    key={member.identityId}
                    member={member}
                    role={role}
                    inVoice={false}
                    onOpenProfile={(identityId, anchor) => {
                      setMenu(null);
                      setProfile({ identityId, anchor });
                    }}
                    menuPonto={menu?.identityId === member.identityId ? menu.ponto : null}
                    onOpenMenu={(ponto) => setMenu({ identityId: member.identityId, ponto })}
                    onCloseMenu={() => setMenu(null)}
                  />
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      {profile && (
        <ProfilePopover
          communityId={community.id}
          identityId={profile.identityId}
          anchor={profile.anchor}
          onClose={() => setProfile(null)}
          inCall={inCallParticipantIds.has(profile.identityId)}
        />
      )}
    </SlidePanel>
  );
}
