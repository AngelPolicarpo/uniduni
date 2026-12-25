// `corestore` — L0. Ciclo de vida dos cores (§4).
//
// O contrato completo deste módulo — *"namespaces determinísticos"* (§5.3), integração com
// `manifest`, blobs — depende de `manifest` (L0) e de seções que a fase 2 ainda não abre
// (G2 fecha reprojeção+participação+chaves). A fase 2 entregou a **leitura**; a fase 3
// acrescenta a porta de append usada pelo `communityHost`, sem mover a decisão para L0.
//
// Nenhuma decisão sobre **o que** appendar mora aqui (§4, "Não pode: decidir o que
// appendar"). A escrita é exposta apenas como uma porta para `communityHost`; a decisão
// continua em L2.

import Hypercore from 'hypercore';
import sodium from 'sodium-native';

export type CoreHandle = {
  /** Chave pública do core — o `communityId` em hex (§6.2). */
  readonly key: Buffer;
  /**
   * §14.1 — o tópico DHT do log é `discoveryKey(coreKey)`. Opcional porque um `CoreHandle`
   * pode vir de memória (teste, réplica sintética): sem ele não há o que anunciar na DHT, e
   * quem transporta recusa por falta de tópico em vez de inventar um.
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
   * partir da marca de esquecimento (§31.19 regra 1).
   */
  download?(start?: number): void;
  /**
   * §13.4 — pede uma faixa de blocos e resolve quando ela chega (replicação real). É a
   * forma que o download de anexos usa sobre o core de blobs do autor. Opcional como as
   * demais: cabo de memória (teste) não tem o que pedir.
   */
  downloadRange?(startBlock: number, endBlock: number): Promise<void>;
  /**
   * §13.4 passo 4 — bitfield local e bitfield remoto por par, na faixa **inclusiva**. É o
   * que separa `blob.progress`/`blob.peerLost` de estimativa: "quantos blocos tenho" e
   * "quem anuncia ter a faixa". Opcional pelo mesmo motivo que `replicate`.
   */
  rangeStatus?(startBlock: number, endBlock: number): Promise<{ blocksHave: number; peers: string[] }>;
  /**
   * §18.7 passo 2 — quantos pares replicando este core têm o log **contíguo** até `head`.
   * Opcional pelo mesmo motivo das demais: cabo de memória (teste) não tem par nenhum, e a
   * barreira degrada para o orçamento, que é o desfecho que a spec já prevê.
   */
  replicationConfirmations?(head: number): number;
  /**
   * O maior comprimento contíguo replicado por pares (ou guardado no cabeçalho do core).
   * Em DM (§31.11), atesta até onde o par já replicou o meu log de forma contígua.
   */
  remoteContiguousLength?(): number;
  /**
   * §31.13 (B57, §103.1) — o comprimento do log que cada par replicando este core disse ter,
   * contado só depois do primeiro `sync` dele e só na mesma fork. Vazio quando nenhum par
   * disse ainda: é o "houve contato" da saída de `desynced`. Opcional como as demais: cabo
   * de memória (teste) não tem par nenhum.
   */
  remoteLengths?(): number[];
  /**
   * §5.5 (emenda de 2026-12-25) — o mesmo que `remoteLengths`, dizendo QUEM disse. O host que
   * restaurou o backup precisa saber quais membros já ouviu, e não só o maior número.
   */
  remotePeers?(): ParDoLog[];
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

/** Um par que já disse ter `length` registros deste core (§5.5, §31.13). */
export type ParDoLog = { readonly keyHex: string; readonly length: number };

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
  return paresQueDisseram(core).map((peer) => peer.remoteLength);
}

function paresQueDisseram<P extends { readonly remoteSynced: boolean; readonly remoteFork: number }>(core: {
  readonly closed: boolean;
  readonly fork: number;
  readonly peers: readonly P[];
}): P[] {
  if (core.closed) return [];
  return core.peers.filter((peer) => peer.remoteSynced && peer.remoteFork === core.fork);
}

/**
 * Esperas entre tentativas de reabrir depois do conflito — o armazenamento pode estar fechando.
 * A última se repete até a reabertura dar certo ou quem usa o cabo o fechar: desistir deixava o
 * cabo apontando para um core fechado e o conflito sem aviso, e o fork passava sem marca.
 */
const ESPERAS_DE_REABERTURA_MS = [0, 50, 250, 1_000] as const;

/**
 * O cabo de L0 sobre um `Hypercore`. Exportado para a suíte montá-lo com uma fábrica de
 * reabertura controlada (`test/fork-hypercore.test.ts`); o produto o recebe de `openCore`,
 * `createCore` e `openWritableCore`.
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

  constructor(core: Hypercore, abrir: (() => Promise<Hypercore>) | null = null) {
    this.#core = core;
    this.#abrir = abrir;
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
        await novo.close().catch(() => {});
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

  download(start = 0): void {
    this.#core.download({ start, end: -1, linear: true });
  }

  async downloadRange(startBlock: number, endBlock: number): Promise<void> {
    // Contrato da porta é INCLUSIVO nos dois extremos (§13.4); a faixa do hypercore é
    // meio-aberta (`toLength = end − start`): pedir `end` tal qual deixaria o último bloco
    // de fora — e `done()` resolveria sem ele.
    const req = this.#core.download({ start: startBlock, end: endBlock + 1 });
    await req.done();
  }

  get length(): number {
    return this.#core.length;
  }

  async get(seq: number): Promise<Uint8Array | null> {
    return this.#core.get(seq, { wait: false });
  }

  /**
   * §18.7 passo 2 — quantos PARES têm o log contíguo até a cabeça. A barreira de saída do
   * host espera por isto, e não por sinal local nenhum: "a op está no meu disco" e "a op
   * sobreviveu a esta máquina desligar" são afirmações diferentes.
   *
   * Não é sinal novo no fio. O `replicator` do hypercore já mantém, por par, o bitfield do
   * que ele anunciou ter; `remoteContiguousLength` é a leitura desse bitfield. Perguntar de
   * novo por RPC seria duplicar o que o protocolo de replicação já diz.
   */
  replicationConfirmations(head: number): number {
    let n = 0;
    for (const peer of this.#core.peers) {
      if (peer.remotePublicKey === null) continue;
      if (peer.remoteContiguousLength >= head) n++;
    }
    return n;
  }

  remoteContiguousLength(): number {
    let max = this.#core.remoteContiguousLength;
    for (const peer of this.#core.peers) {
      if (peer.remotePublicKey === null) continue;
      if (peer.remoteContiguousLength > max) max = peer.remoteContiguousLength;
    }
    return max;
  }

  remoteLengths(): number[] {
    return comprimentosDosPares(this.#core);
  }

  remotePeers(): ParDoLog[] {
    const out: ParDoLog[] = [];
    for (const peer of paresQueDisseram(this.#core)) {
      if (peer.remotePublicKey === null) continue;
      out.push({ keyHex: Buffer.from(peer.remotePublicKey).toString('hex'), length: peer.remoteLength });
    }
    return out;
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
    let blocksHave = 0;
    for (let i = startBlock; i <= endBlock; i++) {
      if (await this.#core.has(i, i + 1)) blocksHave += 1;
    }
    const peers: string[] = [];
    for (const peer of this.#core.peers) {
      const chave = peer.remotePublicKey;
      if (chave === null) continue;
      let temTudo = true;
      for (let i = startBlock; i <= endBlock && temTudo; i++) temTudo = peer._remoteHasBlock(i);
      if (temTudo) peers.push(Buffer.from(chave).toString('hex'));
    }
    return { blocksHave, peers };
  }

  /** §13.5/§22.4 — `core.clear` do hypercore; a convenção inclusiva vira meio-aberta aqui. */
  async clear(startBlock: number, endBlock: number): Promise<void> {
    await this.#core.clear(startBlock, endBlock + 1);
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
    await this.#core.close();
  }

  async append(blocks: readonly Uint8Array[]): Promise<void> {
    // Hypercore aceita o lote em runtime; o vendor.d.ts mantém a assinatura escalar da API.
    await this.#core.append(blocks as unknown as Uint8Array);
  }
}

/**
 * Abre (ou cria) o core da comunidade em `storagePath` e devolve o cabo de leitura.
 *
 * `storagePath` é o diretório do core, não o diretório de dados: a derivação de caminho a
 * partir de `<userData>/p2p/cores/` (§10.1) e dos namespaces de §5.3 é parte do ciclo de
 * vida completo, que entra com `manifest` na fase 3.
 */
export async function openCore(storagePath: string, key?: Buffer): Promise<CoreHandle> {
  const abrir = async (): Promise<Hypercore> => {
    const core = new Hypercore(storagePath, key !== undefined ? { key } : undefined);
    await core.ready();
    return core;
  };
  return new CoreHandleImpl(await abrir(), abrir);
}

/** Cria um core novo com par de chaves determinado — o caso de teste e do host de gênese. */
export async function createCore(
  storagePath: string,
  keyPair: { publicKey: Buffer; secretKey: Buffer },
): Promise<WritableCoreHandle> {
  const abrir = async (): Promise<Hypercore> => {
    const core = new Hypercore(storagePath, { key: keyPair.publicKey, keyPair, compat: true });
    await core.ready();
    return core;
  };
  return new CoreHandleImpl(await abrir(), abrir);
}

/** Abre um core existente com a chave de escrita do host. */
export async function openWritableCore(
  storagePath: string,
  keyPair: { publicKey: Buffer; secretKey: Buffer },
): Promise<WritableCoreHandle> {
  const abrir = async (): Promise<Hypercore> => {
    const core = new Hypercore(storagePath, { key: keyPair.publicKey, keyPair, compat: true });
    await core.ready();
    return core;
  };
  return new CoreHandleImpl(await abrir(), abrir);
}

/**
 * §5.3 — namespaces determinísticos. As duas chaves de uma comunidade saem do
 * `communitySeed` por domínio separado, e é isso que torna a comunidade **recuperável**:
 * quem tem a semente (o host no `manifest`, o sucessor pelo escrow de §18.8) reconstrói o
 * par de escrita do log sem depender de estado local nenhum.
 *
 *   logKeyPair   = keyPairFromSeed(BLAKE2b('ns/log/1'   ‖ communitySeed))
 *   blobsKeyPair = keyPairFromSeed(BLAKE2b('ns/blobs/1' ‖ communitySeed))
 *
 * Derivar chave é ciclo de vida de core, não decisão de conteúdo: nada aqui decide o que
 * appendar (§4).
 */
export function deriveCommunityKeyPairs(communitySeed: Buffer): {
  readonly log: { readonly publicKey: Buffer; readonly secretKey: Buffer };
  readonly blobs: { readonly publicKey: Buffer; readonly secretKey: Buffer };
} {
  if (communitySeed.length !== 32) throw new Error('communitySeed deve ter 32 bytes');
  const derive = (domain: string) => {
    const seed = Buffer.allocUnsafe(sodium.crypto_sign_SEEDBYTES);
    sodium.crypto_generichash_batch(seed, [Buffer.from(domain, 'utf8'), communitySeed]);
    const publicKey = Buffer.alloc(sodium.crypto_sign_PUBLICKEYBYTES);
    const secretKey = Buffer.alloc(sodium.crypto_sign_SECRETKEYBYTES);
    sodium.crypto_sign_seed_keypair(publicKey, secretKey, seed);
    seed.fill(0);
    return { publicKey, secretKey };
  };
  return { log: derive('ns/log/1'), blobs: derive('ns/blobs/1') };
}

/**
 * §31.3 — o core de DM de **um** lado da conversa:
 *
 *   dmCoreSeed   = BLAKE2b-256('ns/dm/1' ‖ identitySeed ‖ conversationId)
 *   (dmPk, dmSk) = ed25519_keypair_from_seed(dmCoreSeed)
 *
 * Mora aqui pelo mesmo argumento de `deriveCommunityKeyPairs`: derivar chave é **ciclo de
 * vida de core**, não decisão de conteúdo (§4). E é o que faz valer a regra 1 de §31.3 —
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
 * §5.2 `'ns/hostturn/1'` (emenda de 2026-08-23) — segredo do serviço TURN desta instalação,
 * por comunidade hospedeira (§17.3). Mesma disciplina das derivações de cima: BLAKE2b via
 * sodium, e não `node:crypto` — o build do Electron não tem `blake2b512` no seu OpenSSL
 * ("Digest method not supported", achado do smoke de §59), e a canônica da tabela de §5.2 é
 * a de 32 bytes que todo o resto do código usa. A entrada (`dataKey`) é da composição; o
 * segredo nunca sai do processo núcleo.
 */
export function hostTurnSecretFrom(dataKey: Buffer, communityId: string): Buffer {
  const out = Buffer.allocUnsafe(32);
  sodium.crypto_generichash_batch(out, [Buffer.from('ns/hostturn/1', 'utf8'), dataKey, Buffer.from(communityId, 'utf8')]);
  return out;
}

/**
 * §5.2 `'ns/dmturn/1'` — segredo do serviço TURN desta instalação **por conversa direta**
 * (§31.15):
 *
 *   dmTurnSecret = BLAKE2b-256('ns/dmturn/1' ‖ dataKey ‖ conversationId)
 *
 * É o irmão exato de `hostTurnSecretFrom`, com o `conversationId` no lugar do `communityId` —
 * a mesma substituição que §31.14 fez no escopo de blob. E é a única peça de §17.3 que a
 * conversa direta **troca** em vez de reutilizar: o `'turn-cred/1'` e o TTL continuam os
 * mesmos, porque o que muda é de quem é o segredo, não como a credencial é feita.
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
