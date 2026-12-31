import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  rotuloDoMembro,
  selectCommunity,
  selectHasChannelPermission,
  selectRole,
  useCommunityStore,
} from "../../store/communityStore";
import { useIdentityStore } from "../../store/identityStore";
import type {
  AvatarColor,
  Member,
  PresenceStatus,
  Role,
  RoleColor,
} from "../../domain/types";

/**
 * Candidatos do autocomplete de menção (§9, 2.1.1).
 *
 * Ordem fixa das seções — `@everyone`, CARGOS, MEMBROS —, nunca
 * intercalada: a seção já diz o tipo, sem depender de um ícone pequeno.
 */
export type MentionCandidate =
  | { kind: "everyone"; id: "everyone"; label: string; secondary: string }
  | {
      kind: "role";
      id: string;
      label: string;
      secondary: string;
      color: RoleColor;
      colorRgb?: string;
    }
  | {
      kind: "member";
      id: string;
      label: string;
      secondary: string;
      avatarColor: AvatarColor;
      avatarRgb?: string;
      avatarImageId?: string;
      presence: PresenceStatus;
      roleColor: RoleColor;
      roleColorRgb?: string;
    };

/** O `id` da opção na tela, que o campo aponta com `aria-activedescendant`. */
export function idDaOpcao(listaId: string, candidate: MentionCandidate): string {
  return `${listaId}-${candidate.id}`;
}

/** O texto que entra no composer ao confirmar — e que vira pill depois. */
export function mentionToken(candidate: MentionCandidate): string {
  return `@${candidate.label}`;
}

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Casa por início de qualquer palavra: "so" encontra "Bianca Souza". */
function matches(label: string, query: string): boolean {
  if (query === "") return true;
  const needle = normalize(query);
  return normalize(label)
    .split(/\s+/)
    .some((word) => word.startsWith(needle));
}

const PRESENCE_ORDER: Record<PresenceStatus, number> = {
  online: 0,
  idle: 1,
  dnd: 2,
  invisible: 3,
  offline: 3,
};

const NENHUM_MEMBRO: Member[] = [];

/**
 * Lista completa de candidatos da comunidade, na ordem de exibição. O filtro
 * por texto vem depois, em `filterMentionCandidates` — a lista é local e
 * pequena, não há busca assíncrona aqui (§9, 2.1.1).
 *
 * A montagem fica num `useMemo` sobre entradas *estáveis* (os cargos vêm da
 * store por `useShallow`, os membros são o roster do espelho). Montar os objetos dentro
 * do seletor derrubaria o app: `useShallow` compara elemento a elemento por
 * referência, e objeto novo a cada render nunca é igual ao anterior.
 */
export function useMentionCandidates(communityId: string, channelId?: string): MentionCandidate[] {
  const localIdentityId = useIdentityStore((state) => state.identity?.id);

  const roles = useCommunityStore(
    useShallow((state) =>
      (selectCommunity(state, communityId)?.roleIds ?? [])
        .map((roleId) => selectRole(state, roleId))
        .filter((role): role is Role => role !== undefined),
    ),
  );

  const canMentionEveryone = useCommunityStore((state) =>
    // §9 2.1 (emenda de 2026-12-11) — a permissão do canal, quando há canal (§9.6).
    selectHasChannelPermission(state, communityId, channelId, "mention_everyone"),
  );

  // Assinado, e não lido na hora: quem entra ou fica online com a lista aberta aparece nela. O
  // apelido vem junto, do mesmo roster (§15.6).
  const membros = useCommunityStore(
    (state) => state.remote.membersByCommunity[communityId] ?? NENHUM_MEMBRO,
  );

  return useMemo(() => {
    const candidates: MentionCandidate[] = [];

    // Some da lista pra quem não tem a permissão — nunca desabilitado.
    if (canMentionEveryone) {
      candidates.push({
        kind: "everyone",
        id: "everyone",
        label: "everyone",
        secondary: "Notifica todos os membros do canal",
      });
    }

    for (const role of [...roles]
      .filter((role) => role.mentionable)
      .sort((a, b) => b.position - a.position)) {
      candidates.push({
        kind: "role",
        id: role.id,
        label: role.name,
        secondary: `${role.memberCount} ${role.memberCount === 1 ? "membro" : "membros"}`,
        color: role.color,
        ...(role.colorRgb !== undefined ? { colorRgb: role.colorRgb } : {}),
      });
    }

    const rolesById = new Map(roles.map((role) => [role.id, role]));
    const members = membros
      // Mencionar a si mesma não serve pra nada, então fica de fora.
      .filter((member) => member.identityId !== localIdentityId)
      .sort((a, b) => {
        const presence = PRESENCE_ORDER[a.presence] - PRESENCE_ORDER[b.presence];
        if (presence !== 0) return presence;
        // O nome que a linha mostra, e o `handle` desempatando (a ordem de `query.members`).
        return (
          rotuloDoMembro(a).localeCompare(rotuloDoMembro(b), "pt-BR") ||
          a.handle.localeCompare(b.handle)
        );
      });

    for (const member of members) {
      const highest = member.roleIds
        .map((roleId) => rolesById.get(roleId))
        .filter((role): role is Role => role !== undefined)
        .sort((a, b) => b.position - a.position)[0];

      candidates.push({
        kind: "member",
        id: member.identityId,
        label: rotuloDoMembro(member),
        // §6.1 L-5 — o cargo sozinho não separa duas "Ana" com o mesmo cargo; o `handle` sim
        // (emenda de 2026-12-10 em §9 2.1.1).
        secondary: `${highest?.name ?? "Membro"} · ${member.handle}`,
        avatarColor: member.avatarColor,
        ...(member.avatarRgb !== undefined ? { avatarRgb: member.avatarRgb } : {}),
        ...(member.avatarImageId !== undefined ? { avatarImageId: member.avatarImageId } : {}),
        presence: member.presence,
        roleColor: highest?.color ?? "role-neutral",
        ...(highest?.colorRgb !== undefined ? { roleColorRgb: highest.colorRgb } : {}),
      });
    }

    return candidates;
  }, [roles, canMentionEveryone, localIdentityId, membros]);
}

export function filterMentionCandidates(
  candidates: MentionCandidate[],
  query: string,
): MentionCandidate[] {
  return candidates.filter((candidate) => matches(candidate.label, query));
}
