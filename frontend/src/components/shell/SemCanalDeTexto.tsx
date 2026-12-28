import { Hash, Plus, Volume2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../ui/Button";
import { Tooltip } from "../ui/Tooltip";
import { AvisoDaLigacao } from "../../features/channel/AvisoDaLigacao";
import { EntrandoNaComunidade } from "../../features/invites/EntrandoNaComunidade";
import { ModoHistorico } from "../../features/moderation/ModoHistorico";
import { motivoParada } from "../../live/recusas";
import { useCommunityStore, useHasPermission } from "../../store/communityStore";
import { useUiStore } from "../../store/uiStore";
import type { Community } from "../../domain/types";
import { ehHistorica, estruturaLida, textoSemCanal } from "./estadoDaComunidade";

export interface SemCanalDeTextoProps {
  community: Community;
  /** A grade de voz está aberta por cima (o mesmo de `ChannelView`). */
  inerte?: boolean;
  className?: string;
}

/**
 * §8 1.1 — a área de conteúdo da comunidade sem canal de texto: só voz, ou ainda se está
 * entrando nela. O cabeçalho da encerrada, os avisos e os botões deles vêm junto.
 */
export function SemCanalDeTexto({ community, inerte = false, className }: SemCanalDeTextoProps) {
  const temSala = useCommunityStore((state) =>
    Object.values(state.remote.channels).some((c) => c.communityId === community.id && c.type === "voice"),
  );
  const gerencia = useHasPermission(community.id, "manage_channels");
  const openChannelDialog = useUiStore((state) => state.openChannelDialog);

  const historica = ehHistorica(community);
  const podeCriar = gerencia && !historica;
  const parada = motivoParada(community);
  const { titulo } = textoSemCanal({ temSala, historica });
  const Icone = temSala ? Volume2 : Hash;
  const criar = (
    <Button
      variant={temSala ? "secondary" : "primary"}
      leadingIcon={<Plus size={16} aria-hidden="true" />}
      disabled={parada !== null}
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
      <AvisoDaLigacao community={community} />
      {!historica && community.connection.status === "joining" && <EntrandoNaComunidade community={community} />}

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
            {podeCriar && (
              <div className="mt-5">
                {parada === null ? (
                  criar
                ) : (
                  <Tooltip label={parada} side="bottom">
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
