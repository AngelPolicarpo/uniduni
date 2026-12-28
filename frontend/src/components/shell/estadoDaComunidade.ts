import type { Community } from "../../domain/types";
import { mencoesPendentes } from "../../lib/format";
import { motivoParada } from "../../live/recusas";

/**
 * O estado de uma comunidade em poucas palavras: a linha sob o nome, na lista de canais, e o
 * nome do ícone no rail. Um lugar só, porque os dois ficam lado a lado na tela.
 */
export type TomDoEstado = "ok" | "espera" | "offline" | "atencao" | "falha";

export interface EstadoDaComunidade {
  texto: string;
  tom: TomDoEstado;
  /** Merece um ponto no ícone do rail: é o que dura e a pessoa precisa saber. */
  noRail?: true;
}

/** §12 — só a espera pulsa: os outros são estados estáveis. */
export const COR_DO_ESTADO: Record<TomDoEstado, string> = {
  ok: "bg-conn-ok",
  espera: "bg-conn-reconnecting motion-safe:animate-conn-pulse",
  offline: "bg-conn-offline",
  atencao: "bg-conn-degraded",
  falha: "bg-conn-failed",
};

/** U-16/U-17 — encerrada, ou eu não faço mais parte: não há mais com quem falar. */
export function ehHistorica(community: Community): boolean {
  return community.endedAt !== undefined || community.removedReason !== undefined;
}

/** Não há outra pessoa na comunidade: não faz sentido dizer que ninguém está online. */
export function soEu(community: Community): boolean {
  return community.memberCount <= 1;
}

export function estadoDaComunidade(community: Community): EstadoDaComunidade {
  if (community.endedAt !== undefined) return { texto: "Encerrada", tom: "offline" };
  if (community.removedReason !== undefined) return { texto: "Somente leitura", tom: "offline" };
  const { status, peers, syncing } = community.connection;
  switch (status) {
    case "joining":
      return { texto: "Entrando…", tom: "espera" };
    case "opening":
      return { texto: "Abrindo…", tom: "espera" };
    case "connected":
      if (syncing !== undefined) return { texto: "Atualizando…", tom: "espera" };
      return { texto: peers === 1 ? "Conectado a 1 pessoa" : `Conectado a ${peers} pessoas`, tom: "ok" };
    case "elsewhere":
      return { texto: "Em uso em outro computador", tom: "atencao", noRail: true };
    case "incompatible":
      return { texto: "Precisa de atualização", tom: "atencao", noRail: true };
    case "failed":
      return { texto: "Não abriu", tom: "falha", noRail: true };
    default:
      if (soEu(community)) return { texto: "Só você por aqui", tom: "offline" };
      return status === "searching"
        ? { texto: "Procurando pessoas…", tom: "espera" }
        : { texto: "Ninguém mais online", tom: "offline", noRail: true };
  }
}

/** O nome do ícone no rail, em partes: quem é, como está e o que chegou. */
export function partesDoRotulo(
  nome: string,
  estado: EstadoDaComunidade,
  chegou: { unread: boolean; mentions: number },
): string[] {
  const partes = [nome];
  if (estado.tom === "espera" || estado.noRail) partes.push(estado.texto.toLowerCase().replace("…", ""));
  if (chegou.mentions > 0) partes.push(mencoesPendentes(chegou.mentions));
  else if (chegou.unread) partes.push("mensagens não lidas");
  return partes;
}

/** Por que a sala de voz não abre agora; `null` quando é só entrar. */
export function motivoDaSalaFechada(community: Community | undefined): string | null {
  if (community?.endedAt !== undefined) return "Esta comunidade foi encerrada";
  if (community?.removedReason !== undefined) return "Você não faz mais parte desta comunidade";
  return motivoParada(community);
}

/**
 * `query.structure` e `query.community` chegam juntas, e é a segunda que diz quem criou. Sem
 * isto, "nenhum canal" e "ainda não li os canais" eram a mesma lista vazia.
 */
export function estruturaLida(community: Community): boolean {
  return community.founderId !== undefined;
}

/** O que dizer na área de conteúdo quando a comunidade não tem canal de texto para abrir. */
export function textoSemCanal(args: { temSala: boolean; historica: boolean }): { titulo: string } {
  if (args.historica) return { titulo: "Esta comunidade não tinha canal de texto" };
  return { titulo: args.temSala ? "Só há canais de voz aqui" : "Nenhum canal ainda" };
}
