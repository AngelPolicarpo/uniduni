import { useState } from "react";
import { HeadphoneOff, Headphones, Mic, MicOff, Settings } from "lucide-react";
import { cn } from "../../lib/cn";
import { Avatar } from "../ui/Avatar";
import { Tooltip } from "../ui/Tooltip";
import { PRESENCE_LABEL } from "../../lib/avatar";
import { ProfilePopover } from "../../features/members/ProfilePopover";
import { useDmCallStore } from "../../store/dmCallStore";
import { useIdentityStore } from "../../store/identityStore";
import { useUiStore } from "../../store/uiStore";
import { selectCanTransmitIn, useCommunityStore } from "../../store/communityStore";
import { useSelfAudio, useVoiceStore } from "../../store/voiceStore";

interface ControlProps {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  pressed?: boolean;
  /** Visível e inativo: o modo de fala do canal em chamada não libera o microfone. */
  inert?: boolean;
  /** O dispositivo deste controle caiu (microfone perdido). */
  alerta?: boolean;
}

/**
 * Mudo, ensurdecer e configurações. O estado ligado é vermelho **e** troca o
 * ícone para a versão cortada: §5.4 não aceita cor como pista única.
 */
function Control({ label, icon, onClick, pressed, inert = false, alerta = false }: ControlProps) {
  return (
    <Tooltip label={label} side="top">
      <button
        type="button"
        onClick={inert ? undefined : onClick}
        aria-pressed={pressed}
        aria-haspopup={pressed === undefined ? "dialog" : undefined}
        aria-label={label}
        aria-disabled={inert || undefined}
        className={cn(
          // No Mobile os 6px entre fundos fazem parte dos alvos de 44px, poupando espaço para o nome.
          "grid size-11 shrink-0 place-items-center rounded-lg border-3 border-transparent bg-clip-padding",
          "tablet:size-7 tablet:rounded-md tablet:border-0",
          "transition-colors duration-(--duration-fast) ease-out",
          inert
            ? "cursor-not-allowed text-text-disabled"
            : pressed
              ? "text-feedback-danger hover:bg-feedback-danger/10 active:bg-feedback-danger/20"
              : "text-text-secondary hover:bg-surface-primary hover:text-text-primary active:bg-surface-elevated",
          alerta && "relative",
        )}
      >
        {icon}
        {/* O alerta é forma, não só cor (§5.4): um ponto no canto, e o rótulo diz o porquê. */}
        {alerta && (
          <span
            aria-hidden="true"
            className="absolute top-1 right-1 size-2 rounded-full bg-feedback-warning ring-2 ring-surface-sidebar"
          />
        )}
      </button>
    </Tooltip>
  );
}

export interface UserBarProps {
  className?: string;
  /**
   * No Hub vazio (0.2), o avatar fica no pé do rail e abre as configurações.
   * Os controles de áudio só aparecem durante uma chamada.
   */
  compacta?: boolean;
}

/**
 * §8, 1.1 — barra de usuário, embaixo da lista de canais e da largura dela. Com o painel da
 * chamada, é o rodapé da lista: da cor dela, separado só por uma linha fina em cima.
 * Na cor do rail, ela lia como um bloco solto que cortava a lista.
 *
 * Nas listas de canais e conversas, os controles de áudio também valem fora
 * da chamada. A preferência no `voiceStore` permite entrar com o microfone mudo.
 */
export function UserBar({ className, compacta = false }: UserBarProps) {
  const identity = useIdentityStore((state) => state.identity);
  const openAccountSettings = useUiStore((state) => state.openAccountSettings);
  const activeCommunityId = useCommunityStore(
    (state) => state.activeCommunityId,
  );
  const { muted, deafened } = useSelfAudio();
  const toggleMute = useVoiceStore((state) => state.toggleMute);
  const erroDeMicrofone = useVoiceStore((state) => state.erroDeMicrofone);
  const toggleDeafen = useVoiceStore((state) => state.toggleDeafen);
  const voiceChannelId = useVoiceStore((state) => state.channelId);
  const inVoice = voiceChannelId !== null;
  const emChamadaDireta = useDmCallStore(
    (state) => state.estado === "chamando" || state.estado === "na-chamada",
  );

  // §17.4 (emenda de 2026-08-28) — fora de chamada, o mute é preferência local e sempre
  // vale. Em chamada, o modo de fala do canal (§6.6) gateia DESMUTAR: quem não tem
  // direito de transmissão fica com o botão visível e inativo, com o porquê no rótulo.
  const titularDaFila = useVoiceStore((state) =>
    voiceChannelId !== null && state.fila?.channelId === voiceChannelId
      ? state.fila.turn?.keyHex ?? null
      : null,
  );
  const podeTransmitir = useCommunityStore((state) =>
    voiceChannelId ? selectCanTransmitIn(state, voiceChannelId, titularDaFila) : true,
  );
  const naFila = useCommunityStore((state) =>
    voiceChannelId !== null && state.remote.channels[voiceChannelId]?.speechMode === "queue",
  );
  const desmutarBloqueado = !podeTransmitir && (muted || naFila);

  const mostrarAudio = !compacta || inVoice || emChamadaDireta;
  const [profile, setProfile] = useState<DOMRect | null>(null);

  if (!identity) return null;

  const avatarAbreConta = (compacta && !inVoice) || !activeCommunityId;
  const dica = compacta && avatarAbreConta ? `${identity.displayName} · Configurações de conta` : identity.displayName;

  return (
    <div
      className={cn(
        "flex shrink-0",
        compacta
          ? "w-18 flex-col items-center gap-1 bg-surface-app px-2 pt-2 pb-3"
          : "h-16 items-center border-t border-border-subtle bg-surface-sidebar pr-2 pl-1 tablet:pr-3.5",
        className,
      )}
    >
      <Tooltip
        label={dica}
        soSeCortado={!compacta}
        side={compacta ? "right" : "top"}
        className={compacta ? "shrink-0" : "min-w-0 flex-1"}
      >
        <button
          type="button"
          onClick={(event) => {
            if (avatarAbreConta) {
              openAccountSettings();
              return;
            }
            setProfile(event.currentTarget.getBoundingClientRect());
          }}
          aria-haspopup="dialog"
          aria-label={compacta ? dica : undefined}
          aria-description={compacta ? PRESENCE_LABEL[identity.presence] : undefined}
          className={cn(
            "flex items-center text-left",
            "transition-colors duration-(--duration-fast) ease-out",
            "hover:bg-surface-primary active:bg-surface-elevated",
            compacta ? "size-11 justify-center rounded-full" : "w-full min-w-0 gap-2 rounded-md p-1",
          )}
        >
          <Avatar
            name={identity.displayName}
            color={identity.avatarColor}
            rgb={identity.avatarRgb}
            imageId={identity.avatarImageId}
            size="md"
            presence={identity.presence}
            presenceRingClass={compacta ? "border-surface-app" : "border-surface-sidebar"}
          />
          {!compacta && (
            <span className="flex min-w-0 flex-col">
              <span data-nome className="truncate text-body-emphasis text-text-primary">
                {identity.displayName}
              </span>
              <span className="truncate text-meta text-text-tertiary">
                {PRESENCE_LABEL[identity.presence]}
              </span>
            </span>
          )}
        </button>
      </Tooltip>

      {mostrarAudio && (
        <div role="group" aria-label="Controles do usuário"
          className={cn("flex shrink-0 tablet:gap-1.5", compacta ? "flex-col" : "ml-1")}>
          <Control
            label={
              (desmutarBloqueado
                ? naFila ? "Aguardando sua vez na fila" : "Você não pode falar agora neste canal"
                : muted
                  ? "Ativar microfone"
                  : "Silenciar microfone") +
              (erroDeMicrofone !== null ? `. ${erroDeMicrofone}` : "")
            }
            alerta={erroDeMicrofone !== null}
            pressed={muted}
            inert={desmutarBloqueado}
            onClick={toggleMute}
            icon={
              muted ? (
                <MicOff size={18} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Mic size={18} strokeWidth={2} aria-hidden="true" />
              )
            }
          />
          <Control
            label={deafened ? "Reativar áudio" : "Ensurdecer"}
            pressed={deafened}
            onClick={toggleDeafen}
            icon={
              deafened ? (
                <HeadphoneOff size={18} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Headphones size={18} strokeWidth={2} aria-hidden="true" />
              )
            }
          />
          {(!compacta || inVoice) && (
            <Control
              label="Configurações de conta"
              onClick={() => openAccountSettings()}
              icon={<Settings size={18} strokeWidth={2} aria-hidden="true" />}
            />
          )}
        </div>
      )}

      {/* O apelido do perfil pertence à comunidade ativa (§2, Member). */}
      {profile && activeCommunityId && (
        <ProfilePopover
          communityId={activeCommunityId}
          identityId={identity.id}
          anchor={profile}
          onClose={() => setProfile(null)}
          inCall={inVoice}
        />
      )}
    </div>
  );
}
