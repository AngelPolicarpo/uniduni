import { useRef, useState } from "react";
import { EyeOff, LoaderCircle, Monitor, TriangleAlert } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../../components/ui/Button";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { useFindMember, rotuloDoMembro } from "../../store/communityStore";
import {
  useLocalParticipant,
  useVoiceStore,
  type ActiveShare,
} from "../../store/voiceStore";
import { useSettingsStore, volumeDaPessoa } from "../../store/settingsStore";
import { useVisibilidade } from "../../live/distribuicao/visibilidade";
import { telaDoApresentador, telaRecebida } from "../../live/telaStreams";
import { ShareControls } from "./ShareControls";
import { ShareStatusChips } from "./ShareStatusChips";
import {
  useAutoHideControls,
  useEscapeExitsFullscreen,
  useVideoDaChamada,
  useVolumeDaTela,
} from "./screenShareHooks";

export interface ScreenShareStageProps {
  communityId: string;
  share: ActiveShare;
  isPresenter: boolean;
  /** Divide o palco com outra tela ou com alguém fixado: diz de quem é, sempre. */
  acompanhada?: boolean;
}

/**
 * Compartilhamento de tela (§17.5) — sub-modo do canal de voz, nunca tela irmã.
 *
 * A imagem direta e a cooperativa compartilham o mesmo elemento de vídeo.
 * O vídeo é real: `<video>` ligado ao `MediaStream` que a estrela entregou. Esta tela é o
 * palco — os selos estão em `ShareStatusChips`, os botões em `ShareControls`, e a fiação do
 * elemento em `screenShareHooks`.
 */
export function ScreenShareStage({
  communityId,
  share,
  isPresenter,
  acompanhada = false,
}: ScreenShareStageProps) {
  const findMember = useFindMember();
  const retryShare = useVoiceStore((state) => state.retryShare);
  const alternar = useVoiceStore(s => s.alternarVideoRecebido);
  // §17.5 — ocultar é por sessão: com duas telas no canal, esconder uma não diz nada
  // sobre a outra.
  const oculto = share.oculto;
  /**
   * §9 (2.3) — ensurdecer é enforcement local e vale para **tudo** o que entra, não só para
   * a voz. Quando uma tela passou a poder trazer som (§17.5), este elemento virou uma
   * segunda saída de áudio: sem esta linha, quem ensurdeceu continuava ouvindo o som da
   * transmissão alheia, que é exatamente o que o botão promete calar.
   */
  const surdo = useLocalParticipant()?.deafened ?? false;
  const som = useVolumeDaTela(share.presenterId, communityId);
  // Silenciar a pessoa continua calando tudo o que chega dela.
  const silenciado = useSettingsStore((s) => volumeDaPessoa(s, communityId, share.presenterId) === 0);
  const mudo = isPresenter || surdo || silenciado;
  const aviso = surdo ? "O áudio da chamada está desativado." : silenciado ? "Você silenciou esta pessoa." : undefined;

  const [fullscreen, setFullscreen] = useState(false);
  const [ajustesAbertos, setAjustesAbertos] = useState(false);
  const [detalhes, mostrarDetalhes] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  useVisibilidade(videoRef, !isPresenter && !oculto ? share.sessionId : null);

  // §17.3 — a tela não vai pelo computador de quem só está ajudando. Quem apresenta não tem como
  // perceber sozinho: a pessoa continua na chamada, falando, e conta na audiência.
  const semCaminho = (share.semCaminho ?? []).map((chave) => {
    const membro = findMember(communityId, chave);
    return membro ? rotuloDoMembro(membro) : "Uma pessoa";
  });

  const presenter = findMember(communityId, share.presenterId);
  const presenterName = presenter ? rotuloDoMembro(presenter) : "Participante";

  const aoVivo = share.phase === "live";
  const exibindo = aoVivo && (isPresenter || !oculto);
  // A malha guarda a mídia fora do React. A sequência avisa inclusive sobre reconexões.
  useVoiceStore((s) => s.telaSeq);
  const stream = !exibindo ? null : isPresenter ? telaDoApresentador() : telaRecebida(share.presenterId);
  useVideoDaChamada(videoRef, stream, { mudo, volume: isPresenter ? 100 : som.volume });

  /**
   * Os controles só somem quando há **imagem** para eles cobrirem, e nunca enquanto o
   * popover de ajustes está aberto — some-lo debaixo do próprio menu seria puxar o tapete
   * de quem está usando.
   *
   * "Preparando…", a falha com "Tentar de novo" e o vídeo ocultado são o oposto: ali os
   * botões são o conteúdo, e escondê-los deixaria a pessoa sem saída.
   */
  const podeSumir = exibindo && !ajustesAbertos && !detalhes;
  const { controles, acordar, esconder, sobreControles } =
    useAutoHideControls(podeSumir);

  useEscapeExitsFullscreen(fullscreen, () => setFullscreen(false));

  /**
   * Sumir é por opacidade, não por desmontagem: o `<video>` não pode remontar (perderia o
   * `srcObject`) e os botões precisam continuar existindo para o foco de teclado poder
   * trazê-los de volta. `pointer-events-none` enquanto invisíveis evita o clique cego —
   * quem toca na tela para reaparecer não pode apertar um botão que não estava vendo.
   */
  const camada = cn(
    "transition-opacity duration-(--duration-base) ease-out",
    controles ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
  );

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col gap-2",
        fullscreen ? "app-no-drag fixed inset-0 z-50 bg-surface-app p-4" : "min-h-0 flex-1",
      )}
    >
      {isPresenter && share.viewerCount === 0 && aoVivo && (
        <StatusBanner tone="offline" inset>
          Ninguém está assistindo agora
        </StatusBanner>
      )}
      {isPresenter && aoVivo && semCaminho.length > 0 && (
        <StatusBanner tone="degraded" inset>
          {semCaminho.length === 1
            ? `${semCaminho[0]} não recebe sua tela: a ligação de vocês passa pelo computador de outra pessoa, e por ali só vão a voz e a câmera.`
            : `${new Intl.ListFormat("pt-BR").format(semCaminho)} não recebem sua tela: a ligação com cada uma passa pelo computador de outra pessoa, e por ali só vão a voz e a câmera.`}
        </StatusBanner>
      )}

      <div
        // Mexer o ponteiro é o gesto que traz os controles de volta; sair da área os
        // dispensa na hora, sem esperar o relógio. `onFocusCapture` é a metade de teclado:
        // um botão invisível que recebe foco precisa aparecer, senão o Tab passa por
        // controles que ninguém vê.
        onPointerMove={acordar}
        onPointerDown={acordar}
        onPointerLeave={esconder}
        onFocusCapture={acordar}
        className={cn(
          "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md border border-border-default bg-surface-app",
          // Em tela cheia o ponteiro parado também vira sujeira sobre a imagem.
          fullscreen && !controles && "cursor-none",
        )}
      >
        {(share.semBanda || (isPresenter && share.viewerCount > 0 && share.distribuicao?.teto === 0)) && (
          <p role="status" className="absolute z-10 max-w-[90%] rounded-lg bg-surface-app/95 px-4 py-2 text-center text-body text-text-primary">
            Vídeo pausado para preservar o áudio. A transmissão volta quando houver banda disponível.
          </p>
        )}

        {share.phase === "starting" && !share.semBanda && share.espera && (
          <div className="flex max-h-full flex-col items-center gap-3 overflow-y-auto p-6 text-center">
            <Monitor size={24} strokeWidth={2} aria-hidden="true" className="text-text-tertiary" />
            <p role="status" className="max-w-md text-body text-text-secondary">
              {share.espera}
            </p>
            <Button variant="secondary" size="sm" onClick={() => retryShare(share.sessionId)}>
              Tentar de novo
            </Button>
          </div>
        )}

        {share.phase === "starting" && !share.semBanda && !share.espera && (
          <p role="status" className="flex items-center gap-2 p-4 text-body text-text-secondary">
            <LoaderCircle className="shrink-0 text-accent-readable motion-safe:animate-spin" size={20} aria-hidden="true" />
            Preparando compartilhamento…
          </p>
        )}

        {share.phase === "failed" && (
          <div role="alert" className="flex max-h-full flex-col items-center gap-3 overflow-y-auto p-6 text-center">
            <TriangleAlert
              size={24}
              strokeWidth={2}
              aria-hidden="true"
              className="text-conn-failed"
            />
            <p className="text-body text-text-primary">
              {share.motivoDaFalha ?? "Falha ao conectar à transmissão"}
            </p>
            {/*
              Apresentador repete a captura; espectador repete o `share.join`. Quem decide é
              o store, e o que este botão precisa dizer é **qual** transmissão — sem o id,
              com duas telas no canal, ele agia sempre sobre a minha.
            */}
            <Button variant="secondary" size="sm" onClick={() => retryShare(share.sessionId)}>
              Tentar de novo
            </Button>
          </div>
        )}

        {/* eslint-disable-next-line jsx-a11y/media-has-caption -- transmissão ao vivo de tela não tem faixa de legenda */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          // O gesto que todo reprodutor de vídeo tem, e que aqui passou a fazer falta: com
          // os controles sumindo sozinhos, o duplo clique é o caminho para tela cheia que
          // não depende de achar um botão. Fica no `<video>`, não no contêiner, para não
          // disparar quando alguém clica duas vezes num botão da barra.
          onDoubleClick={() => setFullscreen((v) => !v)}
          // O apresentador não ouve a própria tela (seria eco da própria máquina); quem
          // assiste ouve o que vier junto, a menos que tenha ensurdecido.
          muted={mudo || som.volume === 0}
          aria-label={
            isPresenter
              ? "Sua tela, como os outros a veem"
              : `Tela de ${presenterName}`
          }
          className={cn("h-full w-full bg-black object-contain", !exibindo && "hidden")}
        />

        {/*
          Ocultado por quem assiste: o lugar do vídeo diz por que está vazio. Desde a emenda
          de 2026-12-07 (B37) ocultar é sair da audiência (`share.leave`), e "receber" é a
          palavra certa — imagem e som param de chegar juntos. O texto não fala do som à
          parte: `comAudio` só existe para quem apresenta, e o "e de ouvir" que dependia
          dele nunca aparecia para quem assiste, que é o único que vê este quadro.
        */}
        {aoVivo && !exibindo && (
          <div className="flex flex-col items-center gap-2 p-6 text-center">
            <EyeOff size={24} strokeWidth={2} aria-hidden="true" className="text-text-tertiary" />
            <p className="text-body text-text-secondary">Vídeo oculto</p>
            <p className="text-meta text-text-tertiary">
              {presenterName} continua transmitindo, mas você não recebe esta tela.
            </p>
          </div>
        )}

        {!isPresenter && !aoVivo && (
          <button type="button" onClick={() => alternar(share.sessionId)}
            className="absolute bottom-3 left-3 rounded-md bg-surface-elevated px-3 py-1.5 text-meta text-text-secondary hover:text-text-primary">
            Cancelar
          </button>
        )}

        <ShareStatusChips
          aoAbrir={mostrarDetalhes}
          titulo={isPresenter ? "Sua tela" : `Tela de ${presenterName}`}
          tituloFixo={acompanhada}
          communityId={communityId}
          share={share}
          isPresenter={isPresenter}
          aoVivo={aoVivo}
          camada={camada}
        />

        <ShareControls
          som={{ ...som, nome: presenterName, aviso }}
          share={share}
          isPresenter={isPresenter}
          aoVivo={aoVivo}
          oculto={oculto}
          fullscreen={fullscreen}
          onToggleFullscreen={() => setFullscreen((value) => !value)}
          onAjustesChange={setAjustesAbertos}
          camada={camada}
          onPointerEnter={() => {
            sobreControles.current = true;
            acordar();
          }}
          onPointerLeave={() => {
            sobreControles.current = false;
            acordar();
          }}
        />

        {!aoVivo && share.phase !== "starting" && share.phase !== "failed" && (
          <Monitor
            size={24}
            strokeWidth={2}
            aria-hidden="true"
            className="text-text-tertiary"
          />
        )}
      </div>
    </div>
  );
}
