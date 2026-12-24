import { ProfileHeader } from "../../components/ui/ProfileHeader";
import { MessageCircle, Timer, UserRoundX, UsersRound } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { cn } from "../../lib/cn";
import { Avatar } from "../../components/ui/Avatar";
import { Button } from "../../components/ui/Button";
import { Popover } from "../../components/ui/Popover";
import { corDoCargoComoFundo, corDoCargoComoTexto } from "../../lib/role";
import { PRESENCE_LABEL } from "../../lib/avatar";
import { formatAte, formatDate } from "../../lib/format";
import { handleDaChave } from "../../lib/handle";
import {
  rotuloDoMembro,
  selectMemberRoleIds,
  selectRole,
  useCommunityStore,
  useFindMember,
  useLocalMemberId,
} from "../../store/communityStore";
import { ProfileCallActions } from "./ProfileCallActions";
import { TEXTO_NOME_REPETIDO } from "./NomeDeMembro";
import { ProfileModerationActions } from "./ProfileModerationActions";
import { ProfileOwnSettings } from "./ProfileOwnSettings";
import { api } from "../../ipc/api";
import { codigoDoErro } from "../../ipc/frames";
import { membroDeRef } from "../../live/adaptadores";
import { sincronizarMembros } from "../../live/sincronizacao";
import { motivoDaRecusa } from "../../live/recusas";
import { useTimeoutDe } from "../../store/moderationStore";
import { useUiStore } from "../../store/uiStore";
import { ponteDeContas } from "../contas/contasDoComputador";
import { useDmStore } from "../../store/dmStore";
import { useNomeLocalDoContato } from "../dm/useNomeDoContato";
import { executarAcaoDeConversa, useAcaoDeConversaCom } from "../dm/conversaComPessoa";
import { useEffect, useState } from "react";
import type { Member, Role } from "../../domain/types";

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
 * Quem escreveu aqui e não está na lista de membros: saiu, foi expulso ou banido. O núcleo ainda
 * sabe o nome (`query.member`) e se ainda posso banir a pessoa; se nem ele a conhecer, resta o
 * identificador, que sai da chave.
 */
function usePessoaDeFora(
  communityId: string,
  identityId: string,
  procurar: boolean,
): { pessoa: Member; banivel: boolean } | undefined {
  const [achada, setAchada] = useState<{ pessoa: Member; banivel: boolean }>();
  useEffect(() => {
    if (!procurar) return;
    let vale = true;
    void api
      .member({ communityId, identityKey: identityId })
      .then((r) => ({
        pessoa: membroDeRef(communityId, r, { banned: r.banned }),
        banivel: r.canBan && !r.banned,
      }))
      .catch(() => ({
        pessoa: membroDeRef(
          communityId,
          {
            key: identityId,
            displayName: "Membro desconhecido",
            handle: handleDaChave(identityId) ?? "",
            avatarColor: "",
            collision: false,
          },
          { avatarColor: "role-neutral" },
        ),
        banivel: false,
      }))
      .then((resposta) => {
        if (vale) setAchada(resposta);
      });
    return () => {
      vale = false;
    };
  }, [communityId, identityId, procurar]);
  return procurar ? achada : undefined;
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
  const naLista = useFindMember()(communityId, identityId);
  const deFora = usePessoaDeFora(communityId, identityId, naLista === undefined);
  const member = naLista ?? deFora?.pessoa;
  const timeout = useTimeoutDe(communityId, identityId);
  // Sem a lista na mão não dá para dizer que a pessoa saiu dela.
  const listaChegou = useCommunityStore((state) => state.remote.membersByCommunity[communityId] !== undefined);
  const roles = useCommunityStore(
    useShallow((state) =>
      selectMemberRoleIds(state, communityId, identityId)
        .map((roleId) => selectRole(state, roleId))
        .filter((role): role is Role => role !== undefined)
        .sort((a, b) => b.position - a.position),
    ),
  );

  const openAccountSettings = useUiStore((state) => state.openAccountSettings);
  const localMemberId = useLocalMemberId(communityId);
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
  async function escrever(acao: () => Promise<void>): Promise<void> {
    setRecusa(null);
    try {
      await acao();
      await sincronizarMembros(communityId);
    } catch (e) {
      const code = codigoDoErro(e);
      setRecusa(
        // R-26 — aqui o limite é o de cargos da pessoa, e não o da comunidade.
        code === "E_LIMIT_EXCEEDED"
          ? "Esta pessoa já tem o máximo de cargos. Retire um para dar outro."
          : motivoDaRecusa(code),
      );
    }
  }

  if (!member) return null;

  const label = rotuloDoMembro(member);
  // O `localId` do voiceStore só vale dentro de uma chamada; aqui a pergunta é
  // sobre identidade na comunidade, não sobre a chamada.
  const isOwnProfile = identityId === localMemberId;

  return (
    <Popover anchor={anchor} onClose={onClose} label={`Perfil de ${label}`}>
      <div className="flex flex-col gap-3 p-4">
        <ProfileHeader color={member.avatarColor} rgb={member.avatarRgb}>
          <Avatar
            // O rótulo, e não o nome: as iniciais são as mesmas da linha que abriu o cartão.
            name={label}
            color={member.avatarColor}
            rgb={member.avatarRgb}
            imageId={member.avatarImageId}
            size="lg"
            presence={naLista?.presence}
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
              {member.handle}
              {naLista !== undefined && ` · ${PRESENCE_LABEL[naLista.presence]}`}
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

        {naLista === undefined && listaChegou && (
          <p className="flex items-start gap-2 text-body text-text-secondary">
            <UserRoundX size={16} strokeWidth={2} aria-hidden="true" className="mt-0.5 shrink-0 text-text-tertiary" />
            {isOwnProfile
              ? "Você não faz mais parte desta comunidade"
              : member.banned
                ? "Esta pessoa foi banida desta comunidade"
                : "Esta pessoa não faz mais parte desta comunidade"}
          </p>
        )}

        {recusa !== null && (
          // Presa ao topo: num cartão rolado até os cargos, a recusa nascia fora da vista.
          <p role="alert" className="sticky top-4 z-10 rounded-md border border-feedback-danger/40 bg-surface-primary p-2 text-meta text-feedback-danger">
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

        {naLista !== undefined && (
          <p className="text-meta text-text-secondary">
            Entrou em {formatDate(new Date(naLista.joinedAt))}
          </p>
        )}

        {naLista !== undefined && timeout !== undefined && (
          <p className="flex items-center gap-1.5 text-meta text-text-secondary">
            <Timer size={14} strokeWidth={2} aria-hidden="true" className="shrink-0 text-text-tertiary" />
            Em timeout até {formatAte(new Date(timeout.until))}
          </p>
        )}

        {/*
          U-33 (emenda de 2026-12-10) — a conversa direta a partir da comunidade. É a única
          ação do popover que leva a outra tela, e a exceção é do próprio ato: falar com a
          pessoa é ir até a conversa (§8 1.4, emenda da mesma data). Pedir passa por
          confirmação, feita com os dados de membro; o que já existe só abre.
        */}
        {conversa !== null && (naLista !== undefined || conversa.tipo === "abrir") && (
          <div className="flex flex-col gap-1 border-t border-border-subtle pt-3">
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

        {/* Conversar, ajustar a chamada, e só então moderar: do que se usa sempre ao que se usa pouco. */}
        {inCall && <ProfileCallActions communityId={communityId} identityId={identityId} onClose={onClose} />}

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
          U-35 — "Trocar de conta" leva à seção "Contas neste computador" (3.1). É uma entrada,
          e não um ícone novo na barra de usuário: trocar fecha a conta aberta, e quem decide
          isso o faz vendo a lista e o que cada troca custa.
        */}
        {isOwnProfile && ponteDeContas() !== null && (
          <div className="flex flex-col gap-3 border-t border-border-subtle pt-3">
            <Button
              variant="secondary"
              size="sm"
              fullWidth
              onClick={() => {
                openAccountSettings("contas");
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
          banivelDeFora={deFora?.banivel === true}
          escrever={escrever}
          onClose={onClose}
        />

      </div>
    </Popover>
  );
}
