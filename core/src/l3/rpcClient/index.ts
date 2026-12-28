// `rpcClient` — L3. O lado que pergunta no transporte RPC P2P (§16, §4: "Transporte e tradução de erro").
//
// Contrato de §16.1 aplicado aqui:
//   - timeout de request: 15 000 ms membro / 10 000 ms pré-membro;
//   - requests em voo: orçamento de 8 membro / 2 pré-membro — chamadas além do orçamento
//     esperam em fila (backpressure), não há código de recusa catalogado para isso;
//   - frame máximo antes do envio: acima dele a chamada falha localmente com
//     `E_PAYLOAD_TOO_LARGE`, sem tocar a rede;
//   - a conexão caiu, ou ninguém respondeu no prazo → `E_PEER_UNREACHABLE`.
//
// Só `{code}` do catálogo de §20.2 cruza a fronteira — nunca texto de domínio (§3.4).

export type RpcProtocolName = 'admission' | 'dm';

/**
 * Transcrição local dos tetos de §16.1 e da tabela fechada de métodos de §16.2 — igual à
 * cópia canônica em `rpcServer`. As duas tabelas NÃO podem divergir: a paridade é conferida
 * por teste. A duplicação existe porque §4 não declara importação lateral entre módulos de L3.
 */
const PROTOCOL_TABLE: Record<RpcProtocolName, { frameMaxBytes: number; methods: ReadonlySet<string> }> = {
  admission: {
    frameMaxBytes: 4 * 1024,
    methods: new Set(['admissionHello', 'inviteResolve', 'inviteRedeem']),
  },
  // §31.8/§31.18 — `p2p-dm/1`. O teto é o do **par desconhecido**; quem já tem conversa
  // `accepted` sobe para 64 KiB por conexão, via `maxFrameBytes`.
  dm: {
    frameMaxBytes: 4 * 1024,
    methods: new Set(['dmHello', 'dmHave']),
  },
};

export const PROTOCOL_PARITY_SOURCE = PROTOCOL_TABLE;

/** §31.8 — a tabela de `p2p-dm/1`. Espelha `RPC_NOTIFICATIONS_DM` do servidor. */
export const RPC_NOTIFICATIONS_DM: ReadonlySet<string> = new Set([
  'dm.typing',
  /** §31.15, emenda de 2026-09-02 (§109) — SDP e ICE da chamada de dois. */
  'dm.signal',
  /** §31.15 — "o outro está na chamada", com o STUN/TURN que ele serve (§17.3 simétrico). */
  'dm.call',
]);

const NOTIFICATIONS_BY_PROTOCOL: Record<RpcProtocolName, ReadonlySet<string>> = {
  admission: new Set(),
  dm: RPC_NOTIFICATIONS_DM,
};


/** Porta de transporte bidirecional por mensagens — mesma forma do lado servidor. */
export interface RpcTransportPort {
  send(frame: Uint8Array): void;
  onFrame(cb: (frame: Uint8Array) => void): void;
  onDown(cb: () => void): void;
}

export const RPC_TIMEOUT_MEMBER_MS = 15_000;
export const RPC_TIMEOUT_PRE_MEMBER_MS = 10_000;
const IN_FLIGHT: Record<RpcProtocolName, { member: number; preMember: number }> = {
  admission: { member: 2, preMember: 2 },
  // §31.18 — 8 em voo para o par com conversa `accepted`, 2 para o desconhecido. O papel
  // `member`/`pre-member` é a coluna da tabela, e quem o escolhe é quem abre o canal.
  dm: { member: 8, preMember: 2 },
};

export type RpcRole = 'member' | 'pre-member';

export type RpcCallOk = { readonly ok: true; readonly body: Uint8Array };
/** `retryAfterMs` só vem quando o par o mandou (`r` no quadro de resposta, §20.3 regra 4). */
export type RpcCallErr = { readonly ok: false; readonly code: string; readonly retryAfterMs?: number };
export type RpcCallResult = RpcCallOk | RpcCallErr;

type Pending = {
  resolve: (result: RpcCallResult) => void;
  timer: NodeJS.Timeout;
};

function encodeRequest(id: number, method: string, body: Uint8Array): Uint8Array {
  const frame: { i: number; m: string; b?: string } = { i: id, m: method };
  if (body.length > 0) frame.b = Buffer.from(body).toString('base64');
  return Buffer.from(JSON.stringify(frame), 'utf8');
}

/**
 * Cliente RPC por conexão. Uma instância por par/protocolo; quando a conexão cai, os
 * pedidos em voo falham e uma nova instância (ou `reattach`) retoma na próxima conexão —
 * nada é reenviado automaticamente (§16.1), quem decide reenvio é quem chamou.
 */
export class RpcClient {
  readonly #protocol: RpcProtocolName;
  #frameMaxBytes: number;
  #transport: RpcTransportPort | null;
  #role: RpcRole;
  readonly #pending = new Map<number, Pending>();
  readonly #notifyListeners = new Set<(topic: string, body: Uint8Array) => void>();
  readonly #queue: Array<{
    method: string;
    body: Uint8Array;
    timeoutMs?: number;
    resolve: (result: RpcCallResult) => void;
  }> = [];
  #nextId = 1;

  constructor(opts: {
    protocol: RpcProtocolName;
    transport: RpcTransportPort | null;
    role?: RpcRole;
    /** §31.18 — a coluna do par aceito de `p2p-dm/1`. Ausente ⇒ o teto do protocolo. */
    maxFrameBytes?: number;
  }) {
    this.#protocol = opts.protocol;
    this.#frameMaxBytes = opts.maxFrameBytes ?? PROTOCOL_TABLE[opts.protocol].frameMaxBytes;
    this.#transport = opts.transport;
    this.#role = opts.role ?? 'member';
    if (opts.transport !== null) this.#wire(opts.transport);
  }

  get role(): RpcRole {
    return this.#role;
  }

  setRole(role: RpcRole): void {
    this.#role = role;
    this.#pump();
  }

  /** §31.18 — a contrapartida de `RpcServer.elevarTeto` neste lado do cabo. Só sobe. */
  elevarTeto(maxFrameBytes: number): void {
    if (maxFrameBytes > this.#frameMaxBytes) this.#frameMaxBytes = maxFrameBytes;
  }

  get inFlight(): number {
    return this.#pending.size;
  }

  get queued(): number {
    return this.#queue.length;
  }

  /** Nova conexão para o mesmo par — os pendentes antigos já foram rejeitados no down. */
  reattach(transport: RpcTransportPort): void {
    this.#transport = transport;
    this.#wire(transport);
    this.#pump();
  }

  detach(): void {
    this.failPending('E_PEER_UNREACHABLE');
    this.#transport = null;
  }

  call(method: string, body: Uint8Array, opts?: { timeoutMs?: number }): Promise<RpcCallResult> {
    return new Promise((resolve) => {
      // Teto de frame ANTES do envio (§16.1) — falha local, rede nem vê.
      if (body.byteLength > this.#frameMaxBytes) {
        resolve({ ok: false, code: 'E_PAYLOAD_TOO_LARGE' });
        return;
      }
      if (!PROTOCOL_TABLE[this.#protocol].methods.has(method)) {
        resolve({ ok: false, code: 'E_UNKNOWN_COMMAND' });
        return;
      }
      // Sem cabo não há fila que ajude: quem chamou é que sabe se vale tentar de novo.
      if (this.#transport === null) {
        resolve({ ok: false, code: 'E_PEER_UNREACHABLE' });
        return;
      }
      this.#queue.push({ method, body, ...(opts?.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}), resolve });
      this.#pump();
    });
  }

  /**
   * §16.3 — o que o outro lado empurra. Sem ACK e sem retentativa: quem consome trata como
   * sinal (§15.1 regra 5), nunca como fonte de verdade.
   */
  onNotify(cb: (topic: string, body: Uint8Array) => void): () => void {
    this.#notifyListeners.add(cb);
    return () => this.#notifyListeners.delete(cb);
  }

  /** Falha tudo que está em voo e na fila — queda de conexão ou desanexo (§16.1). */
  failPending(code: string = 'E_PEER_UNREACHABLE'): void {
    for (const [, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, code });
    }
    this.#pending.clear();
    for (const item of this.#queue.splice(0)) item.resolve({ ok: false, code });
  }

  #wire(transport: RpcTransportPort): void {
    transport.onFrame((raw) => this.#handleFrame(raw));
    transport.onDown(() => {
      // O que estava em voo falha já, e o cabo que caiu DEIXA de ser o destino: sem isto, o
      // que chegasse depois da queda entrava na fila para um cabo morto e esperava os 15 s
      // do teto para só então devolver o mesmo erro.
      this.#transport = null;
      this.failPending('E_PEER_UNREACHABLE');
    });
  }

  #handleFrame(raw: Uint8Array): void {
    let res: { i?: number; m?: string; n?: string; ok?: boolean; b?: string; e?: string };
    try {
      res = JSON.parse(Buffer.from(raw).toString('utf8')) as typeof res;
    } catch {
      return; // quadro estranho na condução nunca derruba o cliente
    }
    if (typeof res.n === 'string') {
      // §16.3 — tópico desconhecido é descartado sem erro (compatibilidade para a frente).
      if (!NOTIFICATIONS_BY_PROTOCOL[this.#protocol].has(res.n)) return;
      const body = new Uint8Array(Buffer.from(res.b ?? '', 'base64'));
      for (const cb of this.#notifyListeners) cb(res.n, body);
      return;
    }
    // Um **pedido** também carrega `i`, e num protocolo simétrico como `p2p-dm/1` os dois
    // lados falam pelo mesmo cabo: sem esta linha, o pedido do par casaria com um `i`
    // pendente daqui e resolveria a chamada errada. `m` é o que separa pedido de resposta.
    if (typeof res.m === 'string') return;
    if (typeof res.i !== 'number') return;
    const pending = this.#pending.get(res.i);
    if (pending === undefined) return;
    this.#pending.delete(res.i);
    clearTimeout(pending.timer);
    if (res.ok === true) {
      pending.resolve({ ok: true, body: new Uint8Array(Buffer.from(res.b ?? '', 'base64')) });
    } else {
      const r = (res as { r?: unknown }).r;
      pending.resolve({
        ok: false,
        code: typeof res.e === 'string' ? res.e : 'E_INTERNAL',
        ...(typeof r === 'number' && Number.isFinite(r) && r >= 0 ? { retryAfterMs: r } : {}),
      });
    }
    this.#pump();
  }

  #pump(): void {
    if (this.#transport === null) return;
    const budget = IN_FLIGHT[this.#protocol][this.#role === 'member' ? 'member' : 'preMember'];
    while (this.#pending.size < budget && this.#queue.length > 0) {
      const item = this.#queue.shift()!;
      const id = this.#nextId++;
      const timeoutMs =
        item.timeoutMs ?? (this.#role === 'member' ? RPC_TIMEOUT_MEMBER_MS : RPC_TIMEOUT_PRE_MEMBER_MS);
      const timer = setTimeout(() => {
        // não respondeu dentro do contrato — indistinguível de fora do ar
        if (this.#pending.delete(id)) item.resolve({ ok: false, code: 'E_PEER_UNREACHABLE' });
        this.#pump();
      }, timeoutMs);
      this.#pending.set(id, { resolve: item.resolve, timer });
      this.#transport.send(encodeRequest(id, item.method, item.body));
    }
  }
}
