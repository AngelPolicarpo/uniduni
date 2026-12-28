// As conversas diretas (§31) ligadas ao resto do app: os anexos, as chamadas, as comunidades em comum e a tela. O que uma
// conversa é por dentro está em `dm*.ts` e em `l2/directMessages`.
import type { ConfigResolvida } from '../l0/config/index.ts';
import type { ManifestDb } from '../l0/manifest/index.ts';
import type { Swarm } from '../l0/swarm/index.ts';
import type { ViewDb } from '../l0/view/index.ts';
import type { DmSurfaceDeps } from '../l3/ipcRenderer/dmCommands.ts';
import type { Anexos } from './anexos.ts';
import type { Comunidades } from './comunidades.ts';
import { DmCall } from './dmCall.ts';
import type { SharedCommunityDto } from './dmQueries.ts';
import { criarDmRuntime, type DmRuntime } from './dmRuntime.ts';
import type { Midia } from './midia.ts';
import type { Perfil } from './perfil.ts';
import type { BootIdentityLike } from './segredos.ts';
import type { Voz } from './voz.ts';

export type OpcoesDasConversas = {
  readonly manifest: ManifestDb;
  readonly view: ViewDb;
  readonly swarm: Swarm;
  readonly dataKey: Buffer;
  readonly coresDir: string;
  readonly foldBuildId: string;
  readonly config: ConfigResolvida;
  identity(): BootIdentityLike | null;
  /** O nome e a cor com que se abre uma conversa. */
  apresentacao(): { readonly displayName: string; readonly avatarColor: number } | null;
  readonly comunidades: Pick<Comunidades, 'lista' | 'on'>;
  /** Todas as comunidades já abriram, ou desistiram de abrir. */
  abriuTodas(): Promise<void>;
  readonly anexos: Anexos;
  readonly midia: Midia;
  readonly voz: Pick<Voz, 'sai'>;
  /** Ausente quando este núcleo não cuida da conta: não há aparência a completar. */
  readonly perfil: Pick<Perfil, 'completaNaConversa'> | null;
  emite(topic: string, data: Readonly<Record<string, unknown>>): void;
  /** Uma escrita que falhou: o disco pode ter enchido. */
  aoFalhar(erro: unknown): void;
  /** Uma conversa não abriu. As outras seguem. */
  aoFalharAbrir(conversationId: string, erro: unknown): void;
  readonly agora: () => number;
};
export type Conversas = {
  readonly runtime: DmRuntime;
  readonly chamadas: DmCall;
  readonly superficie: DmSurfaceDeps;
};

/** Várias pessoas entram de uma vez quando uma comunidade abre: uma olhada só para todas. */
const REVE_MS = 1_000;

/** Volta com tudo montado e nada lido ainda: quem lê é `runtime.boot()`. */
export async function criaConversas(o: OpcoesDasConversas): Promise<Conversas> {
  const { manifest, view, swarm, dataKey, coresDir, foldBuildId, config, anexos, midia, agora, identity } = o;
  const { blobs } = anexos;

  /** As comunidades de que nós dois fazemos parte agora, na ordem em que entrei nelas (§31.16.3). */
  const emComum = (peerKey: Buffer): SharedCommunityDto[] => {
    const id = peerKey.toString('hex');
    const v = o.comunidades.lista().flatMap((c) => {
      const m = c.estado === 'dentro' ? c.ds.members.get(id) : undefined;
      return m?.state !== 'active' ? [] : [{ communityId: c.communityId, name: c.ds.community.name, displayName: m.displayName, ...(m.nickname === undefined ? {} : { nickname: m.nickname }) }];
    });
    if (v.length < 2) return v;
    const entrei = new Map(manifest.listCommunities().map((r) => [r.community_id, r.joined_at]));
    return v.sort((a, b) => (entrei.get(a.communityId) ?? 0) - (entrei.get(b.communityId) ?? 0));
  };

  const runtime = await criarDmRuntime({
    manifest, view, swarm, dataKey, coresDir, foldBuildId, identity, now: agora,
    aoFalharEscrita: o.aoFalhar, aoFalharAbrir: o.aoFalharAbrir,
    onEvent: (topic, data) => {
      o.emite(topic, data);
      // O outro lado chegou, e a troca começou: o que se baixava dele continua.
      if (topic === 'dm.sync' && data['state'] === 'catching-up') anexos.retomaConversa(String(data['conversationId']));
    },
    // Quem escreve primeiro pode ser de uma comunidade que ainda está abrindo: a resposta espera por ela, ou a pessoa seria
    // recusada como estranha (§31.9 regra 5).
    compartilhaComunidade: async (peerKey) => {
      if (emComum(peerKey).length > 0) return true;
      await o.abriuTodas();
      return emComum(peerKey).length > 0;
    },
    comunidadesEmComum: emComum,
    perfil: o.apresentacao,
    // Abrir e aceitar mandam a cor livre e a foto logo depois; se o começo da conversa esperou pelo par, é agora.
    aoNascerDepois: (id) => { void o.perfil?.completaNaConversa(id); },
    retentionDays: config.removedRetentionDays,
    limites: {
      maxConversations: config.dmMaxConversations, pendingMax: config.dmPendingMax, pendingMaxRecords: config.dmPendingMaxRecords, storageWarnBytes: config.dmStorageWarnBytes,
      maxFrameBytesAceito: config.rpcMaxFrameBytes, maxFrameBytesDesconhecido: config.preMemberMaxFrameBytes,
    },
    // §31.14 — os arquivos de uma conversa são do mesmo gerente dos das comunidades, com a conversa no lugar da comunidade.
    blobs: {
      anexar: (id, seed) => anexos.abreConversa(id, seed),
      soltar: (id) => anexos.fechaConversa(id),
      apagar: (id) => anexos.esqueceConversa(id),
      abrirCopiaDoPar: (id, chave) => blobs.abrirCopia(chave, id),
      alcancaOPar: (id) => blobs.alcancaOsPares(id),
      pularAte: (id, blocos) => blobs.pularAte(id, blocos),
      foiStaged: (a) => blobs.stagedMatching(a) !== null,
      cache: (chave, blobIdHex) => blobs.cache.get(chave, blobIdHex),
      reavaliar: (id) => { blobs.reavaliar(id); },
    },
  });
  const { dm, transport, escrever } = runtime;

  // Quem só aceita recado de quem está numa comunidade com ele pode ter acabado de entrar numa em que também estou.
  let vaiRever: NodeJS.Timeout | null = null;
  const reve = (): void => { vaiRever ??= setTimeout(() => { vaiRever = null; transport.refresh(); }, REVE_MS).unref(); };
  o.comunidades.on('membros', reve);

  const chamadas = new DmCall({
    transport, midia, identity, dataKey, now: agora, emite: o.emite, naLinha: (sim) => { swarm.naLinha('conversa', sim); },
    parDe: (id) => { const c = dm.conversa(id); return c?.state === 'accepted' ? c.peer_key : null; },
  });
  transport.ouveAChamada(chamadas);

  const superficie: DmSurfaceDeps = {
    open: async (peerKey) => {
      const r = await dm.abrir(peerKey);
      if (r.ok && (r.state === 'accepted' || r.state === 'pending-out')) void o.perfil?.completaNaConversa(r.conversationId);
      return r;
    },
    accept: async (id) => {
      const r = await dm.aceitar(id);
      if (r.ok) void o.perfil?.completaNaConversa(id);
      return r;
    },
    block: (id) => dm.bloquear(id),
    unblock: (id) => dm.desbloquear(id),
    forget: (id) => dm.esquecer(id),
    sendMessage: ({ conversationId, content, attachment, replyToId, clientRef }) => escrever(conversationId, 'dm.message', {
      content, ...(attachment === undefined ? {} : { attachment }), ...(replyToId === undefined ? {} : { replyToId }),
    }, clientRef),
    editMessage: ({ conversationId, messageId, content, clientRef }) => escrever(conversationId, 'dm.edit', { messageId, content }, clientRef),
    deleteMessage: ({ conversationId, messageId, clientRef }) => escrever(conversationId, 'dm.delete', { messageId }, clientRef),
    react: ({ conversationId, messageId, emoji, present, clientRef }) => escrever(conversationId, 'dm.react', { messageId, emoji, present }, clientRef),
    setProfile: ({ conversationId, displayName, avatarColor }) => escrever(conversationId, 'dm.profile', {
      ...(displayName === undefined ? {} : { displayName }), ...(avatarColor === undefined ? {} : { avatarColor }),
    }),
    markRead: (id) => runtime.markRead(id),
    activate: (id) => runtime.activate(id),
    setTyping: (id, on) => transport.setTyping(id, on),
    setContactPolicy: (policy) => dm.setContactPolicy(policy),
    callJoin: (id, muted) => {
      const r = chamadas.join(id, muted);
      if (!r.ok) return dm.conversa(id) === null ? r : { ok: false, code: 'E_DM_NOT_AUTHORIZED' };
      // Voz é uma só. O lugar de antes só é largado se este valeu: uma recusa não derruba ninguém.
      o.voz.sai();
      for (const outra of chamadas.ativas()) if (outra !== id) chamadas.leave(outra);
      return r;
    },
    callSetSelf: (id, a) => chamadas.setSelf(id, a),
    callLeave: (id) => { chamadas.leave(id); },
    callIceFor: (id, semCaminho) => chamadas.iceFor(id, semCaminho),
    callSignal: ({ conversationId, ...recado }) => chamadas.signal(conversationId, recado),
    queries: runtime.queries,
  };
  return { runtime, chamadas, superficie };
}
