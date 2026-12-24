import type { Community, HostStatus } from "../../domain/types";
import { mencoesPendentes } from "../../lib/format";
import { dicaSemHost, motivoSemVoz } from "../../live/recusas";

/**
 * O estado de uma comunidade em poucas palavras: a linha sob o nome, na lista de canais, e o
 * nome do ícone no rail. Um lugar só, porque os dois ficam lado a lado na tela. Antes a lista
 * só sabia dizer "Host online", e nos outros sete estados a linha simplesmente sumia.
 */
export type TomDoEstado = "ok" | "espera" | "offline" | "atencao" | "falha";

export interface EstadoDaComunidade {
  texto: string;
  tom: TomDoEstado;
}

/** §12 — só a espera pulsa: os outros são estados estáveis. */
export const COR_DO_ESTADO: Record<TomDoEstado, string> = {
  ok: "bg-conn-ok",
  espera: "bg-conn-reconnecting motion-safe:animate-conn-pulse",
  offline: "bg-conn-offline",
  atencao: "bg-conn-degraded",
  falha: "bg-conn-failed",
};

/** U-16/U-17 — encerrada, ou eu não faço mais parte: não há host de quem esperar. */
export function ehHistorica(community: Community): boolean {
  return community.endedAt !== undefined || community.removedReason !== undefined;
}

export function estadoDaComunidade(community: Community, hostStatus: HostStatus): EstadoDaComunidade {
  if (community.endedAt !== undefined) return { texto: "Encerrada", tom: "offline" };
  if (community.removedReason !== undefined) return { texto: "Somente leitura", tom: "offline" };
  switch (hostStatus) {
    case "online":
      return { texto: community.isHostedByMe ? "Você é o host" : "Host online", tom: "ok" };
    case "connecting":
      return { texto: "Conectando…", tom: "espera" };
    case "reconnecting":
      return { texto: "Reconectando…", tom: "espera" };
    case "incompatible":
      return { texto: "Versões diferentes", tom: "atencao" };
    case "forked":
      return { texto: "Cópias divergentes", tom: "falha" };
    default:
      return { texto: "Host offline", tom: "offline" };
  }
}

/**
 * O nome do ícone no rail, em partes: quem é, como está e o que chegou. Vale para o leitor de
 * tela e para o tooltip, que antes diziam coisas diferentes: o tooltip escondia as menções de
 * uma comunidade offline, e nenhum dos dois conhecia "reconectando" ou "versões diferentes".
 */
export function partesDoRotulo(
  nome: string,
  estado: EstadoDaComunidade,
  chegou: { unread: boolean; mentions: number },
): string[] {
  const partes = [nome];
  if (estado.tom !== "ok") partes.push(estado.texto.toLowerCase().replace("…", ""));
  if (chegou.mentions > 0) partes.push(mencoesPendentes(chegou.mentions));
  else if (chegou.unread) partes.push("mensagens não lidas");
  return partes;
}

/** Por que a sala de voz não abre agora; `null` quando é só entrar. */
export function motivoDaSalaFechada(community: Community | undefined, hostStatus: HostStatus): string | null {
  // "Precisa do host conectado" prometeria uma volta que não existe.
  if (community?.endedAt !== undefined) return "Esta comunidade foi encerrada";
  if (community?.removedReason !== undefined) return "Você não faz mais parte desta comunidade";
  return hostStatus === "online" ? null : motivoSemVoz(hostStatus);
}

/**
 * Por que criar, mover ou excluir canal está desligado agora. "Está offline" só quando está:
 * com o host conectado e o log bifurcado, ou ainda conectando, a frase seria falsa.
 */
export function motivoSemEstrutura(community: Community, hostStatus: HostStatus): string {
  const porque = `a estrutura de canais ${dicaSemHost(hostStatus)}`;
  return hostStatus === "offline"
    ? `${community.name} está offline — ${porque}`
    : `${community.name}: ${porque}`;
}

/**
 * `query.structure` e `query.community` chegam juntas, e é a segunda que diz quem hospeda: até
 * lá `hostPeerId` é a própria comunidade (`adaptadores.ts`). Sem isto, "nenhum canal" e "ainda
 * não li os canais" eram a mesma lista vazia.
 */
export function estruturaLida(community: Community): boolean {
  return community.hostPeerId !== community.id;
}

/** O que dizer na área de conteúdo quando a comunidade não tem canal de texto para abrir. */
export function textoSemCanal(args: {
  temSala: boolean;
  podeCriar: boolean;
  historica: boolean;
  hostStatus: HostStatus;
}): { titulo: string; texto: string } {
  const { temSala, podeCriar, historica, hostStatus } = args;
  if (historica)
    return { titulo: "Nada para ler aqui", texto: "Esta comunidade não tinha canal de texto." };
  if (temSala)
    return {
      titulo: "Só canais de voz por aqui",
      texto: hostStatus === "online" ? "Escolha uma sala na lista para entrar na chamada." : `${motivoSemVoz(hostStatus)}.`,
    };
  switch (hostStatus) {
    case "online":
      return {
        titulo: "Nenhum canal ainda",
        texto: podeCriar
          ? "Crie o primeiro canal para a conversa começar."
          : "Os canais aparecem aqui assim que chegarem.",
      };
    case "connecting":
    case "reconnecting":
      return {
        titulo: "Buscando os canais…",
        texto: "Eles aparecem aqui assim que a conexão com quem hospeda for feita.",
      };
    default:
      return {
        titulo: "Os canais ainda não chegaram",
        texto: "Eles aparecem aqui quando este computador conseguir falar com quem hospeda.",
      };
  }
}
