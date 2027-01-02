import { useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { destinoCanal, useTemRascunho } from "../../store/rascunhos";
import { BellOff, Hash, HeadphoneOff, MicOff, MonitorUp, MoreHorizontal, PencilLine, Video, Volume2, WifiOff } from "lucide-react";
import { cn } from "../../lib/cn";
import { mencoesPendentes } from "../../lib/format";
import { Avatar } from "../ui/Avatar";
import { Badge } from "../ui/Badge";
import { ChannelContextMenu } from "./ChannelContextMenu";
import { arrastarPessoa, useDestinoDaVoz, usePodeGerirVoz } from "../../features/voice/moderacaoDeVoz";
import { MemberContextMenu } from "../../features/members/MemberContextMenu";
import { ProfilePopover } from "../../features/members/ProfilePopover";
import { motivoDaSalaFechada } from "./estadoDaComunidade";
import { useContextMenu } from "./useContextMenu";
import { useGestoDeContexto } from "../ui/useGestoDeContexto";
import type { PontoDeMenu } from "../ui/menuDeContexto";
import {
  useIsInVoiceChannel,
  useVoiceChannelCount,
  useVoiceChannelParticipantIds,
  useVoiceStore,
} from "../../store/voiceStore";
import type { Channel, Member, VoiceParticipant } from "../../domain/types";
import { NomeDeMembro } from "../../features/members/NomeDeMembro";
import { conexaoDe } from "../../features/voice/conexaoDe";
import { marcarCanalLido } from "../../live/sincronizacao";
import { selectCommunity, selectHasChannelPermission, useCommunityStore, useFindMember, rotuloDoMembro } from "../../store/communityStore";
import { Tooltip } from "../ui/Tooltip";

export interface ChannelListItemProps {
  channel: Channel;
  active: boolean;
  /** Só canal de texto troca a área de conteúdo (§4). */
  onSelect?: () => void;
  /** Canal de voz: entra na chamada sem trocar o conteúdo (§4, 2.3). */
  onJoinVoice?: () => void;
  /** §10, 3.4 — habilita os itens de gestão no menu de contexto. */
  canManage?: boolean;
  /** §10 3.4 (emenda de 2026-12-11) — "Editar canal" também com `gerenciar cargos`. */
  canManageRoles?: boolean;
  /** Por que não dá para mudar a estrutura agora (`motivoParada`); `null` quando dá. */
  parada?: string | null;
  /**
   * §8 1.1 (emenda de 2026-12-11) — a linha como alvo e origem do arrasto. Sem isto a
   * linha não arrasta nem recebe a marca de destino (o item renderizado fora da lista).
   */
  arrasto?: ArrastoDaLinha;
}

/** O que a lista de canais passa a cada linha durante (e para) o arrasto. */
export interface ArrastoDaLinha {
  categoryId: string;
  /** Índice na categoria como está na tela — é o que `destinoNoPonto` lê de volta. */
  indice: number;
  /** `pointerdown` na linha; a lista decide se vira arrasto (permissão, momento, limiar). */
  iniciar: (evento: ReactPointerEvent<HTMLElement>) => void;
  /** Esta linha está sendo arrastada, ou foi solta e espera o núcleo (U-02). */
  levantada: boolean;
  /** Solta e esperando a resposta do `channel.move`. */
  movendo: boolean;
  /** O traço de destino colado nesta linha, em cima ou embaixo. */
  marca: "antes" | "depois" | null;
}

/**
 * Item de lista de canal (§6) — todos os estados obrigatórios:
 * default, hover, ativo (`accent-muted-bg`), não-lido (texto mais claro +
 * dot), menção pendente (badge numérico `feedback-danger`), silenciado
 * (ícone mudo, sem destaque de não-lido) e canal de voz com gente dentro
 * (uma linha por participante abaixo do nome: avatar + nome de exibição).
 *
 * A linha por participante substituiu a fileira de avatares nus (2026-08-27):
 * uma tira de iniciais coloridas só diz *quantos* estão na sala; quem está
 * lá ficava escondido no `sr-only`, legível para o leitor de tela e para
 * ninguém mais. O nome é a informação que faz entrar ou não na chamada.
 *
 * A linha é o quarto gatilho do popover de perfil (§8, 1.4), ao lado da lista
 * de membros, do autor de mensagem e do tile de voz. Botão direito nela abre
 * o menu de contexto **da pessoa** (§6): o do canal é do resto do item, e
 * empilhar os dois no mesmo gesto deixava o gesto sem alvo definido.
 *
 * Canal de voz é o ponto de entrada de 2.3: clicar entra na chamada e abre a
 * grade **por cima** do conteúdo — o canal de texto aberto continua onde
 * estava (§4). A sala em que se está tem destaque próprio, no verde de "ao vivo", e cada pessoa
 * nela mostra se fala, se está muda e se transmite, sem abrir a grade. Com a grade na tela ela é o
 * item ativo, e ganha o contorno dele.
 */
export function ChannelListItem({
  channel,
  active,
  onSelect,
  onJoinVoice,
  canManage = false,
  canManageRoles = false,
  parada = null,
  arrasto,
}: ChannelListItemProps) {
  const findMember = useFindMember();
  const menu = useContextMenu();
  const gesto = useGestoDeContexto(menu.abrirNoPonto);
  // Participante da lista cujo perfil está aberto (§8, 1.4) — o mesmo popover
  // dos outros três gatilhos, com o retângulo da linha como âncora.
  const [profile, setProfile] = useState<{
    identityId: string;
    anchor: DOMRect;
  } | null>(null);
  // Botão direito na pessoa é do menu DELA; o do canal fica com o resto do
  // item. Guarda o retângulo da linha porque "Ver perfil" precisa ancorar o
  // popover na linha, e o ponto porque o menu abre onde foi o clique.
  const [participantMenu, setParticipantMenu] = useState<{
    identityId: string;
    anchor: DOMRect;
    ponto: PontoDeMenu;
  } | null>(null);
  const temRascunho = useTemRascunho(destinoCanal(channel));
  const isVoice = channel.type === "voice";
  const destinoVoz = useDestinoDaVoz(channel);
  // A ocupação vem do núcleo; a chamada em curso sobrepõe, senão a lista não
  // mostraria a identidade local depois que ela entra.
  const participantIds = useVoiceChannelParticipantIds(channel);
  const ocupacao = useVoiceChannelCount(channel);
  // §17.6 — a ocupação traz só as cinco primeiras chaves; o resto é número, não nome.
  const alemDaLista = isVoice ? Math.max(0, ocupacao - participantIds.length) : 0;
  const limite = isVoice ? channel.maxParticipants : undefined;
  const inThisCall = useIsInVoiceChannel(channel.id);
  // Ao voltar de outra lista, traga a sala e seus participantes à vista sem tirar o foco da grade.
  const item = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (active && inThisCall) item.current?.scrollIntoView?.({ block: "nearest" });
  }, [active, inThisCall]);
  const community = useCommunityStore((state) => selectCommunity(state, channel.communityId));
  // Quando a entrada não vai valer, a linha fica visível e desligada, com o motivo (§8 1.1).
  // Quem já está na chamada continua podendo trazer a grade de volta.
  // §8 1.1 (emenda de 2026-12-11) — sem `voice_speak` NESTA sala (`backend-v2.md` §9.6) a
  // entrada seria recusada. Só quando o núcleo já resolveu o canal (`myPermissions`).
  const podeFalar = useCommunityStore(
    (state) =>
      channel.myPermissions === undefined ||
      selectHasChannelPermission(state, channel.communityId, channel.id, "voice_speak"),
  );
  const semVoz =
    !isVoice || inThisCall
      ? null
      : (motivoDaSalaFechada(community) ??
        (podeFalar ? null : "Você não pode entrar nesta sala"));
  // Silenciado perde o destaque de não-lido, nunca a menção (§6).
  const unread = channel.unreadCount > 0 && !channel.muted;

  const ChannelIcon = isVoice ? Volume2 : Hash;

  const content = (
    <>
      <ChannelIcon
        size={20}
        strokeWidth={2}
        className={cn(
          "shrink-0",
          inThisCall ? "text-presence-online" : active ? "text-accent-readable" : "text-text-tertiary",
        )}
        aria-hidden="true"
      />

      <span className="min-w-0 flex-1 truncate text-left">{channel.name}</span>
      {semVoz !== null && <span className="sr-only">, {semVoz}</span>}
      {inThisCall && <span className="sr-only">, você está nesta chamada</span>}

      {unread && <span className="sr-only">Mensagens não lidas</span>}

      {/*
        Indicadores da direita cedem o canto ao "⋯" no hover: o botão ocupa
        exatamente este espaço, e deixá-los por baixo dele empilhava duas
        informações no mesmo lugar — o "AO VIVO" de uma sala com gente dentro
        ficava metade escondido atrás do gatilho. Some por opacidade, não por
        `hidden`: o leitor de tela continua anunciando o estado do canal, e a
        largura não muda, então nada pula de lugar quando o ponteiro entra.
      */}
      <span
        className={cn(
          "flex shrink-0 items-center gap-1.5",
          "transition-opacity duration-(--duration-fast) ease-out",
          // Com o "⋯" à vista, o nome comprido para antes dele, mesmo sem indicador nenhum.
          "group-hover:min-w-7 group-hover:opacity-0 group-has-focus-visible:min-w-7 group-has-focus-visible:opacity-0",
          menu.open && "min-w-7 opacity-0",
        )}
      >
        {!active && temRascunho && (
          <span className="inline-flex items-center gap-1 text-caption font-semibold text-accent-readable">
            <PencilLine size={13} aria-hidden="true" />
            Rascunho
          </span>
        )}
        {channel.muted && (
          <BellOff
            size={16}
            strokeWidth={2}
            role="img"
            aria-label="Silenciado"
            className="shrink-0 text-text-tertiary"
          />
        )}

        {isVoice && participantIds.length > 0 && (
          <Badge tone="live">AO VIVO</Badge>
        )}

        {/*
          §6.6 (emenda de 2026-12-01, B38) — o limite que quem administra escolheu. Pode
          passar dele ("12/10"): baixar o limite não tira ninguém (§17.4).
        */}
        {limite !== undefined && (
          <span
            className={cn(
              "text-meta tabular-nums",
              ocupacao >= limite ? "text-feedback-warning" : "text-text-tertiary",
            )}
            aria-label={`${ocupacao} de ${limite} participantes${ocupacao >= limite ? ", cheio" : ""}`}
          >
            {ocupacao}/{limite}
          </span>
        )}

        {channel.pendingMentions > 0 && (
          <Badge
            count={channel.pendingMentions}
            srLabel={mencoesPendentes(channel.pendingMentions)}
          />
        )}
      </span>
    </>
  );

  // Um estado por vez: com duas cores na lista vencia a ordem da folha de estilo, e a sala
  // desligada parecia disponível.
  const rowClass = cn(
    "flex h-9 w-full items-center gap-2 rounded-md px-2.5",
    "transition-colors duration-(--duration-fast) ease-out",
    inThisCall && active
      ? "bg-presence-online/10 text-body-emphasis text-text-primary inset-ring inset-ring-presence-online/25"
      : semVoz !== null
        ? "cursor-not-allowed text-text-disabled"
        : active
          ? "bg-accent-muted-bg text-body-emphasis text-text-primary inset-ring inset-ring-accent-default/25"
          : cn(
              "hover:bg-surface-primary hover:text-text-primary",
              inThisCall
                ? "bg-presence-online/10 text-body-emphasis text-text-primary"
                : unread
                  ? "text-body-emphasis text-text-primary"
                  : channel.muted
                    ? "text-text-tertiary"
                    : "text-text-secondary",
            ),
  );

  const linha = (
    <button
      type="button"
      data-linha-da-lista={channel.id}
      onClick={(event) => {
        // §8 1.1.1 — Shift+clique é "Marcar como lido", o caminho sem menu (§19.4). Ele
        // silenciava o canal, que já tem o sino no cabeçalho, e no canal de voz impedia
        // entrar. Voz não tem o que ler: o Shift+clique entra, como o clique.
        if (event.shiftKey && !isVoice) {
          event.preventDefault();
          marcarCanalLido(channel.communityId, channel.id);
          return;
        }
        if (isVoice) {
          if (semVoz === null) onJoinVoice?.();
        } else {
          onSelect?.();
        }
      }}
      aria-current={active ? "true" : undefined}
      aria-disabled={semVoz !== null || undefined}
      className={rowClass}
    >
      {content}
    </button>
  );

  return (
    <li
      ref={item}
      {...gesto}
      // `destinoNoPonto` mede o `li` inteiro: a sala de voz leva junto a lista de quem
      // está nela, e soltar sobre essa lista é soltar perto daquele canal.
      data-alvo-canal={arrasto ? channel.id : undefined}
      {...destinoVoz.eventos}
      data-categoria={arrasto?.categoryId}
      data-indice={arrasto?.indice}
      aria-busy={arrasto?.movendo || undefined}
      className={cn(arrasto && "relative", destinoVoz.classe)}
    >
      {/*
        §17 (emenda de 2026-12-11) — o traço de destino. Absoluto, sobre a fresta entre
        duas linhas: ocupar altura empurraria as linhas, e o destino sob o ponteiro
        mudaria com o próprio traço.
      */}
      {arrasto?.marca && (
        <span
          aria-hidden="true"
          data-marca-de-destino={arrasto.marca}
          className={cn(
            "pointer-events-none absolute right-1 left-1 z-10 h-0.5 rounded-full bg-accent-default",
            arrasto.marca === "antes" ? "-top-0.5" : "-bottom-0.5",
          )}
        />
      )}
      {arrasto?.movendo && <span className="sr-only">Movendo {channel.name}</span>}
      {/*
        A linha do canal é o seu próprio bloco, separada da lista de gente
        embaixo: o "⋯", o dot e o menu de contexto se ancoram nela, e não no
        `li` inteiro. Enquanto o `li` era a âncora, três participantes
        empurravam o menu do canal 80px para baixo do canal que ele governa.
      */}
      <div
        className={cn(
          "group relative rounded-md",
          // §17 — a linha arrastada levanta, como o cargo na lista de cargos.
          arrasto?.levantada && "bg-surface-elevated shadow-elevated ring-1 ring-border-strong",
          arrasto?.movendo && "opacity-60",
        )}
        onPointerDown={arrasto?.iniciar}
      >
        {/* Dot de não-lido na borda da lista, fora do retângulo do item ativo
            para os dois estados nunca se sobreporem (§6). Inteiro, na folga ao lado da linha:
            colado na borda e arredondado só de um lado, parecia cortado. */}
        {unread && (
          <span
            className="pointer-events-none absolute top-1/2 -left-1.5 h-2 w-1 -translate-y-1/2 rounded-full bg-text-primary"
            aria-hidden="true"
          />
        )}

        <Tooltip
          label={semVoz ?? channel.name}
          soSeCortado={semVoz === null}
          side="right"
          className="w-full"
        >
          {linha}
        </Tooltip>

        {/*
          Caminho equivalente ao botão direito (§19.4): teclado e toque chegam
          ao mesmo menu pelo "⋯", que aparece no hover e no foco. Fica sobre a
          borda direita, cobrindo os badges — como no gênero.
        */}
        <span className="absolute top-0.5 right-1">
          <Tooltip label="Opções do canal" side="top">
            <button
              type="button"
              onClick={menu.toggle}
              data-sem-arrasto
              data-acao-da-linha
              aria-label={`Opções de ${channel.name}`}
              aria-haspopup="menu"
              aria-expanded={menu.open}
              // Opacidade, não `hidden`: um botão com `display: none` não recebe Tab. Aparece com
              // o foco da linha, que é de onde o Tab chega aqui.
              className={cn(
                "grid size-8 place-items-center rounded-md",
                "text-text-secondary hover:bg-surface-elevated hover:text-text-primary",
                "opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 focus-visible:bg-surface-elevated",
                menu.open && "opacity-100",
              )}
            >
              <MoreHorizontal size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          </Tooltip>
        </span>

        <ChannelContextMenu
          channel={channel}
          canManage={canManage}
          canManageRoles={canManageRoles}
          parada={parada}
          open={menu.open}
          onClose={menu.close}
          ponto={menu.ponto}
        />
      </div>

      {isVoice && participantIds.length > 0 && (
        <ul className="mt-0.5 mb-1 flex flex-col gap-0.5">
          {participantIds.map((identityId) => {
            const member = findMember(channel.communityId, identityId);
            if (!member) return null;
            return (
              <ParticipanteDaChamada
                key={identityId}
                member={member}
                channelId={channel.id}
                inCall={inThisCall}
                menu={participantMenu?.identityId === identityId ? participantMenu : null}
                onOpenProfile={(anchor) => setProfile({ identityId, anchor })}
                onOpenMenu={(anchor, ponto) =>
                  setParticipantMenu({ identityId, anchor, ponto })
                }
                onCloseMenu={() => setParticipantMenu(null)}
              />
            );
          })}
          {alemDaLista > 0 && (
            <li className="flex h-7 items-center pr-2 pl-8 text-meta text-text-tertiary">
              {alemDaLista === 1 ? "e mais 1 pessoa" : `e mais ${alemDaLista} pessoas`}
            </li>
          )}
        </ul>
      )}

      {profile && (
        <ProfilePopover
          communityId={channel.communityId}
          identityId={profile.identityId}
          anchor={profile.anchor}
          onClose={() => setProfile(null)}
          /* Volume individual e silenciar-nesta-chamada (§8, 1.4) só valem
             quando os dois estão na MESMA chamada — daqui isso é verdade
             exatamente quando a chamada local é a deste canal. */
          inCall={inThisCall}
        />
      )}
    </li>
  );
}

/**
 * O que a pessoa está fazendo na chamada, à direita do nome: as mesmas pistas do tile da grade
 * (2.3). Ensurdecida já diz muda, então só um dos dois aparece.
 */
function EstadosNaChamada({ participante: p }: { participante: VoiceParticipant }) {
  const estados = [
    p.sharingScreen && { Icone: MonitorUp, texto: "Compartilhando a tela", cor: "text-accent-readable" },
    p.cameraOn && { Icone: Video, texto: "Câmera ligada", cor: "text-text-secondary" },
    p.deafened
      ? { Icone: HeadphoneOff, texto: "Áudio desligado", cor: "text-text-tertiary" }
      : p.muted && { Icone: MicOff, texto: "Microfone desligado", cor: "text-text-tertiary" },
    conexaoDe(p) === "failed" && { Icone: WifiOff, texto: "Sem conexão com você", cor: "text-conn-failed" },
  ].filter((estado) => estado !== false);

  return (
    <>
      {p.speaking && <span className="sr-only">, falando</span>}
      {estados.map(({ Icone, texto, cor }) => (
        <Tooltip key={texto} label={texto} side="top" className="shrink-0">
          <Icone size={16} strokeWidth={2} className={cor} aria-hidden="true" />
          <span className="sr-only">, {texto.toLowerCase()}</span>
        </Tooltip>
      ))}
    </>
  );
}

interface ParticipanteDaChamadaProps {
  member: Member;
  channelId: string;
  inCall: boolean;
  menu: { anchor: DOMRect; ponto: PontoDeMenu } | null;
  onOpenProfile: (anchor: DOMRect) => void;
  onOpenMenu: (anchor: DOMRect, ponto: PontoDeMenu) => void;
  onCloseMenu: () => void;
}

/**
 * Uma pessoa dentro do canal de voz (§6, item de lista de canal). Clique abre o perfil
 * (§8, 1.4); botão direito e long-press abrem o menu DELA, no ponto do gesto — o gesto não
 * chega ao item do canal, que fica com o resto da linha.
 */
function ParticipanteDaChamada({
  member,
  channelId,
  inCall,
  menu,
  onOpenProfile,
  onOpenMenu,
  onCloseMenu,
}: ParticipanteDaChamadaProps) {
  const linha = useRef<HTMLButtonElement>(null);
  const pode = usePodeGerirVoz(member.communityId, channelId, member.identityId);
  // Só da chamada em que se está: das outras salas o núcleo diz quem está, não o que faz.
  const participante = useVoiceStore((state) =>
    state.channelId === channelId
      ? state.participants.find((p) => p.identityId === member.identityId)
      : undefined,
  );
  const gesto = useGestoDeContexto((ponto) =>
    onOpenMenu(
      linha.current?.getBoundingClientRect() ?? new DOMRect(ponto.x, ponto.y, 0, 0),
      ponto,
    ),
  );
  return (
    <li className="relative">
      <Tooltip label={rotuloDoMembro(member)} soSeCortado side="right" className="w-full">
        <button
          ref={linha}
          type="button"
          data-linha-da-lista={member.identityId}
          data-sem-arrasto=""
          {...(pode ? arrastarPessoa({ communityId: member.communityId, channelId, identityKey: member.identityId }) : {})}
          onClick={(event) => onOpenProfile(event.currentTarget.getBoundingClientRect())}
          {...gesto}
          className={cn(
            "flex h-8 w-full items-center gap-2 rounded-md pr-2 pl-9 text-left",
            pode && "cursor-grab active:cursor-grabbing",
            "text-text-secondary",
            "transition-colors duration-(--duration-fast) ease-out",
            "hover:bg-surface-primary hover:text-text-primary",
          )}
        >
          <Avatar
            name={rotuloDoMembro(member)}
            color={member.avatarColor}
            rgb={member.avatarRgb}
            imageId={member.avatarImageId}
            size="sm"
            speaking={participante?.speaking}
          />
          <NomeDeMembro
            communityId={member.communityId}
            identityId={member.identityId}
            className="flex-1 text-meta"
          />
          {participante && <EstadosNaChamada participante={participante} />}
        </button>
      </Tooltip>

      <MemberContextMenu
        communityId={member.communityId}
        identityId={member.identityId}
        open={menu !== null}
        ponto={menu?.ponto ?? null}
        onClose={onCloseMenu}
        inCall={inCall}
        voiceChannelId={channelId}
        onOpenProfile={() => {
          if (menu) onOpenProfile(menu.anchor);
        }}
      />
    </li>
  );
}
