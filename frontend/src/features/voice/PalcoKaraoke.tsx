import { useState, type CSSProperties } from "react";
import { EyeOff, MicOff, MicVocal, Pause, Timer, VolumeX } from "lucide-react";
import { Avatar } from "../../components/ui/Avatar";
import { Tooltip } from "../../components/ui/Tooltip";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import { varDoToken } from "../../ipc/cores";
import { cn } from "../../lib/cn";
import { rotuloOuChave, useFindMember, useHasChannelPermission } from "../../store/communityStore";
import { REACOES, usePlateiaStore } from "../../store/plateiaStore";
import { useSettingsStore, volumeDaPessoa } from "../../store/settingsStore";
import { useVoiceStore, type FilaDaSala } from "../../store/voiceStore";
import { conexaoDe } from "./conexaoDe";
import { formatarTempo, useTempoDoPalco } from "./tempoDoPalco";
import { VoiceTile, type VoiceTileProps } from "./VoiceTile";
import "./palcoKaraoke.css";

export type AcoesPalco = Pick<VoiceTileProps, "onOpenMenu" | "onOpenProfile">;

function Onda({ direita }: { direita?: boolean }) {
  return (
    <span className={cn("onda-palco", direita && "onda-direita")} aria-hidden="true">
      {[4, 7, 5, 10, 16, 9, 15, 25, 39, 20, 13, 21, 34, 54, 70, 37, 21, 44, 28, 14, 22, 11, 7, 4].map((h, i) =>
        <i key={i} style={{ height: h + "%", animationDelay: `-${(i * 137) % 620}ms` }} />)}
    </span>
  );
}

/** O trecho vazio nasce às 12h e avança no sentido horário. */
function Aro({ fracao, pausado }: { fracao: number; pausado: boolean }) {
  return (
    <svg aria-hidden="true" className="absolute inset-0 size-full -rotate-90" viewBox="0 0 140 140" fill="none">
      <circle cx="70" cy="70" r="66" stroke="var(--color-border-default)" strokeWidth="3" />
      <circle cx="70" cy="70" r="66" stroke="currentColor" strokeWidth="3" strokeLinecap="round"
        pathLength={1} strokeDasharray="1" strokeDashoffset={fracao - 1}
        className={pausado ? undefined : "motion-safe:transition-[stroke-dashoffset] motion-safe:duration-700 motion-safe:ease-linear"} />
    </svg>
  );
}

export function Tempo({ segundos, pausado = false }: { segundos: number; pausado?: boolean }) {
  const Icone = pausado ? Pause : Timer;
  return (
    <span role="timer" aria-label={pausado ? "Tempo restante em pausa" : "Tempo restante"} className={cn(
      "inline-flex items-center justify-center gap-1.5 font-semibold tabular-nums",
      pausado || segundos <= 15 ? "text-feedback-warning" : "text-text-secondary",
    )}>
      <Icone size={16} aria-hidden="true" />{formatarTempo(segundos)}
    </span>
  );
}

export function ReacoesPalco() {
  const enviar = usePlateiaStore(s => s.enviar);
  const ocultas = usePlateiaStore(s => s.ocultas);
  const esconder = usePlateiaStore(s => s.esconder);
  const [ultima, marcar] = useState({ emoji: "", id: 0 });
  if (ocultas) return (
    <button type="button" onClick={() => esconder(false)}
      className="flex h-8 items-center gap-2 rounded-full bg-surface-app/70 px-3 text-meta text-text-secondary hover:text-text-primary">
      <EyeOff size={15} aria-hidden="true" />Mostrar reações
    </button>
  );
  return (
    <div role="group" aria-label="Reações da plateia"
      className="flex w-fit items-center rounded-full border border-border-default bg-surface-app/65 p-1 backdrop-blur-sm">
      {Object.entries(REACOES).map(([emoji, nome]) => (
        <Tooltip key={emoji} label={nome} side="top">
          <button type="button" aria-label={nome} className="grid size-8 place-items-center rounded-full text-lg transition-colors hover:bg-border-default @min-[390px]:size-9"
            onClick={() => { if (!enviar("reacoes", emoji)) marcar({ emoji, id: ultima.id + 1 }); }}>
            <span key={ultima.emoji === emoji ? ultima.id : 0} aria-hidden="true"
              className={cn("transition-transform motion-safe:hover:scale-115", ultima.emoji === emoji && "motion-safe:animate-reaction-pop")}>
              {emoji}
            </span>
          </button>
        </Tooltip>
      ))}
      <span aria-hidden="true" className="mx-1 h-4 w-px bg-border-default" />
      <Tooltip label="Ocultar reações" side="top">
        <button type="button" aria-label="Ocultar reações" onClick={() => esconder(true)}
          className="grid size-8 place-items-center rounded-full text-text-tertiary hover:bg-border-default hover:text-text-primary">
          <EyeOff size={15} aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  );
}

function AnimacaoDaPlateia() {
  const reacoes = usePlateiaStore(s => s.reacoes);
  const aplausos = new Set(reacoes.filter(r => r.texto === "👏").map(r => r.autor)).size;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg" aria-hidden="true">
      {reacoes.map(({ id, texto }) => (
        <span key={id} data-reacao={texto} className="reacao-palco"
          style={{ [id % 2 ? "right" : "left"]: `${4 + (id * 7) % 12}%`, bottom: `${10 + id % 5 * 4}%` }}>
          {texto}
        </span>
      ))}
      {aplausos > 1 && <span className="absolute top-4 left-4 rounded-full bg-surface-app/80 px-3 py-1 text-meta text-text-primary">
        👏 {aplausos}
      </span>}
    </div>
  );
}

interface Props extends AcoesPalco {
  communityId: string;
  localId: string;
  fila: FilaDaSala | null;
  duracao: number;
}

export function PalcoKaraoke({ communityId, localId, fila, duracao, onOpenMenu, onOpenProfile }: Props) {
  const vez = fila?.turn ?? null;
  const id = vez?.keyHex ?? "";
  const souEu = id === localId;
  const pausado = vez?.pausedRemainingMs !== undefined;
  const cantor = useVoiceStore(s => s.participants.find(p => p.identityId === id));
  const canal = useVoiceStore(s => s.channelId);
  const membro = useFindMember()(communityId, id);
  const podeReagir = useHasChannelPermission(communityId, canal, "add_reactions");
  const semSom = useSettingsStore(s => !souEu && volumeDaPessoa(s, communityId, id) === 0);
  const nome = rotuloOuChave(membro, id);
  const cor = membro?.avatarRgb ?? varDoToken(membro?.avatarColor ?? "accent");
  const { segundos, fracao } = useTempoDoPalco(vez, duracao);
  const gesto = useGestoDeContexto(p => onOpenMenu?.(id, p, new DOMRect(p.x, p.y, 0, 0)), !!id);
  const conexao = cantor && conexaoDe(cantor);
  const video = cantor?.cameraOn && conexao === "ok";
  const mensagem = !fila ? "Carregando a fila…" : fila.paused ? "Fila pausada" : fila.open ? "Palco livre" : "Fila fechada";
  return (
    <section aria-label="Palco do karaokê" className="palco-karaoke"
      style={{ "--cor-do-palco": cor } as CSSProperties}>
      {video && cantor ? (
        <ul className="absolute inset-0 flex">
          <VoiceTile communityId={communityId} participant={cantor} isLocal={souEu}
            destaque onOpenProfile={onOpenProfile} onOpenMenu={onOpenMenu} />
        </ul>
      ) : null}
      <div key={id} className={cn("centro-palco motion-safe:animate-modal-in", video && "com-camera")}>
        {!video && (
          <div className="arte-palco" data-fala={cantor?.speaking || undefined}>
            <Onda />
            {vez ? (
              <button type="button" aria-haspopup="dialog" aria-label={`Perfil de ${nome} no palco${cantor?.muted ? ", microfone desligado" : cantor?.speaking ? ", falando" : ""}`} {...gesto}
                onClick={e => onOpenProfile(id, e.currentTarget.getBoundingClientRect())}
                className={cn("avatar-palco", segundos <= 15 ? "text-feedback-warning" : "text-accent-readable")}>
                <Aro fracao={fracao} pausado={pausado} />
                <Avatar name={nome} size="lg" color={membro?.avatarColor ?? "role-neutral"}
                  rgb={membro?.avatarRgb} imageId={membro?.avatarImageId}
                  className="size-full [&>span:first-child]:size-full!" />
              </button>
            ) : (
              <span aria-hidden="true" className="avatar-palco palco-livre"><MicVocal size="45%" strokeWidth={1.5} /></span>
            )}
            <Onda direita />
          </div>
        )}
        {vez ? (
          <>
            {!video && <h3 className="max-w-full truncate text-heading-1 text-text-primary" title={nome}>{nome}</h3>}
            <div className="flex items-center gap-2.5 text-body-emphasis whitespace-nowrap">
              <span className="flex items-center gap-1.5 text-accent-readable">
                {semSom ? <VolumeX size={16} /> : cantor?.muted ? <MicOff size={16} /> : <MicVocal size={16} />}
                {pausado ? "Em pausa" : souEu ? "Sua vez" : "No palco"}
              </span>
              <span className="h-3.5 w-px bg-border-default" aria-hidden="true" />
              <Tempo segundos={segundos} pausado={pausado} />
            </div>
            {!video && conexao && conexao !== "ok" && (
              <span className="text-meta text-feedback-warning">{conexao === "failed" ? "Sem conexão" : "Reconectando…"}</span>
            )}
            {semSom && <span className="text-meta text-text-secondary">Silenciado por você</span>}
          </>
        ) : (
          <>
            <h3 className="text-heading-1 text-text-primary">{mensagem}</h3>
            {fila?.open && !fila.paused && <span className="text-body text-text-secondary">Entre na fila para cantar.</span>}
          </>
        )}
      </div>
      <AnimacaoDaPlateia />
      {podeReagir && <div className={cn("acoes-palco", video && "sobre-video")}><ReacoesPalco /></div>}
    </section>
  );
}
