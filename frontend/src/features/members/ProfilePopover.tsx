import { ProfileHeader } from "../../components/ui/ProfileHeader";
import { MessageCircle, UsersRound } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { cn } from "../../lib/cn";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Popover } from "../../components/ui/Popover";
import { corDoCargoComoFundo, corDoCargoComoTexto } from "../../lib/role";
import { PRESENCE_LABEL } from "../../lib/avatar";
import {
  selectMemberRoleIds,
  selectRole,
  useCommunityStore,
  useFindMember,
  useLocalMemberId,
  useMemberLabel,
} from "../../store/communityStore";
import { ProfileCallActions } from "./ProfileCallActions";
import { TEXTO_NOME_REPETIDO } from "./NomeDeMembro";
import { ProfileModerationActions } from "./ProfileModerationActions";
import { ProfileOwnSettings } from "./ProfileOwnSettings";
import { codigoDoErro } from "../../ipc/frames";
import { sincronizarMembros } from "../../live/sincronizacao";
import { motivoDaRecusa } from "../../live/recusas";
import { useVoiceStore } from "../../store/voiceStore";
import { useUiStore } from "../../store/uiStore";
import { ponteDeContas } from "../contas/contasDoComputador";
import { useDmStore } from "../../store/dmStore";
import { useNomeLocalDoContato } from "../dm/useNomeDoContato";
import { executarAcaoDeConversa, useAcaoDeConversaCom } from "../dm/conversaComPessoa";
import { useState } from "react";
import type { Role } from "../../domain/types";

const joinedFormat = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export interface ProfilePopoverProps {
  communityId: string;
  identityId: string;
  anchor: DOMRect;
  onClose: () => void;
  /**
   * Aberto de dentro de uma chamada em que os dois estão (§9, 2.3) — libera
   * o volume individual e, com permissão, silenciar nesta chamada (§8, 1.4).
   */
  inCall?: boolean;
}

/**
 * Popover de perfil de membro (§8, 1.4) — mesmo componente para todos os
 * gatilhos: lista de membros, autor de uma mensagem, tile de participante de
 * voz e linha de participante na lista de canais (§7, 1.1).
 *
 * Aqui ficam a identificação e os cargos; cada seção condicional é um
 * componente próprio, que decide sozinho se aparece: perfil próprio
 * (`ProfileOwnSettings`), moderação (`ProfileModerationActions`) e chamada
 * em curso (`ProfileCallActions`).
 */
export function ProfilePopover({
  communityId,
  identityId,
  anchor,
  onClose,
  inCall = false,
}: ProfilePopoverProps) {
  const findMember = useFindMember();
  const member = findMember(communityId, identityId);
  const roles = useCommunityStore(
    useShallow((state) =>
      selectMemberRoleIds(state, communityId, identityId)
        .map((roleId) => selectRole(state, roleId))
        .filter((role): role is Role => role !== undefined)
        .sort((a, b) => b.position - a.position),
    ),
  );

  const isSelf = useVoiceStore((state) => state.localId === identityId);
  const openAccountSettings = useUiStore((state) => state.openAccountSettings);
  const alternarFixado = useVoiceStore((state) => state.alternarFixado);
  const fixado = useVoiceStore((state) => state.fixadoId === identityId);
  const localMemberId = useLocalMemberId(communityId);
  const label = useMemberLabel(communityId, identityId);
  // U-33 (emendas de 2026-09-13 e 2026-12-10) — o nome que EU dei a esta pessoa numa
  // conversa direta. Aparece só aqui, numa linha: na comunidade vale o nome que ela usa lá, e
  // o nome do contato nunca o substitui (mensagens, membros e chamada não mudam).
  const conversaComEla = useDmStore(
    (s) => s.conversas.find((c) => c.peer.key === identityId)?.conversationId,
  );
  const nomeDoContato = useNomeLocalDoContato(conversaComEla);
  const conversa = useAcaoDeConversaCom(identityId);

  const [recusa, setRecusa] = useState<string | null>(null);

  /**
   * Cargo de membro e apelido são ops SÍNCRONAS de §15.4 (A25/U-02). O roster volta do
   * núcleo pela reconsulta — `member.setRoles` pode inclusive devolver `appliedRoleIds`
   * diferente do pedido, porque §8.4.1 descarta id de cargo que não existe mais.
   */
  function escrever(acao: () => Promise<void>) {
    setRecusa(null);
    void (async () => {
      try {
        await acao();
        await sincronizarMembros(communityId);
      } catch (e) {
        setRecusa(motivoDaRecusa(codigoDoErro(e)));
      }
    })();
  }

  if (!member) return null;

  const showCallSection = inCall && !isSelf;
  // `isSelf` do voiceStore só vale dentro de uma chamada; aqui a pergunta é
  // sobre identidade na comunidade, não sobre a chamada.
  const isOwnProfile = identityId === localMemberId;

  return (
    <Popover anchor={anchor} onClose={onClose} label={`Perfil de ${label}`}>
      <div className="flex flex-col gap-4 p-4">
        <ProfileHeader color={member.avatarColor} rgb={member.avatarRgb}>
          <Avatar
            name={member.displayName}
            color={member.avatarColor}
            rgb={member.avatarRgb}
            imageId={member.avatarImageId}
            size="lg"
            presence={member.presence}
            presenceRingClass="border-surface-elevated"
          />
          <div className="min-w-0">
            <p className="truncate text-heading-2 text-text-primary">
              {label}
            </p>
            {label !== member.displayName && (
              <p className="truncate text-meta text-text-secondary">
                {member.displayName}
              </p>
            )}
            <p className="truncate text-meta text-text-tertiary">
              {member.handle} · {PRESENCE_LABEL[member.presence]}
            </p>
            {nomeDoContato !== undefined && !isOwnProfile && (
              <p className="truncate text-meta text-text-secondary">
                Nas suas conversas: {nomeDoContato}
              </p>
            )}
          </div>
        </ProfileHeader>

        {/* §6.1 L-5 (b) — o aviso obrigatório, por extenso, onde se decide quem é quem. */}
        {member.collision === true && (
          <p className="flex items-start gap-2 rounded-md border border-feedback-warning/40 bg-surface-primary p-2 text-meta text-text-secondary">
            <UsersRound size={14} strokeWidth={2} aria-hidden="true" className="mt-0.5 shrink-0 text-feedback-warning" />
            <span>{TEXTO_NOME_REPETIDO} Este é {member.handle}.</span>
          </p>
        )}

        {recusa !== null && (
          <p role="alert" className="rounded-md border border-feedback-danger/40 bg-surface-primary p-2 text-meta text-feedback-danger">
            {recusa}
          </p>
        )}

        {roles.length > 0 && (
          <div>
            <p className="text-caption text-text-tertiary uppercase">Cargos</p>
            <ul className="mt-1.5 flex flex-wrap gap-1">
              {roles.map((role) => (
                <li
                  key={role.id}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full border border-border-default",
                    "bg-surface-primary px-2 py-0.5 text-meta",
                    corDoCargoComoTexto(role).className,
                  )}
                  style={corDoCargoComoTexto(role).style}
                >
                  <span
                    className={cn(
                      "size-2 rounded-full",
                      corDoCargoComoFundo(role).className,
                    )}
                    style={corDoCargoComoFundo(role).style}
                    aria-hidden="true"
                  />
                  {role.name}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <p className="text-caption text-text-tertiary uppercase">
            Membro desde
          </p>
          <p className="mt-1 text-body text-text-secondary">
            Entrou em {joinedFormat.format(new Date(member.joinedAt))}
          </p>
        </div>

        {/*
          U-33 (emenda de 2026-12-10) — a conversa direta a partir da comunidade. É a única
          ação do popover que leva a outra tela, e a exceção é do próprio ato: falar com a
          pessoa é ir até a conversa (§8 1.4, emenda da mesma data). Pedir passa por
          confirmação; o que já existe só abre.
        */}
        {conversa !== null && (
          <div className="flex flex-col gap-1 border-t border-border-subtle pt-4">
            <Button
              variant="primary"
              size="sm"
              fullWidth
              onClick={() => {
                onClose();
                executarAcaoDeConversa(conversa, { peerKey: identityId, communityId });
              }}
            >
              <MessageCircle size={16} aria-hidden="true" />
              {conversa.rotulo}
            </Button>
            {conversa.tipo === "abrir" && conversa.descricao !== undefined && (
              <p className="text-center text-meta text-text-tertiary">{conversa.descricao}</p>
            )}
          </div>
        )}

        {isOwnProfile && (
          <ProfileOwnSettings
            communityId={communityId}
            label={label}
            displayName={member.displayName}
            escrever={escrever}
            onClose={onClose}
          />
        )}

        {/*
          §9, 2.3.2 — o caminho de teclado para "fixar como principal". O gesto que a
          spec nomeia é o clique duplo no tile, e §19.4 exige o equivalente alcançável:
          clique duplo é só ponteiro. Aqui também é onde a ação fica **descobrível** —
          um gesto sem superfície nenhuma é um gesto que ninguém encontra.
        */}
        {inCall && (
          <div className="flex flex-col gap-3 border-t border-border-subtle pt-4">
            <Button
              variant="secondary"
              size="sm"
              fullWidth
              onClick={() => {
                alternarFixado(identityId);
                onClose();
              }}
            >
              {fixado ? "Desafixar" : "Fixar como principal"}
            </Button>
          </div>
        )}

        {/*
          U-35 — "Trocar de conta" leva à seção "Contas neste computador" (3.1). É uma entrada,
          e não um ícone novo na barra de usuário: trocar fecha a conta aberta, e quem decide
          isso o faz vendo a lista e o que cada troca custa.
        */}
        {isOwnProfile && ponteDeContas() !== null && (
          <div className="flex flex-col gap-3 border-t border-border-subtle pt-4">
            <Button
              variant="secondary"
              size="sm"
              fullWidth
              onClick={() => {
                openAccountSettings();
                onClose();
              }}
            >
              Trocar de conta
            </Button>
          </div>
        )}

        <ProfileModerationActions
          communityId={communityId}
          identityId={identityId}
          targetLabel={label}
          escrever={escrever}
          onClose={onClose}
        />

        {showCallSection && (
          <ProfileCallActions
            communityId={communityId}
            identityId={identityId}
          />
        )}
      </div>
    </Popover>
  );
}
