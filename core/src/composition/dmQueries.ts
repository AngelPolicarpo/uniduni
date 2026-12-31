// As cinco consultas de §31.16.3 sobre a `view.db` da conversa direta.
//
// Raiz de composição (§4): nenhuma regra de domínio nasce aqui. O que estas funções fazem é
// **recortar** o que o `dmProjector` já materializou (§31.7.6) e juntar três fontes:
//
//   - `view.db`   — conteúdo (`dm_messages`, `dm_reactions`, `dm_attachments`,
//                   `dm_participants`);
//   - `manifest`  — o que é local e não replica: os cinco estados, `dm_local_read_state`, as
//                   marcas de esquecimento e `dm_prefs` (§31.12);
//   - `directMessages` (L2) — `sync`, que é estado vivo e não fica em banco nenhum.
//
// **Não há `DS` aqui, e a ausência é o desenho.** Numa conversa de dois não existe roster,
// cargo, permissão nem moderação (§31.1): `DmPeerRef` não tem `collision` porque não há
// conjunto em que colidir, e o `handle` de §6.1 — derivado da chave — é sempre exibido junto
// do nome, que é a mitigação (a) de **L-5**, aqui mais forte, porque para falar com alguém é
// preciso **já ter** a chave dele.
//
// Cursor: `base64url({ordSum, authorKey, id})`, opaco. Forma inválida ou de outra conversa é
// `E_BAD_CURSOR`, nunca resultado errado em silêncio (§15.6.1).

import { computeHandle } from '../l0/identity/index.ts';
import type { ManifestDb } from '../l0/manifest/index.ts';
import type { ViewDb } from '../l0/view/index.ts';
import { modoDeRevelacao } from '../l2/blobs/index.ts';
import type {
  DirectMessages,
  DmContactPolicy,
  DmConversationRow,
  DmSyncState,
} from '../l2/directMessages/index.ts';

/** §23.3 — o mesmo lote de `query.messages`; §31.16.3 declara `limit = 50`. */
const LIMITE_MENSAGENS = 50;
/** Quanto de uma mensagem vai na citação e na prévia da lista. */
const TRECHO = 120;

function recusar(code: string): never {
  throw Object.assign(new Error(code), { code });
}

// ─── Cursor de §31.16.3 ────────────────────────────────────────────────────────────────

export type DmCursor = {
  readonly ordSum: number;
  /** A chave do autor em hex — a segunda metade do `ordKey` de §31.6. */
  readonly authorKey: string;
  readonly id: string;
};

export function encodeDmCursor(c: DmCursor): string {
  return Buffer.from(JSON.stringify({ ordSum: c.ordSum, authorKey: c.authorKey, id: c.id }), 'utf8').toString(
    'base64url',
  );
}

/**
 * O inverso. **Três campos, e os três importam**: `ordSum` sozinho empata — §31.6 desempata
 * pela chave do autor —, e `id` é o que sobrevive a uma reinterpretação (§31.13), em que o
 * `ordSum` de um registro pode mudar de vizinhos sem mudar de identidade.
 */
export function decodeDmCursor(cursor: string): DmCursor {
  try {
    const p = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      ordSum?: unknown;
      authorKey?: unknown;
      id?: unknown;
    };
    if (
      typeof p.ordSum !== 'number' ||
      !Number.isInteger(p.ordSum) ||
      typeof p.authorKey !== 'string' ||
      !/^[0-9a-f]{64}$/.test(p.authorKey) ||
      typeof p.id !== 'string' ||
      p.id.length === 0
    ) {
      recusar('E_BAD_CURSOR');
    }
    return { ordSum: p.ordSum, authorKey: p.authorKey, id: p.id };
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

// ─── DTOs de §31.16.3 ──────────────────────────────────────────────────────────────────

/** **Sem `collision`** — numa conversa de dois não há conjunto em que colidir (§31.16.3). */
/**
 * §31.16.3 (emenda de 2026-12-10) — uma comunidade aberta nesta conta em que a chave é
 * membro ativo, com o nome que a pessoa usa nela.
 */
export type SharedCommunityDto = {
  readonly communityId: string;
  readonly name: string;
  readonly displayName: string;
  readonly nickname?: string;
};

export type DmPeerRef = {
  readonly key: string;
  readonly displayName: string;
  readonly handle: string;
  readonly avatarColor: number;
  /** §31.16.3 (emenda de 2026-12-08) — cor livre e id da foto, como no `UserRef`. */
  readonly avatarRgb?: number;
  readonly avatarImageId?: string;
};

export type DmReactionDto = {
  readonly emoji: string;
  readonly count: number;
  readonly mine: boolean;
  readonly reactors: readonly DmPeerRef[];
};

export type DmMessageDto = {
  readonly id: string;
  readonly ordSum: number;
  /** Qual registro do autor ela é, contado desde 1. É por ele que se diz até onde se leu (`readUpTo`). */
  readonly authorSeq: number;
  readonly conversationId: string;
  readonly author: DmPeerRef;
  /** `null` quando tombstonada (A26) — a linha fica, o conteúdo não. */
  readonly content: string | null;
  readonly ts: number;
  readonly clockSkewed: boolean;
  readonly ackAhead: boolean;
  readonly editedAt?: number;
  readonly replyTo?: {
    readonly messageId: string;
    readonly author: DmPeerRef;
    readonly excerpt: string | null;
    readonly deleted: boolean;
  };
  readonly reactions: readonly DmReactionDto[];
  readonly attachment?: DmAttachmentDto;
  readonly deleted: boolean;
};

/** §31.14 — o `AttachmentDto` de §15.6.1, inteiro: o cartão é o mesmo do canal. */
export type DmAttachmentDto = {
  readonly name: string;
  readonly sizeBytes: number;
  readonly kind: number;
  readonly revealMode: ReturnType<typeof modoDeRevelacao>;
  readonly hash: string;
  readonly ownerKey: string;
  readonly blobsCoreKey: string;
  readonly blobId: unknown;
  readonly state: string;
  readonly progress: number;
  readonly localPath?: string;
};

type LinhaMensagem = {
  id: string;
  ord_sum: number;
  author_key: Buffer;
  author_seq: number;
  content: string | null;
  ts: number;
  clock_skewed: number;
  ack_ahead: number;
  edited_at: number | null;
  reply_to_id: string | null;
  deleted_at: number | null;
};

type LinhaParticipante = {
  identity_key: Buffer;
  display_name: string;
  avatar_color: number;
  core_key: Buffer | null;
  length: number;
  invalid: number;
  avatar_rgb: number | null;
  avatar_image_id: string | null;
};

export type DmQueryDeps = {
  readonly view: ViewDb;
  readonly manifest: ManifestDb;
  readonly dm: DirectMessages;
  /** Chave pública hex da identidade local — `null` sem identidade carregada. */
  selfKeyHex(): string | null;
  /**
   * §31.11 — `entregueAté(meuLado) = max(r.ack : r ∈ log do par)`. Vive no `DmState`, que é
   * do projetor; a composição o entrega já calculado. `0` quando não há projetor montado.
   */
  deliveredUpTo(conversationId: string): number;
  /** §31.13 — `lag` do par, em registros por interpretar. */
  lagOf(conversationId: string): number;
  /** §31.4 — a conversa viu `kind` ou `v` que este binário não conhece. */
  partialOf(conversationId: string): {
    readonly partial: boolean;
    readonly unknownKinds: readonly number[];
    readonly unknownVersions: readonly number[];
  };
  /**
   * §31.14 — o estado de download deste arquivo, em `local_blob_cache` (§13.4): sem ele o cartão diria "Baixar" com o
   * arquivo já neste computador. Ausente = sem `BlobManager` montado, e tudo é `not-downloaded`.
   */
  blobCache?(blobsCoreKey: Buffer, blobIdHex: string): {
    readonly state: string;
    readonly bytesDownloaded: number;
    readonly path: string | null;
  } | null;
  /**
   * §31.18 `P2P_DM_STORAGE_WARN_BYTES` (§27.2). Acima disso, `query.dmConversation` traz
   * `storageWarning` e a tela avisa, oferecendo bloquear ou esquecer. **Não trunca.**
   * Ausente = sem aviso (rig).
   */
  readonly storageWarnBytes?: number;
  /**
   * §31.16.3 `query.sharedCommunities` (emenda de 2026-12-10) — as comunidades abertas em
   * que a chave (hex) é membro ativo. É a MESMA função que decide §31.9 regra 5 na
   * composição. Ausente = nenhuma comunidade montada (o rig): toda chave responde `[]`.
   */
  comunidadesEmComum?(keyHex: string): readonly SharedCommunityDto[];
};

export function dmQueryPorts(deps: DmQueryDeps) {
  const { view, manifest, dm } = deps;

  function linha(conversationId: string): DmConversationRow {
    const row = manifest.getDmConversation(conversationId);
    if (row === null) recusar('E_NOT_FOUND');
    return row;
  }

  /** Os dois participantes materializados pelo projetor, por chave hex. */
  function participantes(conversationId: string): Map<string, LinhaParticipante> {
    const linhas = view
      .prepare(
        'SELECT identity_key, display_name, avatar_color, core_key, length, invalid, avatar_rgb, avatar_image_id ' +
          'FROM dm_participants WHERE conversation_id = ?',
      )
      .all(conversationId) as LinhaParticipante[];
    return new Map(linhas.map((l) => [l.identity_key.toString('hex'), l]));
  }

  /**
   * §31.16.3 — o `handle` sai **sempre** da chave (§6.1), nunca do nome: é derivado, não
   * declarado, e é por isso que ele mitiga a impersonação que `displayName` permite (**L-5**).
   * Sem `dm.profile` daquele lado, o nome cai para o prefixo da chave — a mesma degradação
   * de `queryUserRef`.
   */
  function ref(keyHex: string, p?: LinhaParticipante): DmPeerRef {
    return {
      key: keyHex,
      displayName: p?.display_name || keyHex.slice(0, 8),
      handle: computeHandle(Buffer.from(keyHex, 'hex')),
      avatarColor: p?.avatar_color ?? 0,
      ...(p?.avatar_rgb !== null && p?.avatar_rgb !== undefined ? { avatarRgb: p.avatar_rgb } : {}),
      ...(p?.avatar_image_id !== null && p?.avatar_image_id !== undefined ? { avatarImageId: p.avatar_image_id } : {}),
    };
  }

  /**
   * As mensagens de uma consulta, como a tela as mostra: a citação, as reações e o arquivo vão junto. Buscados linha por
   * linha, a conversa aberta aparecia primeiro sem eles.
   */
  function dtos(conversationId: string, linhas: readonly LinhaMensagem[]): DmMessageDto[] {
    const porChave = participantes(conversationId);
    const eu = deps.selfKeyHex();
    const quem = (chave: Buffer): DmPeerRef => {
      const hex = chave.toString('hex');
      return ref(hex, porChave.get(hex));
    };
    return linhas.map((r) => {
      const apagada = r.deleted_at !== null;
      const citada = r.reply_to_id === null ? undefined : citadaDe(conversationId, r.reply_to_id);
      const anexo = apagada ? undefined : anexoDe(conversationId, r.id);
      return {
        id: r.id,
        ordSum: r.ord_sum,
        authorSeq: r.author_seq,
        conversationId,
        author: quem(r.author_key),
        content: r.content,
        ts: r.ts,
        clockSkewed: r.clock_skewed !== 0,
        ackAhead: r.ack_ahead !== 0,
        ...(r.edited_at !== null ? { editedAt: r.edited_at } : {}),
        ...(citada !== undefined
          ? {
              replyTo: {
                messageId: citada.id,
                author: quem(citada.author_key),
                excerpt: citada.content === null ? null : citada.content.slice(0, TRECHO),
                deleted: citada.deleted_at !== null,
              },
            }
          : {}),
        reactions: apagada ? [] : reacoesDe(conversationId, r.id, eu, quem),
        ...(anexo !== undefined ? { attachment: anexo } : {}),
        deleted: apagada,
      };
    });
  }

  function citadaDe(conversationId: string, messageId: string) {
    return view
      .prepare('SELECT id, content, author_key, deleted_at FROM dm_messages WHERE conversation_id = ? AND id = ?')
      .get(conversationId, messageId) as { id: string; content: string | null; author_key: Buffer; deleted_at: number | null } | undefined;
  }

  function reacoesDe(conversationId: string, messageId: string, eu: string | null, quem: (chave: Buffer) => DmPeerRef): DmReactionDto[] {
    const porEmoji = new Map<string, DmPeerRef[]>();
    const linhas = view
      .prepare('SELECT emoji, identity_key FROM dm_reactions WHERE conversation_id = ? AND message_id = ? ORDER BY emoji, identity_key')
      .all(conversationId, messageId) as Array<{ emoji: string; identity_key: Buffer }>;
    for (const { emoji, identity_key } of linhas) porEmoji.set(emoji, [...(porEmoji.get(emoji) ?? []), quem(identity_key)]);
    return [...porEmoji].map(([emoji, reactors]) => ({ emoji, count: reactors.length, mine: reactors.some((r) => r.key === eu), reactors }));
  }

  /** `blobIdHex`, a chave de `blob.progress`, são os 16 primeiros bytes do `hash` (§13.2). */
  function anexoDe(conversationId: string, messageId: string): DmAttachmentDto | undefined {
    const linha = view
      .prepare('SELECT owner_key, blobs_core_key, blob_id, name, size_bytes, kind, hash FROM dm_attachments WHERE conversation_id = ? AND message_id = ?')
      .get(conversationId, messageId) as
      | { owner_key: Buffer; blobs_core_key: Buffer; blob_id: string; name: string; size_bytes: number; kind: number; hash: Buffer }
      | undefined;
    if (linha === undefined) return undefined;
    const hash = linha.hash.toString('hex');
    const cache = deps.blobCache?.(linha.blobs_core_key, hash.slice(0, 32)) ?? null;
    return {
      name: linha.name,
      sizeBytes: linha.size_bytes,
      kind: linha.kind,
      // §13.6 regra 1 (B74) — quem classifica é o núcleo.
      revealMode: modoDeRevelacao(linha.name),
      hash,
      ownerKey: linha.owner_key.toString('hex'),
      blobsCoreKey: linha.blobs_core_key.toString('hex'),
      blobId: JSON.parse(linha.blob_id) as unknown,
      state: cache?.state ?? 'not-downloaded',
      progress: linha.size_bytes > 0 ? Math.min(1, (cache?.bytesDownloaded ?? 0) / linha.size_bytes) : 0,
      ...(cache?.path != null ? { localPath: cache.path } : {}),
    };
  }

  /** §31.13 — o par `{state, lag}` que a UI desenha. `sync` vem de L2; `lag` da composição. */
  function sincronia(conversationId: string): { state: DmSyncState; lag: number } {
    return { state: dm.sync(conversationId), lag: deps.lagOf(conversationId) };
  }

  /**
   * §31.12 — não lida é a mensagem que a outra pessoa escreveu depois da última dela que se leu. A conta é feita na ordem
   * em que **ela** escreveu, e não na da conversa: o que ela escreveu enquanto eu também escrevia entra antes do fim, e pelo
   * lugar pareceria lido. É uma consulta, nunca um acumulador (A28): nada se conta duas vezes.
   */
  function naoLidas(conversationId: string): number {
    const row = manifest.getDmConversation(conversationId);
    if (row === null) return 0;
    const { n } = view
      .prepare('SELECT COUNT(*) AS n FROM dm_messages WHERE conversation_id = ? AND author_key = ? AND author_seq > ? AND deleted_at IS NULL')
      .get(conversationId, row.peer_key, leuAte(conversationId)) as { n: number };
    return n;
  }
  const leuAte = (conversationId: string): number => manifest.getDmReadState(conversationId)?.read_up_to ?? 0;

  /** A última mensagem que a outra pessoa escreveu, contada como `authorSeq`. `0`: nenhuma. */
  function ultimaDela(conversationId: string): number {
    const row = manifest.getDmConversation(conversationId);
    if (row === null) return 0;
    const r = view.prepare('SELECT MAX(author_seq) AS n FROM dm_messages WHERE conversation_id = ? AND author_key = ?').get(conversationId, row.peer_key) as { n: number | null };
    return r.n ?? 0;
  }

  /**
   * §31.18 (emenda de 2026-12-01, B82) — o que esta conversa ocupa NESTA máquina e que
   * `dm.forget` libera: o texto das mensagens projetadas e os bytes já baixados dos anexos
   * dela. O cabeçalho fixo de cada registro fica de fora — ele não depende do que a pessoa
   * escreve, e contá-lo exigiria o deslocamento de bytes por índice que o hypercore não
   * expõe. Mensagem apagada (`content` nulo) não conta: os bytes dela seguem no log (A26),
   * mas a tela não tem o que oferecer sobre eles além do que já oferece.
   */
  /**
   * Esquecida, a conversa some daqui sozinha: `dm.forget` apaga as mensagens projetadas e os
   * anexos do cache, que é exatamente o que se mede.
   */
  function avisoDeArmazenamento(conversationId: string): { storageWarning?: { bytes: number } } {
    if (deps.storageWarnBytes === undefined) return {};
    const bytes = bytesNaMaquina(conversationId);
    return bytes > deps.storageWarnBytes ? { storageWarning: { bytes } } : {};
  }

  function bytesNaMaquina(conversationId: string): number {
    const texto = view
      .prepare(
        'SELECT COALESCE(SUM(LENGTH(CAST(content AS BLOB))), 0) AS b FROM dm_messages WHERE conversation_id = ? AND content IS NOT NULL',
      )
      .get(conversationId) as { b: number };
    let anexos = 0;
    if (deps.blobCache !== undefined) {
      const linhas = view
        .prepare('SELECT blobs_core_key, hash FROM dm_attachments WHERE conversation_id = ?')
        .all(conversationId) as Array<{ blobs_core_key: Buffer; hash: Buffer }>;
      for (const l of linhas) anexos += deps.blobCache(l.blobs_core_key, l.hash.toString('hex').slice(0, 32))?.bytesDownloaded ?? 0;
    }
    return texto.b + anexos;
  }

  return {
    naoLidas,
    ultimaDela,
    bytesNaMaquina,

    /** `query.dmConversations` (§31.16.3) — mais recente primeiro. */
    conversations() {
      const saida = manifest.listDmConversations().map((row) => {
        const id = row.conversation_id;
        const porChave = participantes(id);
        const par = row.peer_key.toString('hex');
        const ultima = view
          .prepare(
            'SELECT id, ord_sum, ts, content, author_key FROM dm_messages WHERE conversation_id = ? ' +
              'ORDER BY ord_sum DESC, author_key DESC LIMIT 1',
          )
          .get(id) as { id: string; ord_sum: number; ts: number; content: string | null; author_key: Buffer } | undefined;
        const pendentes =
          row.state === 'pending-in'
            ? ((view.prepare('SELECT COUNT(*) AS n FROM dm_messages WHERE conversation_id = ?').get(id) as { n: number }).n)
            : undefined;
        return {
          conversationId: id,
          activity: ultima?.ts ?? row.accepted_at ?? row.created_at,
          peer: ref(par, porChave.get(par)),
          state: row.state,
          sync: dm.sync(id),
          unread: { count: naoLidas(id) },
          ...(ultima !== undefined
            ? {
                lastMessage: {
                  ordSum: ultima.ord_sum,
                  ts: ultima.ts,
                  excerpt: ultima.content === null ? null : ultima.content.slice(0, TRECHO),
                  author: ref(ultima.author_key.toString('hex'), porChave.get(ultima.author_key.toString('hex'))),
                },
              }
            : {}),
          // §31.9 — quantos registros do par já chegaram, para a UI do pedido. Só faz sentido
          // em `pending-in`, onde a replicação é limitada.
          ...(pendentes !== undefined ? { pendingRecords: pendentes } : {}),
          // Pela hora, e não por `ord_sum`, que é o lugar dentro de uma conversa e não se compara entre duas.
          _em: ultima?.ts ?? row.created_at,
        };
      });
      // "Mais recente primeiro": pela última mensagem, e pela criação quando não há nenhuma.
      saida.sort((a, b) => b._em - a._em);
      return saida.map(({ _em, ...resto }) => resto);
    },

    /** `query.dmConversation` (§31.16.3). */
    conversation(a: { conversationId: string }) {
      const row = linha(a.conversationId);
      const porChave = participantes(a.conversationId);
      const eu = deps.selfKeyHex();
      const par = row.peer_key.toString('hex');
      const parcial = deps.partialOf(a.conversationId);
      const { state, lag } = sincronia(a.conversationId);
      return {
        conversationId: a.conversationId,
        peer: ref(par, porChave.get(par)),
        state: row.state,
        sync: state,
        lag,
        deliveredUpTo: deps.deliveredUpTo(a.conversationId),
        // §31.7.2 — `invalid` é estado de LADO: aquele lado emitiu registro que o `dmFold`
        // recusou de forma que invalida o resto dele.
        selfInvalid: eu !== null && (porChave.get(eu)?.invalid ?? 0) !== 0,
        peerInvalid: (porChave.get(par)?.invalid ?? 0) !== 0,
        partialInterpretation: parcial.partial,
        ...(row.blocked_at !== null ? { blockedAt: row.blocked_at } : {}),
        ...(row.retain_until !== null ? { retainUntil: row.retain_until } : {}),
        ...avisoDeArmazenamento(a.conversationId),
      };
    },

    /**
     * `query.dmMessages` (§31.16.3) — página por `(ordSum, authorKey, id)`, lote de 50.
     *
     * A ordem é a canônica de §31.6, e a **saída é sempre crescente**, independente da
     * direção: `before` devolve a página anterior já reordenada para leitura, como
     * `query.messages` faz com `seq` (§23.2). A UI não inverte nada.
     */
    messages(a: { conversationId: string; cursor?: string; limit?: number; direction?: string }) {
      linha(a.conversationId);
      const n = limite(a.limit, LIMITE_MENSAGENS);
      const direcao = a.direction ?? 'before';
      if (direcao !== 'before' && direcao !== 'after') recusar('E_VALIDATION');
      const cursor = a.cursor === undefined ? null : decodeDmCursor(a.cursor);

      // O trio inteiro entra na comparação: `ordSum` empata (§31.6 desempata pela chave do
      // autor) e `id` fecha o caso em que os dois primeiros ainda coincidem.
      const antes = direcao === 'before';
      const ordem = antes ? 'DESC' : 'ASC';
      const linhas = view
        .prepare(
          `SELECT * FROM dm_messages WHERE conversation_id = ? ${cursor === null ? '' : `AND (ord_sum, author_key, id) ${antes ? '<' : '>'} (?, ?, ?) `}` +
            `ORDER BY ord_sum ${ordem}, author_key ${ordem}, id ${ordem} LIMIT ?`,
        )
        .all(a.conversationId, ...(cursor === null ? [] : [cursor.ordSum, Buffer.from(cursor.authorKey, 'hex'), cursor.id]), n + 1) as LinhaMensagem[];

      const hasMore = linhas.length > n;
      const pagina = hasMore ? linhas.slice(0, n) : linhas;
      const ordenada = antes ? [...pagina].reverse() : pagina;
      const borda = antes ? ordenada[0] : ordenada[ordenada.length - 1];
      return {
        messages: dtos(a.conversationId, ordenada),
        ...(hasMore && borda !== undefined
          ? {
              nextCursor: encodeDmCursor({
                ordSum: borda.ord_sum,
                authorKey: borda.author_key.toString('hex'),
                id: borda.id,
              }),
            }
          : {}),
        hasMore,
        sync: dm.sync(a.conversationId),
        // U-33 — onde fica o divisor "Novas mensagens". Vem com a página: numa segunda consulta a marca poderia avançar entre
        // as duas, e ele apareceria no lugar errado.
        readUpTo: leuAte(a.conversationId),
        // §31.11 — das minhas, até esta (`authorSeq`) chegaram à outra pessoa.
        deliveredUpTo: deps.deliveredUpTo(a.conversationId),
      };
    },

    /** `query.dmMessage` (§31.16.3). `null` quando não existe. */
    message(a: { conversationId: string; messageId: string }) {
      linha(a.conversationId);
      const r = view.prepare('SELECT * FROM dm_messages WHERE conversation_id = ? AND id = ?').get(a.conversationId, a.messageId) as LinhaMensagem | undefined;
      return r === undefined ? null : dtos(a.conversationId, [r])[0]!;
    },

    /** `query.dmPrefs` (§31.16.3) — hoje só a política de contato de §31.9 regra 5. */
    prefs(): { contactPolicy: DmContactPolicy } {
      return { contactPolicy: dm.contactPolicy() };
    },

    /**
     * `query.sharedCommunities` (§31.16.3, emenda de 2026-12-10). Toda chave pedida aparece
     * na resposta — `[]` quando não há comunidade em comum —, para a tela distinguir
     * "nenhuma" de "não perguntei". A forma (hex64, 1..500) é conferida na fronteira.
     */
    sharedCommunities(a: { identityKeys: readonly string[] }): Record<string, readonly SharedCommunityDto[]> {
      const resposta: Record<string, readonly SharedCommunityDto[]> = {};
      for (const chave of a.identityKeys) {
        resposta[chave] = deps.comunidadesEmComum?.(chave) ?? [];
      }
      return resposta;
    },
  };
}

export type DmQueryPorts = ReturnType<typeof dmQueryPorts>;
