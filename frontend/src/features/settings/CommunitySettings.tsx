import { useCallback, useState } from "react";
import { Settings, Shield, Users } from "lucide-react";
import { SettingsLayout } from "./SettingsLayout";
import { CommunityDangerZone } from "./CommunityDangerZone";
import { CommunityIdentitySection } from "./CommunityIdentitySection";
import { CommunityInvitesSection } from "./CommunityInvitesSection";
import { ModerationTab } from "./ModerationTab";
import { RolesTab } from "./RolesTab";
import { useDescarte } from "../channels/useDescarte";
import {
  CARGO_EM_BRANCO,
  cargoSujo,
  ID_DO_CARGO_NOVO,
  mudancasDaIdentidade,
  type AcompanharEscrita,
  type RascunhoDaIdentidade,
  type RascunhosDeCargo,
} from "./rascunhosDaComunidade";
import { useHasPermission, useRoles } from "../../store/communityStore";
import { useHostStatus } from "../../store/connectionStore";
import type { Community } from "../../domain/types";

export interface CommunitySettingsProps {
  community: Community;
  onClose: () => void;
}

/**
 * 3.1b Configurações da comunidade — metadados, convites e zona de perigo,
 * mais as abas de cargos (3.2) e moderação (3.3).
 *
 * §15 manda esconder o que a permissão não autoriza, nunca mostrar desabilitado. A aba de
 * moderação não é gated só por `view_audit_log` (emenda de 2026-09-06, §15.6): §9.1 dá
 * `mod.revokeBan` a `ban_members` e `mod.removeTimeout` a `timeout_members`, e as consultas
 * correspondentes aceitam essas permissões — gatear a porta pela permissão de LEITURA
 * deixava sem caminho quem tem a de escrita.
 */
export function CommunitySettings({ community, onClose }: CommunitySettingsProps) {
  const canViewAudit = useHasPermission(community.id, "view_audit_log");
  const canManageRoles = useHasPermission(community.id, "manage_roles");
  const canInvite = useHasPermission(community.id, "create_invite");
  const canBan = useHasPermission(community.id, "ban_members");
  const canTimeout = useHasPermission(community.id, "timeout_members");
  // §7.4.5 — `community.update` é de `manage_community`; sem ela o formulário de identidade
  // nem aparece. A aba "Geral" continua alcançável por todo mundo: "Sair da comunidade"
  // mora nela e é de todo membro.
  const canManageCommunity = useHasPermission(community.id, "manage_community");
  const canModerationTab = canViewAudit || canBan || canTimeout;

  const [tab, setTab] = useState("general");
  const hostStatus = useHostStatus(community);
  const semHost = hostStatus !== "online";

  // O que está por salvar mora aqui, e não nas abas: trocar de aba desmonta o formulário.
  const roles = useRoles(community.id);
  const [identidade, setIdentidade] = useState<RascunhoDaIdentidade | null>(null);
  const [cargos, setCargos] = useState<RascunhosDeCargo>({});
  const porSalvar = [
    ...(canManageCommunity &&
    identidade !== null &&
    Object.keys(mudancasDaIdentidade(community, identidade)).length > 0
      ? ["na identidade da comunidade"]
      : []),
    ...(canManageRoles
      ? [
          ...roles.filter((r) => cargoSujo(r, cargos[r.id])).map((r) => `no cargo ${r.name}`),
          ...(cargoSujo(CARGO_EM_BRANCO, cargos[ID_DO_CARGO_NOVO]) ? ["no cargo novo"] : []),
        ]
      : []),
  ];
  // Contada aqui porque trocar de aba desmonta quem a começou, e a escrita continua.
  const [escritas, setEscritas] = useState(0);
  const acompanhar = useCallback<AcompanharEscrita>(async (escrever) => {
    setEscritas((n) => n + 1);
    try {
      await escrever();
    } finally {
      setEscritas((n) => n - 1);
    }
  }, []);
  const descarte = useDescarte({
    sujo: porSalvar.length > 0,
    ocupado: escritas > 0,
    fechar: onClose,
    titulo: "Descartar as alterações?",
    texto: `O que você mudou ${new Intl.ListFormat("pt-BR").format(porSalvar)} ainda não foi salvo.`,
  });

  const tabs = [
    { id: "general", label: "Geral", icon: <Settings size={16} strokeWidth={2} /> },
    ...(canManageRoles
      ? [{ id: "roles", label: "Cargos", icon: <Users size={16} strokeWidth={2} /> }]
      : []),
    ...(canModerationTab
      ? [
          {
            id: "moderation",
            label: "Moderação",
            icon: <Shield size={16} strokeWidth={2} />,
          },
        ]
      : []),
  ];

  const activeTab = tabs.some((t) => t.id === tab) ? tab : "general";

  return (
    <>
      <SettingsLayout
        title={community.name}
        items={tabs}
        activeId={activeTab}
        onSelect={setTab}
        onClose={descarte.cancelar}
        guardClose={descarte.guardClose}
      >
        {activeTab === "general" && (
          <>
            {canManageCommunity && (
              <CommunityIdentitySection
                community={community}
                semHost={semHost}
                rascunho={identidade}
                onRascunho={setIdentidade}
                acompanhar={acompanhar}
              />
            )}
            {canInvite && (
              <CommunityInvitesSection community={community} />
            )}
            <CommunityDangerZone
              community={community}
              semHost={semHost}
              onClose={onClose}
            />
          </>
        )}

        {activeTab === "roles" && (
          <RolesTab community={community} rascunhos={cargos} setRascunhos={setCargos} acompanhar={acompanhar} />
        )}
        {activeTab === "moderation" && <ModerationTab community={community} />}
      </SettingsLayout>
      {descarte.confirmacao}
    </>
  );
}
