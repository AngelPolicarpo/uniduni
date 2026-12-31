// Quem executa cada comando da tela (§15.4).
//
// A tabela de nomes, classes e formas é de `l3/ipcRenderer/commands.ts`; aqui está o que cada um faz. O tipo `Comandos`
// pede todos: um comando que ninguém ligou não compila, em vez de responder que não existe.
import { MANIFEST_SCHEMA_VERSION } from '../l0/manifest/index.ts';
import { VIEW_SCHEMA_VERSION } from '../l0/view/index.ts';
import { OP_VERSION } from '../l1/opCodec/index.ts';
import { BLOB_KIND } from '../l2/blobs/index.ts';
import type { Diagnostics } from '../l2/diagnostics/index.ts';
import type { Sala } from '../l2/sala/index.ts';
import type { SearchService } from '../l2/search/index.ts';
import { recusa } from '../l3/ipcRenderer/argumento.ts';
import type { AttachmentSurfaceDeps, Comandos } from '../l3/ipcRenderer/commands.ts';
import type { AdmissionService } from './admission.ts';
import { createCommunity, endCommunity, forgetCommunity, inviteCreate, inviteRevoke, type CommunityDeps } from './community.ts';
import type { Comunidades } from './comunidades.ts';
import type { VigiaDeEspaco } from './espacoEmDisco.ts';
import type { IdentityService, LocalPresence } from './identity.ts';
import type { Mensagens } from './mensagens.ts';
import * as moderacao from './moderation.ts';
import type { Perfil } from './perfil.ts';
import type { queryCommunityPort, queryInvitesPort } from './ports.ts';
import * as preferencias from './preferences.ts';
import { porQueParcial, type queryReadPorts } from './queries.ts';
import * as estrutura from './structure.ts';
import type { Voz } from './voz.ts';

export type OpcoesDosComandos = {
  readonly epoch: number;
  readonly foldBuildId: string;
  readonly buildChannel: 'prod' | 'dev';
  readonly espaco: Pick<VigiaDeEspaco, 'estado' | 'conferirAgora'>;
  readonly diagnostico: Pick<Diagnostics, 'run' | 'snapshot'>;
  readonly comunidades: Comunidades;
  readonly criacao: CommunityDeps;
  readonly admissao: Pick<AdmissionService, 'resolve' | 'redeem'>;
  readonly mensagens: Mensagens;
  readonly leituras: ReturnType<typeof queryReadPorts>;
  readonly comunidade: ReturnType<typeof queryCommunityPort>;
  readonly convites: ReturnType<typeof queryInvitesPort>;
  readonly busca: Pick<SearchService, 'search'>;
  readonly preferencias: preferencias.PreferencesDeps;
  readonly arquivos: AttachmentSurfaceDeps;
  readonly voz: Voz;
  /** A conta deste computador e o que se mostra dela. `null` onde ninguém cuida disso. */
  readonly conta: { readonly servico: IdentityService; readonly perfil: Perfil } | null;
  fase(): string;
  /** A conta acabou de nascer, ou de voltar de um backup: o núcleo sai da espera. */
  identidadePronta(): Promise<void>;
  estou(como: LocalPresence): void;
  /** Apaga tudo o que é desta conta neste computador (§18.6). */
  apagaTudo(): Promise<{ readonly ok: true } | { readonly ok: false; readonly code: string; readonly stage?: string }>;
  encerra(a: { readonly budgetMs?: number }): Promise<{ readonly drainedMs: number; readonly pendingOps: number }>;
};

export function criaComandos(o: OpcoesDosComandos): Comandos {
  const { comunidades, mensagens, leituras, voz } = o;
  const conta = (): NonNullable<OpcoesDosComandos['conta']> => o.conta ?? recusa('E_UNKNOWN_COMMAND');
  const sala = (): Sala => voz.sala ?? recusa('E_SESSION_GONE');
  const salaDe = (communityId: string): Sala => comunidades.de(communityId)?.sala ?? recusa('E_NOT_FOUND');
  /** O que não se sabe porque a comunidade ainda abre, ou porque ainda não se entrou, não é o mesmo que não existir. */
  const quandoHouver = <T>(communityId: string, v: T | null): T => {
    if (v !== null) return v;
    const linha = comunidades.linha(communityId);
    return recusa(linha === null || linha.estado === 'saindo' ? 'E_NOT_FOUND' : 'E_NOT_READY');
  };

  return {
    'core.status': () => ({
      phase: o.fase(),
      epoch: o.epoch,
      coreVersion: o.foldBuildId,
      opVersion: OP_VERSION,
      manifestSchemaVersion: Number(MANIFEST_SCHEMA_VERSION),
      viewSchemaVersion: Number(VIEW_SCHEMA_VERSION),
      keystore: o.conta?.servico.keystoreKind() ?? 'insecure-fallback',
      buildChannel: o.buildChannel,
      storage: o.espaco.estado,
    }),
    'core.storageCheck': async () => ({ state: await o.espaco.conferirAgora() }),
    async 'core.reproject'(a) {
      if (o.fase() !== 'ready') return recusa('E_BUSY');
      // Uma de cada vez: refazer é ler o registro inteiro, e todas juntas travariam o computador.
      for (const id of a.communityId === undefined ? comunidades.lista().map((c) => c.communityId) : [a.communityId]) {
        const r = await comunidades.refaz(id);
        if (!r.ok && a.communityId !== undefined) return r;
      }
      return {};
    },
    'core.shutdown': (a) => o.encerra(a),
    'query.identity': () => o.conta?.perfil.eu() ?? null,
    async 'identity.create'(a) {
      const { servico, perfil } = conta();
      const r = await servico.create(a.displayName, a.avatarColor);
      if (r.ok) { await o.identidadePronta(); perfil.avisa(); }
      return r;
    },
    'identity.update': (a) => conta().perfil.muda(a),
    'identity.setPresence'(a) {
      const r = conta().servico.setPresence(a.presence);
      if (r.ok) o.estou(r.presence);
      return r;
    },
    'identity.export': (a) => conta().servico.export(a.passphrase),
    async 'identity.import'(a) {
      const { servico, perfil } = conta();
      const r = await servico.import(a.passphrase);
      if (!r.ok) return r;
      await o.identidadePronta();
      // Quem volta já é membro: não há pedido a fazer, só o registro a buscar de quem estiver ligado.
      for (const c of r.communities) {
        await comunidades.entra(c.communityId, () => null, { name: c.name, iconColor: c.iconColor, ...(c.iconEmoji === undefined ? {} : { iconEmoji: c.iconEmoji }) });
      }
      perfil.avisa();
      return { publicKey: r.publicKey, handle: r.handle, communities: r.communities.length };
    },
    async 'identity.wipe'() {
      const r = await o.apagaTudo();
      return r.ok || r.stage === undefined ? r : { ok: false, code: r.code, details: { stage: r.stage } };
    },
    'identity.acceptInsecureKeystore': () => conta().servico.acceptInsecureKeystore(),
    'diag.run': () => o.diagnostico.run(),
    'diag.snapshot': () => o.diagnostico.snapshot(),

    'message.send': (a) => mensagens.manda(a),
    'message.edit': (a) => mensagens.poe(a, 'message.edit', { messageId: a.messageId, content: a.content }),
    'message.delete': (a) => mensagens.poe(a, 'message.delete', { messageId: a.messageId, ...(a.reason === undefined ? {} : { reason: a.reason }) }),
    'message.pin': (a) => mensagens.poe(a, 'message.pin', { messageId: a.messageId, pinned: a.pinned }),
    'message.react': (a) => mensagens.poe(a, 'reaction.set', { messageId: a.messageId, emoji: a.emoji, present: a.present }),
    'thread.create': (a) => mensagens.poe(a, 'thread.create', { rootMessageId: a.rootMessageId }),
    'message.retry': (a) => mensagens.repete(a.opId),
    'message.cancelQueued': (a) => mensagens.desiste(a.opId),
    'channel.typing': (a) => mensagens.digita(a.communityId, a.channelId),

    async 'community.create'(a) {
      const r = await createCommunity(o.criacao, a);
      if (r.ok) await o.conta?.perfil.completaNaComunidade(r.communityId);
      return r;
    },
    'community.update': (a) => estrutura.communityUpdate(o, a),
    'community.leave': (a) => comunidades.sai(a.communityId),
    'community.end': (a) => endCommunity(o.criacao, a),
    'community.forget': (a) => forgetCommunity(o, a.communityId),
    'community.useHere'(a) {
      const c = comunidades.de(a.communityId) ?? recusa('E_NOT_FOUND');
      c.ordem.proprio.retoma();
      return {};
    },
    async 'invite.create'(a) {
      const r = await inviteCreate(o.criacao, a);
      if (!r.ok) return r;
      const { invitePublicKeyHex: invitePublicKey, ...resto } = r;
      return { ...resto, invitePublicKey };
    },
    'invite.revoke': (a) => inviteRevoke(o.criacao, { communityId: a.communityId, invitePublicKeyHex: a.invitePublicKey }),
    async 'invite.resolve'(a) {
      const r = await o.admissao.resolve(a);
      return r.ok ? r.preview : r;
    },
    async 'invite.redeem'(a) {
      const r = await o.admissao.redeem(a);
      if (r.ok) await o.conta?.perfil.completaNaComunidade(r.communityId);
      return r;
    },

    'channel.create': (a) => estrutura.channelCreate(o, a),
    'channel.update': (a) => estrutura.channelUpdate(o, a),
    'channel.move': (a) => estrutura.channelMove(o, a),
    'channel.delete': (a) => estrutura.channelDelete(o, a),
    'channel.syncPermissions': (a) => estrutura.channelSyncPermissions(o, a),
    'category.create': (a) => estrutura.categoryCreate(o, a),
    'category.rename': (a) => estrutura.categoryRename(o, a),
    'category.move': (a) => estrutura.categoryMove(o, a),
    'category.delete': (a) => estrutura.categoryDelete(o, a),
    'overwrite.set': (a) => estrutura.overwriteSet(o, a),

    'role.create': (a) => moderacao.roleCreate(o, a),
    'role.update': (a) => moderacao.roleUpdate(o, a),
    'role.move': (a) => moderacao.roleMove(o, a),
    'role.delete': (a) => moderacao.roleDelete(o, a),
    'member.setRoles': (a) => moderacao.memberSetRoles(o, a),
    'member.setNickname': (a) => moderacao.memberSetNickname(o, a),
    'mod.kick': (a) => moderacao.modKick(o, a),
    'mod.ban': (a) => moderacao.modBan(o, a),
    'mod.revokeBan': (a) => moderacao.modRevokeBan(o, a),
    'mod.timeout': (a) => moderacao.modTimeout(o, a),
    'mod.removeTimeout': (a) => moderacao.modRemoveTimeout(o, a),

    'query.communities': () => leituras.communities(),
    'query.community': (a) => quandoHouver(a.communityId, o.comunidade(a.communityId)),
    'query.connection': (a) => leituras.connection(a),
    'query.structure': (a) => leituras.structure(a.communityId),
    'query.messages': (a) => leituras.messages(a),
    'query.message': (a) => leituras.message(a),
    'query.pinned': (a) => leituras.pinned(a),
    'query.files': (a) => leituras.files(a),
    'query.links': (a) => leituras.links(a),
    'query.thread': (a) => leituras.thread(a),
    'query.thread.unread': (a) => leituras.threadUnread(a),
    'query.reactors': (a) => leituras.reactors(a),
    'query.members': (a) => leituras.members(a),
    'query.member': (a) => leituras.member(a),
    'query.roles': (a) => leituras.roles(a),
    'query.bans': (a) => leituras.bans(a),
    'query.timeouts': (a) => leituras.timeouts(a),
    'query.auditLog': (a) => leituras.auditLog(a),
    'query.invites': (a) => quandoHouver(a.communityId, o.convites(a.communityId)),
    'query.voiceQueue': (a) => leituras.voiceQueue(a),
    'query.selfModeration': (a) => leituras.selfModeration(a),
    'query.outbox': (a) => leituras.outbox(a),
    'query.preferences': () => leituras.preferences(),
    'query.avatarImage': (a) => leituras.avatarImage(a),
    'query.resolveMessageLink': (a) => leituras.resolveMessageLink(a),
    'query.search'(a) {
      const { authorKey, ...outros } = a.filters ?? {};
      const partialReason = porQueParcial(comunidades, a.communityId);
      return o.busca.search({
        communityId: a.communityId,
        query: a.query,
        filters: { ...outros, ...(authorKey === undefined ? {} : { authorKey: Buffer.from(authorKey, 'hex') }) },
        ...(a.scopeChannelId === undefined ? {} : { scopeChannelId: a.scopeChannelId }),
        ...(a.limitPerGroup === undefined ? {} : { limitPerGroup: a.limitPerGroup }),
        ...(partialReason === undefined ? {} : { partialReason }),
      });
    },

    'channel.setMuted': (a) => preferencias.channelSetMuted(o.preferencias, a),
    'channel.markRead': (a) => preferencias.channelMarkRead(o.preferencias, a),
    'thread.markRead': (a) => preferencias.threadMarkRead(o.preferencias, a),
    'category.setCollapsed': (a) => preferencias.categorySetCollapsed(o.preferencias, a),
    'nav.setActive': (a) => preferencias.navSetActive(o.preferencias, a),
    'settings.setDevice': (a) => preferencias.settingsSetDevice(o.preferencias, a),
    'settings.setVolume': (a) => preferencias.settingsSetVolume(o.preferencias, a),
    'settings.setParticipantVolume': (a) => preferencias.settingsSetParticipantVolume(o.preferencias, a),
    'settings.setNotifications': (a) => preferencias.settingsSetNotifications(o.preferencias, a),
    'settings.setThirdPartyStun': (a) => preferencias.settingsSetThirdPartyStun(o.preferencias, a),
    'settings.setCallHelp': (a) => preferencias.settingsSetCallHelp(o.preferencias, a),

    'file.pickForAttachment': (a) => o.arquivos.pick(a.communityId),
    'file.stageImage': (a) => o.arquivos.stageImage(a.communityId, a.bytes),
    'blob.stage': (a) => o.arquivos.stage(a.ticketId),
    'blob.download': (a) => o.arquivos.download(a),
    'blob.preview': (a) => o.arquivos.preview(a),
    'storage.resources': () => o.arquivos.resources(),
    'storage.preserve': (a) => { o.arquivos.preserve(a.id, a.keep); return {}; },
    'blob.cancel': (a) => o.arquivos.cancel(a),
    'blob.reveal'(a, confirma) {
      // Um pacote compactado pode trazer qualquer coisa: abri-lo pede a confirmação do sistema (§13.6).
      if (o.arquivos.kindOf(a) === BLOB_KIND.archive) confirma();
      return o.arquivos.reveal(a);
    },

    'voice.join': (a) => voz.entra(a.communityId, a.channelId, { ...(a.muted === undefined ? {} : { muted: a.muted }), ...(a.deafened === undefined ? {} : { deafened: a.deafened }) }),
    'voice.leave'(a) { voz.sai(a.sessionId); return {}; },
    'voice.setSelf': (a) => sala().eu(a),
    'voice.muteParticipant': (a) => sala().cala(a.identityKey, a.muted),
    'voice.moderate': (a) => salaDe(a.communityId).moderarVoz(a.channelId, a.identityKey, a.action, a.destination),
    async 'voice.iceFor'(a) { return { iceServers: (await voz.caminhos(a.peerKey, a.semCaminho === true)) ?? recusa('E_SESSION_GONE') }; },
    'voice.signal': (a) => sala().sinal(a.peerKey, { ...(a.sdp === undefined ? {} : { sdp: a.sdp }), ...(a.ice === undefined ? {} : { ice: a.ice }) }),
    'voice.queueJoin': (a) => salaDe(a.communityId).entraNaFila(a.channelId),
    'voice.queueLeave': (a) => salaDe(a.communityId).saiDaFila(a.channelId),
    'voice.queueChoice': (a) => salaDe(a.communityId).escolheNaFila(a.channelId, a.action),
    'voice.queueModerate': (a) => salaDe(a.communityId).moderaFila(a.channelId, a.action, a.targetKey, a.seconds, a.position),
    'music.start': () => sala().musica(),
    'share.start': (a) => sala().apresenta(a.channelId, a.quality),
    'share.stop': (a) => sala().fechaTela(a.sessionId),
    'share.join': (a) => sala().assiste(a.sessionId),
    'share.leave': (a) => sala().fechaTela(a.sessionId),
    'share.setQuality': (a) => sala().escolheQualidade(a.sessionId, a.quality),
    'share.report': (a) => sala().relata(a.sessionId, a.samples),
  };
}
