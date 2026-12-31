import { useRef, useState } from "react";
import { Volume1, Volume2, VolumeX } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Popover } from "../../components/ui/Popover";
import { Slider } from "../../components/ui/Slider";
import { somEnviado, VOLUME_MAXIMO } from "../../live/ganho";
import { telaDoApresentador } from "../../live/telaStreams";
import type { ControleDeVolume } from "./screenShareHooks";

type AoAbrir = { aoAbrir?: (aberto: boolean) => void };

export function VolumeDoEnvio({ aoAbrir }: AoAbrir) {
  const som = somEnviado(telaDoApresentador());
  const [volume, mostrar] = useState(som?.volume ?? 100);
  if (!som) return null;
  return (
    <VolumeDaTransmissao
      envio
      volume={volume}
      definir={(v) => { som.ajustar(v); mostrar(som.volume); }}
      aoAbrir={aoAbrir}
    />
  );
}

export function VolumeDaTransmissao({
  volume, definir, nome, aviso, aoAbrir, envio = false,
}: ControleDeVolume & AoAbrir & { envio?: boolean }) {
  const [ancora, posicionar] = useState<DOMRect | null>(null);
  const anterior = useRef(100);
  const Icone = aviso || !volume ? VolumeX : volume < 60 ? Volume1 : Volume2;
  const rotulo = envio ? "Volume enviado com a tela" : `Volume da transmissão de ${nome}`;

  function abrir(rect: DOMRect | null) {
    posicionar(rect);
    aoAbrir?.(rect !== null);
  }

  function ajustar(v: number) {
    if (volume > 0) anterior.current = volume;
    definir(v);
  }

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        aria-label={rotulo}
        title={aviso ?? rotulo}
        aria-haspopup="dialog"
        aria-expanded={ancora !== null}
        onClick={(e) => abrir(ancora ? null : e.currentTarget.getBoundingClientRect())}
        leadingIcon={<Icone size={16} aria-hidden="true" />}
      >
        <span className="tabular-nums">{volume}%</span>
      </Button>
      {ancora && (
        <Popover anchor={ancora} onClose={() => abrir(null)} label={rotulo} width={286} placement="below">
          <div className="flex flex-col gap-3 p-3">
            <Slider
              label={envio ? "Volume enviado com a tela" : "Volume da transmissão"}
              max={VOLUME_MAXIMO}
              value={volume}
              valueLabel={`${volume}%`}
              onChange={ajustar}
            />
            <p className="text-meta text-text-secondary">
              {envio ? "Muda o som da tela para todos que assistem. O microfone continua igual."
                : aviso ?? "Só para você. A voz continua no mesmo volume."}
            </p>
            <div className="flex items-center justify-between gap-2">
              <Button variant="secondary" size="sm" onClick={() => ajustar(volume ? 0 : anterior.current)}>
                {volume ? "Silenciar" : "Reativar som"}
              </Button>
              <Button variant="secondary" size="sm" disabled={volume === 100} onClick={() => ajustar(100)}>
                Voltar a 100%
              </Button>
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}
