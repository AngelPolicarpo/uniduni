// Tipagem estreita das dependências nativas que o núcleo usa. Declara só o que é chamado —
// um `any` global esconderia exatamente os erros de tamanho de buffer que a criptografia de
// §5.1 não perdoa.

declare module 'sodium-native' {
  /**
   * BLAKE2b sobre a concatenação de `parts`. O comprimento da saída é o de `out`:
   * 32 bytes para BLAKE2b-256, 16 para BLAKE2b-128 (§5.1). O parâmetro de comprimento faz
   * parte do bloco de parâmetros do BLAKE2b — truncar um digest de 64 bytes **não** produz
   * o mesmo valor.
   */
  export function crypto_generichash_batch(out: Buffer, parts: Uint8Array[]): void;
  export function crypto_generichash(out: Buffer, input: Uint8Array, key?: Uint8Array): void;

  /**
   * BLAKE2b incremental — usado pelo `blob.stage` (§13.2 passo 5) desde que a cota por
   * membro saiu (§13.8, 2026-09-04) e o arquivo deixou de caber na RAM por definição.
   * `outlen` entra no bloco de parâmetros: `init` com 32 é o mesmo digest que
   * `crypto_generichash_batch` sobre as mesmas partes.
   */
  export const crypto_generichash_STATEBYTES: number;
  export function crypto_generichash_init(state: Buffer, key: Uint8Array | null, outlen: number): void;
  export function crypto_generichash_update(state: Buffer, input: Uint8Array): void;
  export function crypto_generichash_final(state: Buffer, out: Buffer): void;

  export function randombytes_buf(out: Buffer): void;
  export function sodium_memzero(buf: Buffer): void;

  export const crypto_sign_PUBLICKEYBYTES: number;
  export const crypto_sign_SECRETKEYBYTES: number;
  export const crypto_sign_BYTES: number;
  export const crypto_sign_SEEDBYTES: number;
  export function crypto_sign_seed_keypair(pk: Buffer, sk: Buffer, seed: Uint8Array): void;
  export function crypto_sign_detached(sig: Buffer, message: Uint8Array, sk: Uint8Array): void;
  export function crypto_sign_verify_detached(
    sig: Uint8Array,
    message: Uint8Array,
    pk: Uint8Array,
  ): boolean;

  // ── Ed25519 → X25519 (§31.3, a chave compartilhada da conversa direta) ──────────────
  export const crypto_box_PUBLICKEYBYTES: number;
  export const crypto_box_SECRETKEYBYTES: number;
  export function crypto_sign_ed25519_pk_to_curve25519(curvePk: Buffer, edPk: Uint8Array): number;
  export function crypto_sign_ed25519_sk_to_curve25519(curveSk: Buffer, edSk: Uint8Array): number;

  // ── X25519 cru (§31.3 `dmShared`) — o segredo compartilhado dos dois lados da conversa ──
  export const crypto_scalarmult_BYTES: number;
  export const crypto_scalarmult_SCALARBYTES: number;
  /** `q = n · p`. Simétrico: `scalarmult(sk_A, pk_B) === scalarmult(sk_B, pk_A)`. */
  export function crypto_scalarmult(q: Buffer, n: Uint8Array, p: Uint8Array): void;


  export const crypto_aead_xchacha20poly1305_ietf_KEYBYTES: number;
  export const crypto_aead_xchacha20poly1305_ietf_NPUBBYTES: number;
  export const crypto_aead_xchacha20poly1305_ietf_ABYTES: number;
  export function crypto_aead_xchacha20poly1305_ietf_encrypt(
    cipher: Buffer,
    message: Uint8Array,
    additionalData: Uint8Array | null,
    nsec: Uint8Array | null,
    nonce: Uint8Array,
    key: Uint8Array,
  ): void;
  export function crypto_aead_xchacha20poly1305_ietf_decrypt(
    message: Buffer,
    nsec: Uint8Array | null,
    cipher: Uint8Array,
    additionalData: Uint8Array | null,
    nonce: Uint8Array,
    key: Uint8Array,
  ): boolean;

  export const crypto_pwhash_SALTBYTES: number;
  export const crypto_pwhash_OPSLIMIT_MODERATE: number;
  export const crypto_pwhash_MEMLIMIT_MODERATE: number;
  export const crypto_pwhash_ALG_DEFAULT: number;
  export function crypto_pwhash(
    out: Buffer,
    passwd: Uint8Array,
    salt: Uint8Array,
    opsLimit: number,
    memLimit: number,
    alg: number,
  ): void;

  /** `crypto_auth` é HMAC-SHA-256 — usado na credencial TURN de curta duração (§17.3). */
  export const crypto_auth_BYTES: number;
  export const crypto_auth_KEYBYTES: number;
  export function crypto_auth(out: Buffer, message: Uint8Array, key: Uint8Array): void;
  export function crypto_auth_verify(tag: Uint8Array, message: Uint8Array, key: Uint8Array): boolean;
}

declare module 'hypercore' {
  import { EventEmitter } from 'node:events';

  export type HypercoreKeyPair = { publicKey: Buffer; secretKey: Buffer };

  export type HypercoreOptions = {
    /** Chave pública do core. Sem ela, um novo core é criado. */
    key?: Buffer;
    /** Par de chaves do core. Em modo `compat`, `key` precisa casar com `publicKey`. */
    keyPair?: HypercoreKeyPair;
    /** Modo de assinatura clássico: `key` é a própria chave pública (não o hash do manifest). */
    compat?: boolean;
    createIfMissing?: boolean;
  };

  /** O banco de uma pasta: vários registros moram nele. */
  export type BancoDeRegistros = {
    readonly db: {
      /** Um número que o RocksDB conta de si mesmo. */
      getProperty(nome: string): Promise<string | null>;
    };
    ready(): Promise<void>;
    hasCore(discoveryKey: Uint8Array): Promise<boolean>;
    /** Refaz os arquivos sem o que foi apagado. `reclaim`: também os que têm só parte apagada, copiando o resto. */
    compact(opts?: { reclaim?: boolean }): Promise<void>;
    close(): Promise<void>;
  };
  /** Um registro aberto, por baixo das sessões que o usam. */
  export type Nucleo = { close(): Promise<void> };

  export default class Hypercore extends EventEmitter {
    constructor(storage: string, opts?: HypercoreOptions);
    constructor(storage: string, key?: Buffer | null, opts?: HypercoreOptions);
    /** Uma sessão a mais de um registro já aberto. `sessions` é a lista delas, que o próprio Hypercore mantém. */
    constructor(storage: null, key: null, opts: { core: Nucleo; sessions: Hypercore[]; keyPair?: HypercoreKeyPair });

    static defaultStorage(dir: string, opts?: { allowBackup?: boolean; writeBufferSize?: number }): BancoDeRegistros;
    /** Abre um registro num banco que não é só dele: quem o abriu é quem o fecha. */
    static createCore(banco: BancoDeRegistros, opts: HypercoreOptions & { eagerUpgrade: boolean; allowFork: boolean }): Nucleo;

    /** Chave pública do core (hash do manifest, ou a própria chave em modo `compat`). */
    readonly key: Buffer | null;
    /** §14.1 — o tópico DHT do log é `discoveryKey(coreKey)`. Pronto depois de `ready()`. */
    readonly discoveryKey: Buffer | null;
    readonly length: number;
    readonly remoteContiguousLength: number;
    readonly writable: boolean;
    readonly opened: boolean;
    readonly closed: boolean;
    readonly byteLength: number;
    /** Até onde o log está aqui sem buracos. */
    readonly contiguousLength: number;
    /** Por dentro: a troca com cada vizinho e o cabeçalho com quem pode assinar. */
    readonly core: {
      readonly header: { readonly manifest: unknown };
      /** Quais blocos estão aqui. */
      readonly bitfield: { countSet(start: number, length: number): number };
      readonly replicator: import('hypercore/lib/replicator.js').Replicador;
    };
    /** Quantas vezes o log foi truncado. Comprimentos de pares só se comparam na mesma fork. */
    readonly fork: number;

    ready(): Promise<void>;
    /** Vários de uma vez entram juntos: ou todos, ou nenhum. */
    append(value: Uint8Array | readonly Uint8Array[]): Promise<number>;
    truncate(length: number): Promise<void>;
    setUserData(key: string, value: Uint8Array): Promise<void>;
    getUserData(key: string): Promise<Buffer | null>;
    /** Um pedaço da árvore com a assinatura de quem escreveu. */
    proof(opts: { block: null; upgrade: { start: number; length: number } }): Promise<Record<string, unknown>>;
    applyProof(proof: unknown): Promise<unknown>;
    /**
     * Bloco `seq`. Com `{ wait: false }`, devolve `null` quando o bloco ainda não está
     * disponível (replicação em curso) — é o contrato de leitura do projector (§10.5).
     */
    get(seq: number, opts?: { wait?: boolean }): Promise<Buffer | null>;
    /**
     * `conflict` (§18.9): duas assinaturas válidas para o mesmo comprimento — o fork. O
     * hypercore emite e em seguida fecha **todas** as sessões do core (`close`). Medido em
     * `hypercore@11.35.1` (emenda de 2026-12-02, B70): dispara nas duas pontas, não sobrevive
     * a reabrir, e volta a cada reconexão com o ramo divergente.
     */
    on(
      event: 'append' | 'download' | 'upload' | 'remote-contiguous-length' | 'conflict' | 'close',
      listener: (...args: any[]) => void,
    ): this;
    off(
      event: 'append' | 'download' | 'upload' | 'remote-contiguous-length' | 'conflict' | 'close',
      listener: (...args: any[]) => void,
    ): this;
    /**
     * §14.1 — replica sobre um `Protomux` já montado no stream do Hyperswarm. O hypercore
     * abre o próprio canal no mux; ele não sabe (nem precisa saber) dos canais de §16.
     */
    replicate(muxOrStream: unknown): unknown;
    /**
     * §14.2 — o hypercore é esparso por padrão: sem pedir, nada é baixado. Uma faixa aberta
     * (`end: -1`) é o "replica em background" que ADR-16 exige de toda comunidade
     * participada.
     */
    download(range?: { start?: number; end?: number; linear?: boolean }): { done(): Promise<void>; destroy(): void };
    /**
     * §13.4 passo 4 — o bitfield local: `true` quando **todos** os blocos de `[start, end)`
     * estão aqui (a faixa do vendor é meio-aberta, como em `download`).
     */
    has(start: number, end?: number): Promise<boolean>;
    /**
     * §13.5/§22.4 — libera os blocos LOCAIS de `[start, end)` (faixa do vendor
     * meio-aberta). O dado continua na rede para quem o tiver; aqui só o disco sai.
     */
    clear(start: number, end?: number): Promise<void>;
    /** Fecha todas as sessões e apaga o registro do banco. */
    purge(): Promise<void>;
    /**
     * Pares replicando este core agora. `_remoteHasBlock` é a leitura que o próprio
     * replicator usa para decidir de quem pedir (fonte: `hypercore@11.35.1
     * lib/replicator.js`) — é o "anuncia ter" de §13.4, não uma estimativa nossa.
     */
    readonly peers: ReadonlyArray<{
      readonly remotePublicKey: Buffer | null;
      _remoteHasBlock(index: number): boolean;
      /** Os blocos que o par disse ter, daqui em diante; antes disso, tem todos. */
      readonly _remoteContiguousLength: number;
      readonly remoteBitfield: { findFirst(val: boolean, position: number): number };
      /**
       * §18.7 — até onde este par tem o log de forma CONTÍGUA. É o que o `replicator` do
       * hypercore mantém a partir do bitfield remoto: não é declaração do par, é o que ele
       * anunciou ter. Contígua, e não `remoteLength`, porque a barreira de §18.7 quer quem
       * consegue INTERPRETAR até a cabeça — um par com buraco no meio tem `remoteLength`
       * alto e não interpreta nada depois do buraco (§10.5 passo 6).
       */
      readonly remoteContiguousLength: number;
      /**
       * §31.13 (B57, §103.1) — `true` depois da primeira mensagem `sync` do par: é quando
       * `remoteLength` e `remoteFork` passam a dizer o que ele tem, e não o zero inicial.
       */
      readonly remoteSynced: boolean;
      /** A fork do log no par, segundo o último `sync` dele. */
      readonly remoteFork: number;
      /** O comprimento do log assinado que o par verificou, segundo o último `sync` dele. */
      readonly remoteLength: number;
    }>;
    close(): Promise<void>;
    /** O resumo dos primeiros `length` blocos. */
    static treeHashFromStorage(core: Hypercore, length: number): Promise<Buffer>;
    static createProtocolStream(isInitiator: unknown, opts?: { keyPair?: { publicKey: Buffer; secretKey: Buffer }; ondiscoverykey?: (discoveryKey: Buffer) => unknown }): any;
  }
}

declare module 'hypercore/lib/replicator.js' {
  /** Quem troca os blocos de um registro com cada vizinho. */
  export type Replicador = {
    readonly peers: readonly { readonly protomux: unknown }[];
    attached(mux: unknown): boolean;
    attachTo(mux: unknown): void;
    detachFrom(mux: unknown): void;
  };
  const Replicator: { prototype: any };
  export default Replicator;
}

declare module 'hypercore/lib/core.js' {
  const Core: { prototype: any };
  export default Core;
}

declare module 'hypercore/lib/merkle-tree.js' {
  export type NoDaArvore = { readonly index: number; readonly size: number; readonly hash: Buffer };
  export const MerkleTree: {
    /** Lança se a prova não fecha. */
    verifyFullyRemote(estado: object, prova: object): { nodes: NoDaArvore[]; roots: NoDaArvore[]; signature: Buffer };
  };
}

declare module 'hypercore/lib/messages.js' {
  /** Um pedaço de registro com as provas dele, no formato em que viaja. */
  export const wire: { data: unknown };
}

declare module 'hypercore/lib/verifier.js' {
  export default class Verifier {
    constructor(manifestHash: Uint8Array, manifest: unknown);
    static isValidManifest(key: Uint8Array, manifest: unknown): boolean;
    verify(lote: unknown, signature: Uint8Array): boolean;
  }
}

declare module 'hypercore-crypto' {
  const crypto: {
    keyPair(seed?: Uint8Array): { publicKey: Buffer; secretKey: Buffer };
    discoveryKey(key: Uint8Array): Buffer;
    randomBytes(n: number): Buffer;
    /** O resumo de uma árvore pelas raízes dela. */
    tree(raizes: readonly unknown[]): Buffer;
  };
  export default crypto;
}

declare module 'flat-tree' {
  const flat: { fullRoots(index: number): number[] };
  export default flat;
}

declare module 'b4a' {
  const b4a: { compare(a: Uint8Array, b: Uint8Array): number };
  export default b4a;
}

/** Vários registros numa pasta só. */
declare module 'corestore' {
  import type Hypercore from 'hypercore';
  export default class Corestore {
    constructor(banco: string | import('hypercore').BancoDeRegistros, opts?: { allowBackup?: boolean });
    readonly closed: boolean;
    ready(): Promise<void>;
    get(opts: { name: string; active?: boolean } | { key: Uint8Array; writable?: boolean; active?: boolean }): Hypercore;
    /** Apaga do disco. */
    purge(key: Uint8Array, opts?: { force?: boolean }): Promise<Buffer[]>;
    close(): Promise<void>;
  }
}

// ── Transporte de §14/§16.1 ───────────────────────────────────────────────────────────

/** A travessia entre dois roteadores. Só o que `l0/swarm/religa.ts` muda dela. */
declare module 'hyperdht/lib/holepuncher.js' {
  type Travessia = {
    readonly _sleeper: { pause: (ms: number) => Promise<void> };
    _randomProbes(alvo: unknown): Promise<void>;
    _keepAliveRandomNat(alvo: unknown): Promise<void>;
    /** Acaba, se não deu certo ainda. */
    _autoDestroy(): void;
  };
  const Holepuncher: { readonly prototype: Travessia };
  export default Holepuncher;
}

declare module 'hyperswarm' {
  import { EventEmitter } from 'node:events';

  /** Stream criptografado do Hyperswarm (`NoiseSecretStream`), visto pelo que se usa dele. */
  export type SwarmStream = {
    readonly remotePublicKey: Buffer;
    readonly publicKey: Buffer;
    on(event: 'open' | 'close' | 'error', listener: (err?: Error) => void): SwarmStream;
    once(event: 'open' | 'close' | 'error', listener: (err?: Error) => void): SwarmStream;
    readonly destroyed: boolean;
    /** Já se mandou fechar, mesmo que ainda não tenha acabado. */
    readonly destroying: boolean;
    /** Resolve quando o outro lado confirma ter recebido tudo o que já foi mandado; `false` se a conexão caiu antes. */
    flush(): Promise<boolean>;
    /**
     * `@hyperswarm/secret-stream` 6.9 — datagrama cifrado e **não confiável** pela mesma
     * conexão UDX, fora do fluxo ordenado. `enableSend` vem ligado por padrão. Medido em
     * 2026-12-06 sobre a DHT local: MTU informado de 1200 bytes.
     */
    trySend?(buffer: Uint8Array): void;
    /**
     * O stream UDX debaixo do Noise. `remoteHost` é o endereço de onde o par fala — o dado
     * que §12.6 lê para a metade por /24 do rate limit. O `PeerInfo` do hyperswarm 4 não o
     * traz (medido em 2026-12-07: `info.peer` não existe), e é daqui que ele sai.
     */
    readonly rawStream?: { readonly remoteHost?: string | null; readonly packetsReceived?: number; readonly rtt?: number } | null;
    /** Manda um pacote vazio, que o outro lado confirma. */
    sendKeepAlive?(): void;
    on(event: 'message', listener: (buffer: Buffer) => void): SwarmStream;
    off(event: 'message', listener: (buffer: Buffer) => void): SwarmStream;
    off(event: 'open' | 'close' | 'error', listener: (err?: Error) => void): SwarmStream;
    destroy(err?: Error): void;
  };

  /**
   * O cadastro que o hyperswarm mantém do par. É um `EventEmitter` e **vive mais que a
   * conexão**: `topics` cresce a cada redescoberta do par num tópico novo (`_handlePeer` →
   * `peerInfo._topic`), inclusive quando não há `connection` nova porque já existe conexão
   * com aquela chave. `topic` é o aviso dessa mudança.
   */
  export type PeerInfo = {
    readonly publicKey: Buffer;
    readonly topics: Buffer[];
    /** Os nós públicos por onde se chega a ele, se já se sabe. */
    readonly relayAddresses: ReadonlyArray<{ readonly host: string; readonly port: number }> | null;
    /** Quantas vezes seguidas ele não atendeu. Depois de três, o hyperswarm só o chama a cada dez minutos. */
    attempts: number;
    /** Procura-se por ele pela chave, e não só por um ponto de encontro. */
    readonly explicit: boolean;
    on(event: 'topic', listener: (topic: Buffer) => void): PeerInfo;
    off(event: 'topic', listener: (topic: Buffer) => void): PeerInfo;
  };

  export type DiscoverySession = { flushed(): Promise<void>; refresh(papel?: { readonly server: boolean; readonly client: boolean }): Promise<boolean>; destroy(): Promise<void> };

  export type HyperswarmOptions = {
    bootstrap?: Array<{ host: string; port: number }>;
    keyPair?: { publicKey: Buffer; secretKey: Buffer };
    maxPeers?: number;
    /** Quantos se tentam ao mesmo tempo. */
    maxParallel?: number;
    /** §14.3(4) — devolve `true` para **recusar** a conexão antes de qualquer trabalho. */
    firewall?: (remotePublicKey: Buffer) => boolean;
  };

  export default class Hyperswarm extends EventEmitter {
    constructor(opts?: HyperswarmOptions);
    readonly keyPair: { publicKey: Buffer; secretKey: Buffer };
    readonly connections: Set<SwarmStream>;
    /** Pela chave pública, em hex. */
    readonly peers: ReadonlyMap<string, PeerInfo>;
    join(topic: Buffer, opts?: { server?: boolean; client?: boolean }): DiscoverySession;
    leave(topic: Buffer): Promise<void>;
    /** §31.8 — anuncia este nó na DHT sob o próprio par de identidade, sem tópico. */
    listen(): Promise<void>;
    /** §31.8 — conexão direta a uma chave pública, sem tópico (`L-24`). */
    joinPeer(publicKey: Buffer): void;
    leavePeer(publicKey: Buffer): void;
    flush(): Promise<void>;
    destroy(): Promise<void>;
    on(event: 'connection', listener: (stream: SwarmStream, info: PeerInfo) => void): this;
  }
}

declare module 'protomux' {
  export type ProtomuxMessage<T = Uint8Array> = {
    send(data: T): boolean;
  };

  export type ProtomuxChannel = {
    readonly closed: boolean;
    open(handshake?: unknown): void;
    close(): void;
    addMessage<T = Uint8Array>(opts: {
      encoding: unknown;
      onmessage?: (data: T) => void;
    }): ProtomuxMessage<T>;
  };

  export default class Protomux {
    static from(stream: unknown): Protomux;
    readonly stream: { readonly destroyed: boolean };
    /** Registra o lado **respondedor**: o canal só nasce quando o par o pede (§16.1). */
    pair(opts: { protocol: string; id?: Buffer }, onpair: (id: Buffer | null) => void): void;
    unpair(opts: { protocol: string; id?: Buffer }): void;
    createChannel(opts: {
      protocol: string;
      id?: Buffer;
      unique?: boolean;
      handshake?: unknown;
      onopen?: () => void;
      onclose?: () => void;
      ondestroy?: () => void;
    }): ProtomuxChannel | null;
    destroy(err?: Error): void;
  }
}

declare module 'compact-encoding' {
  export type Estado = { start: number; end: number; buffer: Buffer | null };
  export type Codificacao<T> = { preencode(s: Estado, v: T): void; encode(s: Estado, v: T): void; decode(s: Estado): T };
  const c: {
    /** Bytes crus com prefixo de comprimento — a codificação dos quadros de §16.1. */
    readonly raw: Codificacao<Uint8Array>;
    readonly json: Codificacao<any>;
    encode(enc: unknown, v: unknown): Buffer;
    decode(enc: unknown, b: Uint8Array): unknown;
  };
  export default c;
  export const raw: Codificacao<Uint8Array>;
}

declare module 'hyperdht/testnet.js' {
  /** Rede DHT local para teste (§28.5) — bootstrap isolado, sem tocar a rede pública. */
  export default function createTestnet(
    size?: number,
    opts?: { teardown?: (fn: () => void) => void },
  ): Promise<{
    readonly bootstrap: Array<{ host: string; port: number }>;
    destroy(): Promise<void>;
  }>;
}

/**
 * `@hyperswarm/secret-stream` — o Noise que o `hyperswarm` põe em cada conexão (§5.1). Só o
 * recorte que o cabo de teste de §31 usa: montar o par autenticado sem DHT.
 */
declare module '@hyperswarm/secret-stream' {
  import type { SwarmStream } from 'hyperswarm';

  export default class SecretStream {
    constructor(
      isInitiator: boolean,
      rawStream?: unknown,
      opts?: { keyPair?: { publicKey: Buffer; secretKey: Buffer } },
    );
    readonly publicKey: Buffer;
    readonly remotePublicKey: Buffer;
    /** Resolve quando o handshake fecha. É o que o `hypercore` espera em `attachTo`. */
    readonly opened: Promise<boolean>;
    /** Sem um fio dado, há um de memória: o que se escreve aqui é o que chega. */
    readonly rawStream: { on(event: 'data', listener: (d: Buffer) => void): unknown; write(d: Buffer): boolean };
    readonly destroyed: boolean;
    destroy(err?: Error): void;
    on(event: string, listener: (...args: unknown[]) => void): SecretStream;
    once(event: string, listener: (...args: unknown[]) => void): SecretStream;
  }

  export type { SwarmStream };
}
