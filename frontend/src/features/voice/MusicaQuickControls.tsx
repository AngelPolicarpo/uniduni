import { useId, useState } from "react";
import { AudioLines, ChevronUp, Music, RotateCcw, VolumeX, X } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Popover } from "../../components/ui/Popover";
import { Slider } from "../../components/ui/Slider";
import { Toggle } from "../../components/ui/Toggle";
import { Tooltip } from "../../components/ui/Tooltip";
import { cn } from "../../lib/cn";
import { VOLUME_MAXIMO } from "../../live/ganho";
import type { AlvoReverb } from "../../live/reverb";
import { useVoiceStore } from "../../store/voiceStore";

const ALVOS: Record<AlvoReverb, string> = { voz: "Voz", musica: "Música", ambas: "Voz e música" };
const AJUSTES = "Ajustes do Modo Música";

/** O painel só existe enquanto a seta está aberta. Ajustar o som não inicia uma captura. */
function AjustesDaMusica({ fechar, aviso }: { fechar: () => void; aviso?: string }) {
  const volume = useVoiceStore(s => s.musicaVolume);
  const definir = useVoiceStore(s => s.definirMusicaVolume);
  const reverb = useVoiceStore(s => s.reverb);
  const ajustar = useVoiceStore(s => s.ajustarReverb);
  const semVoz = useVoiceStore(s => s.selfMuted || !!s.erroDeMicrofone);
  const grupo = useId();
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-heading-3 text-text-primary">Modo Música</h3>
        <Button className="-my-1 -mr-1" variant="icon" size="sm" aria-label="Fechar ajustes" onClick={fechar}>
          <X size={17} aria-hidden="true" />
        </Button>
      </div>
      {aviso && <p className="text-meta text-feedback-warning">{aviso}</p>}
      <div>
        <div className="flex items-center justify-between">
          <span aria-hidden="true" className="text-meta font-semibold text-text-secondary">Volume da música</span>
          <Tooltip label="Voltar a 100%" side="top" className="-my-1 -mr-1">
            <Button variant="icon" size="sm" aria-label="Voltar a 100%" disabled={volume === 100} onClick={() => definir(100)}>
              <RotateCcw size={15} aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
        <Slider compacto label="Volume da música" max={VOLUME_MAXIMO}
          value={volume} onChange={definir} valueLabel={`${volume}%`} />
      </div>
      <div className="border-t border-border-default pt-3">
        <Toggle label="Reverb" checked={reverb.ligado} onChange={ligado => ajustar({ ligado })} />
      </div>
      {reverb.ligado && (
        <>
          <fieldset>
            <legend className="mb-1.5 text-meta font-semibold text-text-secondary">Aplicar em</legend>
            <div className="flex gap-1 rounded-md bg-surface-sidebar p-1">
              {(Object.keys(ALVOS) as AlvoReverb[]).map(alvo => (
                <label key={alvo} className="relative flex-1 last:grow-[1.5]">
                  <input type="radio" name={grupo} value={alvo} checked={reverb.alvo === alvo}
                    onChange={() => ajustar({ alvo })} className="peer absolute inset-0 size-full cursor-pointer opacity-0" />
                  <span className="grid h-8 place-items-center rounded-sm text-meta font-semibold text-text-secondary
                    peer-hover:text-text-primary peer-checked:bg-accent-muted-bg peer-checked:text-accent-readable
                    peer-focus-visible:outline-2 peer-focus-visible:outline-accent-readable">
                    {ALVOS[alvo]}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <span aria-hidden="true" className="text-meta font-semibold text-text-secondary">Intensidade</span>
            <Slider compacto label="Intensidade" valueLabel={`${reverb.intensidade}%`} value={reverb.intensidade}
              onChange={intensidade => ajustar({ intensidade })} />
          </div>
          {reverb.alvo !== "musica" && semVoz && (
            <p role="status" className="text-meta text-text-secondary">
              O efeito na voz fica em pausa com o microfone mudo.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Duas ações independentes, na mesma posição com ou sem música. */
export function MusicaQuickControls({ compacta = false, karaoke = false }: { compacta?: boolean; karaoke?: boolean }) {
  const [ancora, posicionar] = useState<HTMLButtonElement | null>(null);
  const ativa = useVoiceStore(s => s.musicaAtiva);
  const pendente = useVoiceStore(s => s.musicaPendente);
  const alternar = useVoiceStore(s => s.toggleMusica);
  const volume = useVoiceStore(s => s.musicaVolume);
  const reverb = useVoiceStore(s => s.reverb);
  const calada = useVoiceStore(s => s.mudoImposto);
  const espera = useVoiceStore(s => karaoke && !s.musicaAtiva && s.fila?.turn?.keyHex !== s.localId);
  const indisponivel = espera ? "Ative o Modo Música quando for a sua vez" : undefined;
  const fechar = () => posicionar(null);

  const acao = pendente ? "Ligando Modo Música…" : ativa ? "Desligar Modo Música" : "Modo Música (áudio do computador)";
  const aviso = ativa && calada ? "Ninguém ouve a música agora" : ativa && !volume ? "Música silenciada" : undefined;
  const estado = aviso ?? (ativa ? "Tocando música" : "");
  const Icone = aviso ? VolumeX : ativa ? AudioLines : Music;
  const resumo = `Volume ${volume}%` +
    (reverb.ligado ? ` · Reverb em ${ALVOS[reverb.alvo].toLowerCase()} · ${reverb.intensidade}%` : "");

  return (
    <>
      <div className={cn(
        "relative flex h-11",
        compacta
          ? "min-w-0 flex-[1.35] rounded-sm after:absolute after:top-1/4 after:-right-0.75 after:h-1/2 after:w-px after:bg-border-default last:after:hidden"
          : "shrink-0 rounded-full border",
        ativa
          ? "border-accent-default/30 bg-accent-muted-bg text-accent-readable"
          : compacta ? "text-text-secondary" : "border-border-subtle bg-surface-elevated text-text-secondary",
      )}>
        <Tooltip label={indisponivel ?? (aviso ? `${aviso} · ${acao}` : acao)} side="top" className={compacta ? "min-w-0 flex-1" : undefined}>
          <button
            type="button"
            aria-label={compacta ? undefined : acao}
            aria-pressed={ativa}
            aria-disabled={pendente || espera || undefined}
            aria-busy={pendente || undefined}
            aria-description={indisponivel ?? (pendente && compacta ? acao : estado || undefined)}
            onClick={pendente || espera ? undefined : () => void alternar()}
            className={cn(
              "flex h-full flex-col items-center justify-center transition-colors",
              compacta ? "w-full min-w-0 gap-0.5 rounded-l-sm text-meta font-medium" : "w-11 rounded-l-full pl-1",
              pendente ? "cursor-wait" : espera ? "cursor-not-allowed text-text-disabled" : ativa ? "hover:bg-accent-default/15" : "hover:bg-border-strong hover:text-text-primary",
            )}
          >
            <Icone size={compacta ? 18 : 24} aria-hidden="true"
              className={cn(aviso && "text-feedback-warning", pendente && "motion-safe:animate-conn-pulse")} />
            {compacta && <span className="max-w-full truncate">{pendente ? "Ligando…" : "Música"}</span>}
          </button>
        </Tooltip>
        <span aria-hidden="true" className="h-5 w-px shrink-0 self-center bg-current opacity-20" />
        <Tooltip label={`${AJUSTES} · ${resumo}`} side="top">
          <button
            type="button"
            aria-label={AJUSTES}
            aria-description={resumo}
            aria-haspopup="dialog"
            aria-expanded={!!ancora}
            onClick={e => posicionar(ancora ? null : e.currentTarget)}
            className={cn(
              "grid h-full place-items-center transition-colors",
              compacta ? "w-6 rounded-r-sm" : "w-7 rounded-r-full pr-1",
              ancora ? "bg-accent-default/20 text-accent-readable" : "hover:bg-border-strong hover:text-text-primary",
            )}
          >
            <ChevronUp size={16} aria-hidden="true" className={cn("motion-safe:transition-transform", ancora && "rotate-180")} />
          </button>
        </Tooltip>
        {estado && <span role="status" className="sr-only">{estado}</span>}
      </div>
      {ancora && (
        <Popover label={AJUSTES} anchor={ancora} onClose={fechar} placement="above-end" width={288}>
          <AjustesDaMusica fechar={fechar} aviso={aviso} />
        </Popover>
      )}
    </>
  );
}
