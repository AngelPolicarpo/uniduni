import { Hash, Plus, Volume2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../ui/Button";
import { Tooltip } from "../ui/Tooltip";
import { CopiaDivergente } from "../../features/channel/CopiaDivergente";
import { ModoHistorico } from "../../features/moderation/ModoHistorico";
import { useCommunityStore, useHasPermission } from "../../store/communityStore";
import { useHostStatus } from "../../store/connectionStore";
import { useUiStore } from "../../store/uiStore";
import type { Community } from "../../domain/types";
import { ehHistorica, estruturaLida, motivoSemEstrutura, textoSemCanal } from "./estadoDaComunidade";

export interface SemCanalDeTextoProps {
  community: Community;
  /** A grade de voz está aberta por cima (o mesmo de `ChannelView`). */
  inerte?: boolean;
  className?: string;
}

/**
 * §8 1.1 — a área de conteúdo da comunidade sem canal de texto: só voz, ou os canais ainda
 * não chegaram. Ela ficava preta, sem dizer por quê; e na comunidade encerrada, banida ou
 * bifurcada iam junto o aviso e os botões dela, que só existiam dentro de um canal.
 */
export function SemCanalDeTexto({ community, inerte = false, className }: SemCanalDeTextoProps) {
  const hostStatus = useHostStatus(community);
  const temSala = useCommunityStore((state) =>
    Object.values(state.remote.channels).some((c) => c.communityId === community.id && c.type === "voice"),
  );
  const gerencia = useHasPermission(community.id, "manage_channels");
  const openChannelDialog = useUiStore((state) => state.openChannelDialog);

  const historica = ehHistorica(community);
  const podeCriar = gerencia && !historica;
  const { titulo, texto } = textoSemCanal({ temSala, podeCriar, historica, hostStatus });
  const Icone = temSala ? Volume2 : Hash;
  const criar = (
    <Button
      variant={temSala ? "secondary" : "primary"}
      leadingIcon={<Plus size={16} aria-hidden="true" />}
      disabled={hostStatus !== "online"}
      onClick={() => openChannelDialog({ kind: "create-channel" })}
    >
      Criar canal de texto
    </Button>
  );

  return (
    <section
      inert={inerte}
      aria-label={community.name}
      className={cn("flex min-w-0 flex-1 flex-col bg-surface-primary", className)}
    >
      <ModoHistorico community={community} />
      {!historica && hostStatus === "forked" && <CopiaDivergente community={community} />}

      {/* Antes da primeira leitura não há o que afirmar: a lista ao lado mostra que carrega. */}
      {estruturaLida(community) && (
        <div className="flex min-h-0 flex-1 overflow-y-auto">
          <div className="empty-conversation m-auto flex w-full max-w-xl flex-col items-center px-6 py-8 text-center">
            <span
              className="grid size-16 place-items-center rounded-2xl border border-accent-readable/20 bg-accent-muted-bg text-accent-readable"
              aria-hidden="true"
            >
              <Icone size={32} strokeWidth={1.5} />
            </span>
            <h2 className="mt-5 text-heading-1 text-balance text-text-primary">{titulo}</h2>
            <p className="mt-2 max-w-[420px] text-body text-pretty text-text-secondary">{texto}</p>
            {podeCriar && (
              <div className="mt-5">
                {hostStatus === "online" ? (
                  criar
                ) : (
                  <Tooltip label={motivoSemEstrutura(community, hostStatus)} side="bottom">
                    {criar}
                  </Tooltip>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
