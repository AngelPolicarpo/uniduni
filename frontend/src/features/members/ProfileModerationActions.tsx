import { useState } from "react";
import { Ban, Check, ChevronDown, Timer, TimerOff, UserMinus, UserRoundCog } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Spinner } from "../../components/ui/Spinner";
import { cn } from "../../lib/cn";
import { corDoCargoComoFundo } from "../../lib/role";
import { api } from "../../ipc/api";
import {
  selectLocalTopPosition,
  selectMemberRoleIds,
  useCommunityStore,
  useLocalMemberId,
  useRoles,
} from "../../store/communityStore";
import {
  ModerationDialog,
  type ModerationKind,
} from "../moderation/ModerationDialog";
import { removerTimeout } from "../moderation/removerTimeout";
import { useTimeoutDe } from "../../store/moderationStore";
import { useEscritaNaComunidade, useModeracaoDe } from "./useModeracaoDe";

export interface ProfileModerationActionsProps {
  communityId: string;
  identityId: string;
  targetLabel: string;
  /** Quem já saiu e ainda posso banir. */
  banivelDeFora?: boolean;
  /** Envia a op e trata a recusa — vem do popover, que mostra o aviso. */
  escrever: (acao: () => Promise<void>) => void | Promise<void>;
  onClose: () => void;
}

/**
 * Ações condicionais à permissão (§8, 1.4 · §10). Item que a permissão ou a
 * hierarquia não autoriza não aparece — nunca aparece desabilitado (§15).
 *
 * A checagem inteira mora aqui: quem monta o popover não precisa saber quais
 * permissões existem para decidir se a seção sai na tela.
 */
export function ProfileModerationActions({
  communityId,
  identityId,
  targetLabel,
  banivelDeFora,
  escrever,
  onClose,
}: ProfileModerationActionsProps) {
  const posso = useModeracaoDe(communityId, identityId, banivelDeFora);
  const emTimeout = useTimeoutDe(communityId, identityId) !== undefined;
  const { motivo: semHost } = useEscritaNaComunidade(communityId);

  const communityRoles = useRoles(communityId);
  const assignedRoleIds = useCommunityStore((state) =>
    selectMemberRoleIds(state, communityId, identityId).join("|"),
  );
  const localMemberId = useLocalMemberId(communityId);
  // `topRank(autor)` de §9.3: cargo com `rank ≥` o meu é `E_HIERARCHY` por R-4, então não é
  // oferecido. O cargo Fundador sai antes disso, por `E_FOUNDER_IMMUTABLE`.
  const minhaPosicao = useCommunityStore((state) =>
    selectLocalTopPosition(state, communityId),
  );

  const [assigning, setAssigning] = useState(false);
  /** O cargo cuja mudança ainda não voltou. */
  const [mudando, setMudando] = useState<string | null>(null);
  const [moderation, setModeration] = useState<ModerationKind | null>(null);
  const [removendo, setRemovendo] = useState(false);

  const assigned = assignedRoleIds === "" ? [] : assignedRoleIds.split("|");
  // Conjunto: a lista de cargos atribuídos é consultada uma vez por cargo da comunidade.
  const atribuidos = new Set(assigned);

  // O comando leva a lista inteira de cargos: uma segunda mudança antes da resposta sairia sem a
  // primeira, e a desfazia.
  async function alternarCargo(roleId: string) {
    if (mudando !== null) return;
    setMudando(roleId);
    const roleIds = atribuidos.has(roleId) ? assigned.filter((id) => id !== roleId) : [...assigned, roleId];
    await escrever(async () => {
      await api.memberSetRoles({ communityId, targetKey: identityId, roleIds });
    });
    setMudando(null);
  }

  async function tirarTimeout() {
    setRemovendo(true);
    await removerTimeout(communityId, identityId, targetLabel);
    setRemovendo(false);
  }

  if (!(posso.cargos || posso.timeout || posso.expulsar || posso.banir)) return null;

  return (
    <>
      <div className="flex flex-col gap-2 border-t border-border-subtle pt-3">
        {semHost !== null && <p className="text-meta text-text-tertiary">A moderação {semHost}.</p>}

        {posso.cargos && (
          <>
            <Button
              variant="secondary"
              size="sm"
              fullWidth
              disabled={semHost !== null}
              leadingIcon={<UserRoundCog size={15} aria-hidden="true" />}
              trailingIcon={<ChevronDown aria-hidden="true" size={15} className={cn("transition-transform", assigning && "rotate-180")} />}
              aria-expanded={assigning}
              onClick={() => setAssigning((open) => !open)}
            >
              Atribuir cargo
            </Button>

            {assigning && semHost === null && (
              <ul aria-label="Cargos disponíveis" className="flex flex-col gap-1 rounded-lg bg-surface-sidebar p-1">
                {communityRoles
                  .filter(
                    (role) =>
                      !role.isFounder &&
                      // O cargo base é de todo mundo (R-3): não se atribui nem se retira.
                      !role.isDefault &&
                      minhaPosicao > role.position,
                  )
                  .map((role) => {
                    const has = atribuidos.has(role.id);
                    return (
                      <li key={role.id}>
                        <button
                          type="button"
                          aria-pressed={has}
                          // `aria-disabled`, e não `disabled`, que tiraria o foco de quem usa teclado.
                          aria-disabled={mudando !== null}
                          aria-busy={mudando === role.id}
                          onClick={() => void alternarCargo(role.id)}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-body",
                            "aria-disabled:cursor-default",
                            "transition-colors duration-(--duration-fast) ease-out",
                            has
                              ? "bg-accent-muted-bg text-text-primary"
                              : "text-text-secondary hover:bg-surface-primary",
                          )}
                        >
                          <span
                            className={cn(
                              "size-2 shrink-0 rounded-full",
                              corDoCargoComoFundo(role).className,
                            )}
                            style={corDoCargoComoFundo(role).style}
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {role.name || "Cargo sem nome"}
                          </span>
                          {mudando === role.id ? (
                            <Spinner label="Gravando" />
                          ) : (
                            has && <Check size={16} strokeWidth={2} aria-hidden="true" />
                          )}
                        </button>
                      </li>
                    );
                  })}
              </ul>
            )}
          </>
        )}

        {posso.timeout && (
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            disabled={semHost !== null}
            loading={removendo}
            leadingIcon={emTimeout ? <TimerOff size={15} aria-hidden="true" /> : <Timer size={15} aria-hidden="true" />}
            onClick={() => (emTimeout ? void tirarTimeout() : setModeration("timeout"))}
          >
            {emTimeout ? "Remover timeout" : "Aplicar timeout"}
          </Button>
        )}
        {(posso.expulsar || posso.banir) && (
          <div className="flex gap-2">
            {posso.expulsar && (
              <Button
                variant="ghost"
                className="flex-1 enabled:text-feedback-danger! enabled:hover:bg-feedback-danger/10!"
                size="sm"
                disabled={semHost !== null}
                leadingIcon={<UserMinus size={15} aria-hidden="true" />}
                onClick={() => setModeration("kick")}
              >
                Expulsar
              </Button>
            )}
            {posso.banir && (
              <Button
                variant="ghost"
                className="flex-1 enabled:text-feedback-danger! enabled:hover:bg-feedback-danger/10!"
                size="sm"
                disabled={semHost !== null}
                leadingIcon={<Ban size={15} aria-hidden="true" />}
                onClick={() => setModeration("ban")}
              >
                Banir
              </Button>
            )}
          </div>
        )}
      </div>

      {moderation && (
        <ModerationDialog
          kind={moderation}
          communityId={communityId}
          targetId={identityId}
          targetLabel={targetLabel}
          byId={localMemberId}
          onClose={() => setModeration(null)}
          onApplied={onClose}
        />
      )}
    </>
  );
}
