import { useState } from "react";
import {
  AudioLines,
  ChevronUp,
  CircleAlert,
  Monitor,
  MonitorUp,
  Music,
  Phone,
  RefreshCw,
  Video,
  VideoOff,
  Volume2,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../../lib/cn";
import { Tooltip } from "../../components/ui/Tooltip";
import { LeaveVoiceConfirm } from "./LeaveVoiceConfirm";
import { ShareSourceModal } from "./ShareSourceModal";
import { useLeaveVoiceGuard } from "./leaveGuard";
import { minhaVez } from "./minhaVez";
import {
  selectChannel,
  selectCommunity,
  useCommunityStore,
  useHasChannelPermission,
} from "../../store/communityStore";
import { useUiStore } from "../../store/uiStore";
import { minhaTelaEmCurso, useVoiceStore } from "../../store/voiceStore";

interface WideButtonProps {
  /** Curto: são três botões em 240 px. Quem diz ligado ou desligado é o ícone e o fundo. */
  label: string;
  /** O que o clique faz agora, por extenso. */
  dica: string;
  icon: LucideIcon;
  onClick: () => void;
  ligado: boolean;
  /** O rótulo já muda com o estado ("Parar tela"): anunciar também "pressionado" o contradiria. */
  rotuloDizOEstado?: boolean;
  /** Identifica a captura enquanto o rótulo curto diz "Ligando…". */
  pendente?: string;
  indisponivel?: string;
}

const ESTILO_DA_ACAO = {
  disponivel: "text-text-secondary hover:bg-surface-elevated hover:text-text-primary active:bg-border-default",
  ligada: "bg-accent-muted-bg text-text-primary hover:bg-accent-default/25 active:bg-accent-default/30",
  pendente: "cursor-wait text-text-secondary",
  indisponivel: "cursor-not-allowed text-text-disabled",
};

/** Ação larga da chamada: o rótulo embaixo do ícone, que ao lado não cabe; todas da mesma largura. */
function WideButton({
  label, dica, icon: Icone, onClick, ligado, rotuloDizOEstado, pendente, indisponivel,
}: WideButtonProps) {
  const bloqueio = indisponivel ?? pendente;
  const estado = indisponivel ? "indisponivel" : pendente ? "pendente" : ligado ? "ligada" : "disponivel";
  return (
    <Tooltip
      label={bloqueio ?? dica}
      side="top"
      className={cn(
        "min-w-0 flex-1",
        "after:absolute after:top-1/4 after:-right-0.75 after:h-1/2 after:w-px after:bg-border-default last:after:hidden",
      )}
    >
      <button
        type="button"
        onClick={bloqueio ? undefined : onClick}
        aria-pressed={rotuloDizOEstado ? undefined : ligado}
        aria-busy={estado === "pendente" || undefined}
        aria-disabled={Boolean(bloqueio) || undefined}
        aria-description={bloqueio}
        className={cn(
          "flex h-11 w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-sm px-1",
          "text-meta font-medium transition-[background-color,color,scale] duration-(--duration-fast) ease-out",
          ESTILO_DA_ACAO[estado],
          !bloqueio && "motion-safe:active:scale-[0.98]",
        )}
      >
        <Icone
          size={18}
          aria-hidden="true"
          className={cn(
            (estado === "ligada" || estado === "pendente") && "text-accent-readable",
            estado === "pendente" && "motion-safe:animate-conn-pulse",
          )}
        />
        <span className="max-w-full truncate">{estado === "pendente" ? "Ligando…" : label}</span>
      </button>
    </Tooltip>
  );
}

/** A recusa que aconteceu a partir deste painel, com o caminho para resolver. */
function AvisoDoPainel({ texto, tom, acao }: { texto: string; tom: string; acao?: string }) {
  const openAccountSettings = useUiStore((state) => state.openAccountSettings);
  return (
    <p role="status" className={cn("px-1 text-meta wrap-anywhere", tom)}>
      {texto}
      {acao && (
        <>
          {" "}
          <button
            type="button"
            onClick={() => openAccountSettings("devices")}
            className="underline underline-offset-2 hover:text-text-primary"
          >
            {acao}
          </button>
        </>
      )}
    </p>
  );
}

/**
 * §9, 2.3.1 — painel da chamada em curso, logo acima da barra de usuário
 * (§8, 1.1) e com a mesma largura dela. No Mobile aparece com a lista de
 * canais em foco e some junto da barra de usuário quando o conteúdo assume a
 * tela — lá quem carrega a chamada é a barra fixa do rodapé.
 *
 * Substituiu a barra de chamada persistente de duas linhas: mudo e ensurdecer
 * saíram daqui porque agora moram na barra de usuário e valem fora da chamada
 * — repeti-los 8px acima seria o mesmo interruptor duas vezes na mesma coluna.
 * Fica o que só existe **enquanto há chamada**: de onde ela é, sair dela, e as
 * três ações que produzem mídia (música, câmera e tela).
 *
 * Continua sendo a superfície que sobrevive à navegação (§11, C11): a chamada
 * pode ser de uma comunidade que nem está aberta, e este painel é o que diz
 * isso — por isso o nome da comunidade aparece quando ela não é a ativa.
 */
export interface VoicePanelProps {
  className?: string;
}

export function VoicePanel({ className }: VoicePanelProps) {
  const channelId = useVoiceStore((state) => state.channelId);
  const communityId = useVoiceStore((state) => state.communityId);
  const localId = useVoiceStore((state) => state.localId);
  const stage = useVoiceStore((state) => state.stage);
  const motivoDaFalha = useVoiceStore((state) => state.motivoDaFalha);
  // Recusada ou encerrada, não há de onde sair: só o aviso a fechar (§11 B7).
  const semChamada = useVoiceStore((state) => state.semChamada);
  const haChamada = semChamada === null;
  const leave = useVoiceStore((state) => state.leave);
  const expanded = useVoiceStore((state) => state.expanded);
  const participants = useVoiceStore((state) => state.participants);
  const setExpanded = useVoiceStore((state) => state.setExpanded);
  const toggleCamera = useVoiceStore((state) => state.toggleCamera);
  const cameraPendente = useVoiceStore((state) => state.cameraPendente);
  const erroDeCamera = useVoiceStore((state) => state.erroDeCamera);
  const erroDeMicrofone = useVoiceStore((state) => state.erroDeMicrofone);
  const startShare = useVoiceStore((state) => state.startShare);
  const stopShare = useVoiceStore((state) => state.stopShare);
  const sharing = useVoiceStore(minhaTelaEmCurso);
  // §17.5 (emenda de 2026-08-28) — o painel recolhido carrega o mesmo botão da grade.
  const musicaAtiva = useVoiceStore((state) => state.musicaAtiva);
  const musicaPendente = useVoiceStore((state) => state.musicaPendente);
  const musicaErro = useVoiceStore((state) => state.musicaErro);
  const fila = useVoiceStore((state) => state.fila);
  const avisoDaFila = useVoiceStore((state) => state.avisoDaFila);
  const toggleMusica = useVoiceStore((state) => state.toggleMusica);

  const channel = useCommunityStore((state) =>
    channelId ? selectChannel(state, channelId) : undefined,
  );
  const community = useCommunityStore((state) =>
    selectCommunity(state, communityId),
  );
  const activeCommunityId = useCommunityStore(
    (state) => state.activeCommunityId,
  );
  // §15: ação que a permissão não autoriza não aparece — nunca desabilitada.
  // §9 2.1 (emenda de 2026-12-11) — a da sala da chamada.
  const canShareScreen = useHasChannelPermission(
    communityId ?? "",
    channelId,
    "voice_share_screen",
  );

  const [choosingSource, setChoosingSource] = useState(false);
  const guard = useLeaveVoiceGuard();

  if (!channel || !community || !communityId) return null;

  const local = participants.find((p) => p.identityId === localId);
  // A comunidade ganha uma linha só quando é outra. Dividindo a linha,
  // o nome de uma comunidade longa cortava até um canal de quatro letras.
  const otherCommunity =
    communityId !== activeCommunityId ? community.name : null;
  const expandir = `Expandir chamada em ${channel.name}${otherCommunity ? `, ${otherCommunity}` : ""}`;

  // Com a grade recolhida, este painel é a única coisa que diz em que pé a chamada está: o alto-
  // falante verde ficava aceso numa chamada que já tinha caído.
  const situacao =
    stage === "connecting"
      ? "Conectando…"
      : stage === "reconnecting"
        ? "Reconectando…"
        : stage === "failed"
          ? (motivoDaFalha ?? "Não foi possível conectar à chamada de voz.")
          : null;
  const falhou = stage === "failed";
  // O vermelho é do que quebrou, como na grade: a recusa e o fim da chamada não são defeito.
  const tom = haChamada || semChamada.por === "falha" ? "text-conn-failed" : "text-text-secondary";
  const IconeDaChamada = falhou ? CircleAlert : situacao ? RefreshCw : Volume2;
  // Sem sessão no host não há a quem mandar imagem nem som.
  const indisponivel = stage === "reconnecting" ? "Disponível quando a chamada voltar" : undefined;
  // §16.4 — a vez abre o microfone sozinha, e com a grade recolhida só este painel pode dizer.
  const noKaraoke = haChamada && channel.speechMode === "queue";
  const minha = noKaraoke ? minhaVez(fila, localId, Boolean(local?.muted) && !musicaAtiva) : null;

  return (
    <>
      {/*
        Com a grade aberta quem carrega a chamada é ela, e o painel sai. O que ele já tinha
        aberto fica: a grade abre sozinha quando chega a tela de outra pessoa, e levava junto o
        seletor de fonte de quem estava no meio da escolha (emenda de 2026-12-22 a 2.3.1).
      */}
      {!expanded && (
        <div
          className={cn(
            // `w-0 min-w-full`: a largura é a da coluna, e nada escrito aqui dentro a empurra. Um
            // rótulo comprido alargava a coluna inteira e abria uma faixa ao lado dos canais.
            "flex w-0 min-w-full shrink-0 flex-col gap-2 p-2",
            "border-t border-border-subtle bg-surface-sidebar",
            className,
          )}
        >
          <div className="flex items-center gap-1.5">
            <Tooltip label={expandir} side="top" className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setExpanded(true)}
                aria-label={expandir}
                className={cn(
                  "flex min-h-11 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left tablet:min-h-8",
                  "transition-colors duration-(--duration-fast) ease-out hover:bg-surface-primary active:bg-surface-elevated",
                )}
              >
                <IconeDaChamada
                  size={18}
                  aria-hidden="true"
                  className={cn(
                    "shrink-0",
                    falhou
                      ? tom
                      : situacao
                        ? "text-conn-reconnecting motion-safe:animate-conn-pulse"
                        : "text-conn-ok",
                  )}
                />
                <span className="flex min-w-0 flex-col">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-body-emphasis text-text-primary">{channel.name}</span>
                    <ChevronUp size={14} aria-hidden="true" className="shrink-0 text-text-tertiary" />
                  </span>
                  {otherCommunity && (
                    <span className="truncate text-meta text-text-tertiary">{otherCommunity}</span>
                  )}
                </span>
              </button>
            </Tooltip>

            <Tooltip label={haChamada ? "Sair da chamada" : "Fechar aviso"} side="top">
              <button
                type="button"
                onClick={haChamada ? guard.requestLeave : leave}
                aria-label={haChamada ? "Sair da chamada" : "Fechar aviso"}
                className={cn(
                  "grid size-11 shrink-0 place-items-center rounded-full border-y-6 border-transparent bg-clip-padding",
                  "tablet:h-8 tablet:w-10 tablet:border-y-2",
                  "transition-colors duration-(--duration-fast) ease-out",
                  haChamada
                    ? "bg-feedback-danger/12 text-feedback-danger hover:bg-feedback-danger/25 active:bg-feedback-danger/35"
                    : "text-text-secondary hover:bg-surface-primary hover:text-text-primary active:bg-surface-elevated",
                )}
              >
                {haChamada ? (
                  <Phone size={17} aria-hidden="true" className="translate-y-px rotate-135 fill-current" />
                ) : (
                  <X size={18} strokeWidth={2} aria-hidden="true" />
                )}
              </button>
            </Tooltip>
          </div>

          {situacao !== null && (
            <p
              role="status"
              className={cn("-mt-1 px-1 text-meta wrap-anywhere", falhou ? tom : "text-text-secondary")}
            >
              {situacao}
            </p>
          )}

          {minha !== null && (
            <p className={cn("px-1 text-meta wrap-anywhere", minha.vez ? "text-feedback-warning" : "text-text-secondary")}>
              {minha.texto}
            </p>
          )}
          {noKaraoke && avisoDaFila !== null && <AvisoDoPainel texto={avisoDaFila} tom="text-feedback-warning" />}

          {!falhou && (
            <div
              role="group"
              aria-label="Controles de mídia"
              className="flex items-center gap-1.5 rounded-md bg-surface-primary p-0.5"
            >
              {(canShareScreen || musicaAtiva || musicaPendente) && (
                <WideButton
                  label="Música"
                  dica={musicaAtiva ? "Desligar Modo Música" : "Modo Música (áudio do computador)"}
                  pendente={musicaPendente ? "Ligando Modo Música…" : undefined}
                  indisponivel={indisponivel}
                  ligado={musicaAtiva}
                  onClick={() => void toggleMusica()}
                  icon={musicaAtiva ? AudioLines : Music}
                />
              )}
              <WideButton
                label="Câmera"
                dica={local?.cameraOn ? "Desligar câmera" : "Ligar câmera"}
                pendente={cameraPendente ? "Ligando câmera…" : undefined}
                indisponivel={indisponivel}
                ligado={Boolean(local?.cameraOn)}
                onClick={toggleCamera}
                icon={local?.cameraOn ? Video : VideoOff}
              />
              {(canShareScreen || sharing) && (
                <WideButton
                  label={sharing ? "Parar tela" : "Tela"}
                  dica={sharing ? "Parar compartilhamento" : "Compartilhar tela"}
                  indisponivel={indisponivel}
                  ligado={sharing}
                  rotuloDizOEstado
                  onClick={() => (sharing ? stopShare() : setChoosingSource(true))}
                  icon={sharing ? Monitor : MonitorUp}
                />
              )}
            </div>
          )}

          {/*
            O erro da câmera aparece **aqui também**, e não só na grade expandida: quem liga a
            câmera por este painel pode nunca abrir a grade, e uma recusa do sistema que não
            se vê é indistinguível de um botão que não funciona.
          */}
          {erroDeCamera !== null && (
            <AvisoDoPainel texto={erroDeCamera} tom="text-feedback-danger" acao="Escolher câmera" />
          )}
          {musicaErro !== null && <AvisoDoPainel texto={musicaErro} tom="text-feedback-danger" />}
          {/* O mesmo vale para o microfone que sumiu: com a grade recolhida, o aviso dela não
              aparece, e a pessoa fala para ninguém sem saber (§17.2, emenda de 2026-12-11). */}
          {erroDeMicrofone !== null && (
            <AvisoDoPainel texto={erroDeMicrofone} tom="text-feedback-warning" acao="Escolher microfone" />
          )}
        </div>
      )}

      {choosingSource && (
        <ShareSourceModal
          onClose={() => setChoosingSource(false)}
          onSelect={({ kind, quality, sourceId, audio }) => {
            setChoosingSource(false);
            startShare({ kind, quality, sourceId, audio });
          }}
        />
      )}

      <LeaveVoiceConfirm guard={guard} />
    </>
  );
}
