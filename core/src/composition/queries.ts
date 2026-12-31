// As consultas de leitura de §15.6 sobre a `view.db` — estrutura, mensagens e derivados,
// membros, cargos e moderação.
//
// Raiz de composição (§4): nenhuma regra de domínio nasce aqui. O que estas funções fazem é
// **recortar** o que o `projector` já materializou (§8.4) e juntar três fontes que moram em
// lugares diferentes por desenho:
//
//   - `view.db`   — conteúdo (mensagens, canais, anexos, reações, links, threads) e o estado
//                   de decisão materializado (membros, cargos, bans, timeouts, auditoria);
//   - `DS`        — identidade e cargos de quem aparece (`UserRef`, `readOnly` por cargo) e
//                   os fatos de hierarquia que `query.member` precisa para os campos `can*`;
//   - `manifest`  — o que é **local e não replica**: leitura, mudo, categoria recolhida,
//                   e o estado do cache de blobs (§10.1/§10.2).
//
// Ordenação e paginação seguem §23.2/§23.3 — as duas tabelas são fechadas, e o cursor é
// `base64url({seq,id})`, opaco: forma inválida ou de outro escopo é `E_BAD_CURSOR`, nunca
// resultado errado em silêncio (§15.6.1).
//
// Enforcement de leitura (§15.6.1, DR-25/T-44): `query.auditLog`, `query.bans` e
// `query.timeouts` exigem permissão sobre o DS local e devolvem `E_PERMISSION_DENIED` sem
// ela. É confidencialidade **local** (L-10) — a réplica integral está no disco de quem
// pergunta; o que a fronteira protege é a superfície, não o arquivo.

import type { ManifestDb } from '../l0/manifest/index.ts';
import type { ViewDb } from '../l0/view/index.ts';
import { effectiveInChannel, type DecisionState } from '../l1/fold/index.ts';
import { hierarchyTargetOf } from '../l1/fold/targets.ts';
import { KINDS, avatarImageId, decodePayload, type KindName } from '../l1/opCodec/index.ts';
import { ALL_PERMISSIONS, authorizeOverTarget, isReadOnlyFor, memberHasPermission, permissionFromNumber, topRank, type OverwriteEntry, type Permission } from '../l1/permissions/index.ts';
import { modoDeRevelacao, type BlobManager, type ModoDeRevelacao } from '../l2/blobs/index.ts';
import type { SearchPartialReason } from '../l2/search/service.ts';
import { RELOGIO_ERRADO_MS, type Comunidade, type Ligacao } from './comunidade.ts';
import type { Comunidades, Previa } from './comunidades.ts';
import { queryUserRef, type QueryUserRef } from './ports.ts';
import { ajudaEscolhida } from './preferences.ts';
import { redeForaDoPadrao, stunDeTerceiros } from './stunDeTerceiros.ts';

// ─── Tetos e recortes de §23.3 (paginação) ──────────────────────────────────────────────

const LIMITE_MENSAGENS = 50;
const LIMITE_LISTAS = 25;
const LIMITE_REATORES = 24;
/** §23.3 — a lista de membros pagina em lotes de 100, offline como contagem agregada. */
const LIMITE_MEMBROS = 100;

/** Quantas pessoas de uma sala de voz a barra lateral mostra pelo nome (§17.6). */
const PRIMEIROS_DA_SALA = 5;
/** Trecho da citação de `replyTo` — o suficiente para reconhecer, nunca a mensagem inteira. */
const EXCERPT_MAX = 140;

/** §15.6.1 — `MessageDto`, com os campos que têm fonte na `view.db`. */
export interface QueryMessageDto {
  readonly id: string;
  readonly seq: number;
  readonly channelId: string;
  readonly author: QueryUserRef;
  readonly content: string | null;
  readonly authorTs: number;
  readonly hostTs: number;
  readonly clockSkewed: boolean;
  readonly editedAt?: number;
  readonly pinned: boolean;
  /**
   * §15.6.1 — a citação sobrevive à remoção do alvo (`excerpt: null`, `deleted: true`).
   * `author` fica **ausente** no único caso em que não há autor a nomear: a mensagem citada
   * não está projetada aqui (réplica que ainda não a viu, ou `view.db` reprojetando).
   */
  readonly replyTo?: {
    readonly messageId: string;
    readonly author?: QueryUserRef;
    readonly excerpt: string | null;
    readonly deleted: boolean;
    /** §18.2 (emenda de 2026-12-02, B15) — a citada está oculta por ban; `excerpt` vem `null`. */
    readonly hiddenByBan: boolean;
  };
  readonly threadId?: string;
  /** A thread de que ela faz parte, como resposta ou como a mensagem que a abriu. */
  readonly thread?: { readonly threadId: string; readonly rootMessageId: string; readonly replyCount: number };
  readonly mentions: { readonly identityKeys: readonly string[]; readonly roleIds: readonly string[]; readonly everyone: boolean };
  readonly mentionsMe: boolean;
  readonly reactions: readonly QueryReactionDto[];
  readonly attachment?: QueryAttachmentDto;
  readonly deleted: boolean;
  readonly hiddenByBan: boolean;
  /** §3.5 — o que `uniduni://m/<MSGREF>` leva, e o que `query.resolveMessageLink` resolve. */
  readonly ref: string;
}

export interface QueryReactionDto {
  readonly emoji: string;
  readonly count: number;
  readonly mine: boolean;
}

export interface QueryAttachmentDto {
  readonly blobsCoreKey: string;
  readonly blobId: { readonly byteOffset: number; readonly blockOffset: number; readonly blockLength: number; readonly byteLength: number };
  readonly name: string;
  readonly sizeBytes: number;
  readonly kind: number;
  readonly hash: string;
  readonly state: string;
  readonly progress: number;
  readonly localPath?: string;
  /**
   * §13.6 regra 1 (emenda de 2026-09-05, `B74`) — **o que a UI pode oferecer para este
   * arquivo**: `open` = "Abrir" e "Mostrar na pasta"; `folder` = só "Mostrar na pasta";
   * `none` = nenhuma das duas (executável, regra 2).
   *
   * A regra manda esconder a ação que o núcleo recusaria, e a UI não tem como derivá-la
   * sozinha sem confiar no `kind` declarado pelo remetente (o ataque `T-48`) ou sem a
   * terceira cópia da tabela de extensões. Quem decide é quem já decidia; o que mudou é
   * que ele passou a dizer.
   */
  readonly revealMode: ModoDeRevelacao;
}

export type QueryReadDeps = {
  readonly view: ViewDb;
  readonly manifest: ManifestDb;
  readonly comunidades: Pick<Comunidades, 'de' | 'ligacao'>;
  selfKeyHex(): string | null;
  /**
   * §15.6 `query.avatarImage` (emenda de 2026-12-08) — a minha própria foto, que existe antes
   * de eu entrar em qualquer comunidade ou conversa (e por isso não está na `view.db`).
   */
  minhaFoto?(): Buffer | null;
  /** Estado do cache local de cada anexo (§10.1). Ausente = `AttachmentDto` sem estado vivo. */
  readonly blobs?: BlobManager;
  /** §25.5/U-21 — o que o shell declarou fora do default (ver `BootDeps.redeForaDoPadrao`). */
  readonly redeForaDoPadrao?: readonly string[];
  /**
   * §27.2 — `config.invalid`: o que a configuração pediu fora da faixa (ou ilegível) e o
   * valor que valeu. Fixa desde o boot, como a configuração.
   */
  readonly configInvalida?: ReadonlyArray<{ readonly key: string; readonly given: string; readonly used: string; readonly source: 'env' | 'file' }>;
};

type Linha = Record<string, unknown>;

function recusar(code: string): never {
  throw Object.assign(new Error(code), { code });
}

// ─── Cursor de §15.6.1 — `base64url({seq,id})`, opaco ───────────────────────────────────

export function encodeCursor(c: { readonly seq: number; readonly id: string; readonly scope?: string }): string {
  return Buffer.from(JSON.stringify({ seq: c.seq, id: c.id, ...(c.scope !== undefined ? { scope: c.scope } : {}) }), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string, expectedScope?: string): { readonly seq: number; readonly id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { seq?: unknown; id?: unknown; scope?: unknown };
    if (typeof parsed.seq !== 'number' || !Number.isInteger(parsed.seq) || typeof parsed.id !== 'string' || parsed.id.length === 0) {
      recusar('E_BAD_CURSOR');
    }
    if (expectedScope !== undefined && typeof parsed.scope === 'string' && parsed.scope !== expectedScope) {
      recusar('E_BAD_CURSOR');
    }
    return { seq: parsed.seq, id: parsed.id };
  } catch (e) {
    if ((e as { code?: string }).code === 'E_BAD_CURSOR') throw e;
    return recusar('E_BAD_CURSOR');
  }
}

function limite(pedido: unknown, padrao: number): number {
  if (pedido === undefined) return padrao;
  if (typeof pedido !== 'number' || !Number.isInteger(pedido) || pedido < 1) recusar('E_VALIDATION');
  return Math.min(pedido, padrao);
}

// ─── Fábrica ────────────────────────────────────────────────────────────────────────────

/** O MSGREF de §3.5: a comunidade e o id da mensagem, que são os mesmos em todos os computadores. */
const PREFIXO_DA_MENSAGEM = 'msg-';
const refDaMensagem = (communityId: string, messageId: string): string => Buffer.from(communityId, 'hex').toString('base64url') + messageId.slice(PREFIXO_DA_MENSAGEM.length);
const RE_REF = /^([A-Za-z0-9_-]{43})([0-9A-HJKMNP-TV-Z]{26})$/;

/**
 * §24.5 — quantas ações com assinatura falsa cada comunidade tem, só as que têm alguma. Não valeram para ninguém; mostram
 * que alguém de lá usa um app que não é o nosso, ou que um disco se estragou.
 */
function integridadeDasComunidades(view: ViewDb): Array<{ communityId: string; badSignature: number }> {
  return view.prepare("SELECT community_id AS communityId, COUNT(*) AS badSignature FROM rejected_records WHERE reason = 'E_BAD_SIGNATURE' GROUP BY community_id ORDER BY community_id").all() as Array<{ communityId: string; badSignature: number }>;
}

export function queryReadPorts(deps: QueryReadDeps) {
  const { view, manifest } = deps;

  /** A comunidade que se pode ler agora. A de que a pessoa saiu só está aberta para a saída chegar aos outros. */
  function aberta(communityId: string): Comunidade {
    const c = deps.comunidades.de(communityId);
    if (c === undefined || c.estado === 'saindo') recusar('E_NOT_FOUND');
    // Ainda estou entrando, ou ela ainda está sendo lida.
    if (!c.ds.community.exists) recusar('E_NOT_READY');
    return c;
  }
  const ds = (communityId: string): DecisionState => aberta(communityId).ds;
  /** Quem está ligado, e como se mostra. Quem não está aqui está desligado, ou não quer ser visto. */
  const presencasDe = (communityId: string): ReadonlyMap<string, string> => new Map([...aberta(communityId).gente.presencas()].map(([id, p]) => [id, p.status]));

  function ref(estado: DecisionState, keyHex: string): QueryUserRef {
    const m = estado.members.get(keyHex);
    const base = queryUserRef(keyHex, m);
    return m?.nickname === undefined ? base : { ...base, nickname: m.nickname };
  }

  /** Cargos ativos de quem pergunta — decide `readOnly` do canal e `mentionsMe` por cargo. */
  /** §15.6 (emenda de 2026-12-11) — a lista de sobrescritas com nomes de §9.1 no lugar dos números. */
  function sobrescritasDto(lista: readonly OverwriteEntry[] | undefined) {
    const nomes = (ns: readonly number[]) =>
      ns.map((n) => permissionFromNumber(n)).filter((p): p is Permission => p !== null);
    return (lista ?? []).map((o) => ({ roleId: o.roleId, allow: nomes(o.allow), deny: nomes(o.deny) }));
  }

  function meusCargos(estado: DecisionState): ReadonlySet<string> {
    const eu = deps.selfKeyHex();
    const m = eu === null ? undefined : estado.members.get(eu);
    return m === undefined ? new Set<string>() : new Set(m.roleIds);
  }

  function parseMentions(raw: unknown): { identityKeys: string[]; roleIds: string[]; everyone: boolean } {
    const out = { identityKeys: [] as string[], roleIds: [] as string[], everyone: false };
    if (typeof raw !== 'string') return out;
    let lista: unknown;
    try {
      lista = JSON.parse(raw);
    } catch {
      return out;
    }
    if (!Array.isArray(lista)) return out;
    for (const item of lista) {
      if (typeof item !== 'string') continue;
      // A forma decide o destino: `everyone` é o sentinela de R-13; chave é hex de 32 B; o
      // resto é id de cargo (§7.3). Quem valida o alvo é o `fold`, não a leitura.
      if (item === 'everyone') out.everyone = true;
      else if (/^[0-9a-f]{64}$/i.test(item)) out.identityKeys.push(item.toLowerCase());
      else out.roleIds.push(item);
    }
    return out;
  }

  function excerto(content: string | null): string | null {
    if (content === null) return null;
    return content.length <= EXCERPT_MAX ? content : `${content.slice(0, EXCERPT_MAX)}…`;
  }

  function threadDe(communityId: string, threadId: string): NonNullable<QueryMessageDto['thread']> | undefined {
    return view.prepare('SELECT id AS threadId, root_message_id AS rootMessageId, reply_count AS replyCount FROM threads WHERE community_id = ? AND id = ?').get(communityId, threadId) as
      | NonNullable<QueryMessageDto['thread']>
      | undefined;
  }

  /** A mais usada primeiro. */
  function reacoesDe(communityId: string, messageId: string, eu: string | null): QueryReactionDto[] {
    const linhas = view
      .prepare('SELECT emoji, COUNT(*) AS total, SUM(identity_key = ?) AS minhas FROM reactions WHERE community_id = ? AND message_id = ? GROUP BY emoji ORDER BY total DESC, emoji ASC')
      .all(eu === null ? null : Buffer.from(eu, 'hex'), communityId, messageId) as Array<{ emoji: string; total: number; minhas: number | null }>;
    return linhas.map((r) => ({ emoji: r.emoji, count: r.total, mine: (r.minhas ?? 0) > 0 }));
  }

  function dto(communityId: string, estado: DecisionState, row: Linha, cargos: ReadonlySet<string>): QueryMessageDto {
    const eu = deps.selfKeyHex();
    const mentions = parseMentions(row['mentions']);
    const everyoneEfetivo = Number(row['mentionEveryoneEffective'] ?? 0) === 1;
    const id = String(row['id']);
    const threadId = row['threadId'] === null || row['threadId'] === undefined ? undefined : String(row['threadId']);
    const replyToId = row['replyToId'] === null || row['replyToId'] === undefined ? undefined : String(row['replyToId']);

    let replyTo: QueryMessageDto['replyTo'];
    if (replyToId !== undefined) {
      const alvo = view
        .prepare('SELECT id, author_key AS authorKey, content, deleted_at AS deletedAt, hidden_by_ban AS hiddenByBan FROM messages WHERE community_id = ? AND id = ?')
        .get(communityId, replyToId) as { id: string; authorKey: Uint8Array; content: string | null; deletedAt: number | null; hiddenByBan: number } | undefined;
      // F-47/M-7 — a citação de mensagem removida continua existindo, com `excerpt: null`.
      // §18.2 (emenda de 2026-12-02, B15) — a de mensagem oculta por ban também, sem o trecho:
      // a citação mostrava a todo mundo o texto que a linha escondia. É leitura, então volta
      // sozinha quando o ban é revogado.
      const oculta = alvo !== undefined && Number(alvo.hiddenByBan) === 1;
      replyTo =
        alvo === undefined
          ? { messageId: replyToId, excerpt: null, deleted: false, hiddenByBan: false }
          : {
              messageId: alvo.id,
              author: ref(estado, Buffer.from(alvo.authorKey).toString('hex')),
              excerpt: alvo.deletedAt === null && !oculta ? excerto(alvo.content) : null,
              deleted: alvo.deletedAt !== null,
              hiddenByBan: oculta,
            };
    }

    const thread = threadId === undefined ? undefined : threadDe(communityId, threadId);
    const apagada = row['deletedAt'] !== null && row['deletedAt'] !== undefined;
    const oculta = Number(row['hiddenByBan'] ?? 0) === 1;
    // Da que não se mostra fica só o lugar.
    const anexo = apagada || oculta ? null : anexoDe(communityId, id);
    return {
      id,
      seq: Number(row['seq']),
      channelId: String(row['channelId']),
      author: ref(estado, Buffer.from(row['authorKey'] as Uint8Array).toString('hex')),
      content: (row['content'] as string | null) ?? null,
      authorTs: Number(row['authorTs']),
      hostTs: Number(row['hostTs']),
      clockSkewed: Number(row['clockSkewed'] ?? 0) === 1,
      ...(row['editedAt'] === null || row['editedAt'] === undefined ? {} : { editedAt: Number(row['editedAt']) }),
      pinned: Number(row['pinned'] ?? 0) === 1,
      ...(replyTo !== undefined ? { replyTo } : {}),
      ...(threadId !== undefined ? { threadId } : {}),
      ...(thread !== undefined ? { thread } : {}),
      mentions: { identityKeys: mentions.identityKeys, roleIds: mentions.roleIds, everyone: mentions.everyone },
      // R-13: `everyone` só me menciona quando foi **efetivo** no registro. Cargo mencionado
      // conta pelos cargos que tenho AGORA — o DS é a fonte, como em toda permissão.
      mentionsMe:
        (eu !== null && mentions.identityKeys.includes(eu)) ||
        (mentions.everyone && everyoneEfetivo) ||
        mentions.roleIds.some((r) => cargos.has(r)),
      reactions: apagada || oculta ? [] : reacoesDe(communityId, id, eu),
      ...(anexo !== null ? { attachment: anexo } : {}),
      deleted: apagada,
      hiddenByBan: oculta,
      ref: refDaMensagem(communityId, id),
    };
  }

  /**
   * Linha que entra numa listagem de canal (§18.2, emenda de 2026-12-02): não oculta por ban,
   * ou raiz de uma thread que ainda tem resposta à mostra. Usa o alias `m` da consulta.
   */
  const VISIVEL_OU_RAIZ_COM_RESPOSTA =
    '(m.hidden_by_ban = 0 OR EXISTS (SELECT 1 FROM threads t JOIN messages r ON r.community_id = t.community_id AND r.thread_id = t.id ' +
    'WHERE t.community_id = m.community_id AND t.root_message_id = m.id AND r.id != m.id ' +
    'AND r.hidden_by_ban = 0 AND r.deleted_at IS NULL AND r.orphaned = 0))';

  const COLUNAS =
    'id, seq, channel_id AS channelId, author_key AS authorKey, content, author_ts AS authorTs, host_ts AS hostTs, ' +
    'clock_skewed AS clockSkewed, edited_at AS editedAt, pinned, reply_to_id AS replyToId, thread_id AS threadId, ' +
    'mentions, mention_everyone_effective AS mentionEveryoneEffective, deleted_at AS deletedAt, hidden_by_ban AS hiddenByBan';

  function anexoDe(communityId: string, messageId: string): QueryAttachmentDto | null {
    const row = view
      .prepare(
        'SELECT blobs_core_key AS blobsCoreKey, blob_id AS blobIdJson, name, size_bytes AS sizeBytes, kind, hash ' +
          'FROM attachments WHERE community_id = ? AND message_id = ?',
      )
      .get(communityId, messageId) as
      | { blobsCoreKey: Uint8Array; blobIdJson: string; name: string; sizeBytes: number; kind: number; hash: Uint8Array }
      | undefined;
    if (row === undefined) return null;
    const chaveHex = Buffer.from(row.blobsCoreKey).toString('hex');
    const hashHex = Buffer.from(row.hash).toString('hex');
    const cache = deps.blobs?.cache.get(Buffer.from(row.blobsCoreKey), hashHex.slice(0, 32)) ?? null;
    const baixados = cache?.bytesDownloaded ?? 0;
    return {
      blobsCoreKey: chaveHex,
      blobId: JSON.parse(row.blobIdJson) as QueryAttachmentDto['blobId'],
      name: row.name,
      sizeBytes: row.sizeBytes,
      kind: row.kind,
      hash: hashHex,
      state: cache?.state ?? 'not-downloaded',
      progress: row.sizeBytes > 0 ? Math.min(1, baixados / row.sizeBytes) : 0,
      // §13.6 — pela extensão REAL, e pelo nome do log: o arquivo local é gravado com a
      // extensão preservada (regra 2), então a resposta é a mesma antes e depois do
      // download — e a UI acerta os botões desde o primeiro render.
      revealMode: modoDeRevelacao(row.name),
      ...(cache?.path != null ? { localPath: cache.path } : {}),
    };
  }

  return {
    /**
     * `query.structure` (§15.6): categorias e canais na ordem de §23.2 (`rank` crescente nos
     * dois níveis), com o que é local por cima — mudo, recolhida e não lidas.
     *
     * `readOnly` é **para quem pergunta**: o canal é somente-leitura quando algum cargo meu
     * está em `read_only_role_ids` (§6.7). `voice` diz quem está na sala agora, e só vem quando há alguém.
     */
    structure(communityId: string) {
      const c = aberta(communityId);
      const estado = c.ds;
      const salas = c.sala.ocupacao();
      const cargos = meusCargos(estado);
      const recolhidas = manifest.collapsedCategories(communityId);
      const categorias = view
        .prepare('SELECT id, name, rank FROM categories WHERE community_id = ? AND deleted_at IS NULL ORDER BY rank ASC')
        .all(communityId) as Array<{ id: string; name: string; rank: string }>;
      const canais = view
        .prepare(
          'SELECT id, category_id AS categoryId, type, name, topic, rank, read_only_role_ids AS readOnlyRoleIds, speech_mode AS speechMode, queue_turn_seconds AS queueTurnSeconds, max_participants AS maxParticipants ' +
            'FROM channels WHERE community_id = ? AND deleted_at IS NULL ORDER BY rank ASC',
        )
        .all(communityId) as Array<{ id: string; categoryId: string; type: number; name: string; topic: string | null; rank: string; readOnlyRoleIds: string; speechMode: number | null; queueTurnSeconds: number | null; maxParticipants: number | null }>;

      const porCategoria = new Map<string, Array<Record<string, unknown>>>();
      for (const c of canais) {
        const naSala = salas.get(c.id) ?? [];
        let somenteLeitura = false;
        // §15.6 (emenda de 2026-09-06) — a LISTA vai junto do booleano resolvido. Ela não
        // substitui `readOnly` (a regra de §6.7 continua sendo do núcleo): é o que a tela de
        // edição do canal precisa para dizer quais cargos ainda podem postar, e sem ela o
        // formulário abria todo canal restrito como se fosse aberto.
        let cargosSemEscrita: string[] = [];
        try {
          const ids: unknown = JSON.parse(c.readOnlyRoleIds);
          if (Array.isArray(ids)) {
            cargosSemEscrita = ids.filter((r): r is string => typeof r === 'string');
            // **A regra é R-22, e ela é `todos`, não `algum`.** O `some` que estava aqui
            // silenciava na tela quem o `fold` deixa escrever: basta UM cargo de fora da
            // lista para postar (§9.2), e quem tivesse Membro (silenciado) + Moderador
            // (livre) via o compositor bloqueado num canal em que a mensagem seria aceita.
            // A resolução é a MESMA função que o `fold` usa — duas cópias da regra é como
            // esta divergência nasceu.
            somenteLeitura = isReadOnlyFor([...cargos], cargosSemEscrita);
          }
        } catch {
          somenteLeitura = false;
          cargosSemEscrita = [];
        }
        const leitura = manifest.getReadState(communityId, c.id);
        const lista = porCategoria.get(c.categoryId) ?? [];
        lista.push({
          id: c.id,
          name: c.name,
          type: c.type,
          ...(c.topic !== null ? { topic: c.topic } : {}),
          rank: c.rank,
          readOnly: somenteLeitura,
          readOnlyForRoleIds: cargosSemEscrita,
          // §6.6 (R-29): os defaults de §6.6 valem quando o log não carrega o campo.
          speechMode: c.speechMode ?? 0,
          queueTurnSeconds: c.queueTurnSeconds ?? 300,
          // §6.6 (emenda de 2026-12-01, B38): ausente = sem limite.
          ...(c.maxParticipants !== null ? { maxParticipants: c.maxParticipants } : {}),
          // §15.6 (emenda de 2026-12-11) — as sobrescritas próprias e o efetivo de quem pergunta
          // **neste canal**, pela mesma função que o `fold` usa (§9.6). `readOnly` segue à parte.
          permissionsSynced: estado.channels.get(c.id)?.permissionsSynced !== false,
          overwrites: sobrescritasDto(estado.channels.get(c.id)?.overwrites),
          myPermissions: (() => {
            const efetivo = effectiveInChannel(estado, [...cargos], c.id);
            return ALL_PERMISSIONS.filter((p) => efetivo.has(p));
          })(),
          muted: manifest.isChannelMuted(c.id),
          unread: { count: leitura.unreadCount, mentions: leitura.pendingMentions },
          ...(leitura.firstUnreadSeq !== null ? { firstUnreadSeq: leitura.firstUnreadSeq } : {}),
          ...(naSala.length > 0 ? { voice: { count: naSala.length, firstKeys: naSala.slice(0, PRIMEIROS_DA_SALA) } } : {}),
        });
        porCategoria.set(c.categoryId, lista);
      }

      return {
        categories: categorias.map((cat) => ({
          id: cat.id,
          name: cat.name,
          rank: cat.rank,
          collapsed: recolhidas.has(cat.id),
          overwrites: sobrescritasDto(estado.categories.get(cat.id)?.overwrites),
          channels: porCategoria.get(cat.id) ?? [],
        })),
      };
    },

    /**
     * `query.messages` (§15.6): página de um canal, `seq` crescente (§23.2), cursor
     * bidirecional por `(seq, id)` e lote de 50 (§23.3). `before` devolve a página **anterior**
     * já reordenada para leitura — a UI não inverte nada.
     */
    messages(a: { communityId: string; channelId: string; cursor?: string; limit?: number; direction?: string }) {
      const estado = ds(a.communityId);
      const cargos = meusCargos(estado);
      const n = limite(a.limit, LIMITE_MENSAGENS);
      const direcao = a.direction ?? 'before';
      if (direcao !== 'before' && direcao !== 'after') recusar('E_VALIDATION');
      const cursor = a.cursor === undefined ? null : decodeCursor(a.cursor);

      // A comparação é sobre o par `(seq, id)` — dois registros nunca compartilham `seq`, mas
      // o par é o que o cursor promete, e é ele que sobrevive a uma reprojeção. Escrita como par
      // ela usa o índice: com um `OR`, cada página lia de novo tudo o que há entre ela e o fim do canal.
      const condicao = cursor === null ? '' : `AND (seq, id) ${direcao === 'before' ? '<' : '>'} (?, ?) `;
      const ordem = direcao === 'before' ? 'DESC' : 'ASC';
      const params: unknown[] = [a.communityId, a.channelId];
      if (cursor !== null) params.push(cursor.seq, cursor.id);
      // §18.2 / §8.4 ("sair da listagem é assunto da query, não do contador"), emenda de
      // 2026-12-02 (B15): a mensagem oculta por ban sai da página. A tela escondia só por
      // `query.bans`, que responde a quem modera — o membro comum continuava vendo tudo. Fica
      // a raiz de thread com resposta visível, para a conversa dos outros continuar
      // alcançável; ela vai com `hiddenByBan` e a tela a desenha sem conteúdo.
      const linhas = view
        .prepare(
          `SELECT ${COLUNAS} FROM messages m WHERE community_id = ? AND channel_id = ? AND ${VISIVEL_OU_RAIZ_COM_RESPOSTA} ` +
            `${condicao}ORDER BY seq ${ordem}, id ${ordem} LIMIT ?`,
        )
        .all(...params, n + 1) as Linha[];

      const hasMore = linhas.length > n;
      const pagina = hasMore ? linhas.slice(0, n) : linhas;
      // §23.2 — mensagens de canal sempre saem em `seq` crescente, independente da direção.
      const ordenada = direcao === 'before' ? [...pagina].reverse() : pagina;
      const borda = direcao === 'before' ? ordenada[0] : ordenada[ordenada.length - 1];
      return {
        messages: ordenada.map((r) => dto(a.communityId, estado, r, cargos)),
        ...(hasMore && borda !== undefined ? { nextCursor: encodeCursor({ seq: Number(borda['seq']), id: String(borda['id']) }) } : {}),
        hasMore,
      };
    },

    /** `query.message` (§15.6): uma mensagem só, onde quer que esteja no histórico. */
    message(a: { communityId: string; messageId: string }) {
      const estado = ds(a.communityId);
      const cargos = meusCargos(estado);
      const row = view.prepare(`SELECT ${COLUNAS} FROM messages WHERE community_id = ? AND id = ?`).get(a.communityId, a.messageId) as Linha | undefined;
      if (row === undefined) return null;
      return dto(a.communityId, estado, row, cargos);
    },

    /** `query.pinned` (§15.6): fixadas do canal, `seq` decrescente (§23.2), lote de 25. */
    pinned(a: { communityId: string; channelId: string; cursor?: string; limit?: number }) {
      const estado = ds(a.communityId);
      const cargos = meusCargos(estado);
      const n = limite(a.limit, LIMITE_LISTAS);
      const cursor = a.cursor === undefined ? null : decodeCursor(a.cursor);
      const params: unknown[] = [a.communityId, a.channelId];
      if (cursor !== null) params.push(cursor.seq, cursor.id);
      const linhas = view
        .prepare(
          `SELECT ${COLUNAS} FROM messages INDEXED BY idx_messages_pinned WHERE community_id = ? AND channel_id = ? AND pinned = 1 AND hidden_by_ban = 0 ` +
            `${cursor === null ? '' : 'AND (seq, id) < (?, ?) '}ORDER BY seq DESC, id DESC LIMIT ?`,
        )
        .all(...params, n + 1) as Linha[];
      const hasMore = linhas.length > n;
      const pagina = hasMore ? linhas.slice(0, n) : linhas;
      const ultima = pagina[pagina.length - 1];
      return {
        items: pagina.map((r) => dto(a.communityId, estado, r, cargos)),
        ...(hasMore && ultima !== undefined ? { nextCursor: encodeCursor({ seq: Number(ultima['seq']), id: String(ultima['id']) }) } : {}),
        hasMore,
      };
    },

    /** `query.files` (§15.6): anexos do canal, do mais recente para trás (§23.2). */
    files(a: { communityId: string; channelId: string; cursor?: string; limit?: number }) {
      const estado = ds(a.communityId);
      const n = limite(a.limit, LIMITE_LISTAS);
      const cursor = a.cursor === undefined ? null : decodeCursor(a.cursor);
      const params: unknown[] = [a.communityId, a.channelId];
      if (cursor !== null) params.push(cursor.seq, cursor.id);
      const linhas = view
        .prepare(
          'SELECT m.id, m.seq, m.host_ts AS hostTs, m.author_key AS authorKey FROM messages m ' +
            'JOIN attachments a ON a.community_id = m.community_id AND a.message_id = m.id ' +
            `WHERE m.community_id = ? AND m.channel_id = ? AND m.deleted_at IS NULL AND m.hidden_by_ban = 0 ` +
            `${cursor === null ? '' : 'AND (m.seq, m.id) < (?, ?) '}ORDER BY m.seq DESC, m.id DESC LIMIT ?`,
        )
        .all(...params, n + 1) as Array<{ id: string; seq: number; hostTs: number; authorKey: Uint8Array }>;
      const hasMore = linhas.length > n;
      const pagina = hasMore ? linhas.slice(0, n) : linhas;
      const ultima = pagina[pagina.length - 1];
      return {
        items: pagina.map((r) => ({
          messageId: r.id,
          at: r.hostTs,
          author: ref(estado, Buffer.from(r.authorKey).toString('hex')),
          attachment: anexoDe(a.communityId, r.id)!,
        })),
        ...(hasMore && ultima !== undefined ? { nextCursor: encodeCursor({ seq: ultima.seq, id: ultima.id }) } : {}),
        hasMore,
      };
    },

    /** `query.links` (§15.6.1): fonte é `message_links`, escrita pelo `fold` (DR-38). */
    links(a: { communityId: string; channelId: string; cursor?: string; limit?: number }) {
      const estado = ds(a.communityId);
      const n = limite(a.limit, LIMITE_LISTAS);
      const cursor = a.cursor === undefined ? null : decodeCursor(a.cursor);
      const params: unknown[] = [a.communityId, a.channelId];
      if (cursor !== null) {
        // O `seq` já aponta uma mensagem só, e ela pode ter vários links: o cursor leva o `idx`,
        // senão a virada da página no meio dela pulava os que faltavam.
        const idx = Number(cursor.id);
        if (!Number.isInteger(idx)) recusar('E_BAD_CURSOR');
        params.push(cursor.seq, cursor.seq, idx);
      }
      const linhas = view
        .prepare(
          'SELECT l.message_id AS messageId, l.idx, l.url, l.host, l.seq, m.host_ts AS hostTs, m.author_key AS authorKey ' +
            'FROM message_links l JOIN messages m ON m.community_id = l.community_id AND m.id = l.message_id ' +
            `WHERE l.community_id = ? AND m.channel_id = ? AND m.deleted_at IS NULL AND m.hidden_by_ban = 0 ` +
            `${cursor === null ? '' : 'AND (l.seq < ? OR (l.seq = ? AND l.idx > ?)) '}ORDER BY l.seq DESC, l.idx ASC LIMIT ?`,
        )
        .all(...params, n + 1) as Array<{ messageId: string; idx: number; url: string; host: string; seq: number; hostTs: number; authorKey: Uint8Array }>;
      const hasMore = linhas.length > n;
      const pagina = hasMore ? linhas.slice(0, n) : linhas;
      const ultima = pagina[pagina.length - 1];
      return {
        items: pagina.map((r) => ({
          messageId: r.messageId,
          at: r.hostTs,
          author: ref(estado, Buffer.from(r.authorKey).toString('hex')),
          url: r.url,
          host: r.host,
        })),
        ...(hasMore && ultima !== undefined ? { nextCursor: encodeCursor({ seq: ultima.seq, id: String(ultima.idx) }) } : {}),
        hasMore,
      };
    },

    /** `query.thread` (§15.6, DR-48): raiz + respostas em `seq` crescente, com participantes. */
    thread(a: { communityId: string; threadId: string; cursor?: string; limit?: number }) {
      const estado = ds(a.communityId);
      const cargos = meusCargos(estado);
      const n = limite(a.limit, LIMITE_MENSAGENS);
      const cabeca = view
        .prepare('SELECT root_message_id AS rootMessageId, reply_count AS replyCount FROM threads WHERE community_id = ? AND id = ?')
        .get(a.communityId, a.threadId) as { rootMessageId: string; replyCount: number } | undefined;
      if (cabeca === undefined) return null;
      const raiz = view.prepare(`SELECT ${COLUNAS} FROM messages WHERE community_id = ? AND id = ?`).get(a.communityId, cabeca.rootMessageId) as
        | Linha
        | undefined;
      if (raiz === undefined) return null;
      const cursor = a.cursor === undefined ? null : decodeCursor(a.cursor);
      // A RAIZ também carrega `thread_id` (R-24, âncora da própria thread) —
      // respostas são todos os OUTROS registros do recorte.
      const respostas = view
        .prepare(
          `SELECT ${COLUNAS} FROM messages WHERE community_id = ? AND thread_id = ? AND id != ? AND hidden_by_ban = 0 ` +
            `${cursor === null ? '' : 'AND (seq, id) > (?, ?) '}ORDER BY seq ASC, id ASC LIMIT ?`,
        )
        .all(a.communityId, a.threadId, cabeca.rootMessageId, ...(cursor === null ? [] : [cursor.seq, cursor.id]), n + 1) as Linha[];
      const hasMore = respostas.length > n;
      const pagina = hasMore ? respostas.slice(0, n) : respostas;
      const ultima = pagina[pagina.length - 1];
      // §18.2 — a raiz oculta continua (é o que ancora a conversa), mas quem a escreveu não
      // aparece entre os participantes, como as respostas ocultas não aparecem.
      const participantes = new Set<string>(
        Number(raiz['hiddenByBan'] ?? 0) === 1 ? [] : [Buffer.from(raiz['authorKey'] as Uint8Array).toString('hex')],
      );
      for (const r of pagina) participantes.add(Buffer.from(r['authorKey'] as Uint8Array).toString('hex'));
      const leitura = manifest.getThreadReadState(a.communityId, a.threadId);
      return {
        root: dto(a.communityId, estado, raiz, cargos),
        replies: pagina.map((r) => dto(a.communityId, estado, r, cargos)),
        ...(hasMore && ultima !== undefined ? { nextCursor: encodeCursor({ seq: Number(ultima['seq']), id: String(ultima['id']) }) } : {}),
        replyCount: cabeca.replyCount,
        participants: [...participantes].map((k) => ref(estado, k)),
        unread: { count: leitura.unreadCount },
      };
    },

    /**
     * `query.thread.unread` (§15.6, emenda de 2026-08-25 — fecha o §2.2(7) da delta-UX):
     * as threads do canal — ou de toda a comunidade, sem `channelId` — com contador vivo
     * acima de zero. É o que o chip da raiz consome sem consultar thread a thread; a
     * contagem é a MESMA linha que `query.thread.unread` lê (`local_thread_read_state`,
     * mantida pelo recálculo de §6.15) e quem zera é o `thread.markRead`. A junção entre
     * `threads` (view.db) e os contadores (manifest.db) é EM MEMÓRIA de propósito:
     * bancos distintos, e o conjunto por canal é pequeno.
     */
    threadUnread(a: { communityId: string; channelId?: string; cursor?: string; limit?: number }) {
      ds(a.communityId);
      const n = limite(a.limit, LIMITE_LISTAS);
      const cursor = a.cursor === undefined ? null : decodeCursor(a.cursor);
      const contadores = new Map(
        deps.manifest.listThreadReadStates(a.communityId).map((r) => [r.threadId, r.unreadCount]),
      );
      const params: unknown[] = [a.communityId];
      let filtroCanal = '';
      if (a.channelId !== undefined) {
        filtroCanal = ' AND t.channel_id = ?';
        params.push(a.channelId);
      }
      if (cursor !== null) {
        filtroCanal += ' AND (m.seq < ? OR (m.seq = ? AND t.id < ?))';
        params.push(cursor.seq, cursor.seq, cursor.id);
      }
      const linhas = view
        .prepare(
          'SELECT t.id AS threadId, t.root_message_id AS rootMessageId, t.channel_id AS channelId, m.seq AS raizSeq ' +
            'FROM threads t JOIN messages m ON m.community_id = t.community_id AND m.id = t.root_message_id ' +
            // §6.8/§8.4.1 (emenda de 2026-11-28, B69): raiz órfã de canal apagado sai do
            // indicador como raiz deletada sai — o canal não existe para onde levar.
            `WHERE t.community_id = ? AND t.root_deleted = 0 AND m.orphaned = 0${filtroCanal} ORDER BY m.seq DESC, t.id ASC`,
        )
        .all(...params) as Array<{ threadId: string; rootMessageId: string; channelId: string; raizSeq: number }>;
      const pagina: Array<{
        threadId: string;
        rootMessageId: string;
        channelId: string;
        unreadCount: number;
        raizSeq: number;
      }> = [];
      for (const l of linhas) {
        const unreadCount = contadores.get(l.threadId) ?? 0;
        if (unreadCount <= 0) continue;
        pagina.push({ ...l, unreadCount });
        if (pagina.length > n) break;
      }
      const hasMore = pagina.length > n;
      const saida = hasMore ? pagina.slice(0, n) : pagina;
      const ultima = saida[saida.length - 1];
      return {
        items: saida.map(({ threadId, rootMessageId, channelId, unreadCount }) => ({
          threadId,
          rootMessageId,
          channelId,
          unreadCount,
        })),
        ...(hasMore && ultima !== undefined ? { nextCursor: encodeCursor({ seq: ultima.raizSeq, id: ultima.threadId }) } : {}),
        hasMore,
      };
    },

    /** `query.reactors` (§15.6, DR-47): quem reagiu com um emoji, teto de 24. */
    reactors(a: { communityId: string; messageId: string; emoji: string; limit?: number }) {
      const estado = ds(a.communityId);
      const n = limite(a.limit, LIMITE_REATORES);
      const total = (
        view.prepare('SELECT COUNT(*) AS total FROM reactions WHERE community_id = ? AND message_id = ? AND emoji = ?').get(a.communityId, a.messageId, a.emoji) as {
          total: number;
        }
      ).total;
      const linhas = view
        .prepare('SELECT identity_key AS identityKey FROM reactions WHERE community_id = ? AND message_id = ? AND emoji = ? ORDER BY at ASC LIMIT ?')
        .all(a.communityId, a.messageId, a.emoji, n) as Array<{ identityKey: Uint8Array }>;
      return { total, users: linhas.map((r) => ref(estado, Buffer.from(r.identityKey).toString('hex'))) };
    },

    // ── Membros, cargos e moderação (§15.6) ───────────────────────────────────────────

    /**
     * Enforcement de leitura de §15.6.1 (DR-25/T-44): a permissão é conferida sobre o DS
     * local, que é tudo o que a fronteira tem. Quem não tem responde `E_PERMISSION_DENIED`
     * sem ler uma linha — confidencialidade local (L-10), não segredo criptográfico.
     */
    exigir(estado: DecisionState, permissoes: readonly Permission[]): void {
      const eu = deps.selfKeyHex();
      const autorizado = eu !== null && permissoes.some((p) => memberHasPermission(estado, eu, p));
      if (!autorizado) recusar('E_PERMISSION_DENIED');
    },

    /**
     * `query.members` (§15.6): roster ativo agrupado pelo cargo de maior `rank`, alfabético
     * dentro do grupo por `nickname ?? displayName` com desempate por `handle`, grupos em
     * `rank` decrescente — a linha "Membros" de §23.2. Offline é **contagem agregada**
     * (§23.3); `presence` vem da presença efêmera viva (§17.6) e fica AUSENTE para quem
     * está offline por ausência — `offline` nunca é um valor publicado (§6.1).
     *
     * O cursor percorre a ordem plana dos membros: `{seq: 0, id: última chave emitida}`.
     * `total`/`offlineCount` são do roster inteiro, independente do filtro.
     *
     * Cada membro carrega `roleIds` com TODOS os cargos ativos dele (`rank` DESC), e não só o
     * do grupo: §9.2 é união e R-3 exige o cargo base em `member.setRoles`.
     */
    members(a: { communityId: string; filter?: { query?: unknown; roleId?: unknown; onlyOnline?: unknown }; cursor?: string; limit?: number }) {
      const estado = ds(a.communityId);
      const filtro = a.filter ?? {};
      if (typeof filtro !== 'object' || filtro === null) recusar('E_VALIDATION');
      if (filtro.query !== undefined && typeof filtro.query !== 'string') recusar('E_VALIDATION');
      if (filtro.roleId !== undefined && typeof filtro.roleId !== 'string') recusar('E_VALIDATION');
      if (filtro.onlyOnline !== undefined && typeof filtro.onlyOnline !== 'boolean') recusar('E_VALIDATION');
      const n = limite(a.limit, LIMITE_MEMBROS);
      const cursor = a.cursor === undefined ? null : decodeCursor(a.cursor);

      // Cargos ativos e vínculos saem da `view.db` — quem materializou foi o `projector`.
      type Cargo = { id: string; name: string; color: string; colorRgb?: number; rank: string };
      const cargos = new Map<string, Cargo>();
      for (const r of view.prepare('SELECT id, name, color, color_rgb AS colorRgb, rank FROM roles WHERE community_id = ? AND deleted_at IS NULL').all(a.communityId) as Array<{
        id: string;
        name: string;
        color: number;
        colorRgb: number | null;
        rank: string;
      }>) {
        cargos.set(r.id, {
          id: r.id,
          name: r.name,
          color: String(r.color),
          ...(r.colorRgb !== null ? { colorRgb: r.colorRgb } : {}),
          rank: r.rank,
        });
      }
      const vinculos = new Map<string, Set<string>>();
      for (const v of view.prepare('SELECT identity_key AS k, role_id AS roleId FROM member_roles WHERE community_id = ?').all(a.communityId) as Array<{
        k: Uint8Array;
        roleId: string;
      }>) {
        const hex = Buffer.from(v.k).toString('hex');
        const lista = vinculos.get(hex) ?? new Set<string>();
        lista.add(v.roleId);
        vinculos.set(hex, lista);
      }

      /** Grupo do membro = cargo ativo de maior `rank`. */
      function cargoDeMaiorRank(hex: string): Cargo | null {
        let topo: Cargo | null = null;
        for (const roleId of vinculos.get(hex) ?? []) {
          const role = cargos.get(roleId);
          if (role === undefined) continue;
          if (topo === null || role.rank > topo.rank) topo = role;
        }
        return topo;
      }

      /**
       * TODOS os cargos ativos do membro, `rank` DESC (emenda de 2026-09-06).
       * O grupo é UM cargo — o de maior rank —, mas §9.2 define a permissão efetiva como a
       * UNIÃO dos cargos, e R-3 exige o cargo base dentro de `member.setRoles`. Um roster que
       * só entregasse o cargo do grupo obrigava o renderer a esconder ação que o `fold`
       * autoriza e a mandar `setRoles` sem o base — recusado com `E_BASE_ROLE_REQUIRED`.
       */
      function cargosDoMembro(hex: string): string[] {
        return [...(vinculos.get(hex) ?? [])]
          .filter((roleId) => cargos.has(roleId))
          .sort((x, y) => {
            const rx = cargos.get(x)!.rank;
            const ry = cargos.get(y)!.rank;
            return ry < rx ? -1 : ry > rx ? 1 : 0;
          });
      }

      type Entrada = { key: string; joinedAt: number; ref: QueryUserRef; group: Cargo; roleIds: string[] };
      const entradas: Entrada[] = [];
      const ativos = view
        .prepare('SELECT identity_key AS k, joined_at AS joinedAt FROM members WHERE community_id = ? AND left_at IS NULL AND banned = 0')
        .all(a.communityId) as Array<{ k: Uint8Array; joinedAt: number }>;
      const total = ativos.length;

      // §17.6 — presença VIVA por chave: quem tem entrada está sabidamente online; os
      // demais estão offline POR AUSÊNCIA (§6.1 — `offline` nunca é um valor escrito).
      const presencas = presencasDe(a.communityId);
      let onlineCount = 0;
      for (const linha of ativos) {
        if (presencas?.has(Buffer.from(linha.k).toString('hex')) === true) onlineCount++;
      }

      // `onlyOnline` com produtor de presença filtra DE VERDADE; sem presença ninguém está
      // sabidamente online e o filtro honesto continua respondendo vazio.
      const buscaTexto = filtro.query === undefined ? null : (filtro.query as string).toLowerCase();
      for (const linha of ativos) {
        const hex = Buffer.from(linha.k).toString('hex');
        if (filtro.onlyOnline === true && presencas?.has(hex) !== true) continue;
        const r = ref(estado, hex);
        const rotulo = (r.nickname ?? r.displayName).toLowerCase();
        if (buscaTexto !== null && !rotulo.includes(buscaTexto) && !r.handle.toLowerCase().includes(buscaTexto)) continue;
        const grupo = cargoDeMaiorRank(hex);
        if (grupo === null) continue;
        entradas.push({ key: hex, joinedAt: linha.joinedAt, ref: r, group: grupo, roleIds: cargosDoMembro(hex) });
      }

      // Filtro por cargo: UM grupo só, com os portadores dele — mesmo que o cargo de maior
      // rank de alguém seja outro (a pergunta é "quem tem X", não "quem é encabeçado por X").
      const grupos = new Map<string, Entrada[]>();
      if (typeof filtro.roleId === 'string') {
        const pedida = cargos.get(filtro.roleId);
        if (pedida === undefined) return { groups: [], offlineCount: total, total };
        for (const [hex, ids] of vinculos) {
          if (!ids.has(pedida.id)) continue;
          const achou = entradas.find((e) => e.key === hex);
          if (achou === undefined) continue;
          const lista = grupos.get(pedida.id) ?? [];
          lista.push({ ...achou, group: pedida });
          grupos.set(pedida.id, lista);
        }
      } else {
        for (const e of entradas) {
          const lista = grupos.get(e.group.id) ?? [];
          lista.push(e);
          grupos.set(e.group.id, lista);
        }
      }

      const ordenados = [...grupos.values()]
        .sort((ga, gb) => (gb[0]!.group.rank < ga[0]!.group.rank ? -1 : gb[0]!.group.rank > ga[0]!.group.rank ? 1 : 0))
        .flatMap((lista) =>
          lista.sort((x, y) => {
            const rx = x.ref.nickname ?? x.ref.displayName;
            const ry = y.ref.nickname ?? y.ref.displayName;
            if (rx !== ry) return rx < ry ? -1 : 1;
            return x.ref.handle < y.ref.handle ? -1 : x.ref.handle > y.ref.handle ? 1 : 0;
          }),
        );

      let pagina = ordenados;
      if (cursor !== null) {
        const corte = ordenados.findIndex((x) => x.key === cursor.id);
        pagina = corte < 0 ? [] : ordenados.slice(corte + 1);
      }
      const hasMore = pagina.length > n;
      const lote = hasMore ? pagina.slice(0, n) : pagina;
      const ultima = lote[lote.length - 1];
      const groups = new Map<string, { cargo: Cargo; members: Array<QueryUserRef & { presence?: unknown; joinedAt: number; roleIds: string[] }> }>();
      for (const e of lote) {
        const saco = groups.get(e.group.id) ?? { cargo: e.group, members: [] };
        const presence = presencas?.get(e.key);
        saco.members.push({ ...e.ref, ...(presence !== undefined ? { presence } : {}), joinedAt: e.joinedAt, roleIds: e.roleIds });
        groups.set(e.group.id, saco);
      }
      return {
        groups: [...groups.values()].map(({ cargo, members }) => ({
          roleId: cargo.id,
          roleName: cargo.name,
          roleColor: cargo.color,
          ...(cargo.colorRgb !== undefined ? { roleColorRgb: cargo.colorRgb } : {}),
          rank: cargo.rank,
          members,
        })),
        // §23.3 — offline é contagem agregada sobre o roster inteiro, agora com fonte.
        offlineCount: total - onlineCount,
        total,
        ...(hasMore && ultima !== undefined ? { nextCursor: encodeCursor({ seq: 0, id: ultima.key }) } : {}),
      };
    },

    /**
     * `query.member` (§15.6): o perfil completo de um membro. Os campos `can*` dizem o que
     * **quem pergunta** pode fazer sobre o alvo — permissão nomeada sobre o DS mais a MESMA
     * resolução de hierarquia do `fold` (`hierarchyTargetOf` + `authorizeOverTarget`),
     * nunca uma segunda implementação de R-4/R-16. Quem decide num comando real continua
     * sendo o `fold`; aqui é só a affordance que a UI mostra antes de tentar.
     */
    member(a: { communityId: string; identityKey: string }) {
      const estado = ds(a.communityId);
      if (!/^[0-9a-f]{64}$/i.test(a.identityKey)) recusar('E_VALIDATION');
      const alvoHex = a.identityKey.toLowerCase();
      const alvo = estado.members.get(alvoHex);
      if (alvo === undefined) recusar('E_NOT_FOUND');

      const lookupAtivo = (id: string) => {
        const r = estado.roles.get(id);
        if (r === undefined || r.deletedAt !== undefined) return undefined;
        return {
          id,
          name: r.name,
          color: String(r.color),
          ...(r.colorRgb !== undefined ? { colorRgb: r.colorRgb } : {}),
          rank: r.rank,
          permissions: [...r.permissions].map(permissionFromNumber).filter((p): p is Permission => p !== null),
          isFounder: r.isFounder,
          isDefault: r.isDefault,
        };
      };
      const cargosDoAlvo = [...alvo.roleIds].map(lookupAtivo).filter((r): r is NonNullable<typeof r> => r !== undefined);
      cargosDoAlvo.sort((x, y) => (y.rank < x.rank ? -1 : y.rank > x.rank ? 1 : 0));

      const eu = deps.selfKeyHex();
      function podeSobre(kind: number, perm: Permission): boolean {
        if (eu === null || !memberHasPermission(estado, eu, perm)) return false;
        const meus = estado.members.get(eu);
        const meuTop = meus === undefined ? null : topRank([...meus.roleIds], lookupAtivo);
        const alvoCtx = hierarchyTargetOf(kind, { targetKey: Buffer.from(alvoHex, 'hex') }, estado, eu, meuTop);
        // Sem alvo de hierarquia (ex.: atribuir cargo a si mesmo), quem decide é a regra
        // estrutural do `fold` — na affordance isso significa "pode tentar".
        if (!alvoCtx.applies) return true;
        return authorizeOverTarget(alvoCtx.ctx) === null;
      }
      const canKick = podeSobre(KINDS['mod.kick'], 'kick_members');
      const canBan = podeSobre(KINDS['mod.ban'], 'ban_members');
      const canTimeout = podeSobre(KINDS['mod.timeout'], 'timeout_members');
      const canSetRoles = podeSobre(KINDS['member.setRoles'], 'manage_roles');

      const base = ref(estado, alvoHex);
      // §17.6 — presença viva do alvo; ausente = offline por ausência (§6.1).
      const presence = presencasDe(a.communityId).get(alvoHex);
      return {
        key: base.key,
        displayName: base.displayName,
        handle: base.handle,
        avatarColor: base.avatarColor,
        ...(base.avatarRgb !== undefined ? { avatarRgb: base.avatarRgb } : {}),
        ...(base.avatarImageId !== undefined ? { avatarImageId: base.avatarImageId } : {}),
        ...(base.nickname !== undefined ? { nickname: base.nickname } : {}),
        collision: base.collision,
        ...(presence !== undefined ? { presence } : {}),
        roleIds: cargosDoAlvo.map((r) => r.id),
        roles: cargosDoAlvo.map((r) => ({
          id: r.id,
          name: r.name,
          color: r.color,
          ...(r.colorRgb !== undefined ? { colorRgb: r.colorRgb } : {}),
          rank: r.rank,
        })),
        joinedAt: alvo.joinedAt,
        banned: alvo.state === 'banned',
        ...(alvo.timeoutUntil !== undefined ? { timeoutUntil: alvo.timeoutUntil } : {}),
        canModerate: canKick || canBan || canTimeout || canSetRoles,
        canKick,
        canBan,
        canTimeout,
        canSetRoles,
        storageUsedBytes: alvo.storageUsedBytes,
      };
    },

    /**
     * `query.avatarImage` (§15.6, emenda de 2026-12-08) — os bytes da foto pelo id, que é o
     * hash deles (§6.4.2): a busca é por conteúdo, sem escopo de comunidade ou conversa, e
     * qualquer linha que tenha o id serve. `null` quando nenhuma tem (a foto saiu da projeção).
     * A imagem da comunidade (emenda de 2026-12-24) tem o mesmo id e sai por aqui também.
     * Base64, porque a IPC-R é JSON.
     */
    avatarImage(a: { imageId: string }): { base64: string } | null {
      if (typeof a.imageId !== 'string' || !/^[0-9a-f]{64}$/.test(a.imageId)) recusar('E_VALIDATION');
      const minha = deps.minhaFoto?.() ?? null;
      if (minha !== null && avatarImageId(minha) === a.imageId) return { base64: minha.toString('base64') };
      const linha =
        (view
          .prepare('SELECT avatar_image AS b FROM members WHERE avatar_image_id = ? AND avatar_image IS NOT NULL LIMIT 1')
          .get(a.imageId) as { b: Uint8Array } | undefined) ??
        (view
          .prepare('SELECT avatar_image AS b FROM dm_participants WHERE avatar_image_id = ? AND avatar_image IS NOT NULL LIMIT 1')
          .get(a.imageId) as { b: Uint8Array } | undefined) ??
        (view
          .prepare('SELECT icon_image AS b FROM communities WHERE icon_image_id = ? AND icon_image IS NOT NULL LIMIT 1')
          .get(a.imageId) as { b: Uint8Array } | undefined);
      return linha === undefined ? null : { base64: Buffer.from(linha.b).toString('base64') };
    },

    /** `query.roles` (§15.6): cargos ativos em `rank` **decrescente** (§23.2 — topo primeiro). */
    roles(a: { communityId: string }) {
      ds(a.communityId);
      const linhas = view
        .prepare(
          'SELECT id, name, color, color_rgb AS colorRgb, rank, permissions, mentionable, is_founder AS isFounder, is_default AS isDefault, member_count AS memberCount ' +
            'FROM roles WHERE community_id = ? AND deleted_at IS NULL ORDER BY rank DESC',
        )
        .all(a.communityId) as Array<{ id: string; name: string; color: number; colorRgb: number | null; rank: string; permissions: string; mentionable: number; isFounder: number; isDefault: number; memberCount: number }>;
      return {
        roles: linhas.map((r) => {
          let nomes: string[] = [];
          try {
            const bruto: unknown = JSON.parse(r.permissions);
            if (Array.isArray(bruto)) {
              for (const item of bruto) {
                const p = permissionFromNumber(Number(item));
                if (p !== null) nomes.push(p);
              }
            }
          } catch {
            nomes = [];
          }
          return {
            id: r.id,
            name: r.name,
            color: String(r.color),
            ...(r.colorRgb !== null ? { colorRgb: r.colorRgb } : {}),
            rank: r.rank,
            permissions: nomes,
            mentionable: r.mentionable === 1,
            isFounder: r.isFounder === 1,
            isDefault: r.isDefault === 1,
            memberCount: r.memberCount,
          };
        }),
      };
    },

    /** `query.bans` (§15.6): bans vivos, mais recentes primeiro, lote 25; exige ver auditoria ou banir. */
    bans(a: { communityId: string; cursor?: string; limit?: number }) {
      const estado = ds(a.communityId);
      this.exigir(estado, ['view_audit_log', 'ban_members']);
      const n = limite(a.limit, LIMITE_LISTAS);
      const cursor = a.cursor === undefined ? null : decodeCursor(a.cursor);
      const params: unknown[] = [a.communityId];
      if (cursor !== null) params.push(cursor.seq, cursor.seq, cursor.id);
      const linhas = view
        .prepare(
          'SELECT target_key AS targetKey, by_key AS byKey, at, reason FROM bans WHERE community_id = ? AND revoked_at IS NULL ' +
            `${cursor === null ? '' : 'AND (at < ? OR (at = ? AND lower(hex(target_key)) > ?)) '}ORDER BY at DESC, lower(hex(target_key)) ASC LIMIT ?`,
        )
        .all(...params, n + 1) as Array<{ targetKey: Uint8Array; byKey: Uint8Array; at: number; reason: string | null }>;
      const hasMore = linhas.length > n;
      const pagina = hasMore ? linhas.slice(0, n) : linhas;
      const ultima = pagina[pagina.length - 1];
      return {
        items: pagina.map((r) => ({
          target: ref(estado, Buffer.from(r.targetKey).toString('hex')),
          by: ref(estado, Buffer.from(r.byKey).toString('hex')),
          at: r.at,
          ...(r.reason !== null ? { reason: r.reason } : {}),
        })),
        ...(hasMore && ultima !== undefined ? { nextCursor: encodeCursor({ seq: ultima.at, id: Buffer.from(ultima.targetKey).toString('hex') }) } : {}),
        hasMore,
      };
    },

    /**
     * `query.timeouts` (§15.6): vigentes, mais recentes primeiro; exige `view_audit_log` ou
     * `timeout_members` (emenda de 2026-09-06 — simétrica ao carve-out de `ban_members` em
     * `query.bans`: §9.1 dá `mod.removeTimeout` a `timeout_members`, e sem ler a lista de
     * vigentes não havia como exercer a permissão).
     * `expired` é calculado contra o `hostTs` do último registro interpretado.
     */
    timeouts(a: { communityId: string; cursor?: string; limit?: number }) {
      const estado = ds(a.communityId);
      this.exigir(estado, ['view_audit_log', 'timeout_members']);
      const n = limite(a.limit, LIMITE_LISTAS);
      const cursor = a.cursor === undefined ? null : decodeCursor(a.cursor);
      const params: unknown[] = [a.communityId];
      if (cursor !== null) params.push(cursor.seq, cursor.seq, cursor.id);
      const linhas = view
        .prepare(
          'SELECT target_key AS targetKey, by_key AS byKey, at, until, reason FROM timeouts WHERE community_id = ? ' +
            `${cursor === null ? '' : 'AND (at < ? OR (at = ? AND lower(hex(target_key)) > ?)) '}ORDER BY at DESC, lower(hex(target_key)) ASC LIMIT ?`,
        )
        .all(...params, n + 1) as Array<{ targetKey: Uint8Array; byKey: Uint8Array; at: number; until: number; reason: string | null }>;
      const hasMore = linhas.length > n;
      const pagina = hasMore ? linhas.slice(0, n) : linhas;
      const ultima = pagina[pagina.length - 1];
      return {
        items: pagina.map((r) => ({
          target: ref(estado, Buffer.from(r.targetKey).toString('hex')),
          by: ref(estado, Buffer.from(r.byKey).toString('hex')),
          at: r.at,
          until: r.until,
          expired: r.until <= estado.lastHostTs,
          ...(r.reason !== null ? { reason: r.reason } : {}),
        })),
        ...(hasMore && ultima !== undefined ? { nextCursor: encodeCursor({ seq: ultima.at, id: Buffer.from(ultima.targetKey).toString('hex') }) } : {}),
        hasMore,
      };
    },

    /**
     * `query.auditLog` (§15.6): o `ModerationEntry` de §6.13 já projetado, `seq` decrescente,
     * lote 25, filtros `type`/`byKey`/`from`/`to`. Exige `view_audit_log`. Quando o alvo é
     * pessoa, o hex64 sai como `targetKey`; nos demais casos sai como `targetId` — o log
     * guarda os dois no mesmo `target_id`. `targetLabel` é o rótulo congelado no momento da
     * aplicação (§6.13).
     */
    auditLog(a: { communityId: string; type?: string; byKey?: string; from?: number; to?: number; cursor?: string; limit?: number }) {
      const c = aberta(a.communityId);
      const estado = c.ds;
      this.exigir(estado, ['view_audit_log']);
      const n = limite(a.limit, LIMITE_LISTAS);
      if (a.byKey !== undefined && !/^[0-9a-f]{64}$/i.test(a.byKey)) recusar('E_VALIDATION');
      const cursor = a.cursor === undefined ? null : decodeCursor(a.cursor);
      const condicoes = ['community_id = ?'];
      const params: unknown[] = [a.communityId];
      if (a.type !== undefined) {
        condicoes.push('type = ?');
        params.push(a.type);
      }
      if (a.byKey !== undefined) {
        condicoes.push('lower(hex(by_key)) = ?');
        params.push(a.byKey.toLowerCase());
      }
      if (a.from !== undefined) {
        condicoes.push('at >= ?');
        params.push(a.from);
      }
      if (a.to !== undefined) {
        condicoes.push('at <= ?');
        params.push(a.to);
      }
      if (cursor !== null) {
        condicoes.push('(seq, id) < (?, ?)');
        params.push(cursor.seq, cursor.id);
      }
      const linhas = view
        .prepare(
          `SELECT id, seq, type, target_id AS targetId, target_label AS targetLabel, by_key AS byKey, by_label AS byLabel, reason, at ` +
            `FROM moderation_log WHERE ${condicoes.join(' AND ')} ORDER BY seq DESC, id DESC LIMIT ?`,
        )
        .all(...params, n + 1) as Array<{ id: string; seq: number; type: string; targetId: string | null; targetLabel: string | null; byKey: Uint8Array; byLabel: string; reason: string | null; at: number }>;
      const hasMore = linhas.length > n;
      const pagina = hasMore ? linhas.slice(0, n) : linhas;
      const ultima = pagina[pagina.length - 1];
      return {
        items: pagina.map((r) => {
          const alvoPessoa = r.targetId !== null && /^[0-9a-f]{64}$/.test(r.targetId);
          return {
            id: r.id,
            seq: r.seq,
            type: r.type,
            ...(r.targetId !== null ? (alvoPessoa ? { targetKey: r.targetId } : { targetId: r.targetId }) : {}),
            targetLabel: r.targetLabel,
            by: ref(estado, Buffer.from(r.byKey).toString('hex')),
            byLabel: r.byLabel,
            ...(r.reason !== null ? { reason: r.reason } : {}),
            at: r.at,
            // Ainda pode ser desfeito por algo que outra pessoa fez antes, e que não chegou.
            ...(r.seq >= c.seqFirme ? { confirming: true } : {}),
          };
        }),
        ...(hasMore && ultima !== undefined ? { nextCursor: encodeCursor({ seq: ultima.seq, id: ultima.id }) } : {}),
        hasMore,
      };
    },

    // ── Estado local do leitor (§15.6 — fila, rail, preferências e deep link) ────────

    /**
     * `query.outbox` (§15.6): o que a pessoa fez e ainda não está gravado, na ordem em que fez, e o que não valeu.
     */
    outbox(a: { communityId?: string }) {
      const ids = a.communityId === undefined ? manifest.listCommunities().map((r) => r.community_id) : [a.communityId];
      const rows = ids.flatMap((id) => manifest.fila(id));
      const items = rows.map((r) => {
        const canal = r.channel_id === null ? undefined : (view.prepare('SELECT name FROM channels WHERE community_id = ? AND id = ?').get(r.community_id, r.channel_id) as { name: string } | undefined);
        const p = decodePayload(r.kind as KindName, r.payload) as Record<string, unknown> | null;
        const preview =
          p === null ? undefined
          : r.kind === 'message.send' ? { content: p['content'] }
          : r.kind === 'reaction.set' ? { emoji: p['emoji'], targetMessageId: p['messageId'] }
          : r.kind === 'thread.create' ? { targetMessageId: p['rootMessageId'] }
          : { targetMessageId: p['messageId'] };
        return {
          opId: r.op_id,
          communityId: r.community_id,
          kind: r.kind,
          state: r.state,
          enqueuedAt: r.created_at,
          ...(r.client_ref === null ? {} : { clientRef: r.client_ref }),
          ...(r.channel_id === null ? {} : { channelId: r.channel_id }),
          ...(canal === undefined ? {} : { channelName: canal.name }),
          ...(r.last_error === null ? {} : { lastError: r.last_error }),
          ...(preview === undefined ? {} : { preview }),
        };
      });
      const failed = rows.filter((r) => r.state === 'failed').length;
      return { items, counts: { queued: rows.length - failed, failed } };
    },

    /**
     * `query.communities` (§15.6): a barra lateral, na ordem de entrada (§23.2 — nunca alfabética). Inclui as em que se
     * está entrando, com o que o convite dizia delas; as que ainda estão abrindo; e as de que a pessoa foi tirada, que
     * ficam para ler até o prazo (§18.4). A de que ela saiu por vontade própria não aparece.
     */
    communities() {
      return manifest.listCommunities()
        .filter((r) => r.estado !== 'saindo' && (r.estado !== 'fora' || r.removed_reason !== 'left'))
        .sort((x, y) => x.joined_at - y.joined_at)
        .map((r) => {
          const id = r.community_id;
          const c = deps.comunidades.de(id);
          const guardada = view
            .prepare('SELECT name, private_room, created_at, icon_emoji AS iconEmoji, icon_color AS iconColor, icon_image_id AS iconImageId, member_count AS memberCount, ended_at AS endedAt, founder_key AS founder FROM communities WHERE community_id = ?')
            .get(id) as { name: string; private_room: number; created_at: number; iconEmoji: string | null; iconColor: string | number; iconImageId: string | null; memberCount: number; endedAt: number | null; founder: Uint8Array } | undefined;
          const sala = guardada?.private_room ? {
            leader: Buffer.from(guardada.founder).toString('hex'),
            activity: (view.prepare('SELECT host_ts FROM messages WHERE community_id = ? ORDER BY seq DESC LIMIT 1').get(id) as {host_ts: number} | undefined)?.host_ts ?? guardada.created_at,
            mutedText: [...(c?.ds.members ?? [])].filter(([, m]) => m.roomTextMuted && m.state === 'active').map(([key]) => key),
            mutedVoice: [...(c?.ds.members ?? [])].filter(([, m]) => m.roomVoiceMuted && m.state === 'active').map(([key]) => key),
          } : undefined;
          const previa = r.previa === null ? null : (JSON.parse(r.previa) as Previa);
          const lidas = manifest.listReadStates(id);
          const adiantado = c === undefined || Math.abs(c.relogioAdiantado) < RELOGIO_ERRADO_MS ? 0 : c.relogioAdiantado;
          const iconEmoji = guardada === undefined ? previa?.iconEmoji : (guardada.iconEmoji ?? undefined);
          return {
            id,
            name: guardada?.name ?? previa?.name ?? '',
            ...(sala ? { room: sala } : {}),
            iconColor: Number(guardada?.iconColor ?? previa?.iconColor ?? 0),
            ...(iconEmoji === undefined ? {} : { iconEmoji }),
            ...(guardada?.iconImageId == null ? {} : { iconImageId: guardada.iconImageId }),
            memberCount: guardada?.memberCount ?? 0,
            isFounder: guardada !== undefined && Buffer.from(guardada.founder).toString('hex') === deps.selfKeyHex(),
            connection: deps.comunidades.ligacao(id) ?? ({ status: 'opening', peers: 0 } satisfies Ligacao),
            unread: { count: lidas.reduce((n, x) => n + x.unreadCount, 0), mentions: lidas.reduce((n, x) => n + x.pendingMentions, 0) },
            notificationLevel: manifest.getNotificationLevel(id) ?? 'all',
            ...(guardada?.endedAt == null ? {} : { endedAt: guardada.endedAt }),
            ...(r.estado !== 'fora' ? {} : { removedReason: r.removed_reason ?? 'left', ...(r.retain_until === null ? {} : { retainUntil: r.retain_until }) }),
            ...(adiantado === 0 ? {} : { clockSkewMs: adiantado }),
          };
        });
    },

    /**
     * `query.preferences` (§15.6): o LS inteiro que a UI precisa para redesenhar as telas de
     * configuração. Volume sem valor gravado é 100 — "sem atenuação" é o neutro honesto;
     * id de dispositivo sem escolha fica ausente.
     */
    preferences() {
      const device: Record<string, unknown> = {};
      for (const chave of ['microphoneId', 'cameraId', 'outputId']) {
        const v = deps.manifest.devicePref(chave);
        if (v !== null && v.length > 0) device[chave] = v;
      }
      device['inputVolume'] = Number(deps.manifest.devicePref('inputVolume') ?? 100);
      device['outputVolume'] = Number(deps.manifest.devicePref('outputVolume') ?? 100);
      return {
        device,
        notifications: {
          enabled: deps.manifest.devicePref('notificationsEnabled') !== '0',
          byCommunity: deps.manifest.listNotificationLevels().map((r) => ({ communityId: r.communityId, level: r.level })),
        },
        channels: deps.manifest.listMutedChannels(),
        participantVolumes: deps.manifest.listParticipantVolumes(),
        // §17.2 (emenda de 2026-12-01, B29) e §25.5 (U-21, B81) — o que a aba Rede desenha:
        // a chave do STUN de terceiro COM a origem (o ambiente trava a chave, e a tela diz
        // por quê) e o indicador de configuração de rede fora do default. Os dois são fixos
        // ou mudam só pela própria tela, então esta leitura é a fonte — não há evento.
        network: {
          thirdPartyStun: stunDeTerceiros((k) => deps.manifest.devicePref(k)),
          nonDefault: redeForaDoPadrao(deps.redeForaDoPadrao ?? []),
          callHelp: ajudaEscolhida((k) => deps.manifest.devicePref(k)),
          integrity: integridadeDasComunidades(view),
          // §27.2 (emenda de 2026-12-01, B82) — o aviso de 3.1 de `config.invalid`. Mora no
          // bloco da aba Rede porque é lá que a configuração desta instalação aparece.
          invalidConfig: (deps.configInvalida ?? []).map((i) => ({ ...i })),
        },
      };
    },

    /**
     * `query.connection` (§15.6): como está a ligação com as outras pessoas da comunidade, até onde a ordem já não muda,
     * e quais mensagens minhas ainda não chegaram a ninguém.
     */
    connection(a: { communityId: string }) {
      const ligacao = deps.comunidades.ligacao(a.communityId);
      if (ligacao === null) recusar('E_NOT_FOUND');
      const c = deps.comunidades.de(a.communityId);
      return { ...ligacao, seq: c?.seq ?? 0, confirmedSeq: c?.seqFirme ?? 0, undelivered: c?.escrita.soAqui() ?? [] };
    },

    /**
     * `query.voiceQueue` (§15.6, emenda de 2026-08-28): a fila de karaokê da sala em que estou, que os avisos
     * `voice.queueChanged` mantêm em dia. `null` quando não há fila a mostrar.
     */
    voiceQueue(a: { communityId: string; channelId: string }) {
      const c = aberta(a.communityId);
      const fila = c.sala.filaDe(a.channelId);
      if (fila === null) return null;
      const nome = (keyHex: string): string => queryUserRef(keyHex, c.ds.members.get(keyHex)).displayName;
      return {
        open: fila.open,
        paused: fila.paused,
        items: fila.items.map((i) => ({ ...i, displayName: nome(i.keyHex) })),
        turn: fila.turn === null ? null : { ...fila.turn, displayName: nome(fila.turn.keyHex) },
      };
    },

    /**
     * `query.selfModeration` (§15.6, alimenta a tela de §18.4): o que me aconteceu aqui, por quem e por quê. Quem foi
     * tirado enquanto estava longe só soube pelos outros que não é mais de lá: para ele não há quem nem por quê.
     */
    selfModeration(a: { communityId: string }) {
      const c = aberta(a.communityId);
      const { eu } = c;
      const membro = c.ds.members.get(eu);
      const motivo = manifest.getCommunity(a.communityId)?.removed_reason ?? null;
      const entradas = view
        .prepare(
          "SELECT type, by_label AS byLabel, reason, at FROM moderation_log WHERE community_id = ? AND type IN ('ban','kick','timeout') AND target_id = ? ORDER BY seq DESC",
        )
        .all(a.communityId, eu) as Array<{ type: string; byLabel: string; reason: string | null; at: number }>;
      const banned = membro?.state === 'banned' || motivo === 'banned';
      const expulsao = membro?.state === 'left' ? entradas.find((e) => e.type === 'kick' && e.at === membro.leftAt) : undefined;
      const kicked = !banned && (expulsao !== undefined || motivo === 'kicked');
      const entrada =
        membro?.state === 'banned' ? entradas.find((e) => e.type === 'ban')
        : kicked ? expulsao
        : membro?.timeoutUntil !== undefined ? entradas.find((e) => e.type === 'timeout')
        : undefined;
      return {
        banned,
        ...(membro?.bannedAt !== undefined && banned ? { bannedAt: membro.bannedAt } : {}),
        kicked,
        ...(membro?.timeoutUntil === undefined ? {} : { timeoutUntil: membro.timeoutUntil }),
        ...(entrada === undefined ? {} : { byLabel: entrada.byLabel, ...(entrada.reason === null ? {} : { reason: entrada.reason }) }),
      };
    },

    /**
     * `query.resolveMessageLink` (§15.6, fecha RT-04). No `not-synced` o `channelId` fica ausente: a mensagem ainda não
     * chegou aqui, e não há como saber de que canal é.
     */
    resolveMessageLink(a: { ref: string }) {
      const partes = RE_REF.exec(a.ref);
      if (partes === null) return { status: 'malformed' as const };
      const communityId = Buffer.from(partes[1]!, 'base64url').toString('hex');
      const c = deps.comunidades.de(communityId);
      if (c === undefined || c.estado === 'saindo' || c.estado === 'entrando') return { status: 'not-member' as const, communityId };
      const messageId = PREFIXO_DA_MENSAGEM + partes[2]!;
      const msg = view
        .prepare('SELECT seq, channel_id AS channelId, deleted_at AS deletedAt, orphaned, hidden_by_ban AS hiddenByBan FROM messages WHERE community_id = ? AND id = ?')
        .get(communityId, messageId) as { seq: number; channelId: string; deletedAt: number | null; orphaned: number; hiddenByBan: number } | undefined;
      if (msg === undefined) return { status: 'not-synced' as const, communityId };
      // A de um canal apagado e a de quem foi banido também não têm para onde levar (§15.6, B69 e B15).
      if (msg.deletedAt !== null || msg.orphaned === 1 || msg.hiddenByBan === 1) return { status: 'deleted' as const };
      return { status: 'ok' as const, communityId, channelId: msg.channelId, messageId, seq: msg.seq };
    },
  };
}

/**
 * §14.5 — por que uma busca pode estar incompleta: o histórico ainda está chegando, ou não há ninguém ligado e pode haver
 * coisa nova que não chegou. Quem está sozinho na comunidade tem tudo.
 */
export function porQueParcial(comunidades: Pick<Comunidades, 'de' | 'ligacao'>, communityId: string): SearchPartialReason | undefined {
  const l = comunidades.ligacao(communityId);
  if (l === null || l.status === 'opening' || l.syncing !== undefined) return 'catching-up';
  const c = comunidades.de(communityId);
  const outros = c !== undefined && [...c.ds.members].some(([id, m]) => id !== c.eu && m.state === 'active');
  return l.status === 'connected' || !outros ? undefined : 'offline';
}
