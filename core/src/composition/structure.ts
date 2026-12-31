// Canais, categorias, permissões por canal e a cara da comunidade: a metade de **escrita** de §15.4 para a estrutura. A
// regra continua no `fold` (R-6, R-7, R-20, R-26 e os limites de §8.6); o que mora aqui é a tradução da fronteira:
//
//   1. §15.4 endereça posição por **id** (`afterChannelId`) e a op de §7.4 carrega **rank** (`afterRank`/`beforeRank`):
//      converter um no outro exige ler o estado;
//   2. a resposta traz o id do que nasceu, que sai do número que a ação levou (§7.3).
import {
  CHANNEL_MAX_PARTICIPANTS_MAX, CHANNEL_MAX_PARTICIPANTS_MIN, CHANNEL_TYPE, QUEUE_TURN_MAX_SECONDS, QUEUE_TURN_MIN_SECONDS, SPEECH_MODE,
  checkCategoryName, checkChannelName, checkChannelTopic, checkCommunityDescription, checkCommunityName, checkIconEmoji, isAvatarImage, isSpeechMode,
} from '../l1/fold/index.ts';
import { entityId } from '../l1/idgen/index.ts';
import { CHANNEL_PERMISSIONS, PERMISSIONS, memberHasPermission, permissionNumber, type Permission } from '../l1/permissions/index.ts';
import type { Feito, Recusado } from '../l2/escrita/index.ts';
import type { Comunidade } from './comunidade.ts';
import type { Comunidades } from './comunidades.ts';

export type StructureDeps = { readonly comunidades: Comunidades };
export type Gravado = { readonly ok: true; readonly seq: number };

const nao = (code: string, field?: string): Recusado => ({ ok: false, code, ...(field === undefined ? {} : { field }) });
export const gravado = (r: Feito | Recusado): Gravado | Recusado => (r.ok ? { ok: true, seq: r.seq } : r);

/** A comunidade em que se quer mexer, se ainda se pode mexer nela. */
export function viva(comunidades: Comunidades, communityId: string): Comunidade | Recusado {
  const c = comunidades.de(communityId);
  if (c === undefined || c.estado === 'saindo') return nao('E_NOT_FOUND');
  if (!c.ds.community.exists) return nao('E_NOT_READY');
  return c.ds.community.endedAt === undefined ? c : nao('E_COMMUNITY_ENDED');
}
/** O mesmo, com a permissão conferida antes de gravar. Quem decide de verdade é o `fold` (§8.7). */
export function abrir(deps: StructureDeps, communityId: string, permissao: Permission): Comunidade | Recusado {
  const c = viva(deps.comunidades, communityId);
  return 'ok' in c || memberHasPermission(c.ds, c.eu, permissao) ? c : nao('E_PERMISSION_DENIED');
}
/** O id que o `fold` deu ao que esta ação criou (§7.3). */
export const idDoNovo = (t: 'channel' | 'category' | 'role', c: Comunidade, r: Feito): string => entityId(t, c.key, c.ordem.par.publicKey, r.authorSeq, 'community');

type Item = { readonly id: string; readonly rank: string };
/**
 * "Depois de X" vira o par `(rank de X, rank de quem vem logo depois de X)`: é isso que faz o item cair **entre os dois**
 * em vez de no fim, e é o que `rankBetween` (R-20) espera. Uma referência que não existe é dica inútil: sem ela, o `fold`
 * escolhe o lugar sozinho (§8.5).
 */
export function dicasDeRank(itens: readonly Item[], afterId: string | undefined): { afterRank?: string; beforeRank?: string } {
  if (afterId === undefined) return {};
  const v = [...itens].sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
  const i = v.findIndex((x) => x.id === afterId);
  if (i < 0) return {};
  const seguinte = v[i + 1];
  return { afterRank: v[i]!.rank, ...(seguinte === undefined ? {} : { beforeRank: seguinte.rank }) };
}
const canaisDe = (c: Comunidade, categoryId: string): Item[] => [...c.ds.channels].filter(([, x]) => x.deletedAt === undefined && x.categoryId === categoryId).map(([id, x]) => ({ id, rank: x.rank }));
const categoriasDe = (c: Comunidade): Item[] => [...c.ds.categories].filter(([, x]) => x.deletedAt === undefined).map(([id, x]) => ({ id, rank: x.rank }));

// ── Canais ──────────────────────────────────────────────────────────────────────────────

const limiteValido = (n: number): boolean => Number.isInteger(n) && n >= CHANNEL_MAX_PARTICIPANTS_MIN && n <= CHANNEL_MAX_PARTICIPANTS_MAX;
const vezValida = (n: number): boolean => Number.isInteger(n) && n >= QUEUE_TURN_MIN_SECONDS && n <= QUEUE_TURN_MAX_SECONDS;

type CamposDeCanal = {
  readonly name?: string;
  readonly topic?: string;
  readonly readOnlyForRoleIds?: readonly string[];
  readonly speechMode?: number;
  readonly queueTurnSeconds?: number;
  readonly maxParticipants?: number | null;
};
/** O que há de errado nos campos, para um canal deste tipo que hoje está neste modo. */
function erroDoCanal(a: CamposDeCanal, tipo: number, modoDeAgora: number): Recusado | null {
  if (a.name !== undefined) {
    const nome = checkChannelName(a.name, tipo);
    if (!nome.ok) return nome.empty ? nao('E_CHANNEL_NAME_EMPTY') : nao('E_VALIDATION', 'name');
  }
  if (a.topic !== undefined && (tipo !== CHANNEL_TYPE.text || !checkChannelTopic(a.topic).ok)) return nao('E_VALIDATION', 'topic');
  if (a.speechMode !== undefined && !isSpeechMode(a.speechMode)) return nao('E_VALIDATION', 'speechMode');
  if (a.queueTurnSeconds !== undefined && ((a.speechMode ?? modoDeAgora) !== SPEECH_MODE.queue || !vezValida(a.queueTurnSeconds))) return nao('E_VALIDATION', 'queueTurnSeconds');
  // O `fold` ignora o que não faz sentido em vez de recusar (extensão de §7.2): quem barra o engano é esta fronteira.
  if (a.maxParticipants !== undefined && (tipo !== CHANNEL_TYPE.voice || (a.maxParticipants !== null && !limiteValido(a.maxParticipants)))) return nao('E_VALIDATION', 'maxParticipants');
  return null;
}
const camposDoFio = (a: CamposDeCanal): Record<string, unknown> => ({
  ...(a.name === undefined ? {} : { name: a.name }),
  ...(a.topic === undefined ? {} : { topic: a.topic }),
  ...(a.readOnlyForRoleIds === undefined ? {} : { readOnlyForRoleIds: [...a.readOnlyForRoleIds] }),
  ...(a.speechMode === undefined ? {} : { speechMode: a.speechMode }),
  ...(a.queueTurnSeconds === undefined ? {} : { queueTurnSeconds: a.queueTurnSeconds }),
  // `null` tira o limite; no fio, é o zero.
  ...(a.maxParticipants === undefined ? {} : { maxParticipants: a.maxParticipants ?? 0 }),
});
const existe = (c: Comunidade, channelId: string) => { const x = c.ds.channels.get(channelId); return x === undefined || x.deletedAt !== undefined ? undefined : x; };
const existeCategoria = (c: Comunidade, categoryId: string): boolean => { const x = c.ds.categories.get(categoryId); return x !== undefined && x.deletedAt === undefined; };

export async function channelCreate(
  deps: StructureDeps,
  a: Omit<CamposDeCanal, 'name' | 'maxParticipants'> & { readonly communityId: string; readonly categoryId: string; readonly type: number; readonly name: string; readonly maxParticipants?: number; readonly afterChannelId?: string },
): Promise<(Gravado & { readonly channelId: string }) | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_channels');
  if ('ok' in c) return c;
  if (a.type !== CHANNEL_TYPE.text && a.type !== CHANNEL_TYPE.voice) return nao('E_VALIDATION', 'type');
  const erro = erroDoCanal(a, a.type, SPEECH_MODE.free);
  if (erro !== null) return erro;
  if (!existeCategoria(c, a.categoryId)) return nao('E_CATEGORY_NOT_FOUND');
  const r = await c.escrita.faz('channel.create', {
    categoryId: a.categoryId, type: a.type, ...camposDoFio({ readOnlyForRoleIds: [], ...a }), ...dicasDeRank(canaisDe(c, a.categoryId), a.afterChannelId),
  });
  return r.ok ? { ok: true, seq: r.seq, channelId: idDoNovo('channel', c, r) } : r;
}

export async function channelUpdate(deps: StructureDeps, a: CamposDeCanal & { readonly communityId: string; readonly channelId: string }): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_channels');
  if ('ok' in c) return c;
  const canal = existe(c, a.channelId);
  if (canal === undefined) return nao('E_CHANNEL_NOT_FOUND');
  const campos = camposDoFio(a);
  if (Object.keys(campos).length === 0) return nao('E_VALIDATION');
  return erroDoCanal(a, canal.type, canal.speechMode) ?? gravado(await c.escrita.faz('channel.update', { channelId: a.channelId, ...campos }));
}

export async function channelMove(deps: StructureDeps, a: { readonly communityId: string; readonly channelId: string; readonly categoryId: string; readonly afterChannelId?: string }): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_channels');
  if ('ok' in c) return c;
  if (existe(c, a.channelId) === undefined) return nao('E_CHANNEL_NOT_FOUND');
  if (!existeCategoria(c, a.categoryId)) return nao('E_CATEGORY_NOT_FOUND');
  // A posição é a de lá, e não a de onde ele saiu.
  const la = canaisDe(c, a.categoryId).filter((x) => x.id !== a.channelId);
  return gravado(await c.escrita.faz('channel.move', { channelId: a.channelId, categoryId: a.categoryId, ...dicasDeRank(la, a.afterChannelId) }));
}

export async function channelDelete(deps: StructureDeps, a: { readonly communityId: string; readonly channelId: string }): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_channels');
  if ('ok' in c) return c;
  return existe(c, a.channelId) === undefined ? nao('E_CHANNEL_NOT_FOUND') : gravado(await c.escrita.faz('channel.delete', { channelId: a.channelId }));
}

// ── Categorias ──────────────────────────────────────────────────────────────────────────

export async function categoryCreate(deps: StructureDeps, a: { readonly communityId: string; readonly name: string; readonly afterCategoryId?: string }): Promise<(Gravado & { readonly categoryId: string }) | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_channels');
  if ('ok' in c) return c;
  if (!checkCategoryName(a.name).ok) return nao('E_VALIDATION', 'name');
  const r = await c.escrita.faz('category.create', { name: a.name, ...dicasDeRank(categoriasDe(c), a.afterCategoryId) });
  return r.ok ? { ok: true, seq: r.seq, categoryId: idDoNovo('category', c, r) } : r;
}

/** Sem `afterCategoryId` não há dica, e o `fold` põe a categoria no topo (§6.4.1). */
export async function categoryMove(deps: StructureDeps, a: { readonly communityId: string; readonly categoryId: string; readonly afterCategoryId?: string }): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_channels');
  if ('ok' in c) return c;
  if (!existeCategoria(c, a.categoryId)) return nao('E_CATEGORY_NOT_FOUND');
  const outras = categoriasDe(c).filter((x) => x.id !== a.categoryId);
  return gravado(await c.escrita.faz('category.move', { categoryId: a.categoryId, ...dicasDeRank(outras, a.afterCategoryId) }));
}

export async function categoryRename(deps: StructureDeps, a: { readonly communityId: string; readonly categoryId: string; readonly name: string }): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_channels');
  if ('ok' in c) return c;
  if (!existeCategoria(c, a.categoryId)) return nao('E_CATEGORY_NOT_FOUND');
  return checkCategoryName(a.name).ok ? gravado(await c.escrita.faz('category.rename', { categoryId: a.categoryId, name: a.name })) : nao('E_VALIDATION', 'name');
}

/** Os canais mudam de categoria ou vão junto: pedir as duas coisas é entrada incoerente, não escolha. */
export async function categoryDelete(deps: StructureDeps, a: { readonly communityId: string; readonly categoryId: string; readonly moveChannelsTo?: string; readonly deleteChannels?: boolean }): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_channels');
  if ('ok' in c) return c;
  const deleteChannels = a.deleteChannels === true;
  if (deleteChannels && a.moveChannelsTo !== undefined) return nao('E_VALIDATION', 'moveChannelsTo');
  if (!existeCategoria(c, a.categoryId) || (a.moveChannelsTo !== undefined && !existeCategoria(c, a.moveChannelsTo))) return nao('E_CATEGORY_NOT_FOUND');
  return gravado(await c.escrita.faz('category.delete', { categoryId: a.categoryId, deleteChannels, ...(a.moveChannelsTo === undefined ? {} : { moveChannelsTo: a.moveChannelsTo }) }));
}

// ── Permissões por canal (§9.6) ─────────────────────────────────────────────────────────

/** Nome desconhecido, ou de permissão que não é de canal, é recusado aqui, no campo: o `fold` recusaria igual. */
function permissoesDeCanal(nomes: readonly string[]): number[] | null {
  const v: number[] = [];
  for (const nome of nomes) {
    if (!Object.hasOwn(PERMISSIONS, nome) || !CHANNEL_PERMISSIONS.has(nome as Permission)) return null;
    v.push(permissionNumber(nome as Permission));
  }
  return v;
}
/** A entrada inteira de um cargo num canal ou numa categoria; `allow` e `deny` vazios a removem. */
export async function overwriteSet(
  deps: StructureDeps,
  a: { readonly communityId: string; readonly scope: 'channel' | 'category'; readonly scopeId: string; readonly roleId: string; readonly allow: readonly string[]; readonly deny: readonly string[] },
): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_roles');
  if ('ok' in c) return c;
  const allow = permissoesDeCanal(a.allow);
  if (allow === null) return nao('E_VALIDATION', 'allow');
  const deny = permissoesDeCanal(a.deny);
  if (deny === null) return nao('E_VALIDATION', 'deny');
  return gravado(await c.escrita.faz('overwrite.set', { scope: a.scope === 'channel' ? 0 : 1, scopeId: a.scopeId, roleId: a.roleId, allow, deny }));
}
/** O canal volta a seguir a categoria. */
export async function channelSyncPermissions(deps: StructureDeps, a: { readonly communityId: string; readonly channelId: string }): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_roles');
  return 'ok' in c ? c : gravado(await c.escrita.faz('channel.syncPermissions', { channelId: a.channelId }));
}

// ── A comunidade ────────────────────────────────────────────────────────────────────────

/** A imagem chega em base64 (a fronteira é JSON) e sai no formato fechado de §8.6. `null`: fora da forma. */
export function imagemDeBase64(base64: string): Buffer | null {
  const bytes = Buffer.from(base64, 'base64');
  return isAvatarImage(bytes) ? bytes : null;
}

export async function communityUpdate(
  deps: StructureDeps,
  a: { readonly communityId: string; readonly name?: string; readonly iconEmoji?: string; readonly iconColor?: number; readonly description?: string; readonly iconImage?: string | null; readonly roomAction?: string; readonly roomTarget?: string },
): Promise<Gravado | Recusado> {
  const c = abrir(deps, a.communityId, 'manage_community');
  if ('ok' in c) return c;
  if (a.roomAction !== undefined || a.roomTarget !== undefined) {
    if (!c.ds.community.privateRoom || c.eu !== c.ds.community.founderKey.toString('hex')) return nao('E_PERMISSION_DENIED');
    if (!a.roomAction || !a.roomTarget || a.roomTarget === c.eu || c.ds.members.get(a.roomTarget)?.state !== 'active') return nao('E_VALIDATION', 'roomTarget');
    return gravado(await c.escrita.faz('community.update', { roomAction: a.roomAction, roomTarget: Buffer.from(a.roomTarget, 'hex') }));
  }
  if (a.name !== undefined && !checkCommunityName(a.name).ok) return nao('E_VALIDATION', 'name');
  if (a.iconEmoji !== undefined && !checkIconEmoji(a.iconEmoji).ok) return nao('E_VALIDATION', 'iconEmoji');
  if (a.iconColor !== undefined && (!Number.isInteger(a.iconColor) || a.iconColor < 0 || a.iconColor > 255)) return nao('E_VALIDATION', 'iconColor');
  if (a.description !== undefined && !checkCommunityDescription(a.description).ok) return nao('E_VALIDATION', 'description');
  // `null` e `''` tiram a imagem: no fio, zero bytes (§6.4.2).
  const iconImage = a.iconImage === undefined ? undefined : a.iconImage === null || a.iconImage === '' ? Buffer.alloc(0) : imagemDeBase64(a.iconImage);
  if (iconImage === null) return nao('E_VALIDATION', 'iconImage');
  const campos = {
    ...(a.name === undefined ? {} : { name: a.name }),
    ...(a.iconEmoji === undefined ? {} : { iconEmoji: a.iconEmoji }),
    ...(a.iconColor === undefined ? {} : { iconColor: a.iconColor }),
    ...(a.description === undefined ? {} : { description: a.description }),
    // A imagem nunca vai sozinha (§6.4.2 regra 1): a cor de agora vai junto quando não muda.
    ...(iconImage === undefined ? {} : { iconImage, iconColor: a.iconColor ?? c.ds.community.iconColor }),
  };
  return Object.keys(campos).length === 0 ? nao('E_VALIDATION') : gravado(await c.escrita.faz('community.update', campos));
}
