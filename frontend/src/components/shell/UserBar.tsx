import { useState } from "react";
import { HeadphoneOff, Headphones, Mic, MicOff, Settings } from "lucide-react";
import { cn } from "../../lib/cn";
import { Avatar } from "../ui/Avatar";
import { Tooltip } from "../ui/Tooltip";
import { PRESENCE_LABEL } from "../../lib/avatar";
import { ProfilePopover } from "../../features/members/ProfilePopover";
import { useControlesNaGrade } from "../../features/voice/controlesNaGrade";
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
   * Hub vazio (0.2): não há lista de canais nem de conversas acima da barra,
   * então ela vai para o pé do rail, na largura dele, e empilha o que mostrava
   * em fileira.
   */
  compacta?: boolean;
}

/**
 * §8, 1.1 — barra de usuário, embaixo da lista de canais e da largura dela. Com o painel da
 * chamada, é o rodapé da lista: da cor dela, separado só por uma linha fina em cima.
 * Na cor do rail, ela lia como um bloco solto que cortava a lista.
 *
 * É a superfície permanente da identidade local: quem eu sou, como estou
 * aparecendo e os dois controles de áudio. Os dois valem **fora** da chamada
 * (preferência persistida no `voiceStore`) — sem isso, "entrar já mudo" não
 * existiria e o único lugar para desligar o microfone seria uma chamada em
 * curso.
 *
 * Substitui o avatar do rodapé do rail como porta de 3.1: o avatar sozinho
 * não dizia nome nem presença, e duas portas para a mesma tela na mesma
 * coluna seriam ruído.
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
  const inVoice = useVoiceStore((state) => state.channelId !== null);
  const voiceChannelId = useVoiceStore((state) => state.channelId);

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
  const desmutarBloqueado = voiceChannelId !== null && !podeTransmitir && muted;

  const naGrade = useControlesNaGrade();
  const [profile, setProfile] = useState<DOMRect | null>(null);

  if (!identity) return null;

  return (
    <div
      className={cn(
        "flex shrink-0",
        compacta
          ? "w-18 flex-col items-center gap-1 bg-surface-app px-2 py-2"
          : // A altura da barra da grade. A engrenagem fica no eixo do botão de sair.
            "h-16 items-center border-t border-border-subtle bg-surface-sidebar pr-2 pl-1 tablet:pr-3.5",
        className,
      )}
    >
      {/*
        O bloco todo abre o popover do próprio perfil (§8, 1.4): presença,
        apelido e o caminho para 3.1 já moram lá. A engrenagem continua indo
        direto, para quem quer as configurações e não o perfil.
      */}
      <Tooltip
        label={identity.displayName}
        soSeCortado
        side="top"
        className={compacta ? "shrink-0" : "min-w-0 flex-1"}
      >
        <button
          type="button"
          onClick={(event) => {
            // Sem comunidade (Hub vazio) não há popover de membro para abrir, e o clique não
            // fazia nada: vai direto para 3.1, o mesmo destino que o popover ofereceria.
            if (!activeCommunityId) {
              openAccountSettings();
              return;
            }
            setProfile(event.currentTarget.getBoundingClientRect());
          }}
          aria-haspopup="dialog"
          className={cn(
            "flex items-center rounded-md p-1 text-left",
            "transition-colors duration-(--duration-fast) ease-out",
            "hover:bg-surface-primary active:bg-surface-elevated",
            !compacta && "w-full min-w-0 gap-2",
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
          {/* No rail recolhido o nome não cabe em 72px — quem o diz é o tooltip
              do avatar e o popover que este botão abre. */}
          <span className={cn("flex min-w-0 flex-col", compacta && "sr-only")}>
            <span data-nome className="truncate text-body-emphasis text-text-primary">
              {identity.displayName}
            </span>
            <span className="truncate text-meta text-text-tertiary">
              {PRESENCE_LABEL[identity.presence]}
            </span>
          </span>
        </button>
      </Tooltip>

      {/* Com a grade aberta, os três estão na barra dela: aqui ficam só quem eu sou e como apareço. */}
      {!naGrade && (
        <div className={cn("flex shrink-0 tablet:gap-1.5", compacta ? "flex-col" : "ml-1")}>
          <Control
            label={
              (desmutarBloqueado
                ? "Aguardando vez ou sem permissão de fala neste canal"
                : muted
                  ? "Ativar microfone"
                  : "Silenciar microfone") +
              (erroDeMicrofone !== null ? ` — ${erroDeMicrofone}` : "")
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
          <Control
            label="Configurações de conta"
            onClick={() => openAccountSettings()}
            icon={<Settings size={18} strokeWidth={2} aria-hidden="true" />}
          />
        </div>
      )}

      {/*
        O popover é do meu perfil NESTA comunidade — apelido é por comunidade
        (§2, Member). Sem comunidade ativa (Hub vazio) não há membro para
        mostrar, e o caminho continua sendo a engrenagem.
      */}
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
