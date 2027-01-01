import { lazy, Suspense, useState } from "react";
import { Eye, EyeOff, Maximize2, Minimize2, Settings2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/Button";
import { Popover } from "../../components/ui/Popover";
import { useVoiceStore, type ActiveShare } from "../../store/voiceStore";
import { VolumeDaTransmissao, VolumeDoEnvio } from "./VolumeDaTransmissao";
import type { ControleDeVolume } from "./screenShareHooks";

const TransmissionSettings = lazy(async () => ({
  default: (await import("./TransmissionSettings")).TransmissionSettings,
}));

export interface ShareControlsProps {
  share: ActiveShare;
  isPresenter: boolean;
  aoVivo: boolean;
  oculto: boolean;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  /** Ajustes abertos: enquanto isso os controles não somem. */
  onAjustesChange: (aberto: boolean) => void;
  camada: string;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  som: ControleDeVolume;
}

/**
 * A fileira de ações sobre a imagem (§17.5).
 *
 * **Os controles da transmissão são de quem transmite.** Resolução, taxa de
 * quadros e perfil de qualidade decidem o que sai da máquina do apresentador e
 * quanto do upload dele é consumido; quem assiste não tem como pagar essa conta
 * nem como ver o que está sendo capturado. Quem assiste escolhe o volume local
 * e pode parar de exibir a tela.
 */
export function ShareControls({
  share,
  isPresenter,
  aoVivo,
  oculto,
  fullscreen,
  onToggleFullscreen,
  onAjustesChange,
  camada,
  onPointerEnter,
  onPointerLeave,
  som,
}: ShareControlsProps) {
  const stopShare = useVoiceStore((state) => state.stopShare);
  const alternarVideoRecebido = useVoiceStore(
    (state) => state.alternarVideoRecebido,
  );
  const [ajustes, setAjustes] = useState<DOMRect | null>(null);

  function abrirAjustes(rect: DOMRect | null) {
    setAjustes(rect);
    onAjustesChange(rect !== null);
  }

  return (
    <>
      <div
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        // Com duas telas numa janela pequena os botões não cabem lado a lado: quebram em vez de sair
        // pela esquerda.
        className={cn(
          "absolute right-2 bottom-2 flex max-w-[calc(100%-1rem)] flex-wrap items-center justify-end gap-1.5",
          camada,
        )}
      >
        {isPresenter && aoVivo && share.comAudio && <VolumeDoEnvio aoAbrir={onAjustesChange} />}
        {isPresenter && aoVivo && (
          <Button
            variant="secondary"
            size="sm"
            onClick={(e) => abrirAjustes(ajustes ? null : e.currentTarget.getBoundingClientRect())}
            aria-haspopup="dialog"
            aria-expanded={ajustes !== null}
            leadingIcon={<Settings2 size={16} strokeWidth={2} aria-hidden="true" />}
          >
            Transmissão
          </Button>
        )}

        {!isPresenter && aoVivo && !oculto && (
          <VolumeDaTransmissao {...som} aoAbrir={onAjustesChange} />
        )}

        {!isPresenter && aoVivo && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => alternarVideoRecebido(share.sessionId)}
            aria-pressed={oculto}
            // §17.5 (emenda de 2026-12-07, B37) — ocultar é parar de receber, e quem
            // apresenta vê a audiência real. Quem aperta precisa saber as duas coisas.
            title={
              oculto
                ? "Voltar a receber esta tela"
                : "Você para de receber esta tela e economiza conexão"
            }
            leadingIcon={
              oculto ? (
                <Eye size={16} strokeWidth={2} aria-hidden="true" />
              ) : (
                <EyeOff size={16} strokeWidth={2} aria-hidden="true" />
              )
            }
          >
            {oculto ? "Mostrar vídeo" : "Ocultar vídeo"}
          </Button>
        )}

        <Button
          variant="secondary"
          size="sm"
          onClick={onToggleFullscreen}
          leadingIcon={
            fullscreen ? (
              <Minimize2 size={16} strokeWidth={2} aria-hidden="true" />
            ) : (
              <Maximize2 size={16} strokeWidth={2} aria-hidden="true" />
            )
          }
        >
          {fullscreen ? "Reduzir" : "Tela cheia"}
        </Button>

        {isPresenter && (
          <Button variant="danger" size="sm" onClick={stopShare}>
            Parar compartilhamento
          </Button>
        )}
      </div>

      {ajustes !== null && (
        <Popover
          anchor={ajustes}
          onClose={() => abrirAjustes(null)}
          label="Ajustes da transmissão"
          placement="below"
          width={288}
        >
          <Suspense fallback={<p role="status" className="p-3 text-meta text-text-secondary">Abrindo ajustes…</p>}>
            <TransmissionSettings onClose={() => abrirAjustes(null)} />
          </Suspense>
        </Popover>
      )}
    </>
  );
}
