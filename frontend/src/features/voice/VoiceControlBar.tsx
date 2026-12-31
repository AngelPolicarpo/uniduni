import { useEffect, useState } from "react";
import {
  Circle,
  Monitor,
  MonitorUp,
  PhoneOff,
  Square,
  Video,
  VideoOff,
} from "lucide-react";
import { cn } from "../../lib/cn";
import { Tooltip } from "../../components/ui/Tooltip";
import {
  gravacaoEmCurso,
  gravacaoSuportada,
  iniciarGravacao,
  pararGravacao,
} from "../../live/gravacao";
import { useVoiceStore } from "../../store/voiceStore";
import { MusicaQuickControls } from "./MusicaQuickControls";
import { useToastStore } from "../../store/toastStore";
import type { Channel, VoiceParticipant } from "../../domain/types";

interface ControlProps {
  label: string;
  icon: React.ReactNode;
  onClick?: () => void;
  pressed?: boolean;
  tone?: "default" | "warning" | "danger";
  inert?: boolean;
}

/**
 * Botão da barra de controles (§5.7: ícones de 24px nas ações primárias da
 * chamada). Sempre com nome acessível — o ícone sozinho não nomeia nada.
 */
function Control({
  label,
  icon,
  onClick,
  pressed,
  tone = "default",
  inert = false,
}: ControlProps) {
  return (
    <Tooltip label={label} side="top">
      <button
        type="button"
        onClick={inert ? undefined : onClick}
        aria-pressed={pressed}
        aria-disabled={inert || undefined}
        className={cn(
          "grid size-11 place-items-center rounded-full border border-border-subtle",
          "transition-colors duration-(--duration-fast) ease-out",
          tone === "danger"
            ? "bg-feedback-danger text-surface-app hover:brightness-110"
            : tone === "warning"
              ? "bg-feedback-danger/15 text-feedback-danger hover:bg-feedback-danger/25"
              : pressed
                ? "border-accent-default/30 bg-accent-muted-bg text-accent-readable hover:bg-accent-default/25"
                : "bg-surface-elevated text-text-secondary hover:bg-border-strong hover:text-text-primary",
          inert && "cursor-not-allowed text-text-disabled",
        )}
      >
        {icon}
        <span className="sr-only">{label}</span>
      </button>
    </Tooltip>
  );
}

export interface VoiceControlBarProps {
  channel: Channel;
  local: VoiceParticipant | undefined;
  canShareScreen: boolean;
  sharing: boolean;
  onChooseSource: () => void;
  onLeave: () => void;
}

/** A gravação continua em live/gravacao.ts quando a chamada é recolhida. */
function BotaoDeGravacao({ channel }: { channel: Channel }) {
  const [gravando, setGravando] = useState(gravacaoEmCurso);
  useEffect(() => {
    setGravando(gravacaoEmCurso());
  }, []);
  const showToast = useToastStore((state) => state.showToast);
  return (
    <Control
      label={gravando ? "Parar e salvar gravação" : "Gravar a chamada neste computador"}
      pressed={gravando}
      tone={gravando ? "warning" : "default"}
      onClick={() => {
        if (gravando) {
          void pararGravacao().then((blob) => {
            setGravando(false);
            if (blob === null || blob.size === 0) {
              showToast("A gravação não gerou arquivo.", "error");
              return;
            }
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `comunidade-${channel.name}-${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}.webm`;
            a.click();
            // O Chromium resolve o blob depois do clique. Dê tempo ao download.
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
            showToast("Gravação salva", "success");
          });
          return;
        }
        const comecou = iniciarGravacao(() => useVoiceStore.getState().consultarFluxos() ?? []);
        setGravando(comecou);
        showToast(
          comecou
            ? "Gravando a chamada neste computador"
            : "Ainda não há áudio da chamada para gravar.",
          comecou ? "info" : "error",
        );
      }}
      icon={
        gravando ? (
          <Square size={22} strokeWidth={2} aria-hidden="true" />
        ) : (
          // O círculo vazio não dizia nada: com o miolo cheio é o símbolo de gravar.
          <Circle size={22} strokeWidth={2} aria-hidden="true">
            <circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none" />
          </Circle>
        )
      }
    />
  );
}

/** A ordem no teclado segue a prioridade das ações em cada modo de fala. */
export function VoiceControlBar({
  channel,
  local,
  canShareScreen,
  sharing,
  onChooseSource,
  onLeave,
}: VoiceControlBarProps) {
  const toggleCamera = useVoiceStore(s => s.toggleCamera);
  const cameraPendente = useVoiceStore(s => s.cameraPendente);
  const stopShare = useVoiceStore(s => s.stopShare);
  const karaoke = channel.speechMode === "queue";
  const comMusica = useVoiceStore(s => s.musicaAtiva || s.musicaPendente);
  const Camera = local?.cameraOn ? Video : VideoOff;
  const Tela = sharing ? Monitor : MonitorUp;

  const imagem = (
    <>
      <Control
        label={cameraPendente ? "Ligando câmera…" : local?.cameraOn ? "Desligar câmera" : "Ligar câmera"}
        pressed={local?.cameraOn}
        inert={cameraPendente}
        onClick={toggleCamera}
        icon={<Camera size={24} aria-hidden="true" />}
      />
      {(canShareScreen || sharing) && (
        <Control
          label={sharing ? "Parar compartilhamento" : "Compartilhar tela"}
          pressed={sharing}
          onClick={() => sharing ? stopShare() : onChooseSource()}
          icon={<Tela size={24} aria-hidden="true" />}
        />
      )}
    </>
  );
  // Quem perdeu a permissão ainda precisa conseguir parar uma captura já iniciada.
  const som = (
    <>
      {(canShareScreen || comMusica) && <MusicaQuickControls karaoke={karaoke} />}
      {gravacaoSuportada() && <BotaoDeGravacao channel={channel} />}
    </>
  );

  return (
    <div role="group" aria-label="Controles da chamada" className={cn(
      "flex min-h-16 shrink-0 flex-wrap items-center justify-center gap-2 border-t border-border-subtle px-2 py-2",
      "max-[380px]:gap-1 max-[380px]:px-1",
    )}>
      {karaoke ? som : imagem}
      {karaoke ? imagem : som}
      <Control
        label="Sair da chamada"
        tone="danger"
        onClick={onLeave}
        icon={<PhoneOff size={24} aria-hidden="true" />}
      />
    </div>
  );
}
