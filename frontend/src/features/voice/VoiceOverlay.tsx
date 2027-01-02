import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, MicVocal, Users, Volume2 } from "lucide-react";
import { useUiStore } from "../../store/uiStore";
import { cn } from "../../lib/cn";
import { ProfilePopover } from "../members/ProfilePopover";
import { MemberContextMenu } from "../members/MemberContextMenu";
import type { PontoDeMenu } from "../../components/ui/menuDeContexto";
import { AtalhosDaFila, ResumoDaFila } from "./FilaKaraoke";
import { CabecalhoKaraoke, PainelKaraoke, type AbaPalco } from "./PainelKaraoke";
import { PalcoKaraoke, type AcoesPalco } from "./PalcoKaraoke";
import { TelasDisponiveis } from "./TelasDisponiveis";
import { ScreenShareStage } from "./ScreenShareStage";
import { ShareSourceModal } from "./ShareSourceModal";
import { LeaveVoiceConfirm } from "./LeaveVoiceConfirm";
import { useLeaveVoiceGuard } from "./leaveGuard";
import { VoiceCallBanners } from "./VoiceCallBanners";
import { VoiceControlBar } from "./VoiceControlBar";
import { VoiceTile, VoiceTileSkeleton } from "./VoiceTile";
import { conexaoDe } from "./conexaoDe";
import { comporPalco } from "./palcoDaChamada";
import { useReservaInferior } from "../../lib/reservaInferior";
import { useIsMobile, useMediaQuery } from "../../lib/useMediaQuery";
import {
  selectChannel,
  selectCommunity,
  useCommunityStore,
  useHasChannelPermission,
  useRotuloDeMembro,
} from "../../store/communityStore";
import { minhaTelaEmCurso, useVoiceStore } from "../../store/voiceStore";

/**
 * 2.3 Canal de voz — grade de participantes, fala ativa, mute/deafen e
 * entrar/sair, com o compartilhamento de tela (2.4) como sub-modo.
 *
 * Abre **por cima** da área de conteúdo, sem trocá-la: entrar em voz não
 * muda o canal de texto que estava aberto (§4, C11). Recolher devolve a
 * barra persistente (2.3.1) sem encerrar a chamada.
 *
 * Esta tela monta a grade e o palco; os estados da chamada estão em
 * `VoiceCallBanners`, os botões em `VoiceControlBar`, a fila em `FilaKaraoke`
 * e os controles rápidos de música em `MusicaQuickControls`.
 */
export function VoiceOverlay() {
  const [aba, selecionar] = useState<AbaPalco | null>(null);
  const rotuloDe = useRotuloDeMembro();
  const channelId = useVoiceStore((state) => state.channelId);
  const communityId = useVoiceStore((state) => state.communityId);
  const localId = useVoiceStore((state) => state.localId);
  const stage = useVoiceStore((state) => state.stage);
  const haChamada = useVoiceStore((state) => state.semChamada === null);
  const participants = useVoiceStore((state) => state.participants);
  const shares = useVoiceStore((state) => state.shares).filter(t => !t.oculto);
  const fixadoId = useVoiceStore((state) => state.fixadoId);
  const recolherChamada = useUiStore((state) => state.recolherChamada);
  const startShare = useVoiceStore((state) => state.startShare);
  const sharing = useVoiceStore(minhaTelaEmCurso);
  // §16.4 (emenda de 2026-08-28) — a fila de karaokê e suas ações.
  const fila = useVoiceStore((state) => state.fila);
  const musicaErro = useVoiceStore((state) => state.musicaErro);
  const musicaAtiva = useVoiceStore((state) => state.musicaAtiva);

  const channel = useCommunityStore((state) =>
    channelId ? selectChannel(state, channelId) : undefined,
  );
  const community = useCommunityStore((state) =>
    selectCommunity(state, communityId),
  );
  const activeCommunityId = useCommunityStore(
    (state) => state.activeCommunityId,
  );
  // §9 2.1 (emenda de 2026-12-11) — as duas são da sala da chamada (`backend-v2.md` §9.6).
  const canShareScreen = useHasChannelPermission(
    communityId ?? "",
    channelId,
    "voice_share_screen",
  );
  // §16.4 — quem comanda a fila é quem modera a voz (decisão da Fatia do modo de fala).
  const podeModerarFila = useHasChannelPermission(
    communityId ?? "",
    channelId,
    "voice_mute_others",
  );

  // O alvo fica depois de o menu fechar: o modal de moderação que ele abre (timeout,
  // expulsar, banir) mora dentro do `MemberContextMenu` e precisa sobreviver ao menu.
  const [menu, setMenu] = useState<{
    identityId: string;
    ponto: PontoDeMenu;
    anchor: DOMRect;
    aberto: boolean;
  } | null>(null);
  const [profile, setProfile] = useState<{
    identityId: string;
    anchor: DOMRect;
  } | null>(null);
  const [choosingSource, setChoosingSource] = useState(false);
  const guard = useLeaveVoiceGuard();
  const isMobile = useIsMobile();
  const painelSobreposto = useMediaQuery("(max-width: 1279.98px)");

  // Foco entra na grade ao abrir e volta ao gatilho ao recolher. Sem dependências:
  // vale uma vez por abertura, que é a vida deste componente.
  const raiz = useRef<HTMLDivElement>(null);
  // Os avisos do canto ficam acima dos controles: por cima, tapavam "Sair da chamada".
  const base = useRef<HTMLDivElement>(null);
  useReservaInferior(base);
  useLayoutEffect(() => {
    const gatilho = document.activeElement;
    raiz.current?.focus();
    return () => {
      if (gatilho instanceof HTMLElement && gatilho.isConnected) gatilho.focus();
    };
  }, []);

  if (!channel || !community || !communityId || !localId) return null;

  const local = participants.find((p) => p.identityId === localId);
  const connecting = stage === "connecting";
  const karaoke = haChamada && channel.speechMode === "queue";
  const painel = karaoke ? aba : null;
  const alternar = (proxima: AbaPalco) => selecionar(atual => atual === proxima ? null : proxima);
  const Icone = karaoke ? MicVocal : Volume2;
  const duracao = channel.queueTurnSeconds || 300;
  const gestos: AcoesPalco = {
    onOpenProfile: (identityId, anchor) => setProfile({ identityId, anchor }),
    onOpenMenu: (identityId, ponto, anchor) => setMenu({ identityId, ponto, anchor, aberto: true }),
  };

  // §9, 2.3 — quem não conecta comigo mas conecta com os outros: a chamada segue, e a
  // interface diz de quem se trata em vez de deixar a pessoa parecer calada (§11, B7). Quem
  // ainda está conectando não entra: chegar numa chamada não é conexão ruim. Quem sumiu há
  // pouco pode voltar a qualquer momento, e até lá é instável, e não perdido.
  const pessoasCom = (estado: "failed" | "degraded") =>
    participants
      .filter((p) => p.identityId !== localId && conexaoDe(p) === estado)
      .map((p) => rotuloDe(communityId, p.identityId) ?? "alguém da chamada");

  /** Mobile: lista vertical compacta; acima de 4, carrossel horizontal. */
  const carousel = isMobile && participants.length > 4;

  // §9, 2.3.2 — uma câmera ligada já põe a grade inteira em 16:9.
  const algumaCamera = participants.some((p) => p.cameraOn);

  const palco = comporPalco({
    participantes: participants,
    transmissoes: shares.length,
    fixadoId,
  });
  const fixado = participants.find((p) => p.identityId === palco.fixadoId);
  const naGrade = participants.filter((p) => p.identityId !== palco.fixadoId);

  const mostraCantor = karaoke && !palco.temPalco && stage === "connected";
  const tiles = mostraCantor ? null : connecting
    ? naGrade.map((participant) => (
        <VoiceTileSkeleton key={participant.identityId} compact={isMobile} />
      ))
    : naGrade.map((participant) => (
        <VoiceTile
          key={participant.identityId}
          communityId={communityId}
          participant={participant}
          isLocal={participant.identityId === localId}
          compact={isMobile || palco.temPalco}
          widescreen={algumaCamera}
          {...gestos}
        />
      ));

  return (
    /*
      Região nomeada e focável.

      A grade tapa a área de conteúdo e o canal de baixo fica `inert` enquanto ela
      existe (ver `ChannelView`). Duas consequências que só o foco resolve: quem
      abriu a grade a partir de um controle do canal perderia o foco para o
      `<body>` no instante em que o `inert` valesse, e quem usa leitor de tela não
      teria como saber que a área de conteúdo trocou de dono. O `ref` abaixo põe o
      foco aqui ao abrir e o devolve ao gatilho ao recolher — o mesmo caminho que
      o `Popover` de §6 já usa.
    */
    <div
      ref={raiz}
      tabIndex={-1}
      role="region"
      onKeyDown={e => {
        if (!painel || e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return;
        if (document.querySelector('[role="dialog"], dialog[open], [role="menu"], [role="listbox"]')) return;
        e.preventDefault();
        selecionar(null);
      }}
      aria-label={`Chamada em ${community.room ? community.name : channel.name}`}
      className="absolute inset-0 z-30 flex bg-surface-primary outline-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" inert={!!painel && painelSobreposto}>
      {/* `px-4`: a grade abre POR CIMA da área de conteúdo, e o cabeçalho dela
          substitui visualmente o do canal. Com `px-3` o conteúdo do cabeçalho
          escorregava 4px ao expandir e voltava ao recolher. */}
      <header className={cn("@container shell-header gap-2 px-4", karaoke && "max-[499px]:gap-1 max-[499px]:px-3")}>
        {haChamada && <button
          type="button"
          onClick={recolherChamada}
          className={cn(
            "-ml-2 grid size-8 shrink-0 place-items-center rounded-md",
            "text-text-secondary transition-colors duration-(--duration-fast) ease-out",
            "hover:bg-surface-sidebar hover:text-text-primary",
          )}
        >
          {isMobile ? (
            <ChevronLeft size={20} strokeWidth={2} aria-hidden="true" />
          ) : (
            <ChevronDown size={20} strokeWidth={2} aria-hidden="true" />
          )}
          <span className="sr-only">Recolher chamada</span>
        </button>}

        <Icone
          size={20}
          strokeWidth={2}
          aria-hidden="true"
          className={cn("shrink-0 text-accent-readable", karaoke && "hidden @min-[370px]:block")}
        />
        <div className="min-w-0">
          <h2 className="truncate text-heading-3 text-text-primary" title={community.room ? community.name : channel.name}>
            {community.room ? community.name : channel.name}
          </h2>
          {karaoke && <ResumoDaFila {...{ communityId, localId, fila, duracao }}
            semVoz={Boolean(local?.muted) && !musicaAtiva} resumir={palco.temPalco} />}
        </div>
        {/* Só quando a chamada é de outra comunidade — na própria seria
            informação redundante (mesma regra de 2.3.1). */}
        {!community.room && communityId !== activeCommunityId && (
          <span className="min-w-0 truncate text-meta text-text-tertiary">
            · {community.name}
          </span>
        )}
        {karaoke ? <>
          <CabecalhoKaraoke communityId={communityId} painel={painel} alternar={alternar} />
          <span className="hidden h-5 w-px shrink-0 bg-border-default @min-[460px]:block" aria-hidden="true" />
          <AtalhosDaFila fila={fila} localId={localId} aberta={painel === "fila"} alternar={() => alternar("fila")} />
        </> : stage === "connected" && (
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-meta text-text-secondary">
            <Users size={16} aria-hidden="true" />
            {participants.length} {participants.length === 1 ? "participante" : "participantes"}
          </span>
        )}
      </header>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        <TelasDisponiveis />
        <VoiceCallBanners semConexao={pessoasCom("failed")} instaveis={pessoasCom("degraded")} />

        {/*
          §17.5 (2026-08-26) — o canal aceita **várias** transmissões ao mesmo tempo. Uma
          ocupa o palco inteiro; a partir de duas viram grade, que é o que a UX original
          pedia em §18 e que o teto de "exatamente 1 por canal" tinha cortado.

          O teto de duas colunas é deliberado: cada palco tem controles próprios e uma
          terceira coluna os espremeria abaixo do alvo de toque. Com 3+ a grade rola.
        */}
        {stage !== "failed" && palco.temPalco && (
          <div
            className={cn(
              "flex min-h-0 flex-1 gap-2",
              palco.itensNoPalco === 1
                ? "flex-col"
                : "flex-col overflow-y-auto tablet:grid tablet:auto-rows-fr tablet:grid-cols-2 tablet:overflow-y-auto",
            )}
          >
            {shares.map((s) => (
              <ScreenShareStage
                key={s.sessionId === "" ? `propria:${s.presenterId}` : s.sessionId}
                communityId={communityId}
                share={s}
                isPresenter={s.presenterId === localId}
                acompanhada={palco.itensNoPalco > 1}
              />
            ))}

            {/*
              §9, 2.3.2 — o tile fixado divide a área grande com as transmissões, em vez
              de disputar um lugar nela: o contêiner acima já sabe fazer "um ocupa tudo,
              dois ou mais viram grade", e fixar é só mais um item.
            */}
            {fixado && (
              <ul className="flex min-h-0 flex-1 flex-col">
                <VoiceTile
                  key={fixado.identityId}
                  communityId={communityId}
                  participant={fixado}
                  isLocal={fixado.identityId === localId}
                  destaque
                  onOpenProfile={(identityId, anchor) =>
                    setProfile({ identityId, anchor })
                  }
                  onOpenMenu={(identityId, ponto, anchor) =>
                    setMenu({ identityId, ponto, anchor, aberto: true })
                  }
                />
              </ul>
            )}
          </div>
        )}

        {mostraCantor && <PalcoKaraoke {...{ communityId, localId, fila, duracao }} {...gestos} />}
        {!mostraCantor && stage !== "failed" && <ul
          className={cn(
            palco.temPalco
              ? // Tira de miniaturas ao lado do compartilhamento (§9, 2.4).
                "flex shrink-0 gap-2 overflow-x-auto"
              : carousel
                ? "flex gap-2 overflow-x-auto"
                : cn(
                    "flex flex-col gap-3 tablet:grid",
                    naGrade.length === 1 ? "tablet:grid-cols-1" : "tablet:grid-cols-2",
                    (naGrade.length === 3 || naGrade.length > 4) && "desktop:grid-cols-3",
                    algumaCamera
                      ? "my-auto shrink-0"
                      : "tablet:flex-1 tablet:auto-rows-[minmax(144px,1fr)]",
                  ),
          )}
        >
          {tiles}
        </ul>}
      </div>

      <div ref={base} className="flex shrink-0 flex-col">
      {musicaErro !== null && (
        <p role="alert" className="border-t border-border-subtle px-4 py-3 text-center text-meta text-feedback-danger">
          {musicaErro}
        </p>
      )}

      {/* Recusada ou encerrada, não há o que controlar nem recolher: só o que ler (§11 B7). Vem por
          último: o erro de música entra acima, e os botões não saem do lugar. */}
      {haChamada && <VoiceControlBar
        channel={channel}
        local={local}
        canShareScreen={canShareScreen}
        sharing={sharing}
        onChooseSource={() => setChoosingSource(true)}
        onLeave={guard.requestLeave}
      />}
      </div>

      </div>
      {painel && <PainelKaraoke key={painel} aba={painel} fechar={() => selecionar(null)}
        communityId={communityId} localId={localId} canal={channel.id} duracao={duracao} podeModerar={podeModerarFila}
        {...gestos} />}

      {/* U-33 (emenda de 2026-12-10) — o menu de membro no tile, como na linha de
          participante da lista de canais: dentro da chamada, com "silenciar nesta chamada". */}
      {menu && (
        <MemberContextMenu
          key={menu.identityId}
          communityId={communityId}
          identityId={menu.identityId}
          open={menu.aberto}
          ponto={menu.ponto}
          onClose={() => setMenu((m) => m && { ...m, aberto: false })}
          inCall
          onOpenProfile={() => setProfile({ identityId: menu.identityId, anchor: menu.anchor })}
        />
      )}

      {profile && (
        <ProfilePopover
          communityId={communityId}
          identityId={profile.identityId}
          anchor={profile.anchor}
          onClose={() => setProfile(null)}
          inCall
        />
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
    </div>
  );
}
