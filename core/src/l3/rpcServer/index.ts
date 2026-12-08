// `rpcServer` — L3. Lado host do transporte RPC P2P (§16, §4: "Transporte e tradução de erro").
//
// §4: L3, depende de L2; não contém regra de negócio — cada método é um handler registrado
// pela composição, que aponta para os módulos de L2 (`communityHost`, `voiceCoordinator`,
// `shareStar`, `presence`). A socket real (protomux-rpc sobre Hyperswarm, §16.1) entra pela
// porta `RpcTransportPort` injetada no boot; este módulo nunca importa transporte.
//
// Contrato de §16.1 aplicado aqui:
//   - dois protocolos com tetos próprios — `p2p-community/1` (frame 64 KiB) e
//     `p2p-admission/1` (frame 4 KiB), medidos **antes** do decode;
//   - frame acima do teto → `E_PAYLOAD_TOO_LARGE`; bytes que não decodificam → `E_MALFORMED`;
//   - método fora da tabela de §16.2 → `E_UNKNOWN_COMMAND`;
//   - handler que recusa lança erro com `.code` do catálogo de §20.2 — só o código cruza a
//     fronteira, jamais texto de domínio (§3.4 regra 2).

export type RpcProtocolName = 'community' | 'admission' | 'dm';

export const RPC_PROTOCOL_ID: Record<RpcProtocolName, string> = {
  community: 'p2p-community/1',
  admission: 'p2p-admission/1',
  // §31.8 — o **terceiro** canal `protomux` de §16.1, ao lado dos dois de sempre.
  dm: 'p2p-dm/1',
};

/**
 * Teto de frame antes do decode (§16.1): 64 KiB membro / 4 KiB pré-membro-admission.
 *
 * `dm` entra com o **teto pré-membro**, e é o default certo: §31.18 dá 4 KiB ao "par
 * desconhecido (`p2p-dm/1`)" e 64 KiB ao "par com conversa `accepted`". A coluna que se
 * aplica é escolhida por conexão, não por protocolo — quem monta o canal passa
 * `maxFrameBytes` quando a conversa já está aceita. Um default generoso seria o erro: um par
 * que nunca falou comigo não paga o teto do par aceito.
 */
export const RPC_FRAME_MAX_BYTES: Record<RpcProtocolName, number> = {
  community: 64 * 1024,
  admission: 4 * 1024,
  dm: 4 * 1024,
};

/** §31.18 — o teto do par cuja conversa já está `accepted`. Mesmo número de §16.1. */
export const RPC_FRAME_MAX_BYTES_DM_ACCEPTED = 64 * 1024;

/** Métodos da tabela de §16.2, fechados por protocolo. */
export const RPC_METHODS: Record<RpcProtocolName, ReadonlySet<string>> = {
  community: new Set([
    'hello',
    'submitOp',
    'submitOps',
    'voiceJoin',
    'voiceLeave',
    'voiceState',
    'voiceTicket',
    'voiceMute',
    'voiceSignal',
    // §16.4 (emenda de 2026-08-28) — a fila de karaokê do modo fila.
    'voiceQueueJoin',
    'voiceQueueLeave',
    'voiceQueueModerate',
    'shareStart',
    'shareJoin',
    'shareLeave',
    'shareQuality',
    'shareReport',
    'presencePublish',
    'subscribeChannel',
  ]),
  admission: new Set(['admissionHello', 'inviteResolve', 'inviteRedeem']),
  // §31.8 — a tabela de `p2p-dm/1` tem **uma** linha, e é fechada como as outras duas.
  dm: new Set(['dmHello']),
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
/** §16.3 — notificação host → membro: sem `i`, sem resposta, sem retentativa. */
type NotifyFrame = { n: string; b?: string };

/**
 * §16.3 — conjunto **fechado** de notificações que o host empurra. Cada uma corresponde a um
 * evento de §15.5 de mesmo nome, que só o host pode conhecer. Igual à cópia em `rpcClient`;
 * a paridade é conferida por teste.
 */
export const RPC_NOTIFICATIONS: ReadonlySet<string> = new Set([
  'voice.roster',
  'voice.revoked',
  // §19.8 manda o host emitir `voice.failed{reason:'channel-deleted'}` a cada participante,
  // e §15.5 declara o evento — mas a tabela de §16.3 não o listava, então em modo membro ele
  // não tinha por onde descer e a regra 2 ("tópico fora da tabela é descartado") o comia em
  // silêncio. Emenda de 2026-08-26.
  'voice.failed',
  'voice.signal',
  'share.started',
  'share.stopped',
  'share.viewersChanged',
  // §15.5 declara `share.failed{sessionId, reason}` e a tabela de §16.3 não o listava — a
  // mesma omissão de `voice.failed`. É por ele que o espectador cuja autorização foi
  // revogada descobre que a tela acabou PARA ELE, coisa que `share.stopped` (que é da
  // sessão inteira) e `share.viewersChanged` (que leva só a contagem) não dizem.
  'share.failed',
  'share.health',
  // §15.5/§17.6 declaram `voice.occupancyChanged` indo a **todos os membros conectados** —
  // é o que alimenta os avatares inline da sidebar (`RT-05`) —, e a tabela desta seção não
  // o listava. Terceira ocorrência da mesma omissão (`voice.failed`, `share.failed`), e a
  // pior delas: sem o tópico aqui, o `notify` do host devolvia `false` e a ocupação nunca
  // saía da máquina de quem hospeda. Quem não hospeda via a sala sempre vazia — inclusive
  // com gente dentro —, porque `query.structure` não tem produtor de ocupação fora do host
  // (§15.6). Emenda de 2026-08-26.
  'voice.occupancyChanged',
  // §16.4 (emenda de 2026-08-28) — a fila de karaokê mudou; nível, não sequência.
  'voice.queueChanged',
  'presence.changed',
  'typing.changed',
]);

/**
 * §31.8 — a tabela de notificações de `p2p-dm/1`, separada da de §16.3 **de propósito**.
 *
 * Fundir as duas num conjunto só tornaria os dois errados: `dm.typing` não é evento de
 * §15.5 (é de §31.16.2) e nenhum tópico de §16.3 faz sentido numa conversa de dois, onde não
 * há host para empurrar roster, sessão ou ocupação.
 */
export const RPC_NOTIFICATIONS_DM: ReadonlySet<string> = new Set([
  'dm.typing',
  // §31.15, emenda de 2026-09-02 (§109) — SDP e ICE de uma chamada de dois. A justificativa
  // que §16.3 dá para o host encaminhar ("antes de o ICE fechar não existe canal direto
  // entre os dois membros") não vale aqui: o canal existe, é este, e o Noise já o amarrou à
  // chave do par. Sem esta linha o `notify` devolveria `false` e a chamada não teria por
  // onde negociar — a quarta ocorrência da omissão de `voice.failed`/`share.failed`/
  // `voice.occupancyChanged`, e a primeira em que ela seria fatal em vez de invisível.
  'dm.signal',
  // §31.15 — "o outro está na chamada", a notificação efêmera que substitui o roster de
  // §17.6, e que leva junto o serviço STUN/TURN que este lado oferece (§17.3 simétrico).
  'dm.call',
]);

/** Por protocolo, que é como §16.3 e §31.8 declaram as suas tabelas. */
export const RPC_NOTIFICATIONS_BY_PROTOCOL: Record<RpcProtocolName, ReadonlySet<string>> = {
  community: RPC_NOTIFICATIONS,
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
  /**
   * §22.1 `voice.liveness` — todo pedido bem formado é prova de que o par ainda fala. É o
   * único sinal de vivacidade que não depende do transporte perceber a queda: um par cujo
   * `hello` de §22.1 (30 s) parou de chegar está morto para efeito de roster (§17.4).
   */
  readonly #onRequest: (method: string) => void;
  #down = false;

  constructor(opts: {
    protocol: RpcProtocolName;
    transport: RpcTransportPort;
    onRequest?: (method: string) => void;
    /** §31.18 — a coluna do par aceito. Só sobe o teto do protocolo, nunca o baixa em silêncio. */
    maxFrameBytes?: number;
  }) {
    this.#protocol = opts.protocol;
    this.#maxFrameBytes = opts.maxFrameBytes ?? RPC_FRAME_MAX_BYTES[opts.protocol];
    this.#transport = opts.transport;
    this.#onRequest = opts.onRequest ?? (() => {});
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
    // Simétrico do guarda do cliente: só **pedido** chega aqui, e é `m` que o identifica. A
    // resposta do par (que carrega `i` e não `m`) já caiu no `return` acima.
    this.#onRequest(req.m);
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
      const code = (err as { code?: string }).code;
      this.#reply({ i: req.i, ok: false, e: typeof code === 'string' ? code : 'E_INTERNAL' });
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
