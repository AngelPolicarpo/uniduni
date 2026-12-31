// Os comandos que a tela pode dar ao núcleo (§15.4, §15.6), numa tabela só: a classe de cada um (§15.3) e a forma do que
// ele leva. Aqui não se decide nada: quem faz é a composição, e o compilador cobra que nenhum comando fique sem quem o
// faça. Os da conversa direta estão em `dmCommands.ts`.
import type { Amostra } from '../../l2/sala/index.ts';
import { aoMenosUm, binario, chave, inteiro, le, lista, natural, numero, objeto, osQueServem, ouNada, recusa, sim, talvez, texto, textoLivre, um, type Forma, type Lido } from './argumento.ts';
import type { AuthClass, IpcServer } from './index.ts';

// ── Formas que se repetem ───────────────────────────────────────────────────────────────

const COMUNIDADE = { communityId: texto };
const CANAL = { ...COMUNIDADE, channelId: texto };
const MENSAGEM = { ...COMUNIDADE, messageId: texto };
const PESSOA = { ...COMUNIDADE, targetKey: chave };
/** Com que a tela reconhece, nos avisos, a linha que ela mesma desenhou. */
const REF = { clientRef: talvez(texto) };
export const PAGINA = { cursor: talvez(texto), limit: talvez(aoMenosUm) };
const SESSAO = { sessionId: texto };
/** O arquivo de uma mensagem (§7.2.1). `Buffer` não atravessa: as chaves vão em hexadecimal. */
export const ARQUIVO = { blobsCoreKey: chave, blobId: objeto({ byteOffset: natural, blockOffset: natural, blockLength: natural, byteLength: natural }) };
export type BlobRefWire = Lido<typeof ARQUIVO>;
const QUALIDADE = um('high', 'balanced', 'low');
const CAMPOS_DO_CANAL = {
  topic: talvez(textoLivre), readOnlyForRoleIds: talvez(lista(texto)), speechMode: talvez(inteiro), queueTurnSeconds: talvez(inteiro),
};

// ── A tabela ────────────────────────────────────────────────────────────────────────────

const COMANDOS = {
  // O núcleo e a conta. Criar a conta é aberto: é o que tira o núcleo da espera por uma (§5.5, §6.1).
  'core.status': ['open', {}],
  'core.storageCheck': ['open', {}],
  'core.reproject': ['main-confirmed', { communityId: talvez(texto) }],
  'core.shutdown': ['standard', { budgetMs: talvez(natural) }],
  'query.identity': ['open', {}],
  'identity.create': ['open', { displayName: textoLivre, avatarColor: numero }],
  'identity.update': ['standard', { displayName: talvez(textoLivre), avatarColor: talvez(numero), avatarRgb: talvez(ouNada(numero)), avatarImage: talvez(ouNada(textoLivre)) }],
  'identity.setPresence': ['standard', { presence: textoLivre }],
  // O arquivo do backup não passa pela tela: quem o grava e o lê é o processo principal (§5.5).
  'identity.export': ['main-confirmed', { passphrase: textoLivre }],
  'identity.import': ['main-confirmed', { passphrase: textoLivre }],
  'identity.wipe': ['main-confirmed', {}],
  // Vem antes de haver conta, e não destrói nada: por isso é aberto (§3.2 L-2).
  'identity.acceptInsecureKeystore': ['open', {}],
  'diag.run': ['standard', {}],
  'diag.snapshot': ['standard', {}],

  // Mensagens. A resposta é na hora: gravada, ou guardada para quando der (§11.1).
  'message.send': ['standard', { ...CANAL, content: texto, mentions: talvez(lista(texto)), replyToId: talvez(texto), threadId: talvez(texto), attachment: talvez(objeto({ ticketId: texto })), ...REF }],
  'message.edit': ['standard', { ...MENSAGEM, content: texto, ...REF }],
  'message.delete': ['standard', { ...MENSAGEM, reason: talvez(textoLivre), ...REF }],
  'message.pin': ['standard', { ...MENSAGEM, pinned: sim, ...REF }],
  'message.react': ['standard', { ...MENSAGEM, emoji: texto, present: sim, ...REF }],
  'thread.create': ['standard', { ...COMUNIDADE, rootMessageId: texto, ...REF }],
  'message.retry': ['standard', { opId: texto }],
  'message.cancelQueued': ['standard', { opId: texto }],
  'channel.typing': ['standard', CANAL],

  // A comunidade e quem entra nela.
  'community.create': ['standard', { name: textoLivre, iconEmoji: talvez(textoLivre), iconColor: talvez(numero), description: talvez(textoLivre), iconImage: talvez(textoLivre), privateRoom: talvez(sim) }],
  'community.update': ['standard', { ...COMUNIDADE, name: talvez(texto), iconEmoji: talvez(texto), iconColor: talvez(inteiro), description: talvez(textoLivre), iconImage: talvez(ouNada(textoLivre)),
    roomAction: talvez(um('transfer', 'muteText', 'unmuteText', 'muteVoice', 'unmuteVoice')), roomTarget: talvez(chave) }],
  'community.leave': ['standard', COMUNIDADE],
  'community.end': ['main-confirmed', { ...COMUNIDADE, reason: talvez(texto) }],
  'community.forget': ['main-confirmed', COMUNIDADE],
  'community.useHere': ['standard', COMUNIDADE],
  'invite.create': ['standard', { ...COMUNIDADE, expiresInDays: talvez(numero), maxUses: talvez(numero), label: talvez(textoLivre) }],
  'invite.revoke': ['standard', { ...COMUNIDADE, invitePublicKey: texto }],
  // O código já é a permissão de olhar, e olhar não muda nada.
  'invite.resolve': ['open', { codeOrLink: texto }],
  'invite.redeem': ['standard', { codeOrLink: texto, displayName: talvez(textoLivre), avatarColor: talvez(numero) }],

  // Canais e categorias.
  'channel.create': ['standard', { ...COMUNIDADE, categoryId: texto, type: inteiro, name: texto, ...CAMPOS_DO_CANAL, maxParticipants: talvez(numero), afterChannelId: talvez(texto) }],
  'channel.update': ['standard', { ...CANAL, name: talvez(texto), ...CAMPOS_DO_CANAL, maxParticipants: talvez(ouNada(numero)) }],
  'channel.move': ['standard', { ...CANAL, categoryId: texto, afterChannelId: talvez(texto) }],
  'channel.delete': ['standard', CANAL],
  'channel.syncPermissions': ['standard', CANAL],
  'category.create': ['standard', { ...COMUNIDADE, name: texto, afterCategoryId: talvez(texto) }],
  'category.rename': ['standard', { ...COMUNIDADE, categoryId: texto, name: texto }],
  'category.move': ['standard', { ...COMUNIDADE, categoryId: texto, afterCategoryId: talvez(texto) }],
  'category.delete': ['standard', { ...COMUNIDADE, categoryId: texto, moveChannelsTo: talvez(texto), deleteChannels: talvez(sim) }],
  'overwrite.set': ['standard', { ...COMUNIDADE, scope: um('channel', 'category'), scopeId: texto, roleId: texto, allow: lista(textoLivre), deny: lista(textoLivre) }],

  // Cargos, pessoas e moderação. As permissões vão pelo nome.
  'role.create': ['standard', { ...COMUNIDADE, name: texto, color: inteiro, colorRgb: talvez(numero), permissions: lista(textoLivre), mentionable: sim, afterRoleId: talvez(texto) }],
  'role.update': ['standard', { ...COMUNIDADE, roleId: texto, name: talvez(texto), color: talvez(inteiro), colorRgb: talvez(numero), permissions: talvez(lista(textoLivre)), mentionable: talvez(sim) }],
  'role.move': ['standard', { ...COMUNIDADE, roleId: texto, afterRoleId: talvez(texto), beforeRoleId: talvez(texto) }],
  'role.delete': ['standard', { ...COMUNIDADE, roleId: texto }],
  'member.setRoles': ['standard', { ...PESSOA, roleIds: lista(texto) }],
  'member.setNickname': ['standard', { ...COMUNIDADE, nickname: ouNada(textoLivre) }],
  'mod.kick': ['standard', { ...PESSOA, reason: talvez(texto) }],
  'mod.ban': ['standard', { ...PESSOA, reason: talvez(texto) }],
  'mod.revokeBan': ['standard', PESSOA],
  'mod.timeout': ['standard', { ...PESSOA, until: aoMenosUm, reason: talvez(texto) }],
  'mod.removeTimeout': ['standard', PESSOA],

  // Leitura (§15.6). `null` é "não existe", salvo onde a resposta pode mesmo ser vazia: ver `PODE_SER_NADA`.
  'query.communities': ['open', {}],
  'query.community': ['standard', COMUNIDADE],
  'query.connection': ['open', COMUNIDADE],
  'query.structure': ['open', COMUNIDADE],
  'query.messages': ['open', { ...CANAL, ...PAGINA, direction: talvez(um('before', 'after')) }],
  'query.message': ['open', MENSAGEM],
  'query.pinned': ['open', { ...CANAL, ...PAGINA }],
  'query.files': ['open', { ...CANAL, ...PAGINA }],
  'query.links': ['open', { ...CANAL, ...PAGINA }],
  'query.thread': ['open', { ...COMUNIDADE, threadId: texto, ...PAGINA }],
  'query.thread.unread': ['open', { ...COMUNIDADE, channelId: talvez(texto), ...PAGINA }],
  'query.reactors': ['open', { ...MENSAGEM, emoji: texto, limit: talvez(aoMenosUm) }],
  'query.members': ['open', { ...COMUNIDADE, filter: talvez(objeto({ query: talvez(textoLivre), roleId: talvez(texto), onlyOnline: talvez(sim) })), ...PAGINA }],
  'query.member': ['open', { ...COMUNIDADE, identityKey: chave }],
  'query.roles': ['open', COMUNIDADE],
  'query.bans': ['open', { ...COMUNIDADE, ...PAGINA }],
  'query.timeouts': ['open', { ...COMUNIDADE, ...PAGINA }],
  'query.auditLog': ['open', { ...COMUNIDADE, type: talvez(texto), byKey: talvez(chave), from: talvez(inteiro), to: talvez(inteiro), ...PAGINA }],
  'query.invites': ['standard', COMUNIDADE],
  'query.voiceQueue': ['open', CANAL],
  'query.selfModeration': ['open', COMUNIDADE],
  'query.outbox': ['open', { communityId: talvez(texto) }],
  'query.preferences': ['open', {}],
  'query.avatarImage': ['open', { imageId: chave }],
  'query.resolveMessageLink': ['open', { ref: texto }],
  'query.search': ['open', {
    ...COMUNIDADE, query: textoLivre, scopeChannelId: talvez(texto), limitPerGroup: talvez(aoMenosUm),
    filters: talvez(objeto({ authorKey: talvez(chave), channelId: talvez(texto), date: talvez(um('today', '7d', '30d')), kind: talvez(um('attachment', 'pinned', 'link')) })),
  }],

  // O que é só deste computador.
  'channel.setMuted': ['standard', { ...CANAL, muted: sim }],
  'channel.markRead': ['standard', CANAL],
  'thread.markRead': ['standard', { ...COMUNIDADE, threadId: texto }],
  'category.setCollapsed': ['standard', { ...COMUNIDADE, categoryId: texto, collapsed: sim }],
  // Declara onde a pessoa está, por inteiro: o que não vem é "em lugar nenhum" (DR-32).
  'nav.setActive': ['standard', { communityId: talvez(ouNada(texto)), channelId: talvez(ouNada(texto)) }],
  'settings.setDevice': ['standard', { kind: textoLivre, deviceId: textoLivre }],
  'settings.setVolume': ['standard', { kind: textoLivre, value: numero }],
  'settings.setParticipantVolume': ['standard', { ...COMUNIDADE, identityKey: chave, volume: numero }],
  'settings.setNotifications': ['standard', { enabled: talvez(sim), communityId: talvez(texto), level: talvez(texto) }],
  'settings.setThirdPartyStun': ['standard', { enabled: sim }],
  'settings.setCallHelp': ['standard', { mode: textoLivre }],

  // Arquivos (§13). O caminho no disco nunca chega aqui: a tela tem um bilhete para o que a pessoa escolheu.
  'file.pickForAttachment': ['standard', COMUNIDADE],
  'file.stageImage': ['standard', { ...COMUNIDADE, bytes: binario }],
  'blob.stage': ['standard', { ticketId: texto }],
  'blob.download': ['standard', { ...COMUNIDADE, ...ARQUIVO }],
  'blob.preview': ['standard', { ...COMUNIDADE, ...ARQUIVO, offset: natural }],
  'storage.resources': ['standard', {}],
  'storage.preserve': ['standard', { id: texto, keep: ouNada(sim) }],
  'blob.cancel': ['standard', ARQUIVO],
  'blob.reveal': ['standard', { ...ARQUIVO, mode: um('open', 'folder') }],

  // Voz, câmera e tela (§17). Voz é uma só: o que não diz a sala vale para aquela em que estou.
  'voice.join': ['standard', { ...CANAL, muted: talvez(sim), deafened: talvez(sim) }],
  'voice.leave': ['standard', { sessionId: talvez(texto) }],
  'voice.setSelf': ['standard', { muted: talvez(sim), deafened: talvez(sim), cameraOn: talvez(sim), speaking: talvez(sim) }],
  'voice.muteParticipant': ['standard', { identityKey: chave, muted: sim }],
  'voice.moderate': ['standard', { ...CANAL, identityKey: chave, action: um('mute', 'move', 'disconnect'), destination: talvez(texto) }],
  'voice.iceFor': ['standard', { peerKey: chave, semCaminho: talvez(sim) }],
  'voice.signal': ['standard', { peerKey: chave, sdp: talvez(textoLivre), ice: talvez(textoLivre) }],
  'voice.queueJoin': ['standard', CANAL],
  'voice.queueLeave': ['standard', CANAL],
  'voice.queueChoice': ['standard', { ...CANAL, action: um('repeat', 'once', 'pass') }],
  'voice.queueModerate': ['standard', { ...CANAL, action: um('promote', 'skip', 'remove', 'addTime', 'open', 'close', 'move', 'pause', 'resume'), targetKey: talvez(chave), seconds: talvez(numero), position: talvez(natural) }],
  'music.start': ['standard', {}],
  'share.start': ['standard', { channelId: texto, quality: talvez(QUALIDADE) }],
  'share.stop': ['standard', SESSAO],
  'share.join': ['standard', SESSAO],
  'share.leave': ['standard', SESSAO],
  'share.setQuality': ['standard', { ...SESSAO, quality: QUALIDADE }],
  // Uma medida torta é deixada de lado: contar como está a rede de quem assiste não pode derrubar a transmissão (§17.5).
  'share.report': ['standard', { ...SESSAO, samples: osQueServem<Amostra>(objeto({ viewerKey: chave, rttMs: numero, lossPct: numero })) }],
} as const satisfies Readonly<Record<string, readonly [AuthClass, Forma]>>;

export type Comando = keyof typeof COMANDOS;
/**
 * Quem faz cada comando. A resposta pode ser o próprio dado, ou `{ok: true, …}`; a recusa é `{ok: false, code, …}`.
 * `confirma` exige a caixa nativa de confirmação, para o comando em que isso depende do que se achou (§15.3).
 */
export type Comandos = { readonly [K in Comando]: (a: Lido<(typeof COMANDOS)[K][1]>, confirma: () => void) => unknown };

const PODE_SER_NADA: ReadonlySet<Comando> = new Set<Comando>(['query.identity', 'query.voiceQueue']);
type Desfecho = { readonly ok: boolean; readonly code?: string; readonly field?: string; readonly retryAfterMs?: number; readonly details?: unknown };

function resposta(cmd: Comando, r: unknown): unknown {
  if (r === null && !PODE_SER_NADA.has(cmd)) recusa('E_NOT_FOUND');
  if (typeof r !== 'object' || r === null || !('ok' in r)) return r;
  const { ok, ...resto } = r as Desfecho;
  if (ok) return resto;
  const { code = 'E_INTERNAL', field, retryAfterMs, details } = resto;
  return recusa(code, { ...(field === undefined ? {} : { field }), ...(retryAfterMs === undefined ? {} : { retryAfterMs }), ...(details === undefined ? {} : { details }) });
}

/** `pronta`: a comunidade ainda está abrindo, e o comando espera por ela. `undefined`: não há o que esperar. */
export function registraComandos(server: IpcServer, faz: Comandos, pronta: (communityId: string) => Promise<void> | undefined): void {
  for (const cmd of Object.keys(COMANDOS) as Comando[]) {
    const [classe, forma]: readonly [AuthClass, Forma] = COMANDOS[cmd];
    const f = faz[cmd] as (a: Lido<Forma>, confirma: () => void) => unknown;
    server.register(cmd, classe, async (bruto, ctx) => {
      const a = le(bruto, forma);
      const communityId = a['communityId'];
      if (typeof communityId === 'string') await pronta(communityId);
      return resposta(cmd, await f(a, () => { server.requireConfirmation(cmd, ctx.authToken, bruto); }));
    });
  }
}

// ── Arquivos ────────────────────────────────────────────────────────────────────────────

/** O que `blob.stage` devolve, e o que vira o anexo da mensagem (§7.4.1). */
export type StagedAttachment = BlobRefWire & { readonly name: string; readonly sizeBytes: number; readonly kind: number; readonly hash: string };

/**
 * Os arquivos vistos da tela (§13). Nada que descreva um arquivo volta dela: `message.send` leva só o bilhete, e quem monta
 * o anexo é o núcleo, com o que ele mesmo gravou (§13.7 regra 1).
 */
export interface AttachmentSurfaceDeps {
  stageImage(communityId: string, bytes: ArrayBuffer): Promise<{ ticketId: string; attachment: StagedAttachment }>;
  preview(a: BlobRefWire & { communityId: string; offset: number }): Promise<{ mime: string; base64: string }>;
  resources(): { preferences: Record<string, boolean>; items: { id: string; name: string; sizeBytes: number; type: string }[] };
  preserve(id: string, keep: boolean | null): void;
  pick(communityId: string): Promise<{ readonly ticketId: string; readonly name: string; readonly sizeBytes: number; readonly kind: number }>;
  stage(ticketId: string): Promise<StagedAttachment>;
  /** O que este núcleo gravou para o bilhete, ou `null`. */
  staged(ticketId: string): StagedAttachment | null;
  /** Começa e volta na hora: o andamento vai por aviso. */
  download(a: BlobRefWire & { readonly communityId: string }): { readonly state: string };
  cancel(a: BlobRefWire): void;
  kindOf(a: BlobRefWire): number | null;
  reveal(a: BlobRefWire & { readonly mode: 'open' | 'folder' }): { readonly ok: true } | { readonly ok: false; readonly code: string };
}
