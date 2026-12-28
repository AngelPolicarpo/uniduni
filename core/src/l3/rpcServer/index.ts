// `rpcServer` — L3. O lado que responde no transporte RPC P2P (§16, §4: "Transporte e tradução de erro").
//
// §4: L3, depende de L2; não contém regra de negócio — cada método é um handler registrado pela composição. O cabo real (um
// canal `protomux` sobre o Hyperswarm, §16.1) entra pela porta `RpcTransportPort`; este módulo nunca importa transporte.
//
// Duas conversas passam por aqui: a de quem chega com um convite (`p2p-admission/1`) e a conversa direta (`p2p-dm/1`). Uma
// comunidade não tem quem responda pelos outros, e por isso não tem protocolo de pedido e resposta: as ações vão pela
// ordem (`p2p-ordem`), e o que é de agora, pela `viva`.
//
// Contrato de §16.1 aplicado aqui:
//   - frame acima do teto → descartado **antes** do decode;
//   - método fora da tabela de §16.2 → `E_UNKNOWN_COMMAND`;
//   - handler que recusa lança erro com `.code` do catálogo de §20.2 — só o código cruza a
//     fronteira, jamais texto de domínio (§3.4 regra 2).

export type RpcProtocolName = 'admission' | 'dm';

export const RPC_PROTOCOL_ID: Record<RpcProtocolName, string> = {
  admission: 'p2p-admission/1',
  dm: 'p2p-dm/1',
};

/**
 * Teto de frame antes do decode (§16.1): o de quem ainda é desconhecido. §31.18 dá 64 KiB ao par com conversa `accepted`,
 * e quem monta o canal passa `maxFrameBytes` quando ela já está aceita. Um default generoso seria o erro: um par que nunca
 * falou comigo não paga o teto do par aceito.
 */
export const RPC_FRAME_MAX_BYTES: Record<RpcProtocolName, number> = {
  admission: 4 * 1024,
  dm: 4 * 1024,
};

/** §31.18 — o teto do par cuja conversa já está `accepted`. Mesmo número de §16.1. */
export const RPC_FRAME_MAX_BYTES_DM_ACCEPTED = 64 * 1024;

/** Métodos da tabela de §16.2, fechados por protocolo. */
export const RPC_METHODS: Record<RpcProtocolName, ReadonlySet<string>> = {
  admission: new Set(['admissionHello', 'inviteResolve', 'inviteRedeem']),
  // §31.8 — a tabela de `p2p-dm/1`, fechada como a outra.
  dm: new Set(['dmHello', 'dmHave']),
};

/**
 * Porta de transporte bidirecional por mensagens — implementada por L3/composição sobre o
 * stream do Hyperswarm (protomux-rpc). Uma instância por conexão.
 */
export interface RpcTransportPort {
  send(frame: Uint8Array): void;
  onFrame(cb: (frame: Uint8Array) => void): void;
  /** A conexão caiu — o servidor para de responder nela. */
  onDown(cb: () => void): void;
}

/**
 * A recusa nomeada de um método: o código de §20.2 e, quando a recusa é de **taxa**
 * (`E_RATE_LIMITED`, `E_BUSY`), quando vale tentar de novo. §20.3 regra 4 manda a UI mostrar
 * esse prazo; sem ele no fio, quem recebe só poderia inventar um.
 */
export type RpcRecusa = { readonly code: string; readonly retryAfterMs?: number };

export type RpcMethodHandler = (
  body: Uint8Array,
) => Promise<Uint8Array | RpcRecusa> | Uint8Array | RpcRecusa;

type ReqFrame = { i: number; m: string; b?: string };
/**
 * `r` (emenda de 2026-12-07) é o `retryAfterMs` da recusa. Opcional e ignorado por quem não o
 * conhece: o cliente de antes lê `e` e segue sem o prazo.
 */
type ResFrame = { i: number; ok: true; b?: string } | { i: number; ok: false; e: string; r?: number };
/** §16.3 — notificação: sem `i`, sem resposta, sem retentativa. */
type NotifyFrame = { n: string; b?: string };

/** §31.8 — o conjunto **fechado** do que um lado de uma conversa empurra ao outro. Igual à cópia em `rpcClient`. */
export const RPC_NOTIFICATIONS_DM: ReadonlySet<string> = new Set([
  'dm.typing',
  // §31.15, emenda de 2026-09-02 (§109) — SDP e ICE de uma chamada de dois. O canal é este, e
  // o Noise já o amarrou à chave do par. Sem esta linha o `notify` devolveria `false` e a
  // chamada não teria por onde negociar.
  'dm.signal',
  // §31.15 — "o outro está na chamada", com o serviço STUN/TURN que este lado oferece (§17.3
  // simétrico).
  'dm.call',
]);

/** Por protocolo, que é como §16.3 e §31.8 declaram as suas tabelas. */
export const RPC_NOTIFICATIONS_BY_PROTOCOL: Record<RpcProtocolName, ReadonlySet<string>> = {
  admission: new Set(),
  dm: RPC_NOTIFICATIONS_DM,
};

function encodeRequest(id: number, method: string, body: Uint8Array): Uint8Array {
  const frame: ReqFrame = { i: id, m: method };
  if (body.length > 0) frame.b = Buffer.from(body).toString('base64');
  return Buffer.from(JSON.stringify(frame), 'utf8');
}

function decodeResponse(raw: Uint8Array): ResFrame | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw).toString('utf8')) as ResFrame;
    if (typeof parsed !== 'object' || parsed === null || typeof parsed.i !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

export class RpcServer {
  readonly #protocol: RpcProtocolName;
  #maxFrameBytes: number;
  readonly #transport: RpcTransportPort;
  readonly #handlers = new Map<string, RpcMethodHandler>();
  readonly #aoFalhar: (erro: unknown) => void;
  #down = false;

  constructor(opts: {
    protocol: RpcProtocolName;
    transport: RpcTransportPort;
    /** §31.18 — a coluna do par aceito. Só sobe o teto do protocolo, nunca o baixa em silêncio. */
    maxFrameBytes?: number;
    /** Um erro que não é recusa nossa. A outra ponta só ouve que não deu; o porquê é daqui. */
    aoFalhar?: (erro: unknown) => void;
  }) {
    this.#protocol = opts.protocol;
    this.#aoFalhar = opts.aoFalhar ?? (() => {});
    this.#maxFrameBytes = opts.maxFrameBytes ?? RPC_FRAME_MAX_BYTES[opts.protocol];
    this.#transport = opts.transport;
    opts.transport.onFrame((raw) => void this.#handle(raw));
    opts.transport.onDown(() => {
      this.#down = true;
      this.#handlers.clear();
    });
  }

  get isDown(): boolean {
    return this.#down;
  }

  /**
   * §31.18 — a conversa direta foi aceita com o canal já de pé: a coluna do par aceito passa
   * a valer aqui. Só sobe — o teto menor de quem ainda é desconhecido não volta em silêncio.
   */
  elevarTeto(maxFrameBytes: number): void {
    if (maxFrameBytes > this.#maxFrameBytes) this.#maxFrameBytes = maxFrameBytes;
  }

  register(method: string, handler: RpcMethodHandler): void {
    if (!RPC_METHODS[this.#protocol].has(method)) {
      throw new Error(`método '${method}' fora da tabela de §16.2 para ${RPC_PROTOCOL_ID[this.#protocol]}`);
    }
    this.#handlers.set(method, handler);
  }

  async #handle(raw: Uint8Array): Promise<void> {
    // Teto ANTES do decode (§16.1). Sem id correlacionável não há resposta possível — cai.
    if (raw.byteLength > this.#maxFrameBytes) return;
    let req: ReqFrame;
    try {
      req = JSON.parse(Buffer.from(raw).toString('utf8')) as ReqFrame;
    } catch {
      return;
    }
    if (typeof req !== 'object' || req === null || typeof req.i !== 'number' || typeof req.m !== 'string') {
      return;
    }
    const handler = this.#handlers.get(req.m);
    if (handler === undefined) {
      this.#reply({ i: req.i, ok: false, e: 'E_UNKNOWN_COMMAND' });
      return;
    }
    const body = Buffer.from(req.b ?? '', 'base64');
    try {
      const result = await handler(new Uint8Array(body));
      if (!Buffer.isBuffer(result) && !(result instanceof Uint8Array)) {
        // recusa nomeada do domínio: {code} do catálogo §20.2
        const recusa = result as { code?: unknown; retryAfterMs?: unknown };
        const code = typeof recusa.code === 'string' ? recusa.code : 'E_INTERNAL';
        const r = recusa.retryAfterMs;
        this.#reply({
          i: req.i,
          ok: false,
          e: code,
          ...(typeof r === 'number' && Number.isFinite(r) && r >= 0 ? { r: Math.ceil(r) } : {}),
        });
        return;
      }
      const res: ResFrame = { i: req.i, ok: true };
      if (result.byteLength > 0) res.b = Buffer.from(result).toString('base64');
      this.#reply(res);
    } catch (err) {
      const { code } = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown };
      const recusa = typeof code === 'string' && code.startsWith('E_') ? code : null;
      if (recusa === null) this.#aoFalhar(err);
      this.#reply({ i: req.i, ok: false, e: recusa ?? 'E_INTERNAL' });
    }
  }

  /**
   * §16.3 — empurra uma notificação para o par desta conexão. Sem `id`, sem resposta e sem
   * retentativa: a entrega é **at-most-once**, e o custo de uma perda é o que §15.1 regra 5
   * já cobre — evento é sinal para reconsultar, nunca fonte de verdade. Devolve `false`
   * quando não deu para enviar (conexão caída, tópico fora da tabela ou frame acima do
   * teto de §16.1), para que quem chama saiba que **não** chegou.
   */
  notify(topic: string, body: Uint8Array): boolean {
    if (this.#down || !RPC_NOTIFICATIONS_BY_PROTOCOL[this.#protocol].has(topic)) return false;
    const frame: NotifyFrame = { n: topic };
    if (body.length > 0) frame.b = Buffer.from(body).toString('base64');
    const raw = Buffer.from(JSON.stringify(frame), 'utf8');
    // Mesmo teto do pedido (§16.1), aplicado **antes** do envio.
    if (raw.byteLength > this.#maxFrameBytes) return false;
    this.#transport.send(raw);
    return true;
  }

  #reply(frame: ResFrame): void {
    if (!this.#down) this.#transport.send(Buffer.from(JSON.stringify(frame), 'utf8'));
  }
}

export { encodeRequest as rpcEncodeRequest, decodeResponse as rpcDecodeResponse };
