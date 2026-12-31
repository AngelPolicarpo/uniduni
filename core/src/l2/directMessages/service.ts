// `directMessages` — L2. O **ciclo de vida** da conversa direta: derivação, aceite, bloqueio,
// política de contato, `self_high_water` e a saída de `desynced` (§31.8, §31.9, §31.13).
//
// §4 dá a este módulo a coluna "Depende de" `corestore, swarm, manifest, identity`, mais a
// **porta** de RPC implementada por `rpcServer`/`rpcClient`, e duas proibições: **interpretar
// registro** e **importar `rpcServer`/`rpcClient`**.
//
// Note o que a lista NÃO tem: `dmCodec`, `dmFold`, `dmProjector` nem `view`. Construir o
// `dm.hello` de gênese e montar o projetor entram por **porta injetada**: emendar §4 para
// encurtar uma injeção é trocar a fronteira por conveniência. A consequência prática é a que
// se quer: este módulo **nunca vê um registro decodificado** e nunca escreve em `view.db`,
// que tem um escritor só (§21.1).
//
// O que ele decide, e o que não decide:
//
// | Decide aqui (B57) | Aplica no fio (B58) |
// |---|---|
// | `autorizaDm(par, conversa)` — o predicado de §31.8(4) | recusar o canal `protomux` |
// | aceitar, bloquear, teto de pendentes, política de contato | `dmHello` no fio, prova de posse |
// | `self_high_water` antes de cada append, `desynced` | replicar os dois cores no mesmo mux |
//
// **Não há outbox (§31.10).** Escrever é `core.append` no próprio core, e a resposta é
// síncrona com o registro **já no log**. Sem `local_outbox`, sem group commit, sem
// reconciliação, sem `observed_ops`, sem descarte com motivo, sem `retry`/`cancelQueued`.

import { deriveDmCoreKeyPair, type CoreHandle, type WritableCoreHandle } from '../../l0/corestore/index.ts';
import type {
  DmConversationRow,
  DmConversationState,
  ManifestDb,
} from '../../l0/manifest/index.ts';

import {
  DIA_MS,
  DM_REMOVED_RETENTION_DAYS_DEFAULT,
  P2P_DM_MAX_CONVERSATIONS,
  P2P_DM_PENDING_MAX,
} from './limites.ts';

export type { DmConversationRow, DmConversationState };

/** §31.13 — os estados de sincronização observáveis, análogos a §14.5. */
export type DmSyncState =
  | 'synced'
  | 'catching-up'
  | 'stalled'
  | 'peer-offline'
  | 'unauthorized'
  | 'forked'
  | 'desynced';

/** §31.9 regra 5 — preferência local; default `'anyone'`. */
export type DmContactPolicy = 'anyone' | 'shared-community';

export const DM_CONTACT_POLICY_KEY = 'contactPolicy';

/**
 * Os códigos de §20.2 que este módulo devolve. **Ele não importa `errors`** — nenhum L2
 * importa, e §4 não lista o módulo entre as dependências: quem traduz para a forma de §20.1
 * é a fronteira (o mesmo arranjo de `relay` e `shareStar`).
 *
 * Três condições de §31.17 deliberadamente **não** têm código próprio: conversa consigo mesmo
 * é `E_VALIDATION.peerKey`; pendentes demais é `E_LIMIT_EXCEEDED` com `limit`; registro de
 * outra conversa é `E_WRONG_COMMUNITY`.
 */
export type DmErrorCode =
  | 'E_VALIDATION'
  | 'E_NOT_FOUND'
  | 'E_LIMIT_EXCEEDED'
  | 'E_DM_BLOCKED'
  | 'E_DM_FORKED'
  | 'E_DM_CORE_MISMATCH'
  | 'E_DM_NOT_AUTHORIZED'
  /** Quem esqueci se apresentou sem ter escrito nada de novo. */
  | 'E_NOT_READY';

export type DmFalha = {
  readonly ok: false;
  readonly code: DmErrorCode;
  /** Só `E_VALIDATION` (§20.1). */
  readonly field?: string;
  /** Só `E_LIMIT_EXCEEDED` (§31.9 regra 4). */
  readonly limit?: number;
};

function falha(code: DmErrorCode, extra: { field?: string; limit?: number } = {}): DmFalha {
  return { ok: false, code, ...extra };
}

export type DmEvent = { readonly topic: string; readonly data: Readonly<Record<string, unknown>> };

// ─── Portas (§4) ───────────────────────────────────────────────────────────────────────

/**
 * As duas derivações de §31.2/§31.5 que moram no `dmCodec`, que §4 **não** dá a este módulo.
 * A composição as liga com a chave de identidade local dentro; nem `identitySk` nem
 * `dmContentKey` atravessam esta porta, e é isso que mantém §3.2 item 5 sem exceção.
 */
export type DmCriptoPort = {
  /**
   * §31.2 — `BLAKE2b-256('dm-conv/1' ‖ lo ‖ hi)`, 32 bytes. `null` quando `peerKey` é a
   * própria chave: `lo = hi` não é conversa (§31.2 regra 5).
   */
  conversationKey(peerKey: Uint8Array): Buffer | null;
  /**
   * §31.5/RD-1 — o `dm.hello` de gênese daquele lado, assinado e cifrado: **índice 0**,
   * `authorSeq = 1`, `ack = 0`, com `coreProof` sobre
   * `BLAKE2b('dm-core-possession/1' ‖ conversationId ‖ selfCoreKey)`.
   */
  hello(a: {
    readonly conversationKey: Buffer;
    readonly peerKey: Buffer;
    readonly selfCoreKey: Buffer;
  }): Uint8Array;
  /**
   * §31.12 — `self_core_seed_enc`: a semente cifrada pela Data Key, `nonce‖ct‖tag`. É
   * **atalho derivável** (§31.19 regra 4), então a porta é opcional: sem ela a coluna fica
   * `NULL` e o boot rederiva do `identitySeed`.
   */
  selarSemente?(seed: Buffer): Buffer;
};

/** §31.13 — o desfecho de uma tentativa de recompor o próprio core com o par. */
export type DmRecomposicao =
  /** `ACHADO-G14-01` — o par tinha os blocos, assinados pela minha chave; o core voltou. */
  | { readonly resultado: 'restaurado' }
  /**
   * `ACHADO-G14-05` — houve contato com o par e ele **não tem** o índice que falta. Ninguém
   * tem: o bloco nunca chegou a existir, e a marca era especulativa.
   */
  | { readonly resultado: 'inexistente' }
  /** Sem contato com o par. Não se conclui nada; a conversa continua `desynced`. */
  | { readonly resultado: 'indisponivel' };

/**
 * Ciclo de vida dos dois cores. `corestore` é dependência declarada, mas o **caminho** de
 * armazenamento (§10.1, §5.3) e a replicação (§14.1, B58) são de quem monta o grafo.
 */
export type DmCorePort = {
  abrirProprio(a: {
    readonly conversationId: string;
    readonly keyPair: { readonly publicKey: Buffer; readonly secretKey: Buffer };
  }): Promise<WritableCoreHandle>;
  abrirDoPar(a: {
    readonly conversationId: string;
    readonly coreKey: Buffer;
  }): Promise<CoreHandle>;
  /**
   * §31.13 — a saída de `desynced`, tentada **antes de qualquer append** (`ACHADO-G14-02`).
   * Sem porta ligada o desfecho é `indisponivel`: não se inventa restauração.
   */
  recompor?(a: {
    readonly conversationId: string;
    readonly core: CoreHandle;
    readonly alvo: number;
  }): Promise<DmRecomposicao>;
  /** §31.19 — `core.clear` dos blocos dos dois cores. A árvore assinada **fica**. */
  limpar?(a: { readonly conversationId: string; readonly core: CoreHandle }): Promise<void>;
};

export type DmProjetorLike = {
  boot(): Promise<void>;
  start(): void;
  stop(): void;
};

/** O `dmProjector` de §21.1 — o **único** escritor de `view.db` para DM. */
export type DmProjetorPort = {
  montar(a: {
    readonly conversationId: string;
    readonly conversationKey: Buffer;
    readonly loKey: Buffer;
    readonly hiKey: Buffer;
    readonly lo: CoreHandle | null;
    readonly hi: CoreHandle | null;
    readonly loCoreKey?: Buffer;
    readonly hiCoreKey?: Buffer;
    /** §31.19 (B78) — o ponto de corte gravado; opaco aqui, porque o `DmState` é de L1. */
    readonly corte?: string | null;
  }): Promise<DmProjetorLike>;
  /** §31.19 — apaga a projeção daquela conversa. Escrita em `view.db` é sempre do projetor. */
  limpar?(conversationId: string): void;
  /**
   * §31.19 regra 2 (B78) — o ponto de corte nas marcas, serializado. Tirado **antes** de
   * `limpar`, enquanto a projeção ainda existe. `anterior` é o corte de um esquecimento
   * anterior da mesma conversa, quando houver.
   */
  corte?(a: {
    readonly conversationId: string;
    readonly conversationKey: Buffer;
    readonly loKey: Buffer;
    readonly hiKey: Buffer;
    readonly marcas: { readonly lo: number; readonly hi: number };
    readonly anterior: string | null;
  }): string;
};

export type DirectMessagesOptions = {
  readonly manifest: ManifestDb;
  /** A identidade local (§5.1). `seed` são os 32 primeiros bytes da chave secreta Ed25519. */
  readonly identity: { readonly publicKey: Buffer; readonly seed: Buffer };
  readonly cripto: DmCriptoPort;
  readonly cores: DmCorePort;
  readonly projetor?: DmProjetorPort;
  readonly onEvent?: (ev: DmEvent) => void;
  readonly now?: () => number;
  /**
   * §31.9 regra 5 — em `'shared-community'`, `dmHello` de um par sem comunidade em comum é
   * recusado. Quem sabe disso é o estado interpretado, que §4 não dá a este módulo; sem a
   * porta, a política `'shared-community'` recusa **todo** primeiro contato, que é o
   * desfecho conservador e não o silencioso.
   */
  readonly compartilhaComunidade?: (peerKey: Buffer) => boolean | Promise<boolean>;
  /** §14.5/§31.13 — a leitura de rede que só B58 tem. Sem ela, `peer-offline`. */
  readonly sincronizacao?: (conversationId: string) => DmSyncState | null;
  /** `P2P_REMOVED_RETENTION_DAYS` de §27.2 (default 7), que mora em `config`. */
  readonly retentionDays?: number;
  readonly maxConversations?: number;
  readonly pendingMax?: number;
  /**
   * §31.13 (emenda de 2026-12-25) — o `dm.hello` desta conversa acabou de ser escrito **fora** do
   * comando que a abriu ou aceitou, porque ela esperava o par. É a hora do que costuma ir logo
   * depois dele, e que o comando não pôde escrever.
   */
  readonly aoNascerDepois?: (conversationId: string) => void;
  /** Uma conversa não abriu na partida. As outras seguem, e esta é tentada de novo quando alguém a usar. */
  readonly aoFalharAbrir?: (conversationId: string, erro: unknown) => void;
};
/** Quantas conversas abrem ao mesmo tempo na partida: cada uma são dois registros no disco, e a lista pode ser longa. */
const ABREM_JUNTAS = 8;

type Runtime = {
  conversationKey: Buffer;
  peerKey: Buffer;
  /** `'lo'` quando a minha chave de identidade é a menor das duas (§31.2). */
  selfOrigin: 'lo' | 'hi';
  core: WritableCoreHandle | null;
  peerCore: CoreHandle | null;
  projetor: DmProjetorLike | null;
  /**
   * §31.13 — `core.length < self_high_water` na abertura, ou a conversa ainda por conferir com o
   * par (emenda de 2026-12-25). Enquanto ligado, **não appenda**.
   */
  desynced: boolean;
  /** §18.9 — bloco conflitante reportado pelo Hypercore. Terminal: não há merge automático. */
  forked: boolean;
  /** O que desligar quando o runtime sai — o cabo do core é reaproveitado entre montagens. */
  desligar: Array<() => void>;
};

// ─── O serviço ─────────────────────────────────────────────────────────────────────────

export class DirectMessages {
  readonly #manifest: ManifestDb;
  readonly #identity: { publicKey: Buffer; seed: Buffer };
  readonly #cripto: DmCriptoPort;
  readonly #cores: DmCorePort;
  readonly #projetor: DmProjetorPort | null;
  readonly #onEvent: (ev: DmEvent) => void;
  readonly #now: () => number;
  readonly #compartilhaComunidade: ((peerKey: Buffer) => boolean | Promise<boolean>) | null;
  readonly #sincronizacao: ((conversationId: string) => DmSyncState | null) | null;
  readonly #retencaoMs: number;
  readonly #maxConversations: number;
  readonly #pendingMax: number;
  readonly #aoNascerDepois: (conversationId: string) => void;
  readonly #aoFalharAbrir: (conversationId: string, erro: unknown) => void;
  readonly #rt = new Map<string, Runtime>();
  /** Montar, montar de novo e esquecer a mesma conversa, um de cada vez: a tela e o fio os pedem ao mesmo tempo. */
  readonly #montagens = new Map<string, Promise<unknown>>();
  #fechado = false;
  /** §31.10 — a cadeia de escrita por conversa; ver `#serializado`. */
  readonly #escritas = new Map<string, Promise<void>>();

  constructor(o: DirectMessagesOptions) {
    this.#manifest = o.manifest;
    this.#identity = { publicKey: o.identity.publicKey, seed: o.identity.seed };
    this.#cripto = o.cripto;
    this.#cores = o.cores;
    this.#projetor = o.projetor ?? null;
    this.#onEvent = o.onEvent ?? (() => {});
    this.#now = o.now ?? Date.now;
    this.#compartilhaComunidade = o.compartilhaComunidade ?? null;
    this.#sincronizacao = o.sincronizacao ?? null;
    this.#retencaoMs = (o.retentionDays ?? DM_REMOVED_RETENTION_DAYS_DEFAULT) * DIA_MS;
    this.#maxConversations = o.maxConversations ?? P2P_DM_MAX_CONVERSATIONS;
    this.#pendingMax = o.pendingMax ?? P2P_DM_PENDING_MAX;
    this.#aoNascerDepois = o.aoNascerDepois ?? (() => {});
    this.#aoFalharAbrir = o.aoFalharAbrir ?? (() => {});
  }

  // ── Boot ─────────────────────────────────────────────────────────────────────────────

  /**
   * §19.2 na leitura de §31.13. Para cada conversa que ainda tem core, **a barreira antes de
   * tudo**: abrir, comparar `core.length` com `self_high_water`, e só então montar o projetor.
   *
   * A ordem não é conservadorismo. `ACHADO-G14-02` mediu o contrafactual: appendar num core
   * encurtado, antes de recompor, produz dois blocos diferentes no mesmo índice assinados
   * pela mesma chave, e as duas pontas emitem `conflict`.
   *
   * Uma conversa que não abre não leva as outras junto.
   */
  async boot(): Promise<void> {
    // Versões anteriores conservavam blocked_at ao esquecer, mas mudavam o estado para
    // left. Um novo pedido podia até ser aceito sem voltar a autorizar a entrega.
    for (const row of this.#manifest.listDmConversations()) {
      if (row.blocked_at !== null && row.state !== 'blocked') this.#gravar(row, { state: 'blocked' });
    }
    // §31.19 — a linha da conversa esquecida sobrevive; os cores, não.
    const fila = this.#manifest.listDmConversations().filter((row) => row.state !== 'left');
    await Promise.all(Array.from({ length: ABREM_JUNTAS }, async () => {
      for (let row = fila.shift(); row !== undefined && !this.#fechado; row = fila.shift()) {
        const id = row.conversation_id;
        await this.#montar(row).catch((e: unknown) => { this.#aoFalharAbrir(id, e); });
      }
    }));
  }

  /** A conversa que não abriu na partida tem outra chance quando alguém vai usá-la. */
  async garante(conversationId: string): Promise<void> {
    if (this.#rt.has(conversationId) && !this.#montagens.has(conversationId)) return;
    const row = this.#manifest.getDmConversation(conversationId);
    if (row !== null && row.state !== 'left' && row.state !== 'blocked') await this.#montar(row);
  }

  #umaPorVez<T>(conversationId: string, fn: () => Promise<T>): Promise<T> {
    const p = (this.#montagens.get(conversationId) ?? Promise.resolve()).then(fn, fn);
    const elo = p.then(() => {}, () => {}).finally(() => { if (this.#montagens.get(conversationId) === elo) this.#montagens.delete(conversationId); });
    this.#montagens.set(conversationId, elo);
    return p;
  }
  #montar(row: DmConversationRow): Promise<Runtime> {
    const id = row.conversation_id;
    return this.#umaPorVez(id, async () => this.#rt.get(id) ?? (await this.#monta(row)));
  }
  /** O estado da conversa mudou, ou o outro lado disse qual é o registro dele: monta-se outra vez, por cima. */
  #remontar(row: DmConversationRow): Promise<Runtime> {
    return this.#umaPorVez(row.conversation_id, async () => { this.#rt.delete(row.conversation_id); return this.#monta(row); });
  }

  /** Pela metade ela não fica: quem a usasse acharia que não há onde escrever. */
  async #monta(row: DmConversationRow): Promise<Runtime> {
    try { return await this.#abre(row); } catch (e) {
      for (const off of this.#rt.get(row.conversation_id)?.desligar ?? []) off();
      this.#rt.delete(row.conversation_id);
      throw e;
    }
  }
  async #abre(row: DmConversationRow): Promise<Runtime> {
    if (this.#fechado) throw Object.assign(new Error('o app está fechando'), { code: 'E_CANCELLED' });
    const conversationKey = Buffer.from(row.conversation_id, 'hex');
    const selfOrigin = Buffer.compare(this.#identity.publicKey, row.peer_key) < 0 ? 'lo' : 'hi';
    const rt: Runtime = {
      conversationKey,
      peerKey: row.peer_key,
      selfOrigin,
      core: null,
      peerCore: null,
      projetor: null,
      desynced: false,
      // §31.13 (emenda de 2026-12-02, B70) — a marca sobrevive a reiniciar e a esquecer: o
      // hypercore reabre o core sem lembrar do conflito, e o primeiro append depois disso
      // repetiria o fork contra a cópia que o par tem.
      forked: row.forked_at != null,
      desligar: [],
    };
    this.#rt.set(row.conversation_id, rt);

    // `pending-in` **não** tem core próprio: aceitar é o que o cria (§31.9 regra 1). O
    // `dm_conversations.self_core_key` está gravado desde a criação da linha porque é
    // derivado, mas o core em si só existe depois do aceite.
    if (row.state !== 'pending-in' && row.state !== 'blocked') {
      rt.core = await this.#cores.abrirProprio({
        conversationId: row.conversation_id,
        keyPair: this.#coreKeyPair(conversationKey),
      });
      // §31.13 (emenda de 2026-12-02, B70) — quem observa o `conflict` do próprio core.
      const off = rt.core.onConflict?.(() => this.marcarForked(row.conversation_id));
      if (off !== undefined) rt.desligar.push(off);
      this.#verificarBarreira(row.conversation_id, rt);
    }
    if (row.peer_core_key !== null && row.state !== 'blocked') {
      rt.peerCore = await this.#cores.abrirDoPar({
        conversationId: row.conversation_id,
        coreKey: row.peer_core_key,
      });
    }
    // Bifurcada não projeta, como `marcarForked` decide: o que já foi projetado continua na
    // tela, e nada do ramo divergente entra.
    if (!rt.forked) await this.#ligarProjetor(row.conversation_id, rt);
    return rt;
  }

  async #ligarProjetor(conversationId: string, rt: Runtime): Promise<void> {
    if (this.#projetor === null) return;
    if (rt.projetor !== null) {
      rt.projetor.stop();
      rt.projetor = null;
    }
    if (rt.core === null && rt.peerCore === null) return;
    const meu = rt.selfOrigin === 'lo';
    const meuCore = rt.core?.key ?? null;
    const dele = rt.peerCore?.key ?? null;
    const proj = await this.#projetor.montar({
      conversationId,
      conversationKey: rt.conversationKey,
      loKey: meu ? this.#identity.publicKey : rt.peerKey,
      hiKey: meu ? rt.peerKey : this.#identity.publicKey,
      lo: meu ? rt.core : rt.peerCore,
      hi: meu ? rt.peerCore : rt.core,
      ...(meuCore === null ? {} : meu ? { loCoreKey: meuCore } : { hiCoreKey: meuCore }),
      ...(dele === null ? {} : meu ? { hiCoreKey: dele } : { loCoreKey: dele }),
      // §31.19 (B78) — conversa esquecida e retomada parte do corte, nunca do índice 0.
      corte: this.#manifest.getDmConversation(conversationId)?.forget_cut ?? null,
    });
    await proj.boot();
    proj.start();
    rt.projetor = proj;
  }

  #coreKeyPair(conversationKey: Buffer): { publicKey: Buffer; secretKey: Buffer } {
    return deriveDmCoreKeyPair(this.#identity.seed, conversationKey);
  }

  // ── §31.13 — a barreira do `self_high_water` ─────────────────────────────────────────

  /**
   * `core.length ≥ self_high_water` → normal. `core.length < self_high_water` → **`desynced`**:
   * o nó não appenda, emite `dm.desynced`, e escrita devolve `E_DM_FORKED`.
   *
   * **Quem restaurou o backup não tem marca para comparar** (emenda de 2026-12-25). A marca se
   * perdeu com o `manifest.db`, a linha renasce com zero, e um core vazio passava por inteiro: o
   * `dm.hello` da gênese ia para o índice 0, onde o par já tinha outro, e a conversa bifurcava
   * para sempre. `log_unconfirmed_at` diz que o zero não é informação, e a conversa espera o
   * mesmo contato que qualquer `desynced`.
   *
   * A linha é relida: a que a montagem recebeu é de antes de o core abrir, e a espera pode ter
   * terminado enquanto isso.
   */
  #verificarBarreira(conversationId: string, rt: Runtime): void {
    const core = rt.core;
    const row = this.#manifest.getDmConversation(conversationId);
    if (core === null || row === null) return;
    if (row.log_unconfirmed_at == null && core.length >= row.self_high_water) {
      rt.desynced = false;
      return;
    }
    rt.desynced = true;
    this.#emitir('dm.desynced', {
      conversationId: row.conversation_id,
      coreLength: core.length,
      highWater: row.self_high_water,
    });
  }

  /** §31.13 (emenda de 2026-12-25) — a marca de uma conversa que nasce depois de restaurar. */
  #porConferir(): number | null {
    return this.#manifest.identidadeRestaurada(this.#identity.publicKey.toString('hex')) ? this.#now() : null;
  }

  /**
   * A saída de `desynced` de §31.13, e a **única** coisa que a desliga.
   *
   * Duas saídas, as duas exigindo o par — e isso é a decisão de `ACHADO-G14-05`, não um
   * acidente:
   *
   * 1. `restaurado` — o par tinha os blocos, assinados pela minha própria chave de core, com
   *    a árvore de Merkle correspondente (`ACHADO-G14-01`, medido em `hypercore@11.35.2`).
   * 2. `inexistente` — houve contato e o par **não tem** o índice que falta. Como o
   *    `self_high_water` é gravado **antes** do append, um crash na janela entre os dois
   *    deixa `core.length = self_high_water − n` sem que nada tenha se perdido: o bloco nunca
   *    existiu. Confirmado isso, a marca era especulativa e volta para `core.length`.
   *
   * **Por que a saída 2 exige o par, em vez de um teste local.** A tentação é decidir por
   * `core.length === self_high_water − 1` e pronto — é local, é instantâneo, e acerta na
   * janela benigna. Ela erra no caso que a barreira existe para pegar: uma queda de energia
   * que encurte o core em um bloco **que o par já tem** produz exatamente a mesma leitura
   * local, e appendar ali é o fork de `ACHADO-G14-02`. Nenhum estado local separa "nunca
   * landou" de "landou e sumiu"; só o par separa. A alternativa que o achado também nomeia —
   * gravar o `self_high_water` de outra forma, por exemplo só depois do append — abriria a
   * janela inversa, em que um bloco durável não está coberto pela marca, e é justamente a
   * propriedade que §31.13 compra. Preferiu-se a espera à janela.
   *
   * Custo declarado: a conversa fica `desynced` até o próximo contato com o par. Um nó que
   * morreu na janela e nunca mais encontra o par não volta a escrever naquela conversa.
   *
   * **A decisão e a gênese são uma coisa só, dentro da trava de §31.10** (emenda de 2026-12-25).
   * Um core que sai da espera vazio ainda não tem `dm.hello`, e a primeira mensagem no índice 0
   * marcaria o meu lado como inválido (RD-1), para sempre. É o caso da conversa nova depois de
   * restaurar, e era também o do `dm.hello` interrompido entre a marca e o append. O `hello` vai
   * antes de a marca sair: uma queda no meio deixa a conversa esperando de novo, e nunca aberta
   * sem gênese.
   */
  async recuperarDesynced(conversationId: string): Promise<
    { readonly ok: true; readonly resultado: DmRecomposicao['resultado'] | 'nada-a-fazer' } | DmFalha
  > {
    const row = this.#manifest.getDmConversation(conversationId);
    if (row === null) return falha('E_NOT_FOUND');
    const rt = this.#rt.get(conversationId);
    if (rt === undefined || rt.core === null) return falha('E_NOT_FOUND');
    if (rt.forked) return falha('E_DM_FORKED');
    if (!rt.desynced) return { ok: true, resultado: 'nada-a-fazer' };

    const core = rt.core;
    const r =
      this.#cores.recompor === undefined
        ? ({ resultado: 'indisponivel' } as const)
        : await this.#cores.recompor({
            conversationId,
            core,
            alvo: row.self_high_water,
          });

    let nasceu = false;
    const desfecho = await this.#serializado(conversationId, async () => {
      // A espera é a do contato com o par, e nesse meio-tempo a conversa muda: o `dmHello` do
      // mesmo canal vincula o core do par e remonta o runtime, e ela pode ter sido esquecida ou
      // ter bifurcado. Decide-se sobre o estado de agora — o runtime atual, desde que o core
      // seja o mesmo que foi recomposto, e a linha relida: gravar a lida antes da espera
      // desfaria o vínculo e o aceite que entraram nela.
      const atual = this.#manifest.getDmConversation(conversationId);
      const agora = this.#rt.get(conversationId);
      if (atual === null || agora === undefined || agora.core !== core) return falha('E_NOT_FOUND');
      if (agora.forked) return falha('E_DM_FORKED');
      if (!agora.desynced) return { ok: true, resultado: 'nada-a-fazer' } as const;

      if (r.resultado === 'inexistente') {
        // A marca era especulativa: baixa-a para o que o core de fato tem. `raiseDmSelfHighWater`
        // é `MAX`, então quem baixa é o upsert da linha inteira — e ele só chega aqui com a
        // confirmação do par.
        this.#gravar(atual, { selfHighWater: core.length });
      } else if (r.resultado !== 'restaurado' || core.length < atual.self_high_water) {
        return { ok: true, resultado: r.resultado } as const;
      }
      if (core.length === 0 && (atual.state === 'accepted' || atual.state === 'pending-out')) {
        this.#manifest.raiseDmSelfHighWater(conversationId, 1);
        await core.append([this.#hello(agora, core)]);
        nasceu = true;
      }
      this.#manifest.confirmarDm(conversationId, core.length);
      // O runtime de agora, e não o de antes do append: a remontagem reaproveita o core, e a
      // barreira dela pode ter lido a linha ainda com a marca.
      const vivo = this.#rt.get(conversationId);
      if (vivo !== undefined && vivo.core === core) vivo.desynced = false;
      this.#emitir('dm.conversationChanged', { conversationId, fields: ['sync'] });
      return { ok: true, resultado: r.resultado } as const;
    });
    // Fora da trava: quem ouve escreve nesta mesma conversa.
    if (nasceu) this.#aoNascerDepois(conversationId);
    return desfecho;
  }

  /**
   * §18.9 — bloco conflitante reportado pelo Hypercore (identidade restaurada em duas
   * máquinas escrevendo a mesma conversa, **L-4**). Para de appendar e **não há merge
   * automático, e não haverá**. Quem observa o `conflict` é quem monta a replicação (B58).
   */
  marcarForked(conversationId: string): void {
    const rt = this.#rt.get(conversationId);
    if (rt === undefined || rt.forked) return;
    // §31.13 (emenda de 2026-12-02, B70) — persistida antes de qualquer outra coisa.
    if (this.#manifest.getDmConversation(conversationId)?.forked_at == null) {
      this.#manifest.marcarDmBifurcada(conversationId, this.#now());
    }
    rt.forked = true;
    rt.projetor?.stop();
    this.#emitir('dm.forked', { conversationId });
  }

  // ── §31.10 — o caminho de escrita ────────────────────────────────────────────────────

  /**
   * A **terceira classe de escrita** de §31.10: `core.append` no próprio core, resposta
   * síncrona, registro **já no log**. Não há outbox, não há fila e não há a que submeter.
   *
   * A ordem é normativa e é o item que `ACHADO-G14-02` mediu: **grava `self_high_water`
   * (`manifest.db`, `synchronous=FULL`), depois appenda**. Nunca o contrário, e nunca em
   * `desynced` — daí `E_DM_FORKED`.
   *
   * **Serializado por conversa** (§31.10, emenda de 2026-09-05). `core.length` só avança
   * quando o `await core.append` resolve; sem trava, dois `dm.send` em voo leem o mesmo
   * comprimento, e quem deriva `authorSeq = index + 1` assina o mesmo número duas vezes. Isso
   * quebra RD-3 no estágio 5 de §31.7.3, marca o lado `invalid`, e o estágio 7 torna a marca
   * **absorvente**: a conversa nunca mais aceita escrita própria. A trava é uma cadeia de
   * promessas por conversa — nada de fila durável, que §31.10 recusa: o que se serializa é a
   * janela entre ler o comprimento e appendar, não a entrega.
   *
   * Por isso `blocos` também pode ser uma **função do índice**: quem precisa do `authorSeq`
   * constrói o registro **dentro** da trava, com o comprimento que vai valer. Passar um array
   * pronto continua válido para quem não deriva nada dele.
   *
   * Durabilidade: vale §10.7.1 sem emenda. `await core.append(...)` é a barreira, cobre falha
   * de processo e **não** cobre queda de energia enquanto G4 não medir com `fsync` observado.
   */
  async append(
    conversationId: string,
    blocos: readonly Uint8Array[] | ((from: number) => readonly Uint8Array[]),
    /** Quando chega a vez desta escrita, e antes de se decidir qualquer coisa. */
    antes?: () => Promise<void>,
    /** O nome que a tela deu ao pedido. O que já entrou com ele não entra de novo: `from` diz onde está. */
    clientRef?: string,
  ): Promise<{ readonly ok: true; readonly from: number; readonly to: number; readonly repetida?: true } | DmFalha> {
    return await this.#serializado(conversationId, async () => {
      await antes?.();
      const row = this.#manifest.getDmConversation(conversationId);
      if (row === null) return falha('E_NOT_FOUND');
      if (row.state === 'blocked') return falha('E_DM_BLOCKED');
      const rt = this.#rt.get(conversationId);
      if (rt === undefined || rt.core === null) {
        // §31.9 regra 1 — antes do aceite não existe o meu core, logo não existe onde appendar.
        return falha('E_DM_NOT_AUTHORIZED');
      }
      const ja = clientRef === undefined ? null : this.#manifest.dmJaGravei(conversationId, clientRef);
      if (ja !== null && ja < rt.core.length) return { ok: true, from: ja, to: rt.core.length, repetida: true };
      if (rt.forked || rt.desynced) return falha('E_DM_FORKED');

      const from = rt.core.length;
      const lote = typeof blocos === 'function' ? blocos(from) : blocos;
      if (lote.length === 0) return { ok: true, from, to: from };

      this.#manifest.raiseDmSelfHighWater(conversationId, from + lote.length);
      this.#manifest.dmVouGravar(conversationId, from, clientRef);
      await rt.core.append(lote);
      return { ok: true, from, to: rt.core.length };
    });
  }

  /**
   * A cadeia de escrita de uma conversa. Cada entrada espera a anterior **terminar** (falha
   * inclusa: um erro não pode adiantar quem vem atrás para dentro da janela do anterior), e a
   * entrada só sai do mapa quando é a última — sem isso o mapa cresceria por conversa viva.
   */
  async #serializado<T>(conversationId: string, corpo: () => Promise<T>): Promise<T> {
    const anterior = this.#escritas.get(conversationId) ?? Promise.resolve();
    const minha = anterior.then(corpo, corpo);
    // A cadeia guarda a versão **neutralizada**: uma rejeição aqui é do chamador, não da
    // próxima escrita, e um `unhandledRejection` derrubaria o processo (§18.7).
    const elo = minha.then(
      () => undefined,
      () => undefined,
    );
    this.#escritas.set(conversationId, elo);
    try {
      return await minha;
    } finally {
      if (this.#escritas.get(conversationId) === elo) this.#escritas.delete(conversationId);
    }
  }

  // ── §31.9 — os cinco estados ─────────────────────────────────────────────────────────

  /**
   * `dm.open` de §31.16.1. Derivado, nunca atribuído: não existe registro de criação e não
   * existe negociação (§31.2 regra 1). Conversa que já existe é **retomada**, nunca duplicada
   * (§31.2 regra 3).
   *
   * Quem abre cria o próprio core na hora e escreve o `dm.hello` — é o lado `pending-out` da
   * tabela de §31.9 ("escrevo no meu core"). Quem **recebe** só cria o dele no aceite.
   */
  async abrir(peerKey: Uint8Array): Promise<
    { readonly ok: true; readonly conversationId: string; readonly state: DmConversationState } | DmFalha
  > {
    const conversationKey = this.#cripto.conversationKey(peerKey);
    if (conversationKey === null) return falha('E_VALIDATION', { field: 'peerKey' });
    const conversationId = conversationKey.toString('hex');
    const par = Buffer.from(peerKey);

    const existente = this.#manifest.getDmConversation(conversationId);
    if (existente !== null) {
      if (existente.state === 'blocked') return falha('E_DM_BLOCKED');
      if (existente.state === 'left') return await this.#retomar(existente);
      if (existente.state === 'pending-in') {
        // Os dois abriram ao mesmo tempo: abrir é aceitar o que já chegou.
        const r = await this.aceitar(conversationId);
        return r.ok === true
          ? { ok: true, conversationId, state: 'accepted' }
          : r;
      }
      await this.#montar(existente);
      return { ok: true, conversationId, state: existente.state };
    }

    const teto = this.#contar(['accepted', 'pending-out']);
    if (teto >= this.#maxConversations) {
      return falha('E_LIMIT_EXCEEDED', { limit: this.#maxConversations });
    }

    const keyPair = this.#coreKeyPair(conversationKey);
    const agora = this.#now();
    this.#manifest.upsertDmConversation({
      conversationId,
      peerKey: par,
      selfCoreKey: keyPair.publicKey,
      selfCoreSeedEnc: this.#cripto.selarSemente?.(deriveDmCoreKeyPair(this.#identity.seed, conversationKey).seed) ?? null,
      peerCoreKey: null,
      state: 'pending-out',
      createdAt: agora,
      selfHighWater: 0,
      unconfirmedAt: this.#porConferir(),
    });
    const row = this.#manifest.getDmConversation(conversationId);
    /* c8 ignore next */
    if (row === null) return falha('E_NOT_FOUND');
    const rt = await this.#montar(row);
    await this.#genese(conversationId, rt);
    this.#emitir('dm.conversationChanged', { conversationId, fields: ['state'] });
    return { ok: true, conversationId, state: 'pending-out' };
  }

  /**
   * §31.2 regra 4 e §31.9 (emenda de 2026-11-28, B78) — reabrir uma conversa esquecida é
   * **retomá-la**, e o estado de volta é derivado, como no desbloqueio: quem já tinha aceitado
   * volta a `accepted`; quem esqueceu um pedido sem aceitar está aceitando agora (abrir é o
   * consentimento, como em `pending-in` acima); o resto — eu abri e o outro nunca aceitou —
   * volta a `pending-out`, e sai dele sozinho quando o `dm.hello` do par chegar (regra 7).
   *
   * As marcas e o corte ficam: é deles que a projeção parte, e nada abaixo delas volta
   * (§31.19 regra 1). O `dm.hello` só é escrito se o meu core ainda estiver vazio.
   */
  async #retomar(
    row: DmConversationRow,
  ): Promise<{ readonly ok: true; readonly conversationId: string; readonly state: DmConversationState } | DmFalha> {
    if (this.#contar(['accepted', 'pending-out']) >= this.#maxConversations) {
      return falha('E_LIMIT_EXCEEDED', { limit: this.#maxConversations });
    }
    const conversationId = row.conversation_id;
    const pedidoNaoAceito = row.self_high_water === 0 && row.peer_core_key !== null;
    const state: DmConversationState = row.accepted_at !== null || pedidoNaoAceito ? 'accepted' : 'pending-out';
    this.#gravar(row, {
      state,
      acceptedAt: state === 'accepted' ? (row.accepted_at ?? this.#now()) : row.accepted_at,
      removedAt: null,
      retainUntil: null,
    });
    const atual = this.#manifest.getDmConversation(conversationId);
    /* c8 ignore next */
    if (atual === null) return falha('E_NOT_FOUND');
    const rt = await this.#remontar(atual);
    await this.#genese(conversationId, rt);
    this.#emitir('dm.conversationChanged', { conversationId, fields: ['state'] });
    return { ok: true, conversationId, state };
  }

  /**
   * `dm.accept` de §31.16.1, e a regra 1 de §31.9: **aceitar é o que cria o meu core**. Antes
   * dele não existe `dm.hello` do meu lado, logo não existe `ack` meu, logo o outro lado não
   * observa entrega. Um pedido não aceito não confirma nada.
   */
  async aceitar(
    conversationId: string,
  ): Promise<{ readonly ok: true; readonly state: 'accepted' } | DmFalha> {
    const row = this.#manifest.getDmConversation(conversationId);
    if (row === null) return falha('E_NOT_FOUND');
    if (row.state === 'blocked') return falha('E_DM_BLOCKED');
    if (row.state === 'accepted') return { ok: true, state: 'accepted' };

    const teto = this.#contar(['accepted']);
    if (row.state !== 'pending-out' && teto >= this.#maxConversations) {
      return falha('E_LIMIT_EXCEEDED', { limit: this.#maxConversations });
    }

    this.#gravar(row, { state: 'accepted', acceptedAt: this.#now() });
    const atual = this.#manifest.getDmConversation(conversationId);
    /* c8 ignore next */
    if (atual === null) return falha('E_NOT_FOUND');
    const rt = await this.#remontar(atual);
    await this.#genese(conversationId, rt);
    this.#emitir('dm.conversationChanged', { conversationId, fields: ['state'] });
    return { ok: true, state: 'accepted' };
  }

  /**
   * RD-1 — `dm.hello` no índice 0 do meu core, e só quando o core ainda está vazio. Em `desynced`
   * o `append` recusa, e quem o escreve é a saída da espera (`recuperarDesynced`).
   */
  async #genese(conversationId: string, rt: Runtime): Promise<void> {
    const core = rt.core;
    if (core === null) return;
    await this.append(conversationId, (from) => (from > 0 ? [] : [this.#hello(rt, core)]));
  }

  #hello(rt: Runtime, core: WritableCoreHandle): Uint8Array {
    return this.#cripto.hello({
      conversationKey: rt.conversationKey,
      peerKey: rt.peerKey,
      selfCoreKey: core.key,
    });
  }

  /**
   * `dm.block` — §31.9 regras 2 e 3. **Silencioso**: o bloqueado vê o mesmo que veria se eu
   * estivesse offline, e o `ack` dele simplesmente não avança. Não vai para log nenhum, porque
   * um bloqueio replicado seria o aviso que a regra 2 recusa dar (**L-28**). Não apaga nada.
   */
  bloquear(conversationId: string): { readonly ok: true } | DmFalha {
    const row = this.#manifest.getDmConversation(conversationId);
    if (row === null) return falha('E_NOT_FOUND');
    if (row.state === 'blocked') return { ok: true };
    this.#gravar(row, { state: 'blocked', blockedAt: this.#now() });
    const rt = this.#rt.get(conversationId);
    if (rt !== undefined) rt.projetor?.stop();
    // **Nenhum evento para o par.** `dm.conversationChanged` é IPC-R local (§31.16.2).
    this.#emitir('dm.conversationChanged', { conversationId, fields: ['state'] });
    return { ok: true };
  }

  /**
   * `dm.unblock`. O estado de volta é **derivado**, não lembrado: quem tem `accepted_at` volta
   * para `accepted`; quem nunca criou o próprio core volta para `pending-in`; o resto é
   * `pending-out`. Guardar um "estado anterior" seria uma coluna a mais para reconstruir o que
   * as três que já existem dizem.
   *
   * Core vazio não basta para dizer que o pedido era do outro (emenda de 2026-12-25): a conversa
   * que abri depois de restaurar também não tem nada escrito até o primeiro contato. O que separa
   * as duas é a chave do core do par, que um pedido recebido sempre traz e um feito nunca tem.
   */
  async desbloquear(
    conversationId: string,
  ): Promise<{ readonly ok: true; readonly state: DmConversationState } | DmFalha> {
    const row = this.#manifest.getDmConversation(conversationId);
    if (row === null) return falha('E_NOT_FOUND');
    if (row.state !== 'blocked') return { ok: true, state: row.state };
    const state: DmConversationState =
      row.accepted_at !== null
        ? 'accepted'
        : row.self_high_water > 0 || row.peer_core_key === null
          ? 'pending-out'
          : 'pending-in';
    this.#gravar(row, { state, blockedAt: null, removedAt: null, retainUntil: null });
    const atual = this.#manifest.getDmConversation(conversationId);
    /* c8 ignore next */
    if (atual === null) return falha('E_NOT_FOUND');
    await this.#remontar(atual);
    this.#emitir('dm.conversationChanged', { conversationId, fields: ['state'] });
    return { ok: true, state };
  }

  /**
   * `dm.forget` — §31.19, e a regra que parece bug e não é (**L-25**): limpa os blocos dos dois
   * cores e a projeção, mas **a linha de `dm_conversations` sobrevive para sempre**, reduzida a
   * `conversation_id`, `peer_key`, `self_core_key`, `self_high_water`, os dois
   * `forgotten_*_length` e `state = 'left'` (ou `blocked` até a pessoa desbloquear).
   *
   * O motivo é o de sempre nesta seção: `core.length` precisa sobreviver. Sem ele, escrever de
   * novo produziria fork contra a cópia que o par tem — e o `conversationId` é derivado, então
   * não há como pedir um core novo para o mesmo par (§31.2 regra 4).
   *
   * `dm.forget` não é `dm.delete` e não é `dm.block`: nenhum byte do par é retirado da rede, e
   * o par não é avisado de nada.
   */
  esquecer(conversationId: string): Promise<{ readonly ok: true } | DmFalha> {
    return this.#umaPorVez(conversationId, () => this.#esquece(conversationId));
  }
  async #esquece(conversationId: string): Promise<{ readonly ok: true } | DmFalha> {
    const row = this.#manifest.getDmConversation(conversationId);
    if (row === null) return falha('E_NOT_FOUND');
    const rt = this.#rt.get(conversationId);
    rt?.projetor?.stop();

    // Depois de reiniciar, um contato bloqueado não tem os registros montados. Abra
    // apenas as cópias locais para cortar e limpar sem reativar o transporte.
    const local = rt?.core ?? (row.state === 'blocked' && row.self_high_water > 0
      ? await this.#cores.abrirProprio({ conversationId, keyPair: this.#coreKeyPair(Buffer.from(conversationId, 'hex')) }) : null);
    const par = rt?.peerCore ?? (row.state === 'blocked' && row.peer_core_key !== null
      ? await this.#cores.abrirDoPar({ conversationId, coreKey: row.peer_core_key }) : null);
    const selfLength = local?.length ?? row.forgotten_self_length ?? row.self_high_water;
    const peerLength = par?.length ?? row.forgotten_peer_length ?? 0;
    // §31.19 regra 2 (B78) — o ponto de corte, **antes** de a projeção e os blocos saírem:
    // é dele que uma retomada parte, porque os blocos abaixo das marcas não voltam.
    const meu = Buffer.compare(this.#identity.publicKey, row.peer_key) < 0;
    const corte =
      this.#projetor?.corte?.({
        conversationId,
        conversationKey: Buffer.from(conversationId, 'hex'),
        loKey: meu ? this.#identity.publicKey : row.peer_key,
        hiKey: meu ? row.peer_key : this.#identity.publicKey,
        marcas: meu ? { lo: selfLength, hi: peerLength } : { lo: peerLength, hi: selfLength },
        anterior: row.forget_cut,
      }) ?? row.forget_cut;
    if (this.#cores.limpar !== undefined) {
      if (local) await this.#cores.limpar({ conversationId, core: local });
      if (par) await this.#cores.limpar({ conversationId, core: par });
    }
    this.#projetor?.limpar?.(conversationId);

    const agora = this.#now();
    const atual = this.#manifest.getDmConversation(conversationId) ?? row;
    this.#gravar(atual, {
      state: atual.blocked_at !== null || atual.state === 'blocked' ? 'blocked' : 'left',
      // Registros com índice **menor** que estes nunca voltam a ser projetados: é isso que
      // impede a conversa de "voltar" ao primeiro recontato (§31.19 regra 1).
      forgottenSelfLength: selfLength,
      forgottenPeerLength: peerLength,
      // `self_high_water` **não** é zerado: é o que impede o fork (regra 2).
      selfHighWater: Math.max(row.self_high_water, selfLength),
      removedAt: agora,
      retainUntil: agora + this.#retencaoMs,
      peerCoreKey: row.peer_core_key,
      acceptedAt: row.accepted_at,
      blockedAt: atual.blocked_at,
      forgetCut: corte,
    });
    for (const off of rt?.desligar ?? []) off();
    this.#rt.delete(conversationId);
    this.#emitir('dm.conversationChanged', { conversationId, fields: ['state'] });
    return { ok: true };
  }

  // ── §31.8 — a política que B58 aplica no fio ─────────────────────────────────────────

  /**
   * §31.8(4), literal:
   *
   * ```
   * autorizaDm(par, conversa) =
   *     par === conversa.peerKey
   *     && conversa.state ∈ { 'accepted', 'pending-in', 'pending-out' }
   *     && conversa.blockedAt === null
   * ```
   *
   * É isso, e só isso, que impede um terceiro de replicar um core de DM cuja chave tenha
   * vazado. Quem **recusa o canal** é B58; aqui só se decide.
   */
  autorizaDm(peerKey: Uint8Array, conversationId: string): boolean {
    const row = this.#manifest.getDmConversation(conversationId);
    if (row === null) return false;
    if (!row.peer_key.equals(Buffer.from(peerKey))) return false;
    if (row.state !== 'accepted' && row.state !== 'pending-in' && row.state !== 'pending-out') {
      return false;
    }
    return row.blocked_at === null;
  }

  /**
   * A **política** do `dmHello` de §31.8 — o ponto de injeção que B58 chama depois de já ter
   * autenticado o transporte. Aqui não há fio: a `remotePublicKey` chega decidida, e a
   * conferência de `coreProof` contra ela é do canal.
   *
   * O vínculo de §31.8(2) é conferido mesmo assim, porque é barato e fecha transplante de
   * conversa antes de qualquer trabalho criptográfico caro: o `conversationId` anunciado tem
   * de ser exatamente o derivado do par de chaves.
   *
   * Ordem das recusas: **bloqueio primeiro**, e com o mesmo código de "canal recusado" que a
   * política de contato usa. Bloqueado e não-autorizado precisam ser indistinguíveis do outro
   * lado (§31.9 regra 2, §31.13 `unauthorized`), e devolver `E_DM_BLOCKED` aqui seria
   * exatamente o aviso que a regra recusa dar.
   */
  async receberHello(a: {
    readonly peerKey: Uint8Array;
    readonly conversationId: string;
    readonly coreKey: Buffer;
    /** Quantos registros ele diz ter escrito. */
    readonly escritos: number;
  }): Promise<
    { readonly ok: true; readonly state: DmConversationState; readonly selfCoreKey: Buffer | null } | DmFalha
  > {
    const conversationKey = this.#cripto.conversationKey(a.peerKey);
    if (conversationKey === null) return falha('E_VALIDATION', { field: 'peerKey' });
    if (conversationKey.toString('hex') !== a.conversationId) {
      return falha('E_DM_NOT_AUTHORIZED');
    }
    const par = Buffer.from(a.peerKey);
    const antes = this.#manifest.getDmConversation(a.conversationId);
    // Só um pedido passa pela política de contato. A resposta pode demorar (as comunidades ainda estão abrindo), e por
    // isso ela vem antes de se olhar a conversa: o que se decide abaixo é de uma vez só.
    const pedido = antes === null || antes.state === 'left';
    const conhecido = !pedido || this.contactPolicy() !== 'shared-community' || ((await this.#compartilhaComunidade?.(par)) ?? false);
    const existente = this.#manifest.getDmConversation(a.conversationId);

    if (existente !== null) {
      if (existente.state === 'blocked') return falha('E_DM_NOT_AUTHORIZED');
      // RD-6 — a chave de core de um lado é imutável. Um handshake que anuncie chave diferente
      // da já vinculada é recusado, **nunca aceito e nunca sobrescrito**.
      if (existente.peer_core_key !== null && !existente.peer_core_key.equals(a.coreKey)) {
        return falha('E_DM_CORE_MISMATCH');
      }
      if (existente.peer_core_key === null && this.#jaEDeOutro(a.conversationId, a.coreKey)) return falha('E_DM_CORE_MISMATCH');
      // §31.9 (emenda de 2026-11-28, B78) — quem foi esquecido e escreve de novo é um
      // **pedido**: esquecer tirou a conversa da lista por decisão minha, e ela não ressuscita
      // sozinha nela. Esquecer também não é bloquear (§31.19): o canal não é recusado. Valem a
      // política de contato e o teto de pendentes, como num primeiro contato, e o consentimento
      // anterior não é herdado — aceitar de novo é o ato.
      //
      // Escreve de novo: o app dele se apresenta sozinho a cada conexão, e nisso não há recado nenhum. Sem escrito novo
      // desde que esqueci, a resposta é que não há o que tratar, e ele se apresenta outra vez quando escrever. Conta o que
      // ele já dizia ter, e não só o que tinha chegado: um pedido recusado na hora voltaria sozinho.
      if (existente.state === 'left') {
        if (!conhecido) return falha('E_DM_NOT_AUTHORIZED');
        if (a.escritos <= Math.max(existente.forgotten_peer_length ?? 0, existente.peer_said ?? 0)) return falha('E_NOT_READY');
        if (this.#contar(['pending-in']) >= this.#pendingMax) {
          return falha('E_LIMIT_EXCEEDED', { limit: this.#pendingMax });
        }
        this.#gravar(existente, {
          state: 'pending-in',
          peerCoreKey: existente.peer_core_key ?? a.coreKey,
          acceptedAt: null,
          removedAt: null,
          retainUntil: null,
        });
        this.#manifest.dmDisse(a.conversationId, a.escritos);
        const atual = this.#manifest.getDmConversation(a.conversationId);
        /* c8 ignore next */
        if (atual === null) return falha('E_NOT_FOUND');
        await this.#remontar(atual);
        this.#emitir('dm.requested', { conversationId: a.conversationId, peerKey: par });
        return { ok: true, state: 'pending-in', selfCoreKey: null };
      }
      this.#manifest.dmDisse(a.conversationId, a.escritos);
      const vinculando = existente.peer_core_key === null;
      // §31.9 (emenda de 2026-09-05) — `pending-out` quer dizer "o outro ainda não aceitou", e
      // o `dm.hello` do par é a prova de que ele aceitou: pela regra 1, o core dele **só
      // existe depois do aceite**. Sem esta transição quem abriu ficava em `pending-out` para
      // sempre, com a conversa viva nos dois sentidos e a UI dizendo o contrário — e como o
      // estado é local e nunca replicado, não havia correção posterior. O estado continua
      // derivado, não lembrado: o que o move é a existência do core do outro lado.
      const aceitando = existente.state === 'pending-out';
      if (vinculando || aceitando) {
        this.#gravar(existente, {
          ...(vinculando ? { peerCoreKey: a.coreKey } : {}),
          ...(aceitando ? { state: 'accepted' as const, acceptedAt: this.#now() } : {}),
        });
        const atual = this.#manifest.getDmConversation(a.conversationId);
        /* c8 ignore next */
        if (atual === null) return falha('E_NOT_FOUND');
        await this.#remontar(atual);
        this.#emitir('dm.conversationChanged', {
          conversationId: a.conversationId,
          fields: [...(vinculando ? ['peerCoreKey'] : []), ...(aceitando ? ['state'] : [])],
        });
      }
      const depois = this.#manifest.getDmConversation(a.conversationId) ?? existente;
      return {
        ok: true,
        state: depois.state,
        selfCoreKey: depois.state === 'pending-in' ? null : depois.self_core_key,
      };
    }

    // Primeiro contato. §31.9 regra 5 — filtro local de contato, que é a única defesa real
    // contra Sybil num sistema em que identidade é gratuita (**L-8**). O custo é declarado:
    // ligada, ninguém de fora consegue falar com você pela primeira vez.
    if (!conhecido) return falha('E_DM_NOT_AUTHORIZED');
    if (this.#jaEDeOutro(a.conversationId, a.coreKey)) return falha('E_DM_CORE_MISMATCH');
    // §31.9 regra 4 — teto de pendentes, **sem descarte silencioso do mais antigo**: um pedido
    // que o usuário nunca viu não pode sumir sem ele saber.
    if (this.#contar(['pending-in']) >= this.#pendingMax) {
      return falha('E_LIMIT_EXCEEDED', { limit: this.#pendingMax });
    }

    const keyPair = this.#coreKeyPair(conversationKey);
    this.#manifest.upsertDmConversation({
      conversationId: a.conversationId,
      peerKey: par,
      // Derivada, gravada como atalho e verificação cruzada (§31.12). O core em si **não** é
      // criado: aceitar é o que o cria (§31.9 regra 1).
      selfCoreKey: keyPair.publicKey,
      peerCoreKey: a.coreKey,
      state: 'pending-in',
      createdAt: this.#now(),
      selfHighWater: 0,
      unconfirmedAt: this.#porConferir(),
    });
    this.#manifest.dmDisse(a.conversationId, a.escritos);
    const row = this.#manifest.getDmConversation(a.conversationId);
    /* c8 ignore next */
    if (row === null) return falha('E_NOT_FOUND');
    await this.#montar(row);
    this.#emitir('dm.requested', { conversationId: a.conversationId, peerKey: par });
    return { ok: true, state: 'pending-in', selfCoreKey: null };
  }

  /** É o meu registro, ou o de outra conversa? A chave que ele diz é a dele, ou não é de ninguém que eu conheça. */
  #jaEDeOutro(conversationId: string, coreKey: Buffer): boolean {
    return this.#manifest.listDmConversations().some((r) => r.self_core_key.equals(coreKey) || (r.conversation_id !== conversationId && r.peer_core_key?.equals(coreKey) === true));
  }

  // ── §31.9 regra 5 — a preferência local ──────────────────────────────────────────────

  contactPolicy(): DmContactPolicy {
    return this.#manifest.dmPref(DM_CONTACT_POLICY_KEY) === 'shared-community'
      ? 'shared-community'
      : 'anyone';
  }

  setContactPolicy(policy: string): { readonly ok: true } | DmFalha {
    if (policy !== 'anyone' && policy !== 'shared-community') {
      return falha('E_VALIDATION', { field: 'policy' });
    }
    this.#manifest.setDmPref(DM_CONTACT_POLICY_KEY, policy);
    return { ok: true };
  }

  // ── Leitura ──────────────────────────────────────────────────────────────────────────

  conversa(conversationId: string): DmConversationRow | null {
    return this.#manifest.getDmConversation(conversationId);
  }

  listar(): DmConversationRow[] {
    return this.#manifest.listDmConversations();
  }

  /** §31.13 — o estado observável. `forked` e `desynced` são os dois que este módulo decide. */
  sync(conversationId: string): DmSyncState {
    const rt = this.#rt.get(conversationId);
    if (rt !== undefined && rt.forked) return 'forked';
    if (rt !== undefined && rt.desynced) return 'desynced';
    const row = this.#manifest.getDmConversation(conversationId);
    if (row !== null && row.state === 'blocked') return 'unauthorized';
    return this.#sincronizacao?.(conversationId) ?? 'peer-offline';
  }

  /** O core próprio, para quem monta a replicação (B58). `null` antes do aceite. */
  coreDe(conversationId: string): WritableCoreHandle | null {
    return this.#rt.get(conversationId)?.core ?? null;
  }

  coreDoPar(conversationId: string): CoreHandle | null {
    return this.#rt.get(conversationId)?.peerCore ?? null;
  }

  /** Espera o que estava abrindo: um registro que abrisse depois disto ficaria sem dono. */
  async close(): Promise<void> {
    this.#fechado = true;
    await Promise.allSettled([...this.#montagens.values()]);
    for (const rt of this.#rt.values()) rt.projetor?.stop();
    this.#rt.clear();
  }

  // ── Internos ─────────────────────────────────────────────────────────────────────────

  #contar(estados: readonly DmConversationState[]): number {
    return this.#manifest.listDmConversations().filter((r) => estados.includes(r.state)).length;
  }

  /** `upsertDmConversation` com a linha inteira: o método é `INSERT … ON CONFLICT DO UPDATE`. */
  #gravar(
    row: DmConversationRow,
    patch: {
      state?: DmConversationState;
      peerCoreKey?: Buffer | null;
      acceptedAt?: number | null;
      blockedAt?: number | null;
      selfHighWater?: number;
      forgottenSelfLength?: number | null;
      forgottenPeerLength?: number | null;
      removedAt?: number | null;
      retainUntil?: number | null;
      forgetCut?: string | null;
    },
  ): void {
    this.#manifest.upsertDmConversation({
      conversationId: row.conversation_id,
      peerKey: row.peer_key,
      selfCoreKey: row.self_core_key,
      selfCoreSeedEnc: row.self_core_seed_enc,
      peerCoreKey: patch.peerCoreKey !== undefined ? patch.peerCoreKey : row.peer_core_key,
      state: patch.state ?? row.state,
      createdAt: row.created_at,
      acceptedAt: patch.acceptedAt !== undefined ? patch.acceptedAt : row.accepted_at,
      blockedAt: patch.blockedAt !== undefined ? patch.blockedAt : row.blocked_at,
      selfHighWater: patch.selfHighWater ?? row.self_high_water,
      forgottenSelfLength:
        patch.forgottenSelfLength !== undefined
          ? patch.forgottenSelfLength
          : row.forgotten_self_length,
      forgottenPeerLength:
        patch.forgottenPeerLength !== undefined
          ? patch.forgottenPeerLength
          : row.forgotten_peer_length,
      removedAt: patch.removedAt !== undefined ? patch.removedAt : row.removed_at,
      retainUntil: patch.retainUntil !== undefined ? patch.retainUntil : row.retain_until,
      forgetCut: patch.forgetCut !== undefined ? patch.forgetCut : row.forget_cut,
    });
  }

  #emitir(topic: string, data: Readonly<Record<string, unknown>>): void {
    this.#onEvent({ topic, data });
  }
}
