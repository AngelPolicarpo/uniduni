import { useEffect, useRef } from "react";
import { AudioLines, HeadphoneOff, MicOff, MonitorUp, Signal, SignalLow, Video, VolumeX, WifiOff } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { varDoToken } from "../../ipc/cores";
import { cn } from "../../lib/cn";
import { useVisibilidade } from "../../live/distribuicao/visibilidade";
import { cameraLocal, cameraRecebida } from "../../live/cameraStreams";
import { Avatar } from "../../components/ui/Avatar";
import { Skeleton } from "../../components/ui/Skeleton";
import { Tooltip } from "../../components/ui/Tooltip";
import { corDoCargoComoTexto } from "../../lib/role";
import { selectHighestRole, useCommunityStore, useFindMember } from "../../store/communityStore";
import { useSettingsStore, volumeDaPessoa } from "../../store/settingsStore";
import { useVoiceStore } from "../../store/voiceStore";
import type { MeshStatus, VoiceParticipant } from "../../domain/types";
import { useGestoDeContexto } from "../../components/ui/useGestoDeContexto";
import { MarcaDeNomeRepetido } from "../members/NomeDeMembro";
import type { PontoDeMenu } from "../../components/ui/menuDeContexto";
import { conexaoDe } from "./conexaoDe";

export interface VoiceTileProps {
  communityId: string;
  participant: VoiceParticipant;
  isLocal: boolean;
  /** Mobile e tira de miniaturas: linha compacta em vez de card (§9, 2.3). */
  compact?: boolean;
  /** Mesma interação da miniatura, apresentada como linha do painel de membros. */
  emLista?: boolean;
  /**
   * §9, 2.3.2 — este é o tile fixado como principal: ocupa a área grande em vez de
   * uma célula da grade, e por isso é a altura disponível que o dimensiona, não a
   * proporção do card.
   */
  destaque?: boolean;
  /**
   * §9, 2.3.2 — há câmera ligada nesta chamada, então a grade inteira vai a 16:9.
   * É decisão da grade e não do tile: ver o comentário na classe abaixo.
   */
  widescreen?: boolean;
  onOpenProfile: (identityId: string, anchor: DOMRect) => void;
  /**
   * Botão direito / long-press no tile: o menu de membro no ponto do gesto (§6), o mesmo da
   * linha de participante na lista de canais (U-33, emenda de 2026-12-10).
   */
  onOpenMenu?: (identityId: string, ponto: PontoDeMenu, anchor: DOMRect) => void;
}

/**
 * §9, 2.3 / §11, B7 — a conexão com esta pessoa quando não é a normal, por extenso no tile. Quem
 * ainda está chegando não é quem está com a conexão ruim, e nenhum dos dois é quem está calado.
 */
const CONEXAO: Record<Exclude<MeshStatus, "ok">, { texto: string; cor: string }> = {
  connecting: { texto: "Conectando…", cor: "text-text-tertiary" },
  degraded: { texto: "Conexão instável", cor: "text-conn-degraded" },
  failed: { texto: "Sem conexão com você", cor: "text-conn-failed" },
};

/** Sumiu sem se despedir, e a sala ainda a espera: rede que caiu, ou o Uniduni dela reabrindo. */
const VOLTANDO = { texto: "Reconectando…", cor: "text-conn-degraded" };

/**
 * Quanto o clique do mouse espera pelo segundo antes de abrir o perfil. Sem a espera, fixar com
 * clique duplo abria também o perfil, por cima de quem se acabou de fixar.
 */
const ESPERA_DO_SEGUNDO_CLIQUE_MS = 220;

/**
 * Tile de participante de voz/vídeo (§6) — avatar + anel de fala + ícones de
 * estado sobrepostos no canto.
 *
 * O anel de fala vem do próprio `Avatar` (forma + movimento, §5.4), então
 * nunca colide com o dot de presença: são pistas visuais diferentes no mesmo
 * componente, como a spec exige por acessibilidade.
 */
export function VoiceTile({
  communityId,
  participant,
  isLocal,
  emLista = false,
  compact = emLista,
  destaque = false,
  widescreen = false,
  onOpenProfile,
  onOpenMenu,
}: VoiceTileProps) {
  const gesto = useGestoDeContexto(
    (ponto) =>
      onOpenMenu?.(
        participant.identityId,
        ponto,
        new DOMRect(ponto.x, ponto.y, 0, 0),
      ),
    onOpenMenu !== undefined,
  );
  const findMember = useFindMember();
  const member = findMember(communityId, participant.identityId);
  const role = useCommunityStore((state) =>
    selectHighestRole(state, member?.roleIds ?? []),
  );

  // O nome da comunidade (apelido, senão nome — §8 1.4), como em toda tela de membro.
  const name = member ? (member.nickname ?? member.displayName) : "Participante";
  const estadoDaConexao = conexaoDe(participant);
  const failed = estadoDaConexao === "failed";
  const degraded = estadoDaConexao === "degraded";
  const conexao =
    estadoDaConexao === "ok" ? null : participant.semSinal ? VOLTANDO : CONEXAO[estadoDaConexao];
  // Conexão ruim derruba o vídeo antes da voz: o áudio tem prioridade
  // declarada (§9, 2.3.2), e o tile volta a mostrar o avatar.
  const video = participant.cameraOn && conexao === null;
  const cor = member?.avatarRgb ?? varDoToken(member?.avatarColor ?? "role-neutral");
  const videoRef = useRef<HTMLVideoElement>(null);
  useVisibilidade(videoRef, video && !isLocal ? participant.identityId : null);
  // O aviso de que há `MediaStream` novo fora do React — ver `cameraSeq` no store.
  const cameraSeq = useVoiceStore((state) => state.cameraSeq);
  const alternarFixado = useVoiceStore((state) => state.alternarFixado);
  const fixado = useVoiceStore((state) => state.fixadoId === participant.identityId);
  const silenciadoPorMim = useSettingsStore(
    (state) => !isLocal && volumeDaPessoa(state, communityId, participant.identityId) === 0,
  );
  const aberturaDoPerfil = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(aberturaDoPerfil.current), []);

  /**
   * §17.2 — a imagem é real: `<video>` ligado ao `MediaStream` que a malha entregou. O
   * gradiente animado que morava aqui era do mock, e sobreviveu à captura de tela de §83
   * porque a câmera ainda não tinha saído dele.
   *
   * O stream mora fora do React (`live/cameraStreams`), como o da tela: ele precisa
   * sobreviver a re-render, e um `srcObject` recriado a cada render pisca a imagem. Quem
   * está com a câmera ligada vê o que captura; os outros veem o que chegou pela malha.
   */
  useEffect(() => {
    const el = videoRef.current;
    if (el === null) return;
    if (!video) {
      // Soltar o `srcObject` é o que de fato para a decodificação; esconder por CSS
      // continuaria pintando quadro a quadro para ninguém.
      el.srcObject = null;
      return;
    }
    const stream = isLocal ? cameraLocal() : cameraRecebida(participant.identityId);
    if (stream === null) return;
    // Reatribuir o MESMO stream reinicia a decodificação e pisca a imagem — e este efeito
    // roda de novo a cada câmera que entra na chamada, não só a deste tile.
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play().catch(() => undefined);
  }, [video, isLocal, participant.identityId, cameraSeq]);

  /**
   * Desmontar solta o stream. Fica num efeito próprio, sem dependências, porque juntá-lo ao
   * de cima faria a limpeza rodar a cada troca de dependência — e um `srcObject` que vai a
   * `null` e volta no mesmo fôlego pisca a imagem, que é o defeito que o guarda acima evita.
   */
  useEffect(() => {
    const el = videoRef.current;
    return () => {
      if (el !== null) el.srcObject = null;
    };
  }, []);

  const estados: Array<{ Icone: LucideIcon; rotulo: string; cor?: string }> = [];
  if (participant.muted) estados.push({ Icone: MicOff, rotulo: "Microfone desligado" });
  if (participant.deafened) estados.push({ Icone: HeadphoneOff, rotulo: "Áudio desligado" });
  if (silenciadoPorMim) estados.push({ Icone: VolumeX, rotulo: "Silenciado por você" });
  if (participant.cameraOn) estados.push({ Icone: Video, rotulo: "Câmera ligada" });
  if (participant.sharingScreen)
    estados.push({ Icone: MonitorUp, rotulo: "Compartilhando a tela", cor: "text-accent-default" });

  const seloClass = emLista ? "grid size-5 place-items-center text-text-tertiary" : "grid size-6 place-items-center rounded-full bg-surface-app/80";
  const stateIcons = (
    <>
      {estados.map(({ Icone, rotulo, cor = "text-text-secondary" }) => (
        <Tooltip key={rotulo} label={rotulo} side="top">
          <span className={cn(seloClass, cor)}>
            <Icone size={16} strokeWidth={2} aria-hidden="true" />
          </span>
        </Tooltip>
      ))}
      {/*
        §11, B7 passo 3 — falha pontual de mesh, só neste tile. A frase está no corpo dele; aqui
        fica a forma. Sozinho, `SignalLow` é um ponto e um traço de 4px: as barras que faltam vão
        apagadas por trás, e aí ele se lê como sinal fraco.
      */}
      {failed && (
        <span className={cn(seloClass, "text-conn-failed")}>
          <WifiOff size={16} strokeWidth={2} aria-hidden="true" />
        </span>
      )}
      {degraded && (
        <span className={cn(seloClass, "relative text-conn-degraded")}>
          <Signal size={16} strokeWidth={2} aria-hidden="true" className="opacity-30" />
          <SignalLow size={16} strokeWidth={2} aria-hidden="true" className="absolute inset-1" />
        </span>
      )}
    </>
  );

  return (
    <li className={cn(!compact && "min-w-0", destaque && "flex min-h-0 flex-1")}>
      <button
        type="button"
        onClick={(event) => {
          // O tile pode ocupar a tela inteira, e ao lado dele não cabe nada: ancorado nele, o
          // perfil ia parar no canto da janela. A âncora é o clique; pelo teclado, o centro.
          const r = event.currentTarget.getBoundingClientRect();
          const ancora =
            event.detail === 0
              ? new DOMRect(r.left + r.width / 2, r.top + r.height / 2, 0, 0)
              : new DOMRect(event.clientX, event.clientY, 0, 0);
          // `detail` é a contagem de cliques do mouse. Pelo teclado ela é zero, e não há segundo
          // clique a esperar.
          if (event.detail === 0) onOpenProfile(participant.identityId, ancora);
          else if (event.detail === 1)
            aberturaDoPerfil.current = setTimeout(
              () => onOpenProfile(participant.identityId, ancora),
              ESPERA_DO_SEGUNDO_CLIQUE_MS,
            );
        }}
        {...gesto}
        /*
          §9, 2.3.2 — "fixar um tile como principal (clique duplo — desfaz com outro
          clique duplo)". É o que dá ao espectador o controle sobre o que ocupa a área
          grande: sem isto, com alguém transmitindo a tela, TODA câmera da chamada virava
          uma miniatura de 40px e não havia como aumentar nenhuma.
        */
        onDoubleClick={() => {
          clearTimeout(aberturaDoPerfil.current);
          alternarFixado(participant.identityId);
        }}
        // O clique abre o perfil, não alterna nada: `aria-pressed` anunciava um botão de
        // ligar e desligar. O rótulo substitui o conteúdo para quem usa leitor de tela, então é
        // ele que precisa dizer cada estado que os ícones mostram.
        aria-label={[
          `${name}${isLocal ? " (você)" : ""}`,
          ...estados.map((e) => e.rotulo.toLowerCase()),
          ...(conexao ? [conexao.texto.toLowerCase()] : []),
          ...(fixado ? ["fixado como principal"] : []),
        ].join(", ")}
        title={
          fixado
            ? "Clique duplo para desafixar"
            : "Clique duplo para fixar como principal"
        }
        style={compact || video ? undefined : {
          backgroundImage: `radial-gradient(ellipse at 50% 35%, color-mix(in srgb, ${cor} 19%, transparent), transparent 82%)`,
        }}
        className={cn(
          "group relative flex w-full items-center overflow-hidden",
          emLista ? "min-h-11 gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-primary" : [
          // Só sob o mouse a borda muda aos poucos. A cada fala começada ou acabada, isso redesenhava o quadro inteiro por
          // vários quadros: era mais processador do que a chamada toda.
          "hover:transition-colors duration-(--duration-fast) ease-out",
          "bg-surface-sidebar hover:border-border-strong",
          failed ? "border-conn-failed/40" : participant.speaking
            ? "border-presence-online ring-1 ring-inset ring-presence-online"
            : "border-border-default",
          fixado && !compact && "border-accent-default",
          compact
            ? "h-14 shrink-0 gap-3 px-3"
            : destaque
              // Fixado: quem manda no tamanho é a área, não a proporção do card.
              ? "h-full flex-col justify-center gap-2 p-3"
              // Com câmera toda a grade usa 16:9. Só com voz, divide a altura disponível.
              : widescreen
                ? "aspect-video flex-col justify-center gap-2 p-3"
                : "h-full min-h-36 flex-col justify-center gap-3 p-3",
          ],
        )}
      >
        {/*
          §9, 2.3.2 — câmera ligada **troca** o avatar pelo vídeo; não o cobre. Desenhar as
          iniciais da pessoa por cima do rosto dela era herança do mock, onde "vídeo" era um
          gradiente e não havia rosto nenhum embaixo.

          A forma muda com o espaço, e as duas são o mesmo elemento — um só `srcObject`, um
          só `ref`. Na grade o vídeo ocupa o tile inteiro; na linha compacta (que é o que a
          tira de miniaturas ao lado de uma transmissão usa) ele ocupa o lugar do avatar, em
          4:3. Full-bleed numa faixa de 56px recortaria um rosto em tarja e ainda poria o
          nome por cima da imagem.

          Sem som: a voz daquele par já toca no `<audio>` que a malha mantém (§17.4 L-12 e o
          volume por participante de §9). Um segundo caminho de áudio aqui seria a mesma
          pessoa duas vezes, e fora do controle de volume dela.
        */}
        <span
          className={cn(
            video ? (compact ? "relative h-10 w-[3.25rem] shrink-0" : "absolute inset-0") : "hidden",
          )}
        >
          {/* eslint-disable-next-line jsx-a11y/media-has-caption -- vídeo ao vivo de câmera não tem faixa de legenda */}
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            aria-label={isLocal ? "Sua câmera, como os outros a veem" : `Câmera de ${name}`}
            className={cn(
              "h-full w-full rounded-md bg-black object-cover",
              // Você se vê espelhada; os outros te veem como você é.
              isLocal && "scale-x-[-1]",
            )}
          />
          {/*
            Fala ativa continua sendo **anel**, mesmo sem avatar: §5.4 pede forma e
            movimento, e some-la junto com as iniciais deixaria a grade sem dizer quem está
            falando exatamente quando há mais o que olhar.
          */}
          {participant.speaking && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 animate-speaking-ring rounded-md border-2 border-presence-online"
            />
          )}
        </span>

        {!video && (
          <Avatar
            name={name}
            color={member?.avatarColor ?? "role-neutral"}
            rgb={member?.avatarRgb}
            imageId={member?.avatarImageId}
            size={compact ? "md" : "lg"}
            speaking={participant.speaking}
          />
        )}

        {/*
          A coluna encolhe até a largura do filho mais largo. Com um filho só
          — o caso dos tiles sem falha — ela tem a largura do nome e o
          `items-start` não aparece; assim que entra a segunda linha ("Sem
          conexão com você", mais larga), o nome fica preso à esquerda dessa
          caixa e sai 22px do centro do tile, enquanto o avatar acima segue
          centralizado. Na grade o alinhamento é central; na linha compacta,
          onde o texto fica ao lado do avatar, continua à esquerda.

          Sobre vídeo, o nome ganha fundo. Texto claro direto sobre imagem ao vivo é
          ilegível pela metade do tempo e não tem contraste que se possa afirmar: o que
          estava atrás dele antes era uma superfície conhecida, agora é o que a câmera
          estiver mostrando. Na linha compacta não há o que cobrir — a miniatura fica ao
          lado do texto, não atrás dele.
        */}
        <span
          className={cn(
            "flex min-w-0 max-w-full flex-col gap-0.5",
            compact ? "items-start" : "items-center text-center",
            video &&
              !compact &&
              "absolute bottom-3 left-3 max-w-[calc(100%-24px)]! rounded-lg bg-surface-app/90 px-2.5 py-1 backdrop-blur-sm",
          )}
        >
          <span
            className={cn(
              "max-w-full truncate", emLista ? "text-body" : "text-body-emphasis",
              role ? corDoCargoComoTexto(role).className : "text-text-primary",
            )}
            style={role ? corDoCargoComoTexto(role).style : undefined}
          >
            {video && participant.speaking && !compact && (
              <AudioLines size={15} className="mr-1.5 inline-block align-text-bottom text-presence-online" aria-hidden="true" />
            )}
            {name}
            {isLocal && (
              <span className="text-text-tertiary"> (você)</span>
            )}
          </span>
          {/* §6.1 L-5 (b) — nome repetido na chamada leva o `handle` à vista. */}
          {member?.collision === true && <MarcaDeNomeRepetido handle={member.handle} />}
          {conexao && <span className={cn("text-meta", conexao.cor)}>{conexao.texto}</span>}
        </span>

        <span
          className={cn(
            "flex items-center gap-1",
            compact ? "ml-auto" : "absolute top-2 right-2",
          )}
        >
          {stateIcons}
        </span>
      </button>
    </li>
  );
}

/** §11, B7 passo 2 — tiles com skeleton enquanto o mesh se estabelece. */
export function VoiceTileSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <li
      className={cn(
        "flex items-center rounded-md border border-border-default bg-surface-sidebar",
        compact
          ? "h-14 shrink-0 gap-3 px-3"
          : "h-full min-h-36 flex-col justify-center gap-3 p-3",
      )}
    >
      <Skeleton className={compact ? "size-8 rounded-full" : "size-20 rounded-full"} />
      <Skeleton className="h-3 w-24" />
    </li>
  );
}
