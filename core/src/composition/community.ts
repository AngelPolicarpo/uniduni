// Criar, convidar, encerrar e esquecer uma comunidade (§15.4). A regra é do `fold`: o que se confere aqui, antes de
// gravar, é só para a tela saber na hora qual campo está errado (§8.7).
import type { ManifestDb } from '../l0/manifest/index.ts';
import {
  CHANNEL_TYPE, PRIVATE_ROOM_MAX, INVITE_EXPIRY_MAX_MS, INVITE_EXPIRY_MIN_MS, INVITE_MAX_USES_MAX, INVITE_MAX_USES_MIN,
  checkCommunityDescription, checkCommunityName, checkIconEmoji, checkInviteLabel, checkModerationReason,
} from '../l1/fold/index.ts';
import { entityId } from '../l1/idgen/index.ts';
import { KINDS, OP_VERSION, encodeEnvelope, encodeOp, encodePayload, opSigningHash, type KindName, type PayloadOf } from '../l1/opCodec/index.ts';
import { TAG, type Par } from '../l1/ordem/index.ts';
import { ALL_PERMISSIONS, memberHasPermission, permissionNumber, type Permission } from '../l1/permissions/index.ts';
import type { Recusado } from '../l2/escrita/index.ts';
import { MAX_ACTIVE_INVITES, deriveInviteKeypair, generateInviteSecret, inviteCode, isInviteLive } from '../l2/invites/index.ts';
import type { Comunidade } from './comunidade.ts';
import type { Comunidades } from './comunidades.ts';
import { chaveDeAnexos } from './coreDeAnexos.ts';
import type { BootIdentityLike } from './segredos.ts';
import { imagemDeBase64, viva } from './structure.ts';

export type CommunityDeps = {
  readonly comunidades: Comunidades;
  readonly manifest: ManifestDb;
  readonly dataKey: Buffer;
  /** Quem usa este computador, com o perfil com que entra numa comunidade. */
  selfKey(): BootIdentityLike | null;
  /** Quanto se espera, ao encerrar, para alguém ficar sabendo. */
  readonly drainBudgetMs: number;
  /** De que uma gravação falhou: `E_STORAGE_FULL` só quando faltou espaço. */
  classificarFalha(err: unknown): Promise<string | null>;
  diz?(nivel: 'warn' | 'error', texto: string, dado: Readonly<Record<string, unknown>>): void;
};

const DIA_MS = 24 * 60 * 60_000;
const nao = (code: string, field?: string): Recusado => ({ ok: false, code, ...(field === undefined ? {} : { field }) });

// ── Nascer ──────────────────────────────────────────────────────────────────────────────

const PERMISSOES_DE_TODOS: readonly Permission[] = ['send_messages', 'attach_files', 'add_reactions', 'voice_speak'];

/**
 * As seis primeiras ações, na ordem exata de R-27: a comunidade, o cargo de quem criou, o cargo de todos, quem criou
 * entrando (sem convite, que é a única exceção a R-9), uma categoria e um canal. Vão numa gravação só.
 */
export function loteDeNascimento(a: {
  readonly privateRoom?: boolean;
  readonly chave: Buffer;
  readonly par: Par;
  readonly ts: number;
  readonly name: string;
  readonly iconEmoji?: string;
  readonly iconColor: number;
  readonly description?: string;
  readonly displayName: string;
  readonly avatarColor: number;
  readonly blobsCoreKey: Buffer;
}): { readonly registros: readonly Buffer[]; readonly canal: string } {
  const eu = a.par.publicKey;
  const registros: Buffer[] = [];
  const poe = <K extends KindName>(kind: K, payload: PayloadOf<K>): number => {
    const authorSeq = registros.length + 1;
    const op = encodeOp({
      v: OP_VERSION, communityId: a.chave, kind: KINDS[kind], author: eu, sequenceScope: { kind: 'community' }, authorSeq, ts: a.ts,
      payload: encodePayload(kind, payload),
    });
    registros.push(Buffer.concat([Buffer.from([TAG.op]), encodeEnvelope({ op, sig: a.par.assina(opSigningHash(op)) })]));
    return authorSeq;
  };
  poe('community.create', {
    name: a.name, iconColor: a.iconColor,
    ...(a.privateRoom ? { privateRoom: true } : {}),
    ...(a.iconEmoji === undefined ? {} : { iconEmoji: a.iconEmoji }), ...(a.description === undefined ? {} : { description: a.description }),
  });
  poe('role.create', { name: 'Fundador', color: 0, permissions: ALL_PERMISSIONS.map(permissionNumber), mentionable: true });
  const base = poe('role.create', { name: 'Membro', color: 6, permissions: PERMISSOES_DE_TODOS.map(permissionNumber), mentionable: false });
  poe('member.join', { invitePublicKey: Buffer.alloc(32), joinProof: Buffer.alloc(64), displayName: a.displayName, avatarColor: a.avatarColor, blobsCoreKey: a.blobsCoreKey });
  const geral = poe('category.create', { name: 'GERAL' });
  const canal = poe('channel.create', { categoryId: entityId('category', a.chave, eu, geral), type: CHANNEL_TYPE.text, name: 'geral', readOnlyForRoleIds: [] });
  if (a.privateRoom) {
    const voz = poe('channel.create', { categoryId: entityId('category', a.chave, eu, geral), type: CHANNEL_TYPE.voice, name: 'Chamada', readOnlyForRoleIds: [], maxParticipants: PRIVATE_ROOM_MAX });
    poe('overwrite.set', { scope: 0, scopeId: entityId('channel', a.chave, eu, voz), roleId: entityId('role', a.chave, eu, base), allow: [permissionNumber('voice_share_screen')], deny: [] });
  }
  return { registros, canal: entityId('channel', a.chave, eu, canal) };
}

export type CreateCommunityInput = {
  readonly privateRoom?: boolean;
  readonly name: string;
  readonly iconEmoji?: string;
  readonly iconColor?: number;
  readonly description?: string;
  /** §6.4.2 (emenda de 2026-12-24) — WebP em base64; vai num `community.update` logo depois. */
  readonly iconImage?: string;
};

/** Criar não depende de rede: a comunidade já funciona aqui, e os outros chegam quando chegarem. */
export async function createCommunity(deps: CommunityDeps, input: CreateCommunityInput): Promise<{ readonly ok: true; readonly communityId: string; readonly defaultChannelId: string } | Recusado> {
  const eu = deps.selfKey();
  if (eu === null) return nao('E_NO_IDENTITY');
  const nome = checkCommunityName(input.name);
  if (!nome.ok) return nao('E_VALIDATION', 'name');
  if (input.iconEmoji !== undefined && !checkIconEmoji(input.iconEmoji).ok) return nao('E_VALIDATION', 'iconEmoji');
  if (input.description !== undefined && !checkCommunityDescription(input.description).ok) return nao('E_VALIDATION', 'description');
  const iconColor = input.iconColor ?? 0;
  if (!Number.isInteger(iconColor) || iconColor < 0 || iconColor > 255) return nao('E_VALIDATION', 'iconColor');
  const imagem = input.iconImage === undefined ? undefined : imagemDeBase64(input.iconImage);
  if (imagem === null) return nao('E_VALIDATION', 'iconImage');

  let id: string | null = null;
  let canal = '';
  let c: Comunidade;
  try {
    c = await deps.comunidades.nasce((nova) => {
      id = nova.communityId;
      const lote = loteDeNascimento({
        chave: nova.key, par: nova.ordem.par, ts: Math.floor(nova.ordem.agora()), name: nome.value, iconColor,
        ...(input.privateRoom ? { privateRoom: true } : {}),
        ...(input.iconEmoji === undefined ? {} : { iconEmoji: input.iconEmoji }), ...(input.description === undefined ? {} : { description: input.description }),
        displayName: eu.displayName ?? 'Membro', avatarColor: eu.avatarColor ?? 0,
        blobsCoreKey: chaveDeAnexos({ manifest: deps.manifest, dataKey: deps.dataKey, communityId: id }),
      });
      canal = lote.canal;
      return lote.registros;
    });
  } catch (e) {
    if (id !== null) deps.manifest.purgeCommunityData(id, []);
    deps.diz?.('error', 'a comunidade não nasceu', { msg: (e as Error).message });
    return nao((await deps.classificarFalha(e).catch(() => null)) ?? 'E_INTERNAL');
  }
  // Se a imagem não entrar, a comunidade já existe: fica com as iniciais sobre a cor, e a imagem se escolhe de novo.
  if (imagem !== undefined) {
    const r = await c.escrita.faz('community.update', { iconColor, iconImage: imagem });
    if (!r.ok) deps.diz?.('warn', 'a imagem não entrou', { communityId: c.communityId, code: r.code });
  }
  return { ok: true, communityId: c.communityId, defaultChannelId: canal };
}

// ── Convites (§12.2) ────────────────────────────────────────────────────────────────────

export type InviteCreateArgs = { readonly communityId: string; readonly expiresInDays?: number; readonly maxUses?: number; readonly label?: string };
export type InviteCreated = {
  readonly ok: true;
  readonly invitePublicKeyHex: string;
  readonly code: string;
  readonly expiresAt?: number;
  readonly maxUses?: number;
  readonly seq: number;
};

/**
 * O segredo é guardado antes de o convite existir para os outros: se a ação não valer, ele é apagado. O código só aparece
 * nesta resposta e na lista de quem o criou; na comunidade entra só a chave pública dele.
 */
export async function inviteCreate(deps: CommunityDeps, a: InviteCreateArgs): Promise<InviteCreated | Recusado> {
  const c = viva(deps.comunidades, a.communityId);
  if ('ok' in c) return c;
  if (!memberHasPermission(c.ds, c.eu, 'create_invite')) return nao('E_PERMISSION_DENIED');
  const agora = Math.floor(c.ordem.agora());
  let expiresAt: number | undefined;
  if (a.expiresInDays !== undefined) {
    expiresAt = agora + Math.floor(a.expiresInDays * DIA_MS);
    if (!Number.isSafeInteger(expiresAt) || expiresAt < agora + INVITE_EXPIRY_MIN_MS || expiresAt > agora + INVITE_EXPIRY_MAX_MS) return nao('E_VALIDATION', 'expiresInDays');
  }
  if (a.maxUses !== undefined && (!Number.isInteger(a.maxUses) || a.maxUses < INVITE_MAX_USES_MIN || a.maxUses > INVITE_MAX_USES_MAX)) return nao('E_VALIDATION', 'maxUses');
  if (a.label !== undefined && !checkInviteLabel(a.label).ok) return nao('E_VALIDATION', 'label');
  if ([...c.ds.invites.values()].filter((i) => isInviteLive(i, agora)).length >= MAX_ACTIVE_INVITES) return nao('E_LIMIT_EXCEEDED');

  const secret = generateInviteSecret();
  const { publicKey } = deriveInviteKeypair(secret);
  const invitePublicKeyHex = publicKey.toString('hex');
  const label = a.label === undefined ? {} : { label: a.label };
  deps.manifest.setInviteSecret({ invitePublicKey: publicKey, communityId: a.communityId, secret, ...label });
  const limites = { ...(expiresAt === undefined ? {} : { expiresAt }), ...(a.maxUses === undefined ? {} : { maxUses: a.maxUses }) };
  const r = await c.escrita.faz('invite.create', { invitePublicKey: publicKey, ...limites, ...label });
  if (!r.ok) { deps.manifest.deleteInviteSecret(invitePublicKeyHex); return r; }
  return { ok: true, invitePublicKeyHex, code: inviteCode(secret, c.key), seq: r.seq, ...limites };
}

export async function inviteRevoke(deps: CommunityDeps, a: { readonly communityId: string; readonly invitePublicKeyHex: string }): Promise<{ readonly ok: true; readonly seq: number } | Recusado> {
  const c = viva(deps.comunidades, a.communityId);
  if ('ok' in c) return c;
  const id = a.invitePublicKeyHex.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(id)) return nao('E_VALIDATION', 'invitePublicKey');
  if (!c.ds.invites.has(id)) return nao('E_NOT_FOUND');
  const r = await c.escrita.faz('invite.revoke', { invitePublicKey: Buffer.from(id, 'hex') });
  return r.ok ? { ok: true, seq: r.seq } : r;
}

// ── Encerrar e esquecer (§18.4, §18.5) ──────────────────────────────────────────────────

/** Só quem criou encerra (R-17). `delivered`: alguém já ficou sabendo; se não, vai quando este computador voltar à rede. */
export async function endCommunity(deps: CommunityDeps, a: { readonly communityId: string; readonly reason?: string }): Promise<{ readonly ok: true; readonly seq: number; readonly delivered: boolean } | Recusado> {
  const c = viva(deps.comunidades, a.communityId);
  if ('ok' in c) return c;
  if (c.ds.community.founderKey.toString('hex') !== c.eu) return nao('E_NOT_FOUNDER');
  if (a.reason !== undefined && !checkModerationReason(a.reason).ok) return nao('E_VALIDATION', 'reason');
  const r = await c.escrita.faz('community.end', a.reason === undefined ? {} : { reason: a.reason });
  if (!r.ok) return r;
  return { ok: true, seq: r.seq, delivered: (await c.entrega(deps.drainBudgetMs)) === 0 };
}

/**
 * Apaga a cópia deste computador. Vale para o que já não é uma comunidade de que se participa: saí, fui tirado, foi
 * encerrada, ou não abre. Das outras, primeiro se sai.
 */
export async function forgetCommunity(deps: Pick<CommunityDeps, 'comunidades'>, communityId: string): Promise<{ readonly ok: true } | Recusado> {
  const linha = deps.comunidades.linha(communityId);
  if (linha === null) return nao('E_NOT_FOUND');
  const c = deps.comunidades.de(communityId);
  const acabou = linha.estado === 'fora' || (c === undefined ? deps.comunidades.ligacao(communityId)?.status === 'failed' : c.ds.community.endedAt !== undefined || c.ordem.dizemQueSaiu !== null);
  if (!acabou) return nao('E_VALIDATION');
  await deps.comunidades.esquece(communityId);
  return { ok: true };
}
