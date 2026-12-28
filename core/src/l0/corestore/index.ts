// `corestore` — L0. Ciclo de vida dos cores (§4).
//
// Os cores que têm **um** escritor e são lidos por fora da ordem da comunidade: os dois lados de uma conversa direta
// (§31.3) e os de anexos (§13.1). Os cores de uma comunidade são da peça de ordem (`l2/consenso`).
//
// Nenhuma decisão sobre **o que** appendar mora aqui (§4, "Não pode: decidir o que appendar"): a escrita é só uma porta.

import Hypercore from 'hypercore';
import sodium from 'sodium-native';

export type CoreHandle = {
  /** Chave pública do core. */
  readonly key: Buffer;
  /**
   * §14.1 — o que o nomeia num mux sem dizer a chave. Opcional porque um `CoreHandle` pode vir
   * de memória (teste, réplica sintética).
   */
  readonly discoveryKey?: Buffer;
  readonly length: number;
  /** Bloco `seq`; `null` quando ainda não disponível (replicação em curso, §10.5). */
  get(seq: number): Promise<Uint8Array | null>;
  /** §10.5 passo 6 — reage a `append`. Devolve o desregistro. */
  onAppend(listener: () => void): () => void;
  /**
   * §14.1 — entra na replicação sobre um `Protomux` já montado no stream do Hyperswarm.
   * Opcional pela mesma razão que `discoveryKey`. O argumento é opaco de propósito: L0 não
   * declara o transporte, e quem monta o grafo passa o mux (§4).
   */
  replicate?(mux: unknown): void;
  /**
   * §14.3(1)/§18.1 (emenda de 2026-12-07) — tira o core do mux: fecha o canal do hypercore
   * nele e desfaz o registro que deixaria o par reabri-lo. É a revogação que faltava a
   * `replicate` — o canal RPC fechava no ban, e o log e os blobs continuavam fluindo pela
   * mesma conexão enquanto ela vivesse. Um `replicate` depois volta a ligar.
   */
  unreplicate?(mux: unknown): void;
  /**
   * §14.2 — pede a faixa inteira do log em background. O hypercore é esparso: replicar o
   * canal não baixa bloco nenhum, e o projector pararia no primeiro buraco (§10.5 passo 6)
   * esperando um `append` que nunca viria. Opcional pelo mesmo motivo que `replicate`.
   *
   * `start` (default 0) é de onde pedir: uma conversa direta esquecida e retomada pede só a
   * partir da marca de esquecimento (§31.19 regra 1). O pedido vale para o que ainda vai ser escrito, e o sinal o desfaz.
   */
  download?(start?: number, sinal?: AbortSignal): void;
  /**
   * §13.4 — pede uma faixa de blocos e resolve quando ela chega (replicação real). É a
   * forma que o download de anexos usa sobre o core de blobs do autor. O sinal desfaz o
   * pedido: sem isso ele continuaria valendo, e baixando, depois de quem pediu desistir.
   * Opcional como as demais: cabo de memória (teste) não tem o que pedir.
   */
  downloadRange?(startBlock: number, endBlock: number, sinal?: AbortSignal): Promise<void>;
  /**
   * §13.4 passo 4 — bitfield local e bitfield remoto por par, na faixa **inclusiva**. É o
   * que separa `blob.progress`/`blob.peerLost` de estimativa: "quantos blocos tenho" e
   * "quem anuncia ter a faixa". Opcional pelo mesmo motivo que `replicate`.
   */
  rangeStatus?(startBlock: number, endBlock: number): Promise<{ blocksHave: number; peers: string[] }>;
  /**
   * §31.13 (B57, §103.1) — o comprimento do log que cada par replicando este core disse ter,
   * contado só depois do primeiro `sync` dele e só na mesma fork. Vazio quando nenhum par
   * disse ainda: é o "houve contato" da saída de `desynced`. Opcional como as demais: cabo
   * de memória (teste) não tem par nenhum.
   */
  remoteLengths?(): number[];
  /**
   * Notifica quando o progresso de replicação avançar (ex: novo bloco contíguo anunciado pelo par ou upload).
   * Devolve o desregistro.
   */
  onReplicationProgress?(listener: () => void): () => void;
  /**
   * §13.5/§22.4 — libera os blocos LOCAIS da faixa **inclusiva** (`core.clear`). O dado
   * continua na rede para quem o tiver; aqui só o disco deste nó sai. Opcional como as
   * demais: cabo de memória (teste) não tem bitfield para podar.
   */
  clear?(startBlock: number, endBlock: number): Promise<void>;
  /**
   * §18.9 (emenda de 2026-12-02, B70) — o hypercore achou duas assinaturas válidas para o
   * mesmo comprimento: o fork de L-4. Ele fecha todas as sessões do core logo depois de
   * avisar; este cabo **reabre** o core no mesmo caminho e só então chama o ouvinte, com o
   * cabo já utilizável. Decidir o que o fork significa (marcar, parar de escrever, seguir) não
   * é daqui (§4). Opcional como as demais: cabo de memória não tem com quem divergir.
   */
  onConflict?(listener: (ev: { readonly length: number }) => void): () => void;
  close(): Promise<void>;
};

export type WritableCoreHandle = CoreHandle & {
  /** §11.5 — um append recebe o grupo inteiro; a resolução é a barreira (§10.7.1). */
  append(blocks: readonly Uint8Array[]): Promise<void>;
};

type Ouvinte = {
  readonly event: 'append' | 'download' | 'upload' | 'remote-contiguous-length';
  readonly fn: (...args: unknown[]) => void;
};

/**
 * §31.13 (B57, §103.1) — o que cada par disse ter do log, para `remoteLengths`. Antes do
 * primeiro `sync` o par já está na lista do replicator (o canal abriu) com `remoteLength` zero,
 * e contá-lo ali seria ler "o par não tem nada" de quem ainda não disse nada — a saída de
 * `desynced` concluiria `inexistente` e baixaria a marca abaixo do que ele tem. De outra fork, o
 * comprimento não se compara com o daqui.
 */
export function comprimentosDosPares(core: {
  readonly closed: boolean;
  readonly fork: number;
  readonly peers: ReadonlyArray<{ readonly remoteSynced: boolean; readonly remoteFork: number; readonly remoteLength: number }>;
}): number[] {
  if (core.closed) return [];
  return core.peers.filter((peer) => peer.remoteSynced && peer.remoteFork === core.fork).map((peer) => peer.remoteLength);
}

/**
 * Esperas entre tentativas de reabrir depois do conflito — o armazenamento pode estar fechando.
 * A última se repete até a reabertura dar certo ou quem usa o cabo o fechar: desistir deixava o
 * cabo apontando para um core fechado e o conflito sem aviso, e o fork passava sem marca.
 */
const ESPERAS_DE_REABERTURA_MS = [0, 50, 250, 1_000] as const;

/**
 * O cabo de L0 sobre um `Hypercore`. Quem o monta é a `Loja` (`loja.ts`); a suíte, com uma fábrica de
 * reabertura controlada (`test/fork-hypercore.test.ts`).
 */
/** O canal que o hypercore abre num mux, visto pelo que a revogação precisa dele. */
type CanalDoMux = { readonly protocol?: string; readonly id?: Uint8Array | null; close(): void };

/**
 * Tira um core de um `Protomux`: o registro (`pair`) que deixaria o par reabrir o canal sai, e
 * o canal aberto fecha. O hypercore não tem isto em API pública; `detachFrom` do replicador é
 * o que ele mesmo usa ao se destruir, e o fechamento do canal é o do `protomux`, que é público.
 */
function desligarDoMux(core: Hypercore, mux: unknown): void {
  const dk = core.discoveryKey;
  const replicador = (core as unknown as { core?: { replicator?: { detachFrom?(m: unknown): void } } }).core?.replicator;
  replicador?.detachFrom?.(mux);
  if (dk === null || dk === undefined || typeof (mux as Iterable<unknown>)[Symbol.iterator] !== 'function') return;
  for (const canal of [...(mux as Iterable<CanalDoMux>)]) {
    if (canal.protocol !== 'hypercore/alpha' || canal.id === null || canal.id === undefined) continue;
    if (Buffer.from(canal.id).equals(Buffer.from(dk))) canal.close();
  }
}

export class CoreHandleImpl implements WritableCoreHandle {
  #core: Hypercore;
  /** Abre de novo o MESMO core, com as mesmas opções — é o que permite sobreviver ao fork. */
  readonly #abrir: (() => Promise<Hypercore>) | null;
  readonly #fecha: (core: Hypercore) => Promise<void>;
  readonly #apagou: () => void;
  /**
   * Ouvintes registrados por quem usa o cabo. Vivem aqui, e não só no `Hypercore`, porque o
   * conflito troca o objeto de baixo: sem o registro, quem ouvia `append` ficaria surdo
   * depois da reabertura.
   */
  readonly #ouvintes = new Set<Ouvinte>();
  readonly #aoConflito = new Set<(ev: { readonly length: number }) => void>();
  #conflitoEm: number | null = null;
  #fechadoPorQuemUsa = false;
  /** A reabertura em curso depois de um conflito — `close` espera por ela. */
  #reabrindo: Promise<void> | null = null;

  constructor(
    core: Hypercore,
    abrir: (() => Promise<Hypercore>) | null = null,
    /** Como se fecha, se não é só isso, e quem quer saber que se apagou algo. */
    loja: { fecha?(core: Hypercore): Promise<void>; apagou?(): void } = {},
  ) {
    this.#core = core;
    this.#abrir = abrir;
    this.#fecha = loja.fecha ?? ((c) => c.close());
    this.#apagou = loja.apagou ?? (() => {});
    this.#vigiar(core);
  }

  /**
   * O `conflict` vem antes do `close` que o hypercore provoca em todas as sessões. Ouvir
   * `conflict` registra a sessão como monitor, que é a condição para o evento chegar.
   */
  #vigiar(core: Hypercore): void {
    core.on('conflict', (length: number) => {
      this.#conflitoEm = length;
    });
    core.on('close', () => {
      if (this.#conflitoEm === null || this.#fechadoPorQuemUsa) return;
      const length = this.#conflitoEm;
      this.#conflitoEm = null;
      this.#reabrindo = this.#reabrir(length).finally(() => {
        this.#reabrindo = null;
      });
    });
  }

  async #reabrir(length: number): Promise<void> {
    if (this.#abrir === null) return;
    for (let tentativa = 0; ; tentativa++) {
      const espera = ESPERAS_DE_REABERTURA_MS[Math.min(tentativa, ESPERAS_DE_REABERTURA_MS.length - 1)]!;
      if (espera > 0) await new Promise((r) => setTimeout(r, espera));
      if (this.#fechadoPorQuemUsa) return;
      let novo: Hypercore;
      try {
        novo = await this.#abrir();
      } catch {
        continue;
      }
      if (this.#fechadoPorQuemUsa) {
        await this.#fecha(novo).catch(() => {});
        return;
      }
      this.#core = novo;
      this.#vigiar(novo);
      for (const o of this.#ouvintes) novo.on(o.event, o.fn);
      for (const cb of [...this.#aoConflito]) cb({ length });
      return;
    }
  }

  #ouvir(event: Ouvinte['event'], fn: (...args: unknown[]) => void): () => void {
    const o: Ouvinte = { event, fn };
    this.#ouvintes.add(o);
    this.#core.on(event, fn);
    return () => {
      this.#ouvintes.delete(o);
      this.#core.off(event, fn);
    };
  }

  onConflict(listener: (ev: { readonly length: number }) => void): () => void {
    this.#aoConflito.add(listener);
    return () => {
      this.#aoConflito.delete(listener);
    };
  }

  get key(): Buffer {
    const k = this.#core.key;
    if (k === null) throw new Error('core sem chave — não deveria estar pronto');
    return Buffer.from(k);
  }

  get discoveryKey(): Buffer {
    const d = this.#core.discoveryKey;
    if (d === null) throw new Error('core sem discoveryKey — não deveria estar pronto');
    return Buffer.from(d);
  }

  replicate(mux: unknown): void {
    this.#core.replicate(mux);
  }

  unreplicate(mux: unknown): void {
    desligarDoMux(this.#core, mux);
  }

  download(start = 0, sinal?: AbortSignal): void {
    const req = this.#core.download({ start, end: -1, linear: true });
    sinal?.addEventListener('abort', () => { req.destroy(); }, { once: true });
  }

  async downloadRange(startBlock: number, endBlock: number, sinal?: AbortSignal): Promise<void> {
    // Contrato da porta é INCLUSIVO nos dois extremos (§13.4); a faixa do hypercore é
    // meio-aberta (`toLength = end − start`): pedir `end` tal qual deixaria o último bloco
    // de fora — e `done()` resolveria sem ele.
    const req = this.#core.download({ start: startBlock, end: endBlock + 1 });
    const desfaz = (): void => { req.destroy(); };
    sinal?.addEventListener('abort', desfaz, { once: true });
    try {
      await req.done();
    } finally {
      sinal?.removeEventListener('abort', desfaz);
    }
  }

  get length(): number {
    return this.#core.length;
  }

  async get(seq: number): Promise<Uint8Array | null> {
    return this.#core.get(seq, { wait: false });
  }

  remoteLengths(): number[] {
    return comprimentosDosPares(this.#core);
  }

  onReplicationProgress(listener: () => void): () => void {
    const offRcl = this.#ouvir('remote-contiguous-length', () => listener());
    const offUpload = this.#ouvir('upload', () => listener());
    return () => {
      offRcl();
      offUpload();
    };
  }

  /**
   * §13.4 passo 4 — quantos blocos da faixa **inclusiva** já estão locais e quais pares
   * anunciam ter a faixa inteira. Dado real: o bitfield local do core e o bitfield remoto
   * que o replicator mantém por par. A tradução da convenção (inclusiva aqui, meio-aberta
   * no vendor) é desta fronteira, como em `downloadRange`.
   */
  async rangeStatus(startBlock: number, endBlock: number): Promise<{ blocksHave: number; peers: string[] }> {
    // Isto roda duas vezes por segundo durante o download, e um arquivo grande tem centenas de milhares de blocos: nada
    // aqui pode olhar um por um.
    const { bitfield } = this.#core.core;
    const peers = this.#core.peers.flatMap((p) => {
      const falta = p.remoteBitfield.findFirst(false, Math.max(startBlock, p._remoteContiguousLength));
      return p.remotePublicKey !== null && (falta === -1 || falta > endBlock) ? [Buffer.from(p.remotePublicKey).toString('hex')] : [];
    });
    return { blocksHave: bitfield.countSet(startBlock, endBlock + 1 - startBlock), peers };
  }

  /** §13.5/§22.4 — `core.clear` do hypercore; a convenção inclusiva vira meio-aberta aqui. */
  async clear(startBlock: number, endBlock: number): Promise<void> {
    await this.#core.clear(startBlock, endBlock + 1);
    this.#apagou();
  }

  /**
   * §10.5 passo 6. Para o **escritor**, `append` é o evento: o bloco existe e é legível no
   * mesmo instante. Para uma **réplica** as duas coisas se separam — `append` é o anúncio do
   * comprimento novo, e `download` é quando o bloco fica legível. O projector para no
   * primeiro buraco e espera um sinal (§10.5); se o sinal fosse só `append`, um log que
   * chega inteiro de uma vez ficaria projetado até o primeiro bloco ausente e nunca mais
   * seria retomado. Os dois eventos entram aqui, coalescidos numa microtask porque um lote
   * de replicação dispara `download` por bloco.
   */
  onAppend(listener: () => void): () => void {
    let agendado = false;
    const notificar = (): void => {
      if (agendado) return;
      agendado = true;
      queueMicrotask(() => {
        agendado = false;
        listener();
      });
    };
    const offAppend = this.#ouvir('append', notificar);
    const offDownload = this.#ouvir('download', notificar);
    return () => {
      offAppend();
      offDownload();
    };
  }

  async close(): Promise<void> {
    this.#fechadoPorQuemUsa = true;
    // Uma reabertura em curso está abrindo um core novo no mesmo diretório. Sem esperá-la,
    // `close` voltava com ele ainda abrindo, e quem fecha para apagar o diretório — excluir a
    // cópia bifurcada, `dm.forget`, o fim de um teste — disputava com a abertura: arquivos
    // recriados no meio da remoção (`ENOTEMPTY`) e um core aberto sem dono. A reabertura vê a
    // marca e fecha o que abriu.
    await this.#reabrindo;
    await this.#fecha(this.#core);
  }

  async append(blocks: readonly Uint8Array[]): Promise<void> {
    // Hypercore aceita o lote em runtime; o vendor.d.ts mantém a assinatura escalar da API.
    await this.#core.append(blocks as unknown as Uint8Array);
  }
}

/**
 * §31.3 — o core de DM de **um** lado da conversa:
 *
 *   dmCoreSeed   = BLAKE2b-256('ns/dm/1' ‖ identitySeed ‖ conversationId)
 *   (dmPk, dmSk) = ed25519_keypair_from_seed(dmCoreSeed)
 *
 * Mora aqui porque derivar chave é **ciclo de vida de core**, não decisão de conteúdo (§4). E é
 * o que faz valer a regra 1 de §31.3 —
 * quem restaura a identidade pelo backup de §5.5 recupera a própria metade de toda conversa,
 * sem que o backup carregue um campo novo.
 *
 * O par **não** deriva este core (§31.3 regra 2): ele aprende só a `publicKey`, pelo
 * handshake de §31.8, e a confere contra `dmCorePossessionHash`. Dois escritores no mesmo
 * core seriam fork (§18.9).
 *
 * `conversationId` entra como os **32 bytes** de §31.2, não como o hex64 do IPC — a mesma
 * convenção de `dmNonce` e `dmContentKey`.
 */
export function deriveDmCoreKeyPair(
  identitySeed: Buffer,
  conversationId: Buffer,
): { readonly publicKey: Buffer; readonly secretKey: Buffer; readonly seed: Buffer } {
  if (identitySeed.length !== sodium.crypto_sign_SEEDBYTES) {
    throw new Error('identitySeed deve ter 32 bytes');
  }
  if (conversationId.length !== 32) throw new Error('conversationId deve ter 32 bytes');
  const seed = Buffer.allocUnsafe(sodium.crypto_sign_SEEDBYTES);
  sodium.crypto_generichash_batch(seed, [
    Buffer.from('ns/dm/1', 'utf8'),
    identitySeed,
    conversationId,
  ]);
  const publicKey = Buffer.alloc(sodium.crypto_sign_PUBLICKEYBYTES);
  const secretKey = Buffer.alloc(sodium.crypto_sign_SECRETKEYBYTES);
  sodium.crypto_sign_seed_keypair(publicKey, secretKey, seed);
  return { publicKey, secretKey, seed };
}

/**
 * §31.3 / §31.14 — o core de **blobs** de DM de um lado da conversa:
 *
 *   dmBlobsSeed  = BLAKE2b-256('ns/dmblobs/1' ‖ identitySeed ‖ conversationId)
 *   (pk, sk)     = ed25519_keypair_from_seed(dmBlobsSeed)
 *
 * Um core de blobs **por conversa**, e não por identidade, pela razão de §31.1: escopo de
 * replicação = escopo de confidencialidade. Um core só para todas as conversas faria o
 * tópico de descoberta de §13.4 ligar entre si pessoas que não têm relação nenhuma — quem
 * baixa um anexo meu numa conversa passaria a anunciar interesse no mesmo core que serve
 * outra.
 *
 * Mora ao lado de `deriveDmCoreKeyPair` pelo mesmo argumento que aquele já faz: derivar
 * chave é **ciclo de vida de core**, não decisão de conteúdo (§4). E é o irmão de
 * `deriveMemberBlobsSeed` de §13.1 — mesma forma, domínio trocado, `conversationId` no
 * lugar do `communityId`.
 *
 * `conversationId` entra como os **32 bytes** de §31.2, a mesma convenção de `dmNonce`,
 * `dmContentKey` e `deriveDmCoreKeyPair`.
 */
export function deriveDmBlobsKeyPair(
  identitySeed: Buffer,
  conversationId: Buffer,
): { readonly publicKey: Buffer; readonly secretKey: Buffer; readonly seed: Buffer } {
  if (identitySeed.length !== sodium.crypto_sign_SEEDBYTES) {
    throw new Error('identitySeed deve ter 32 bytes');
  }
  if (conversationId.length !== 32) throw new Error('conversationId deve ter 32 bytes');
  const seed = Buffer.allocUnsafe(sodium.crypto_sign_SEEDBYTES);
  sodium.crypto_generichash_batch(seed, [
    Buffer.from('ns/dmblobs/1', 'utf8'),
    identitySeed,
    conversationId,
  ]);
  const publicKey = Buffer.alloc(sodium.crypto_sign_PUBLICKEYBYTES);
  const secretKey = Buffer.alloc(sodium.crypto_sign_SECRETKEYBYTES);
  sodium.crypto_sign_seed_keypair(publicKey, secretKey, seed);
  return { publicKey, secretKey, seed };
}

/**
 * §5.2 `'ns/dmturn/1'` — segredo do serviço TURN desta instalação **por conversa direta**
 * (§31.15):
 *
 *   dmTurnSecret = BLAKE2b-256('ns/dmturn/1' ‖ dataKey ‖ conversationId)
 *
 * Numa comunidade o segredo sai da chave dela, e todos os membros o sabem. Aqui cada lado tem o
 * seu: BLAKE2b via sodium, e não `node:crypto` — o build do Electron não tem `blake2b512` no seu
 * OpenSSL ("Digest method not supported", achado do smoke de §59).
 *
 * Por conversa, e não por instalação: um segredo único faria a credencial que eu emito para
 * um par valer contra o serviço que eu presto a outro. O escopo do segredo é o escopo do
 * serviço, e numa DM ele é a conversa (§31.1).
 *
 * O serviço é **simétrico** (§31.15): cada lado deriva o próprio segredo com a própria
 * `dataKey`, e é por isso que a credencial que eu uso contra o TURN do par **não** é
 * derivável aqui — ela chega dele, pelo `p2p-dm/1`.
 */
export function dmTurnSecretFrom(dataKey: Buffer, conversationId: string): Buffer {
  const out = Buffer.allocUnsafe(32);
  sodium.crypto_generichash_batch(out, [
    Buffer.from('ns/dmturn/1', 'utf8'),
    dataKey,
    Buffer.from(conversationId, 'utf8'),
  ]);
  return out;
}
