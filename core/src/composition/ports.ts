// Portas da raiz de composição (§4, "quem monta o grafo injeta a implementação no boot").
//
// Cada função aqui é uma **junta**: liga dois módulos que §4 proíbe de se importarem, sem tomar decisão de domínio
// nenhuma. `blobs` não pode receber caminho de arquivo do renderer; uma consulta não pode ler o segredo de um convite.
// Quem sabe das duas pontas é quem monta o grafo — e é este arquivo.
//
// A regra que separa o que entra aqui do que fica no cabo de teste: entra o que o produto executa; fica de fora o que só
// simula transporte, sonda fixa (`swarmNatProbe`) ou disco descartável (`tempDir`).

import fs from 'node:fs/promises';
import path from 'node:path';
import sodium from 'sodium-native';
import type { CoreHandle } from '../l0/corestore/index.ts';
import { Loja } from '../l0/corestore/loja.ts';
import { computeHandle } from '../l0/identity/index.ts';
import type { ManifestDb } from '../l0/manifest/index.ts';
import type { Swarm } from '../l0/swarm/index.ts';
import type { ViewDb } from '../l0/view/index.ts';
import type { DecisionState } from '../l1/fold/index.ts';
import { PERMISSION_BY_NUMBER } from '../l1/permissions/index.ts';
import { kindFromFilename, type BlobManager, type BlobsReaderPort, type BlobsWriterPort, type Recorte, type StageResult } from '../l2/blobs/index.ts';
import type { DiagnosticsMetricsPort, MetricsSnapshot, NatType } from '../l2/diagnostics/index.ts';
import { inviteCode } from '../l2/invites/index.ts';
import type { AttachmentSurfaceDeps, StagedAttachment } from '../l3/ipcRenderer/commands.ts';
import type { Ligacao } from './comunidade.ts';

// ─── Anexos e download (§13, §15.4 "Arquivos e diagnóstico") ────────────────────────────

/** O que a mensagem conta de um anexo: é a única fonte do nome, do tamanho e do resumo, e a tela não pode afirmá-los. */
export type AnexoDaMensagem = {
  readonly name: string;
  readonly sizeBytes: number;
  readonly hash: Buffer;
  readonly blobId: Recorte;
  /** Quem mandou. */
  readonly autor: Buffer;
};
/** Como o cache chama o arquivo: a frente do resumo dele. */
export const nomeNoCache = (hash: Buffer): string => hash.toString('hex', 0, 16);

/**
 * Os comandos de anexo sobre o `BlobManager` (§13, §15.4). Quem escolhe o arquivo é a caixa do sistema, e o caminho dele
 * nunca chega à tela (`T-16`, `DR-37`); o que a mensagem diz do anexo vem do banco.
 */
export function blobAttachmentPort(opts: {
  readonly blobs: BlobManager;
  pickFile(communityId: string): Promise<{ readonly path: string; readonly sizeBytes: number } | null>;
  anexo(a: { readonly communityId?: string; readonly blobsCoreKey: Buffer; readonly blobId: Recorte }): AnexoDaMensagem | null;
  /** Abre o arquivo, ou mostra a pasta dele. Quem faz é o processo principal (`shell.open`, §15.7). */
  onReveal?(a: { readonly path: string; readonly mode: 'open' | 'folder' }): void;
}): AttachmentSurfaceDeps {
  const { blobs } = opts;
  const paraATela = (r: StageResult): StagedAttachment => ({ blobsCoreKey: r.blobsCoreKey.toString('hex'), blobId: r.blobId, name: r.name, sizeBytes: r.sizeBytes, kind: r.kind, hash: r.hash.toString('hex') });
  const acha = (a: { readonly communityId?: string; readonly blobsCoreKey: string; readonly blobId: Recorte }): (AnexoDaMensagem & { readonly blobsCoreKey: Buffer; readonly blobIdHex: string }) | null => {
    if (!/^[0-9a-f]{64}$/i.test(a.blobsCoreKey)) return null;
    const blobsCoreKey = Buffer.from(a.blobsCoreKey, 'hex');
    const m = opts.anexo({ ...(a.communityId === undefined ? {} : { communityId: a.communityId }), blobsCoreKey, blobId: a.blobId });
    return m === null ? null : { ...m, blobsCoreKey, blobIdHex: nomeNoCache(m.hash) };
  };
  return {
    async pick(communityId) {
      // Antes da caixa do sistema: escolher o arquivo para ouvir depois que não dá é trabalho à toa.
      await blobs.exigirAnexoPossivel(communityId);
      const escolhido = await opts.pickFile(communityId);
      if (escolhido === null) throw Object.assign(new Error('cancelado'), { code: 'E_CANCELLED' });
      const { ticketId, name, sizeBytes, kind } = blobs.createTicketForMain(communityId, escolhido.path, escolhido.sizeBytes);
      return { ticketId, name, sizeBytes, kind };
    },
    async stage(ticketId) { return paraATela(await blobs.stage(ticketId)); },
    async stageImage(communityId, bytes) {
      const { ticketId, attachment } = await blobs.stageImage(communityId, bytes);
      return { ticketId, attachment: paraATela(attachment) };
    },
    staged(ticketId) { const r = blobs.stagedResult(ticketId); return r === null ? null : paraATela(r); },
    resources() {
      return {
        preferences: blobs.cache.preferencias(),
        items: blobs.cache.list().filter((row) => row.state === 'downloaded' && row.path).map((row) => blobs.cache.recurso(row)),
      };
    },
    preserve(id, keep) { blobs.cache.preservar(id, keep); },
    async preview(a) {
      const x = acha(a);
      if (!x) throw Object.assign(new Error('anexo desconhecido'), { code: 'E_NOT_FOUND' });
      return blobs.previas.ler(blobs.cache.get(x.blobsCoreKey, x.blobIdHex), { ...x, communityId: a.communityId }, a.offset);
    },
    download(a) {
      const x = acha(a);
      if (x === null) throw Object.assign(new Error('anexo desconhecido'), { code: 'E_NOT_FOUND' });
      // Responde na hora: o andamento e o desfecho vão por evento (§13.4, §15.5).
      void blobs.download({ blobsCoreKey: x.blobsCoreKey, blobIdHex: x.blobIdHex, declaredSize: x.sizeBytes, hash: x.hash, name: x.name, blobId: x.blobId, communityId: a.communityId, autor: x.autor }).catch(() => {});
      return { state: blobs.getDownloadState(x.blobsCoreKey, x.blobIdHex) ?? 'queued' };
    },
    cancel(a) { const x = acha(a); if (x !== null) blobs.cancelDownload(x.blobsCoreKey, x.blobIdHex); },
    kindOf(a) { const x = acha(a); return x === null ? null : kindFromFilename(x.name); },
    reveal(a) {
      const x = acha(a);
      if (x === null) return { ok: false, code: 'E_NOT_DOWNLOADED' };
      const { allowed, reason } = blobs.canReveal(x.blobsCoreKey, x.blobIdHex, a.mode);
      const arquivo = blobs.cache.get(x.blobsCoreKey, x.blobIdHex)?.path ?? null;
      if (!allowed || arquivo === null) return { ok: false, code: reason ?? 'E_NOT_DOWNLOADED' };
      opts.onReveal?.({ path: arquivo, mode: a.mode });
      return { ok: true };
    },
  };
}

/** O registro em que eu escrevo, e quantos blocos ele tem aqui. */
export type BlobsWriterMedido = BlobsWriterPort & { readonly length: number };

/**
 * Os registros de anexos (§10.1, §13.1). Os de uma comunidade dividem um banco só dela, que some com ela: a mesma chave
 * citada em duas comunidades são duas cópias. Os das conversas diretas dividem outro, e cada registro é de uma só.
 */
export class RegistrosDeAnexos {
  readonly #dir: string;
  readonly #ehComunidade: (escopo: string) => boolean;
  readonly #lojas = new Map<string, Loja>();
  #fechou = false;

  constructor(coresDir: string, ehComunidade: (escopo: string) => boolean) { this.#dir = coresDir; this.#ehComunidade = ehComunidade; }

  #loja(escopo: string | null): Loja {
    const onde = escopo !== null && this.#ehComunidade(escopo) ? escopo : 'conversas';
    let l = this.#lojas.get(onde);
    if (l === undefined) {
      l = new Loja(this.#pasta(onde), 'anexos');
      if (this.#fechou) void l.close();
      this.#lojas.set(onde, l);
    }
    return l;
  }
  #pasta(onde: string): string { return onde === 'conversas' ? path.join(this.#dir, 'dm', 'anexos') : path.join(this.#dir, 'anexos', onde); }

  /** O registro em que eu escrevo num lugar. */
  async openWriter(seed: Buffer, escopo: string): Promise<BlobsWriterMedido> {
    if (seed.length !== 32) throw Object.assign(new Error('semente de blobs inválida'), { code: 'E_INTERNAL' });
    const publicKey = Buffer.alloc(sodium.crypto_sign_PUBLICKEYBYTES);
    const secretKey = Buffer.alloc(sodium.crypto_sign_SECRETKEYBYTES);
    sodium.crypto_sign_seed_keypair(publicKey, secretKey, seed);
    const core = await this.#loja(escopo).abre({ key: publicKey, par: { publicKey, secretKey }, dono: escopo });
    return {
      key: core.key,
      get length() { return core.length; },
      replicate: (mux) => { core.replicate!(mux); },
      unreplicate: (mux) => { core.unreplicate!(mux); },
      async appendBlocks(chunks) {
        const em = core.length;
        if (chunks.length > 0) await core.append(chunks);
        return em;
      },
      getBlock: (seq) => core.get(seq),
      clearRange: (de, ate) => core.clear!(de, ate),
      remoteLengths: () => core.remoteLengths!(),
      close: () => core.close(),
    };
  }
  /** A cópia do registro de outra pessoa; `null` se ele já é de outro lugar. */
  async openReader(blobsCoreKey: Buffer, escopo: string | null): Promise<BlobsReaderPort | null> {
    const core: CoreHandle | null = await this.#loja(escopo).abre({ key: blobsCoreKey, dono: escopo ?? '' }).catch(() => null);
    if (core === null) return null;
    return {
      key: core.key,
      replicate: (mux) => { core.replicate!(mux); },
      unreplicate: (mux) => { core.unreplicate!(mux); },
      downloadRange: (de, ate, sinal) => core.downloadRange!(de, ate, sinal),
      // Não espera pela rede: quem espera, e até quando, é o gerente.
      getBlock: (seq) => core.get(seq),
      rangeStatus: (de, ate) => core.rangeStatus!(de, ate),
      clearRange: (de, ate) => core.clear!(de, ate),
      aoEntregar: (cb) => core.onReplicationProgress!(cb),
      close: () => core.close(),
    };
  }

  /** O registro de uma conversa direta sai do disco. */
  apaga(escopo: string, blobsCoreKey: Buffer): Promise<void> { return this.#loja(escopo).apaga(blobsCoreKey); }
  /** Tudo o que há de uma comunidade, com o banco dela. */
  async apagaComunidade(communityId: string): Promise<void> {
    const l = this.#lojas.get(communityId);
    this.#lojas.delete(communityId);
    await l?.close();
    await fs.rm(this.#pasta(communityId), { recursive: true, force: true });
  }
  /** Devolve ao disco o espaço do que foi apagado. */
  async arruma(): Promise<void> { for (const l of [...this.#lojas.values()]) await l.arruma().catch(() => {}); }
  async close(): Promise<void> {
    this.#fechou = true;
    await Promise.allSettled([...this.#lojas.values()].map((l) => l.close()));
  }
}

/** Como `attachments.blob_id` é escrito no banco: a ordem dos campos é fixa. */
export function attachmentBlobIdJson(b: Recorte): string {
  return JSON.stringify({ byteOffset: b.byteOffset, blockOffset: b.blockOffset, blockLength: b.blockLength, byteLength: b.byteLength });
}

type LinhaDeAnexo = { name: string; size_bytes: number; hash: Uint8Array; blob_id: string; owner_key: Uint8Array };
const doBanco = (r: LinhaDeAnexo): AnexoDaMensagem => ({ name: r.name, sizeBytes: r.size_bytes, hash: Buffer.from(r.hash), blobId: JSON.parse(r.blob_id) as Recorte, autor: Buffer.from(r.owner_key) });

/**
 * O que as mensagens daqui dizem de um anexo (§10.3, `attachments`; na conversa direta, `dm_attachments`). O mesmo
 * comando serve às duas: a tela só manda onde o arquivo está.
 */
export function viewAttachmentResolver(view: ViewDb): Parameters<typeof blobAttachmentPort>[0]['anexo'] {
  return ({ communityId, blobsCoreKey, blobId }) => {
    const onde = attachmentBlobIdJson(blobId);
    const r = (communityId === undefined
      ? view.prepare('SELECT * FROM attachments WHERE blobs_core_key = ? AND blob_id = ? LIMIT 1').get(blobsCoreKey, onde)
      : view.prepare('SELECT * FROM attachments WHERE community_id = ? AND blobs_core_key = ? AND blob_id = ? LIMIT 1').get(communityId, blobsCoreKey, onde))
      ?? view.prepare('SELECT * FROM dm_attachments WHERE blobs_core_key = ? AND blob_id = ? LIMIT 1').get(blobsCoreKey, onde);
    return r === undefined ? null : doBanco(r as LinhaDeAnexo);
  };
}
/** Um arquivo que está no cache, visto pelas mensagens do lugar de onde ele veio: `null` se nenhuma fala mais dele. */
export function anexoGuardado(view: ViewDb, a: { readonly escopo: string; readonly blobsCoreKey: Buffer; readonly blobIdHex: string }): AnexoDaMensagem | null {
  // O cache só guarda a frente do resumo: é a faixa de todos os que começam por ela, e o índice a acha direto.
  const frente = Buffer.from(a.blobIdHex, 'hex');
  const fim = Buffer.concat([frente, Buffer.alloc(17, 0xff)]);
  for (const [tabela, coluna] of [['attachments', 'community_id'], ['dm_attachments', 'conversation_id']] as const) {
    const r = view.prepare(`SELECT * FROM ${tabela} WHERE blobs_core_key = ? AND hash >= ? AND hash < ? AND ${coluna} = ? LIMIT 1`).get(a.blobsCoreKey, frente, fim, a.escopo);
    if (r !== undefined) return doBanco(r as LinhaDeAnexo);
  }
  return null;
}

/** Snapshot agregado das métricas de §24.3 espalhadas pelos detentores de estado. */
export function aggregateMetricsPort(opts: {
  swarm: Swarm;
  natType: NatType;
  counters?: () => Record<string, number>;
}): DiagnosticsMetricsPort & { setNat(n: NatType): void } {
  let nat = opts.natType;
  return {
    setNat(n: NatType) {
      nat = n;
    },
    snapshot(): MetricsSnapshot {
      const stats = opts.swarm.getStats();
      return {
        gauges: {
          'swarm.peers': stats.peerCount,
          'swarm.natType': nat === 'open' ? 0 : nat === 'moderate' ? 1 : 2,
        },
        counters: opts.counters?.() ?? {},
        histograms: {},
      };
    },
  };
}

// ─── Consultas de §15.6 ─────────────────────────────────────────────────────────────────

/** `UserRef` de §15.6 com os campos que já têm fonte em código. */
export interface QueryUserRef {
  readonly key: string;
  readonly displayName: string;
  readonly handle: string;
  readonly avatarColor: string;
  /**
   * §15.6 (emenda de 2026-12-08, §6.4.2) — a cor livre `0x00RRGGBB`, quando há; ausente,
   * vale `avatarColor`. E o id da foto, quando há: os bytes vêm de `query.avatarImage`.
   */
  readonly avatarRgb?: number;
  readonly avatarImageId?: string;
  /** §15.6 — apelido por comunidade (`member.setNickname`), ausente quando não há. */
  readonly nickname?: string;
  /**
   * L-5 — colisão de `displayName` normalizado entre membros ativos. O valor é LIDO da
   * marca que o `fold` mantém no DS (`displayNameCollision`, §6.1, fechada em §57);
   * calculá-lo aqui seria escrever a regra de domínio uma segunda vez, fora do `fold`.
   * Membro ausente do roster não colide com ninguém: sem marca, `false`.
   */
  readonly collision: boolean;
}

/** `UserRef` a partir do roster do DS — a mesma forma para toda query de §15.6. */
export function queryUserRef(
  keyHex: string,
  membro?: { displayName: string; avatarColor: number; avatarRgb?: number; avatarImageId?: string; displayNameCollision?: true },
): QueryUserRef {
  return {
    key: keyHex,
    displayName: membro?.displayName ?? keyHex.slice(0, 8),
    handle: computeHandle(Buffer.from(keyHex, 'hex')),
    avatarColor: String(membro?.avatarColor ?? 0),
    ...(membro?.avatarRgb !== undefined ? { avatarRgb: membro.avatarRgb } : {}),
    ...(membro?.avatarImageId !== undefined ? { avatarImageId: membro.avatarImageId } : {}),
    collision: membro?.displayNameCollision === true,
  };
}

/**
 * O que `query.community` devolve (§15.6): a ficha de §6.2, que o `fold` guarda, mais o que é de quem lê. As não lidas, o
 * nível de aviso e a situação da ligação de todas vêm de `query.communities`, que é quem a tela lê para a barra lateral.
 */
export interface QueryCommunityView {
  readonly id: string;
  readonly name: string;
  readonly iconEmoji?: string;
  readonly iconColor: number;
  /** §6.4.2 (emenda de 2026-12-24) — o id da imagem; os bytes vêm de `query.avatarImage`. */
  readonly iconImageId?: string;
  /** §6.2 — opcional; ausente quando a comunidade nunca teve descrição. */
  readonly description?: string;
  readonly createdAt: number;
  /** §6.2 — membros ativos não banidos. */
  readonly memberCount: number;
  readonly endedAt?: number;
  /** Quem criou. É um cargo, e não um computador de que os outros dependam: só ela pode encerrar. */
  readonly founder: QueryUserRef;
  readonly isFounder: boolean;
  readonly myRoleIds: readonly string[];
  readonly myPermissions: readonly string[];
  readonly myTopRank: string;
  readonly connection: Ligacao;
}

/** Quem não faz mais parte ainda lê a ficha, e não pode nada. */
export function queryCommunityPort(opts: {
  stateFor(communityId: string): DecisionState | null;
  selfKeyHex(): string | null;
  connectionOf(communityId: string): Ligacao | null;
}): (communityId: string) => QueryCommunityView | null {
  return (communityId) => {
    const ds = opts.stateFor(communityId);
    const selfKeyHex = opts.selfKeyHex();
    const connection = opts.connectionOf(communityId);
    if (ds === null || !ds.community.exists || selfKeyHex === null || connection === null) return null;
    const eu = ds.members.get(selfKeyHex);
    const myRoleIds = eu?.state === 'active' ? [...eu.roleIds] : [];
    const permissoes = new Set<number>();
    // §9.3 — o teto de quem lê é o maior rank entre os cargos que valem.
    let teto = '';
    for (const roleId of myRoleIds) {
      const role = ds.roles.get(roleId);
      if (role === undefined || role.deletedAt !== undefined) continue;
      for (const p of role.permissions) permissoes.add(p);
      if (role.rank > teto) teto = role.rank;
    }
    const c = ds.community;
    const founderHex = c.founderKey.toString('hex');
    return {
      id: ds.communityId, name: c.name, iconColor: c.iconColor, createdAt: c.createdAt,
      ...(c.iconEmoji === undefined ? {} : { iconEmoji: c.iconEmoji }),
      ...(c.iconImageId === undefined ? {} : { iconImageId: c.iconImageId }),
      ...(c.description === undefined ? {} : { description: c.description }),
      ...(c.endedAt === undefined ? {} : { endedAt: c.endedAt }),
      memberCount: [...ds.members.values()].filter((m) => m.state === 'active').length,
      founder: queryUserRef(founderHex, ds.members.get(founderHex)),
      isFounder: founderHex === selfKeyHex,
      myRoleIds,
      myPermissions: [...permissoes].map((n) => PERMISSION_BY_NUMBER[n] ?? String(n)),
      myTopRank: teto,
      connection,
    };
  };
}

/** Item de `query.invites` (§15.6) — os campos da tabela, sem nenhum a mais. */
export interface QueryInviteItem {
  readonly invitePublicKey: string;
  readonly code?: string;
  readonly codeAvailable: boolean;
  readonly label?: string;
  readonly createdBy: QueryUserRef;
  readonly createdAt: number;
  readonly expiresAt?: number;
  readonly maxUses?: number;
  readonly uses: number;
  readonly revokedAt?: number;
}

/**
 * `query.invites` (§15.6) sobre o DS real e o `manifest.invite_secrets` (§10.2). O que é
 * **fato do log** — quem criou, quando, validade, tetos, usos, revogação — vem do DS, e é
 * igual em toda réplica; o `code` só existe onde o segredo foi guardado, isto é, na
 * instalação que criou o convite (§12.2, delta U-04). É por isso que `codeAvailable` é um
 * campo próprio: "não tenho o código" é resposta legítima, não erro.
 *
 * A ordem é a de aplicação do log (a ordem de inserção do DS), a mesma régua de
 * `defaultChannelId` em §46. `label` é local: mora com o segredo, nunca no log.
 */
export function queryInvitesPort(opts: {
  stateFor(communityId: string): DecisionState | null;
  readonly manifest: ManifestDb;
}): (communityId: string) => { readonly items: readonly QueryInviteItem[] } | null {
  return (communityId) => {
    const ds = opts.stateFor(communityId);
    if (ds === null || !ds.community.exists) return null;
    const locais = new Map<string, { secret: Buffer; label: string | null }>();
    for (const row of opts.manifest.listInviteSecrets(communityId)) {
      locais.set(Buffer.from(row.invitePublicKey).toString('hex'), { secret: Buffer.from(row.secret), label: row.label });
    }
    const items: QueryInviteItem[] = [];
    for (const [pkHex, invite] of ds.invites) {
      const local = locais.get(pkHex);
      // Segredo com tamanho inesperado não vira código inventado: `codeAvailable` cai.
      let code: string | null = null;
      if (local !== undefined) {
        try {
          code = inviteCode(local.secret, ds.communityKey);
        } catch {
          code = null;
        }
      }
      const criadorHex = invite.createdBy.toString('hex');
      items.push({
        invitePublicKey: pkHex,
        ...(code !== null ? { code } : {}),
        codeAvailable: code !== null,
        ...(local?.label != null ? { label: local.label } : {}),
        createdBy: queryUserRef(criadorHex, ds.members.get(criadorHex)),
        createdAt: invite.createdAt,
        ...(invite.expiresAt !== undefined ? { expiresAt: invite.expiresAt } : {}),
        ...(invite.maxUses !== undefined ? { maxUses: invite.maxUses } : {}),
        uses: invite.uses,
        ...(invite.revokedAt !== undefined ? { revokedAt: invite.revokedAt } : {}),
      });
    }
    return { items };
  };
}
