import {
  Ban,
  Clock,
  Crown,
  FolderPlus,
  Hash,
  History,
  Link2Off,
  LogOut,
  MessageSquareOff,
  Pencil,
  RefreshCcw,
  ShieldOff,
  SlidersHorizontal,
  TimerOff,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { SelectOption } from "../../components/ui/Select";
import type { Member, ModerationAction, ModerationActionType, Permission, Role } from "../../domain/types";
import { rotuloDoMembro } from "../../store/communityStore";

interface AcaoDoLog {
  icone: LucideIcon;
  /** O que a pessoa fez, entre o nome dela e o alvo. */
  verbo: string;
  /** O que vem depois do alvo, quando a frase não acaba nele. */
  depois?: string;
  /** O alvo não diz nada a quem lê: a comunidade inteira, ou a chave de um convite. */
  semAlvo?: true;
  /** No filtro. */
  filtro: string;
}

/**
 * Os tipos de §6.13, cada um com a sua frase: o log é lido, não decifrado (§10, 3.3). O `Record`
 * faz o tipo novo que não ganhar frase aqui quebrar a compilação.
 */
export const ACOES_DO_LOG: Record<ModerationActionType, AcaoDoLog> = {
  ban: { icone: Ban, verbo: "baniu", filtro: "Banimentos" },
  revokeBan: { icone: ShieldOff, verbo: "revogou o banimento de", filtro: "Banimentos revogados" },
  kick: { icone: UserMinus, verbo: "expulsou", filtro: "Expulsões" },
  timeout: { icone: Clock, verbo: "aplicou timeout em", filtro: "Timeouts" },
  removeTimeout: { icone: TimerOff, verbo: "removeu o timeout de", filtro: "Timeouts removidos" },
  deleteMessage: { icone: MessageSquareOff, verbo: "apagou uma mensagem de", filtro: "Mensagens apagadas" },
  revokeInvite: { icone: Link2Off, verbo: "revogou um convite", semAlvo: true, filtro: "Convites revogados" },
  createRole: { icone: UserPlus, verbo: "criou o cargo", filtro: "Cargos criados" },
  updateRole: { icone: Pencil, verbo: "editou o cargo", filtro: "Cargos editados" },
  deleteRole: { icone: Trash2, verbo: "excluiu o cargo", filtro: "Cargos excluídos" },
  createChannel: { icone: Hash, verbo: "criou o canal", filtro: "Canais criados" },
  updateChannel: { icone: Pencil, verbo: "editou o canal", filtro: "Canais editados" },
  deleteChannel: { icone: Trash2, verbo: "excluiu o canal", filtro: "Canais excluídos" },
  createCategory: { icone: FolderPlus, verbo: "criou a categoria", filtro: "Categorias criadas" },
  renameCategory: { icone: Pencil, verbo: "renomeou a categoria para", filtro: "Categorias renomeadas" },
  deleteCategory: { icone: Trash2, verbo: "excluiu a categoria", filtro: "Categorias excluídas" },
  setOverwrite: { icone: SlidersHorizontal, verbo: "mudou as permissões do canal", filtro: "Permissões de canais e categorias" },
  syncPermissions: { icone: RefreshCcw, verbo: "sincronizou o canal", depois: "com a categoria", filtro: "Permissões sincronizadas" },
  updateCommunity: { icone: Pencil, verbo: "mudou a identidade da comunidade", semAlvo: true, filtro: "Identidade da comunidade" },
  setSuccessors: { icone: Users, verbo: "definiu quem pode assumir a hospedagem", semAlvo: true, filtro: "Sucessão da hospedagem" },
  assumeHost: { icone: Crown, verbo: "assumiu a hospedagem da comunidade", semAlvo: true, filtro: "Trocas de hospedagem" },
  endCommunity: { icone: LogOut, verbo: "encerrou a comunidade", semAlvo: true, filtro: "Encerramento" },
};

/** Tipo que esta versão não conhece: quem hospeda pode estar numa versão mais nova. */
const DESCONHECIDA: Omit<AcaoDoLog, "filtro"> = {
  icone: History,
  verbo: "fez algo que esta versão do Uniduni ainda não sabe descrever",
  semAlvo: true,
};

export function acaoDoLog(entry: ModerationAction): Omit<AcaoDoLog, "filtro"> {
  const acao = Object.hasOwn(ACOES_DO_LOG, entry.type) ? ACOES_DO_LOG[entry.type] : DESCONHECIDA;
  // §10 3.4 (emenda de 2026-12-11) — o log guarda o canal ou a categoria, não o cargo
  // (`backend-v2.md` §9.6); o prefixo do id (§7.3) diz qual dos dois.
  return entry.type === "setOverwrite" && entry.targetId.startsWith("cat-")
    ? { ...acao, verbo: "mudou as permissões da categoria" }
    : acao;
}

/** Os três filtros de §10 3.3; `null` é "todos". */
export interface FiltrosDoLog {
  acao: ModerationActionType | null;
  /** A opção inteira: quem já saiu só tem nome nos registros, que o filtro pode tirar da tela. */
  pessoa: SelectOption | null;
  periodo: Periodo | null;
}

export type Periodo = "today" | "7d" | "30d";

export const SEM_FILTRO: FiltrosDoLog = { acao: null, pessoa: null, periodo: null };

export const semFiltro = (filtros: FiltrosDoLog) => Object.values(filtros).every((filtro) => filtro === null);

/** A opção "todos" de cada `Select`. */
export const TODOS = "all";

export const ACOES_DO_FILTRO: SelectOption[] = [
  { value: TODOS, label: "Todas as ações" },
  ...Object.entries(ACOES_DO_LOG).map(([value, { filtro }]) => ({ value, label: filtro })),
];

/** Os mesmos da busca (§8 1.2). */
export const PERIODOS_DO_FILTRO: SelectOption[] = [
  { value: TODOS, label: "Todo o período" },
  { value: "today", label: "Hoje" },
  { value: "7d", label: "Últimos 7 dias" },
  { value: "30d", label: "Últimos 30 dias" },
];

/** "Hoje" começa à meia-noite deste computador, como na busca (`backend-v2.md` §23.1). */
export function inicioDoPeriodo(periodo: Periodo, agora = new Date()): number {
  if (periodo === "today") return new Date(agora).setHours(0, 0, 0, 0);
  return agora.getTime() - (periodo === "7d" ? 7 : 30) * 24 * 60 * 60 * 1000;
}

/** As permissões cujo uso vira registro (`backend-v2.md` §7.4). */
const QUE_DEIXAM_REGISTRO: ReadonlySet<Permission> = new Set<Permission>([
  "manage_community",
  "manage_channels",
  "manage_roles",
  "manage_messages",
  "create_invite",
  "kick_members",
  "ban_members",
  "timeout_members",
]);

/**
 * Quem o filtro por responsável oferece: quem tem hoje permissão para agir, e quem aparece nos
 * registros já lidos, que pode ter saído. Nome repetido leva o `handle` (§6.1 L-5).
 */
export function responsaveis(
  membros: Member[],
  cargos: Role[],
  registros: ModerationAction[],
  escolhida: SelectOption | null,
): SelectOption[] {
  const comPoder = new Set(
    cargos.filter((c) => c.permissions.some((p) => QUE_DEIXAM_REGISTRO.has(p))).map((c) => c.id),
  );
  const pessoas = new Map<string, { nome: string; handle?: string }>();
  if (escolhida !== null) pessoas.set(escolhida.value, { nome: escolhida.label });
  for (const r of registros) {
    pessoas.set(r.authorId, {
      nome: r.authorLabel ?? `${r.authorId.slice(0, 8)}…`,
      ...(r.authorHandle !== undefined ? { handle: r.authorHandle } : {}),
    });
  }
  for (const m of membros) {
    if (pessoas.has(m.identityId) || m.roleIds.some((id) => comPoder.has(id)))
      pessoas.set(m.identityId, { nome: rotuloDoMembro(m), handle: m.handle });
  }
  const nomes = [...pessoas.values()].map((p) => p.nome);
  const repetido = (nome: string) => nomes.indexOf(nome) !== nomes.lastIndexOf(nome);
  return [...pessoas]
    .map(([value, { nome, handle }]) => ({
      value,
      label: handle !== undefined && repetido(nome) ? `${nome} (${handle})` : nome,
    }))
    .toSorted((a, b) => a.label.localeCompare(b.label, "pt-BR"));
}
