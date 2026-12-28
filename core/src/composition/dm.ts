// O protocolo `p2p-dm/1` de §31.8 — o **terceiro** canal `protomux` de §16.1, ao lado de
// `p2p-community/1` e `p2p-admission/1`.
//
// Este arquivo é raiz de composição (§4). A **política** já existe e não mora aqui: os cinco
// estados, o aceite, o bloqueio silencioso, o teto de pendentes e o filtro de contato são de
// `directMessages` (L2, §103), que declara a porta de RPC e não importa transporte. O que se
// compõe aqui é o fio: descoberta, canal, handshake, os tetos de §31.18, a replicação dos
// dois cores no mesmo mux e o `dm.typing` efêmero.
//
// Quatro camadas de autenticação, todas de §31.8, e nenhuma nova:
//
//   1. **Transporte.** O Noise do `hyperdht` já autenticou `remotePublicKey`, e ela **é** a
//      chave de identidade do par (§5.1, §14.3 emenda). Não há handshake de identidade em
//      banda a construir.
//   2. **Vínculo da conversa.** O `conversationId` anunciado tem de ser exatamente
//      `BLAKE2b('dm-conv/1' ‖ min(remotePk, selfPk) ‖ max(remotePk, selfPk))`. Fecha
//      impersonação e transplante de conversa **antes** de qualquer trabalho criptográfico
//      caro — a mesma propriedade que A07 dá ao log.
//   3. **Posse do core.** `coreProof` sobre
//      `BLAKE2b('dm-core-possession/1' ‖ conversationId ‖ coreKey)`, assinado pela chave de
//      identidade do par. Mesma forma de R-19; é a **prova viva**, e o `dm.hello` no índice 0
//      é a prova durável (§31.8(3)).
//   4. **Autorização de canal.** `autorizaDm(par, conversa)` — o predicado de §31.8(4), que
//      mora em `directMessages`. É isso, e só isso, que impede um terceiro de replicar um
//      core de DM cuja chave tenha vazado.
//
// **Descoberta: nenhuma peça nova.** Por **L-24** a chave de identidade é o nó na DHT. O nó
// se anuncia sob o próprio par (`announceSelf`) e procura o par de cada conversa pela chave
// dele (`joinPeer`). **Não há tópico de conversa** — §31.8 recusou o tópico derivado do
// segredo compartilhado porque ele não funciona no primeiro contato.
//
// O anúncio é **incondicional** enquanto há identidade (§31.8, emenda de 2026-09-03). Ele já
// foi condicionado a existir conversa `accepted` ou `pending-out`, e isso fechava o primeiro
// contato: quem recebe não tem conversa nenhuma. Quem decide se um desconhecido pode falar é
// a política de contato de §31.9 regra 5, não o anúncio.
//
// **A sinalização de mídia viaja por aqui (§31.15).** É este cabo, autenticado por Noise contra
// exatamente a chave do par. A `remotePublicKey` **é** a autorização, ninguém mais encaminha
// nada e não há roster: as duas notificações de mídia
// entram na tabela de §31.8 ao lado do `dm.typing`, com a mesma disciplina at-most-once de
// §16.3 regra 1, e não existe nenhuma outra forma de quadro nova.
//
// **O canal é simétrico.** **Os dois lados abrem o canal e os dois respondem** — cada ponta roda um
// `RpcServer` e um `RpcClient` sobre o mesmo cabo. Quem **chama** `dmHello` é quem tem core:
// em `pending-in` não existe o meu core (§31.9 regra 1), logo não existe `coreProof` a
// enviar, e quem quer contato é o outro lado de qualquer forma.

import sodium from 'sodium-native';

import {
  DM_VERSION,
  dmConversationKey,
  dmCorePossessionHash,
  verifyDmSignature,
} from '../l1/dmCodec/index.ts';
import type { CoreHandle } from '../l0/corestore/index.ts';
import type { Swarm } from '../l0/swarm/index.ts';
import type { SwarmConnection } from '../l0/swarm/ports.ts';
import { PreMemberRateLimiter } from '../l2/invites/index.ts';
import {
  P2P_DM_PENDING_MAX_RECORDS,
  type DirectMessages,
  type DmConversationRow,
} from '../l2/directMessages/index.ts';
import { RpcClient } from '../l3/rpcClient/index.ts';
import {
  RPC_FRAME_MAX_BYTES,
  RPC_FRAME_MAX_BYTES_DM_ACCEPTED,
  RpcServer,
} from '../l3/rpcServer/index.ts';
import {
  muxOf,
  protomuxAoAbrirem,
  protomuxChannelTransport,
  type ProtomuxTransport,
} from '../l3/rpcServer/protomux.ts';

/** §31.8 — `dm.typing`: efêmero, TTL 5 s, refresh 3 s, teto de 1 / 2 s (números de §17.6). */
export const DM_TYPING_TTL_MS = 5_000;
export const DM_TYPING_REFRESH_MS = 3_000;
const DM_TYPING_RATE_MS = 2_000;

/** §31.18 — bucket por `remotePublicKey`, na coluna que se aplica. */
const BUCKET_DESCONHECIDO = { perPeerMax: 10, perPeerWindowMs: 60_000, perSubnetMax: 30, perSubnetWindowMs: 60_000 };
// A coluna do par aceito não tem teto por /24 ("—" em §31.18): `Infinity`, e não `0`. Com
// `0`, o primeiro quadro de um par com endereço conhecido estourava o teto (`0 >= 0`), e só
// não estourava porque o transporte nunca entregava endereço (emenda de 2026-12-07).
const BUCKET_ACEITO = {
  perPeerMax: 40,
  perPeerWindowMs: 10_000,
  perSubnetMax: Number.POSITIVE_INFINITY,
  perSubnetWindowMs: 0,
};

function b64(b: Uint8Array): string {
  return Buffer.from(b).toString('base64');
}

function unb64(v: unknown): Buffer | null {
  if (typeof v !== 'string') return null;
  const b = Buffer.from(v, 'base64');
  return b.length > 0 ? b : null;
}

function json(v: unknown): Uint8Array {
  return Buffer.from(JSON.stringify(v), 'utf8');
}

function parse(body: Uint8Array): Record<string, unknown> | null {
  try {
    const v = JSON.parse(Buffer.from(body).toString('utf8')) as unknown;
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * A chamada desta conversa (§31.15), que mora em `dmCall.ts`. O cabo leva os recados dela sem entendê-los, e diz quando a
 * outra ponta está ao alcance.
 */
export type OuvinteDaChamada = {
  chegou(conversationId: string, topico: TopicoDaChamada, corpo: Readonly<Record<string, unknown>>): void;
  conexao(conversationId: string, ha: boolean): void;
};
export type TopicoDaChamada = 'dm.call' | 'dm.signal';

export type DmTransportDeps = {
  readonly swarm: Swarm;
  /** A política de §31.9/§31.13 — L2, já pronta (§103). */
  readonly dm: DirectMessages;
  readonly identity: { readonly publicKey: Buffer; readonly secretKey: Buffer };
  /** §31.16.2 — os eventos saem por aqui; quem os leva ao renderer é B59. */
  readonly onEvent?: (topic: string, data: Record<string, unknown>) => void;
  readonly clock?: { now(): number };
  /** Um pedido do par deu num erro que ninguém esperava. */
  readonly aoFalhar?: (erro: unknown) => void;
  /**
   * §31.18/§27.2 — os tetos de frame das duas colunas (`P2P_RPC_MAX_FRAME_BYTES` para o par
   * aceito, `P2P_PREMEMBER_MAX_FRAME_BYTES` para o desconhecido) e
   * `P2P_DM_PENDING_MAX_RECORDS`. Ausente (rig), os defaults.
   */
  readonly limites?: {
    readonly maxFrameBytesAceito: number;
    readonly maxFrameBytesDesconhecido: number;
    readonly pendingMaxRecords: number;
  };
  /** §31.14 (emenda de 2026-12-25) — a conversa acabou de entrar no cabo do par. */
  readonly aoContatar?: (conversationId: string) => void;
  /** §31.11 — quantos registros do par já li nesta conversa. É o que se diz a ele. */
  readonly li?: (conversationId: string) => number;
  /** §31.11 — e quantos dos meus ele diz ter recebido. */
  readonly aoEntregar?: (conversationId: string, ate: number) => void;
  /**
   * §31.14 (emenda de 2026-12-25) — o meu core de anexos desta conversa já foi conferido com o
   * par? Perguntar é o que confere: a resposta fica gravada quando vira sim.
   */
  readonly conferirAnexos?: (conversationId: string) => Promise<boolean>;
};

export type DmTransport = {
  /**
   * Reavalia descoberta e canais a partir do estado de `directMessages`. Idempotente, e
   * chamável a cada mudança de conversa (aceite, bloqueio, `dm.forget`).
   */
  refresh(): void;
  /** Escrevi algo nesta conversa. A quem não quis a apresentação de antes, ela é feita de novo. */
  novidade(conversationId: string): void;
  /** Li algo nesta conversa: o par fica sabendo que chegou. */
  leitura(conversationId: string): void;
  /** A outra pessoa faz falta agora: chama-se já, em vez de esperar a vez dela. Ligada, nada muda. */
  procura(conversationId: string): void;
  /** §31.8 — publica `dm.typing`, com o teto de 1 / 2 s por conversa. */
  setTyping(conversationId: string, on: boolean): { ok: true } | { ok: false; code: string };
  /**
   * §31.15 — um recado da chamada ao par. Quem ele é já foi autenticado pelo Noise. `false`: não há cabo com ele, ou o
   * recado passa do teto. Nada é guardado para depois: chegaria a uma negociação que já não existe.
   */
  diz(conversationId: string, topico: TopicoDaChamada, corpo: Readonly<Record<string, unknown>>): boolean;
  ouveAChamada(o: OuvinteDaChamada): void;
  /** O par está digitando **agora**, pelo TTL de 5 s. Efêmero, nunca persistido. */
  typingDoPar(conversationId: string): boolean;
  /** Canais `p2p-dm/1` vivos — para métrica e teste. */
  channelCount(): number;
  /** Conexões que o transporte ainda acompanha — para métrica e teste. Só as vivas. */
  connectionCount(): number;
  stop(): Promise<void>;
};

type Canal = {
  readonly conversationId: string;
  readonly peerKeyHex: string;
  /** O stream da conexão — é dele que sai o mux em que os dois cores entram (§31.13). */
  readonly stream: object;
  readonly transport: ProtomuxTransport;
  readonly server: RpcServer;
  readonly client: RpcClient;
  /** `true` depois de um `dmHello` bem-sucedido em qualquer direção. */
  apresentado: boolean;
  /** Uma apresentação minha está no ar. Se algo mudou enquanto isso, faz-se outra ao fim dela. */
  perguntando: boolean;
  deNovo: boolean;
  /** Até onde já disse a ele que recebi o que escreveu, e se há um pedido desses no ar. */
  confirmei: number;
  confirmando: boolean;
  /** Quantas vezes ele recusou, e quando se tenta outra vez. */
  recusas: number;
  depois: NodeJS.Timeout | undefined;
  /** O que pedi dos registros dele: só um pedaço, enquanto não o aceitei. Acaba com o canal. */
  pedido: { readonly tudo: boolean; readonly fim: AbortController } | null;
  /**
   * §31.18 — a coluna em que o canal está. Nasce com a do estado da conversa na abertura e
   * sobe uma vez, no aceite, por `promover`.
   */
  aceito: boolean;
  /** Passa este cabo à coluna do par aceito: teto de frame, requests em voo e bucket. */
  promover(): void;
};

/** Quem não respondeu à apresentação é perguntado de novo depois disto. */
const PERGUNTA_DE_NOVO_MS = 5_000;
/** §31.11 — entre um "recebi até aqui" e o seguinte. O teto de §31.18 é da chamada também. */
const CONFIRMA_A_CADA_MS = 1_000;
/** Quem a recusou pode mudar de ideia: deixar de aceitar só conhecidos, ter lugar para mais um pedido. */
const RECUSOU_MS = 60_000;
const RECUSOU_MAX_MS = 15 * 60_000;

export function startDmTransport(deps: DmTransportDeps): DmTransport {
  const agora = (): number => deps.clock?.now() ?? Date.now();
  const emitir = (topic: string, data: Record<string, unknown>): void => deps.onEvent?.(topic, data);

  /** `stream` → mux (§16.1: uma conexão, um mux). */
  const muxes = new Map<object, unknown>();
  /** `conversationId` → canal vivo. Um por conversa: há um par só do outro lado. */
  const canais = new Map<string, Canal>();
  /**
   * §31.13 — `attachTo` não é idempotente: uma replicação por `(mux, core)`. Guarda o core, e
   * não só a chave, porque é daqui que `fecharCanal` o tira do mux (emenda de 2026-12-07).
   */
  const replicando = new WeakMap<object, Map<string, CoreHandle>>();
  const vivas = new Set<SwarmConnection>();
  /** §31.18 — um limitador por coluna da tabela. */
  const limiteDesconhecido = new PreMemberRateLimiter(BUCKET_DESCONHECIDO);
  const limiteAceito = new PreMemberRateLimiter(BUCKET_ACEITO);
  /** `conversationId` → quando o `dm.typing` do par expira, e quando eu publiquei o meu. */
  const typingDoPar = new Map<string, number>();
  const typingMeu = new Map<string, number>();
  let chamada: OuvinteDaChamada | null = null;
  let parado = false;

  // ── Derivações e leitura de estado ─────────────────────────────────────────────────

  const idDoPar = (peerKeyHex: string): string | null => {
    const k = dmConversationKey(deps.identity.publicKey, Buffer.from(peerKeyHex, 'hex'));
    return k === null ? null : k.toString('hex');
  };

  /** §31.18 — a coluna da tabela: par com conversa `accepted` ou par desconhecido. */
  const aceito = (row: DmConversationRow | null): boolean => row?.state === 'accepted';

  // ── §31.8 — descoberta, sem tópico ─────────────────────────────────────────────────

  const refresh = (): void => {
    if (parado) return;
    const linhas = deps.dm.listar();
    // §31.8 (emenda de 2026-09-03): quem **tem identidade** anuncia-se. Condicionar o anúncio
    // a já existir conversa tornava o primeiro contato impossível — quem recebe não tem
    // conversa nenhuma, e um nó que só é membro entra nos tópicos como `client` (§14.1) e
    // portanto não anuncia par nenhum. Sem anúncio não há a que o `joinPeer` do outro lado se
    // conectar, e a primeira mensagem só chegava a quem hospeda comunidade.
    deps.swarm.announceSelf();
    // Em `pending-in` eu continuo **não procurando** ninguém: o pedido chegou até mim, e ir
    // atrás dele antes de aceitar seria gastar conexão por quem eu ainda não decidi ouvir.
    for (const row of linhas) {
      const peerKeyHex = row.peer_key.toString('hex');
      if (row.state === 'accepted' || row.state === 'pending-out') {
        deps.swarm.joinPeer(peerKeyHex);
        continue;
      }
      if (row.state === 'pending-in' || row.state === 'left') {
        // `left` (B78) tem a mesma forma: não procuro quem esqueci, mas não derrubo o cabo
        // por onde ele pode voltar a falar — é por ele que a conversa volta como pedido.
        // Não procuro, mas também **não derrubo**: o cabo por onde o pedido chegou é o
        // mesmo por onde §31.9 baixa os `P2P_DM_PENDING_MAX_RECORDS` que dão ao pedido uma
        // primeira mensagem para mostrar. Fechá-lo aqui apagaria o pedido do olho de quem
        // ainda vai decidir sobre ele.
        deps.swarm.leavePeer(peerKeyHex);
        // §31.19 (B78) — o canal que serviu a conversa sai: por ele continuariam vindo blocos
        // do que a pessoa mandou apagar desta máquina. O que só espera o par voltar a falar fica.
        const canal = canais.get(row.conversation_id);
        if (row.state === 'left' && canal !== undefined && (replicando.get(canal.stream)?.size ?? 0) > 0) fecharCanal(row.conversation_id);
        continue;
      }
      // `blocked` é **silencioso**: recuso o canal e paro de conectar, e o bloqueado vê o
      // mesmo que veria se eu estivesse offline (§31.9 regra 2, **L-28**).
      deps.swarm.leavePeer(peerKeyHex);
      fecharCanal(row.conversation_id);
    }
    for (const conn of vivas) avaliar(conn);
    // §31.18 — a coluna é escolhida quando o canal abre, e o canal de uma conversa costuma
    // abrir **antes** do aceite: é por ele que o pedido chega. A conexão continua a mesma
    // depois de aceitar, e sem esta promoção o par aceito seguia pagando a coluna do
    // desconhecido até ela cair — 4 KiB de teto, e a oferta SDP de uma chamada, maior que
    // isso, sumia sem erro enquanto os candidatos ICE passavam (achado pelo smoke de voz
    // forçado a relay, emenda de 2026-12-06). Promover no lugar, e não fechar e reabrir: o
    // canal carrega a chamada e o `dm.typing`, e reabrir derrubaria os dois à toa.
    for (const canal of canais.values()) {
      if (!canal.aceito && aceito(deps.dm.conversa(canal.conversationId))) canal.promover();
    }
    // O aceite cria o meu core **depois** de o canal já existir (§31.9 regra 1), e é o
    // `dmHello` que leva a `coreKey` ao par: sem esta releitura, quem aceitou ficaria com um
    // canal vivo e mudo até a conexão cair, e o outro lado nunca saberia que agora há core.
    for (const canal of canais.values()) {
      if (canal.apresentado) continue;
      if (deps.dm.coreDe(canal.conversationId) === null) continue;
      void chamarHello(canal);
    }
  };

  const fecharCanal = (conversationId: string): void => {
    const canal = canais.get(conversationId);
    if (canal === undefined) return;
    canais.delete(conversationId);
    clearTimeout(canal.depois);
    canal.pedido?.fim.abort();
    canal.client.detach();
    canal.transport.close();
    // §31.8(4) (emenda de 2026-12-07) — os cores saem do mux junto com o canal. Quem fecha
    // daqui é o bloqueio, o esquecer e o par que deixou de ser autorizado, e nos três a
    // replicação tem de parar: com a conexão de pé (uma comunidade em comum basta), o que o
    // bloqueado escrevesse continuava entrando no disco de quem bloqueou, e o esquecido
    // voltava a baixar o que a pessoa mandou apagar. A marca de "já ligado" sai junto, para
    // a autorização que volta (desbloquear, recontato) religar. Stream morto não tem mux a
    // desfazer: `muxes` já o soltou, e criar um mux para ele seria a sobra que §97 nomeia.
    // A marca é da conexão, não do canal: o canal reaberto na mesma conexão encontra os cores
    // já ligados e não os liga de novo. Uma conexão é um par, e um par é uma conversa (§31.2
    // regra 3) — tudo o que está marcado neste stream é desta conversa.
    const muxDoCanal = muxes.get(canal.stream);
    const ligados = replicando.get(canal.stream);
    for (const core of ligados?.values() ?? []) {
      if (muxDoCanal !== undefined) core.unreplicate?.(muxDoCanal);
    }
    ligados?.clear();
  };

  // ── §31.8(3) — a prova de posse, viva ──────────────────────────────────────────────

  const provaDeCorePropria = (conversationKey: Buffer, coreKey: Buffer): Buffer => {
    const sig = Buffer.alloc(sodium.crypto_sign_BYTES);
    sodium.crypto_sign_detached(sig, dmCorePossessionHash(conversationKey, coreKey), deps.identity.secretKey);
    return sig;
  };

  const provaConfere = (a: {
    conversationKey: Buffer;
    coreKey: Buffer;
    coreProof: Buffer;
    peerKey: Buffer;
  }): boolean =>
    verifyDmSignature(a.coreProof, dmCorePossessionHash(a.conversationKey, a.coreKey), a.peerKey);

  // ── O handshake, nas duas direções ─────────────────────────────────────────────────

  /**
   * O corpo do `dmHello` que **eu** envio. `null` quando não tenho core — que é exatamente o
   * caso `pending-in` de §31.9 regra 1: antes do aceite não existe `dm.hello` do meu lado,
   * logo não existe `coreProof` a apresentar.
   */
  const meuHello = (conversationId: string): Record<string, unknown> | null => {
    const core = deps.dm.coreDe(conversationId);
    if (core === null) return null;
    const conversationKey = Buffer.from(conversationId, 'hex');
    return {
      dmVersion: DM_VERSION,
      conversationId,
      coreKey: b64(core.key),
      coreProof: b64(provaDeCorePropria(conversationKey, core.key)),
      escritos: core.length,
    };
  };

  /**
   * O lado que **responde**. A ordem das recusas é a de §14.4 (teto → bucket → decode →
   * assinatura → estado), e a última delas é a que §31.9 regra 2 obriga: bloqueado e
   * recusado-por-política devolvem o **mesmo** código, porque distingui-los seria o aviso que
   * o bloqueio silencioso recusa dar.
   */
  const responderHello = async (
    peerKeyHex: string,
    body: Uint8Array,
  ): Promise<Uint8Array | { code: string }> => {
    const req = parse(body);
    if (req === null) return { code: 'E_MALFORMED' };
    if (req['dmVersion'] !== DM_VERSION) return { code: 'E_VERSION_UNSUPPORTED' };

    const peerKey = Buffer.from(peerKeyHex, 'hex');
    const conversationKey = dmConversationKey(deps.identity.publicKey, peerKey);
    if (conversationKey === null) return { code: 'E_VALIDATION' };
    const conversationId = conversationKey.toString('hex');

    // §31.8(2) — o vínculo, **antes** de qualquer trabalho criptográfico caro.
    if (req['conversationId'] !== conversationId) return { code: 'E_DM_NOT_AUTHORIZED' };

    const coreKey = unb64(req['coreKey']);
    const coreProof = unb64(req['coreProof']);
    const escritos = req['escritos'];
    if (coreKey === null || coreProof === null || coreKey.length !== 32 || !Number.isSafeInteger(escritos)) {
      return { code: 'E_VALIDATION' };
    }
    // §31.8(3) — a prova viva. Sem ela, `coreKey` seria uma afirmação do par sobre si mesmo.
    if (!provaConfere({ conversationKey, coreKey, coreProof, peerKey })) {
      return { code: 'E_DM_NOT_AUTHORIZED' };
    }

    // A política é de L2 (§31.9): aceite, bloqueio, teto de pendentes, filtro de contato,
    // e RD-6 (chave de core imutável).
    const decisao = await deps.dm.receberHello({ peerKey, conversationId, coreKey, escritos: escritos as number });
    if (decisao.ok !== true) return { code: decisao.code };

    ligarReplicacao(peerKeyHex, conversationId);
    const resposta: Record<string, unknown> = { dmVersion: DM_VERSION, state: decisao.state };
    if (decisao.selfCoreKey !== null) {
      resposta['coreKey'] = b64(decisao.selfCoreKey);
      resposta['coreProof'] = b64(provaDeCorePropria(conversationKey, decisao.selfCoreKey));
      resposta['escritos'] = deps.dm.coreDe(conversationId)?.length ?? 0;
    }
    return json(resposta);
  };

  /**
   * O lado que **chama**. Só chama quem tem core; ver `meuHello`.
   *
   * Todo caminho que **não** apresenta emite (§31.13, emenda de 2026-09-05). O canal fica
   * vivo, `apresentado` continua `false` e a replicação nunca começa: sem evento, isso é um
   * travamento silencioso, e a UI não tem como descobrir por quê. `unauthorized` é para o par
   * ter recusado — indistinguível de bloqueio, por desenho (§31.9 regra 2). O handshake que
   * não fecha por outro motivo é `stalled` com `reason:'handshake'`, que não afirma recusa
   * nenhuma.
   */
  const chamarHello = async (canal: Canal): Promise<void> => {
    const daVez = (): boolean => !parado && !canal.apresentado && canais.get(canal.conversationId) === canal;
    if (canal.perguntando) { canal.deNovo = true; return; }
    clearTimeout(canal.depois);
    canal.perguntando = true;
    canal.deNovo = false;
    try { await apresentar(canal, (ms) => { canal.depois = setTimeout(() => { if (daVez()) void chamarHello(canal); }, ms).unref(); }); } finally { canal.perguntando = false; }
    if (canal.deNovo && daVez()) await chamarHello(canal);
  };
  const apresentar = async (canal: Canal, tentaDaquiA: (ms: number) => void): Promise<void> => {
    const naoApresentou = (state: 'unauthorized' | 'stalled', reason?: string): void => {
      emitir('dm.sync', {
        conversationId: canal.conversationId,
        state,
        lag: 0,
        ...(reason !== undefined ? { reason } : {}),
      });
    };

    const corpo = meuHello(canal.conversationId);
    if (corpo === null) return;
    const r = await canal.client.call('dmHello', json(corpo));
    if (r.ok !== true) {
      // Sem resposta, e com a conexão ainda de pé: o app do outro lado pode estar acabando de abrir, e só responde quando
      // souber se nos conhece. Pergunta-se de novo.
      if (parado || canais.get(canal.conversationId) !== canal) return;
      if (r.code === 'E_PEER_UNREACHABLE') {
        naoApresentou('stalled', 'handshake');
        tentaDaquiA(PERGUNTA_DE_NOVO_MS);
        return;
      }
      // Nada de novo para ele. A próxima mensagem (`novidade`) é que muda isso.
      if (r.code === 'E_NOT_READY') return;
      // §31.13 — `unauthorized` **não é distinguível de bloqueio, por desenho** (§31.9
      // regra 2). O evento diz o estado, nunca a causa.
      naoApresentou('unauthorized');
      tentaDaquiA(Math.min(RECUSOU_MS * 2 ** canal.recusas++, RECUSOU_MAX_MS));
      return;
    }
    const res = parse(r.body);
    if (res === null || res['dmVersion'] !== DM_VERSION) {
      naoApresentou('stalled', 'handshake');
      return;
    }

    const coreKey = unb64(res['coreKey']);
    const coreProof = unb64(res['coreProof']);
    const conversationKey = Buffer.from(canal.conversationId, 'hex');
    if (coreKey !== null && coreProof !== null) {
      // §31.8(3), simétrico ao servidor: 32 bytes **antes** da verificação. Sem isso, uma
      // chave de outro tamanho chegaria a `peer_core_key` no manifesto e RD-6 a congelaria
      // ali — a chave de um lado é imutável, inclusive quando está errada.
      if (coreKey.length !== 32) {
        naoApresentou('stalled', 'handshake');
        return;
      }
      const peerKey = Buffer.from(canal.peerKeyHex, 'hex');
      if (!provaConfere({ conversationKey, coreKey, coreProof, peerKey })) {
        naoApresentou('stalled', 'handshake');
        return;
      }
      const { escritos } = res;
      const decisao = await deps.dm.receberHello({
        peerKey,
        conversationId: canal.conversationId,
        coreKey,
        escritos: Number.isSafeInteger(escritos) ? (escritos as number) : 0,
      });
      // A recusa aqui é **minha** (bloqueio, política de contato, RD-6). Ela não vai para o
      // par — nada é respondido — e o estado local diz só que não sincronizou.
      if (decisao.ok !== true) {
        naoApresentou('stalled', 'handshake');
        return;
      }
    }
    canal.apresentado = true;
    ligarReplicacao(canal.peerKeyHex, canal.conversationId);
    void confirmar(canal);
    // §31.15 — só agora, e não quando o cabo abre: antes da apresentação ele pode ainda não saber que foi aceito, e o aviso
    // de chamada de quem não foi aceito é ignorado.
    if (canais.get(canal.conversationId) === canal) chamada?.conexao(canal.conversationId, true);
  };

  /**
   * §31.11 — digo ao par até onde recebi: é o "Entregue" dele. Um por vez, e o que chegar no meio vai no seguinte. Quem não
   * aceitou a conversa não se apresenta, e por isso não confirma nada (§31.9 regra 1). Pede resposta porque o teto de §31.18
   * come quadros calado, e o último não tem outro que o conserte.
   */
  const confirmar = async (canal: Canal): Promise<void> => {
    if (canal.confirmando) return;
    canal.confirmando = true;
    try {
      while (!parado && canal.apresentado && canais.get(canal.conversationId) === canal) {
        const ate = deps.li?.(canal.conversationId) ?? 0;
        if (ate <= canal.confirmei) return;
        const r = await canal.client.call('dmHave', json({ upTo: ate }));
        if (r.ok) canal.confirmei = ate;
        await new Promise((f) => { setTimeout(f, r.ok ? CONFIRMA_A_CADA_MS : PERGUNTA_DE_NOVO_MS).unref(); });
      }
    } finally { canal.confirmando = false; }
  };
  /** Quem ele é o Noise já disse, e a conversa é a deste cabo: ele só fala por si. */
  const responderHave = (conversationId: string, body: Uint8Array): Uint8Array | { code: string } => {
    const ate = parse(body)?.['upTo'];
    if (!Number.isSafeInteger(ate)) return { code: 'E_VALIDATION' };
    deps.aoEntregar?.(conversationId, ate as number);
    return json({});
  };

  // ── §31.13 — os dois cores no mesmo mux ────────────────────────────────────────────

  /**
   * "Registrar um core num mux é **uma** operação por `(mux, core)` — o `attachTo` do
   * hypercore não é idempotente. Mesma lição de §13.4."
   *
   * E antes de registrar, §31.8(4): `autorizaDm`. Sem ele, quem obtivesse a `dmPk` — que
   * trafega no handshake e fica em claro no manifesto — replicaria o core alheio.
   */
  const ligarReplicacao = (peerKeyHex: string, conversationId: string): void => {
    const canal = canais.get(conversationId);
    if (canal === undefined) return;
    if (!deps.dm.autorizaDm(Buffer.from(peerKeyHex, 'hex'), conversationId)) {
      fecharCanal(conversationId);
      return;
    }
    const row = deps.dm.conversa(conversationId);
    if (row === null) return;

    const stream = canal.stream;
    const jaLigado = replicando.get(stream) ?? new Map<string, CoreHandle>();
    replicando.set(stream, jaLigado);

    const meu = deps.dm.coreDe(conversationId);
    const dele = deps.dm.coreDoPar(conversationId);

    /** `true` se ele acabou de entrar no mux. */
    const ligar = (core: CoreHandle | null): boolean => {
      const chave = core?.key.toString('hex');
      if (core === null || chave === undefined || jaLigado.has(chave)) return false;
      core.replicate?.(mux(stream));
      jaLigado.set(chave, core);
      return true;
    };

    // O meu core eu **sirvo**; não há o que baixar dele. Bifurcado (§31.13, emenda de
    // 2026-12-02, B70), não sirvo: o par tem o outro ramo, e cada troca repetiria o conflito.
    const sync = deps.dm.sync(conversationId);
    if (sync !== 'forked') ligar(meu);
    // §31.13 (B57, §103.1) — `desynced` sai no contato com o par, e este é o contato: o meu
    // core acabou de entrar no mux do canal apresentado.
    if (sync === 'desynced') recuperarDesynced(conversationId);
    vigiarConflitoDoPar(conversationId, dele);
    const entrou = ligar(dele);
    // §14.2 — replicar o canal não baixa bloco nenhum por si só. Aceitar muda o que se pede, com o canal já de pé.
    if (dele !== null && (entrou || canal.pedido?.tudo !== (row.state !== 'pending-in'))) pedirDele(canal, dele, row);

    deps.aoContatar?.(conversationId);
    conferirAnexos(conversationId);

    emitir('dm.sync', { conversationId, state: 'catching-up', lag: 0 });
  };

  const pedirDele = (canal: Canal, dele: CoreHandle, row: DmConversationRow): void => {
    canal.pedido?.fim.abort();
    const fim = new AbortController();
    canal.pedido = { tudo: row.state !== 'pending-in', fim };
    const faixa = (de: number, ate: number): void => { dele.downloadRange?.(de, ate, fim.signal).catch(() => {}); };
    // §31.19 regra 1 (B78) — abaixo da marca de esquecimento, nada volta: nem à projeção, nem ao disco. Pedir os blocos dali
    // traria de volta exatamente o que a pessoa mandou apagar. Menos o primeiro, que diz quem ele é: pode não ter chegado
    // antes de eu recusar o pedido.
    const marca = row.forgotten_peer_length ?? 0;
    if (marca > 0) faixa(0, 0);
    // §31.9 — de um pedido não aceito, só um pedaço: ele não paga o disco de uma conversa inteira.
    if (canal.pedido.tudo) dele.download?.(marca, fim.signal);
    else faixa(marca, marca + (deps.limites?.pendingMaxRecords ?? P2P_DM_PENDING_MAX_RECORDS) - 1);
  };

  /**
   * §31.13 (B57, §103.1) — a saída de `desynced`, uma por vez por conversa; a decisão (e o
   * evento) é de `directMessages`.
   *
   * Uma tentativa espera o par por um prazo, e uma só por conexão não bastava: com a máquina
   * carregada, o primeiro `sync` do par passava do prazo, a tentativa concluía `indisponivel`, e
   * a conversa ficava `desynced` com o canal de pé até ele cair (medido na suíte sob carga).
   * Enquanto houver canal com o par e a conversa continuar `desynced`, tenta de novo. Vale
   * qualquer canal, e não só o que disparou: o gatilho de um canal novo que chega durante a
   * espera entre tentativas é descartado (já há uma em curso), e a tentativa em curso é quem o
   * atende. Sem canal, para; o próximo canal dispara de novo.
   */
  const recuperando = new Set<string>();
  const ENTRE_TENTATIVAS_MS = 1_000;
  const recuperarDesynced = (conversationId: string): void => {
    if (!canais.has(conversationId) || recuperando.has(conversationId)) return;
    recuperando.add(conversationId);
    const deVez = (): boolean =>
      !parado && canais.has(conversationId) && deps.dm.sync(conversationId) === 'desynced';
    void (async () => {
      while (deVez()) {
        const r = await deps.dm.recuperarDesynced(conversationId);
        if (r.ok !== true || r.resultado !== 'indisponivel') return;
        await new Promise((resolve) => setTimeout(resolve, ENTRE_TENTATIVAS_MS));
      }
    })()
      .catch(() => {})
      .finally(() => recuperando.delete(conversationId));
  };

  /**
   * §31.14 (emenda de 2026-12-25) — a conferência do core de anexos, enquanto houver canal. Ela
   * depende de o meu log ter voltado, de ele ter sido lido, e de o par ter a cópia dele aberta;
   * nada disso avisa, e o que o par disse some quando ele fecha a cópia (§22.4). Por isso se
   * pergunta de novo, e não só quando a pessoa vai anexar.
   */
  const conferindo = new Set<string>();
  const conferirAnexos = (conversationId: string): void => {
    const conferir = deps.conferirAnexos;
    if (conferir === undefined || conferindo.has(conversationId)) return;
    conferindo.add(conversationId);
    void (async () => {
      while (!parado && canais.has(conversationId) && !(await conferir(conversationId))) {
        await new Promise((resolve) => setTimeout(resolve, ENTRE_TENTATIVAS_MS));
      }
    })()
      .catch(() => {})
      .finally(() => conferindo.delete(conversationId));
  };

  /**
   * §31.13 (emenda de 2026-12-02, B70) — o core do PAR bifurcou: a mesma identidade dele
   * escreveu de duas máquinas, e esta trouxe o ramo que não é o meu. O hypercore fecha as
   * sessões do core e o cabo de L0 o reabre com o ramo que já estava aqui — mas a marca de
   * "já replica neste stream" continuava, e o core reaberto ficava fora do mux até a conexão
   * cair. Nada se marca deste lado: o meu core não divergiu, e eu continuo escrevendo.
   */
  const vigiados = new WeakSet<CoreHandle>();
  const vigiarConflitoDoPar = (conversationId: string, dele: CoreHandle | null): void => {
    if (dele === null || vigiados.has(dele) || dele.onConflict === undefined) return;
    vigiados.add(dele);
    dele.onConflict(() => {
      const canal = canais.get(conversationId);
      if (canal === undefined || !canal.apresentado) return;
      replicando.get(canal.stream)?.delete(dele.key.toString('hex'));
      ligarReplicacao(canal.peerKeyHex, conversationId);
    });
  };

  const mux = (stream: object): unknown => {
    const existente = muxes.get(stream);
    if (existente !== undefined) return existente;
    const novo = muxOf(stream as never);
    muxes.set(stream, novo);
    return novo;
  };

  // ── Uma conexão chegou ─────────────────────────────────────────────────────────────

  const avaliar = (conn: SwarmConnection): void => {
    if (parado) return;
    const conversationId = idDoPar(conn.remotePublicKeyHex);
    // `null` só acontece quando a `remotePublicKey` é a minha própria — `lo = hi` não é
    // conversa (§31.2 regra 5).
    if (conversationId === null) return;
    if (canais.has(conversationId)) return;

    const row = deps.dm.conversa(conversationId);
    // §31.9 regra 2 — bloqueado: recuso o canal e não conecto, **silenciosamente**. `left`
    // **não** entra aqui (emenda de 2026-11-28, B78): esquecer não é bloquear, e quem foi
    // esquecido e escreve de novo chega como pedido (`receberHello`), pagando o teto do
    // desconhecido abaixo.
    if (row?.state === 'blocked') return;

    // §31.18 — a coluna que se aplica, escolhida por conexão. Um par que nunca falou comigo
    // paga o teto do desconhecido, mesmo que já tenha um pedido pendente aqui.
    const parAceito = aceito(row);
    const maxFrameBytes = parAceito
      ? (deps.limites?.maxFrameBytesAceito ?? RPC_FRAME_MAX_BYTES_DM_ACCEPTED)
      : (deps.limites?.maxFrameBytesDesconhecido ?? RPC_FRAME_MAX_BYTES.dm);
    let limitador = parAceito ? limiteAceito : limiteDesconhecido;

    let canalCriado: Canal | undefined;
    const transport = protomuxChannelTransport(mux(conn.stream as unknown as object) as never, {
      protocol: 'dm',
      // A chave do canal é o `conversationId`: dois canais `p2p-dm/1` na mesma conexão são
      // impossíveis (há uma conversa por par, §31.2 regra 3), mas a chave é a que identifica
      // o assunto, como o `coreKey` faz em `p2p-community/1`.
      id: Buffer.from(conversationId, 'hex'),
      maxFrameBytes,
      onClose: () => {
        // O fechamento chega depois, assíncrono: se um canal novo da mesma conversa já
        // ocupou o lugar (o `refresh` fecha e reavalia no mesmo passo), não é este que sai,
        // e o estado da conversa já é o do canal novo.
        clearTimeout(canalCriado?.depois);
        canalCriado?.pedido?.fim.abort();
        const atual = canais.get(conversationId);
        if (atual !== undefined && atual !== canalCriado) return;
        canais.delete(conversationId);
        typingDoPar.delete(conversationId);
        chamada?.conexao(conversationId, false);
        // **Fechado não se reabre daqui (emenda de 2026-12-07).** Quem fechou de propósito
        // (esquecer, bloquear) é quem decide se o canal volta: ao reabrir, a conexão deste
        // lado o atende pelo `pair` de `atender`. Reabrir a cada fechamento remoto era um
        // laço contra quem bloqueou — o `protomux` dele recusa na hora o canal que ninguém
        // registrou, a recusa chega aqui como fechamento remoto, e o canal reabria na
        // velocidade da rede, com um `dm.sync{unauthorized}` por volta (25 mil em 2 s no rig).
      },
    });
    if (transport === null) return;

    // §14.4, ordem 2 → 3: o bucket **antes** do decode. Quadro limitado não existe para nós.
    //
    // O limitador é consultado **uma vez por quadro**, não uma vez por assinante: neste canal
    // há dois (o `RpcServer` e o `RpcClient`, porque `p2p-dm/1` é simétrico), e envolver cada
    // assinatura no `check` cobraria dois tokens pelo mesmo quadro — o teto de 10 req/60 s de
    // §31.18 viraria 5 sem que nada no código dissesse isso.
    const ouvintes = new Set<(raw: Uint8Array) => void>();
    transport.onFrame((raw) => {
      if (!limitador.check(conn.remotePublicKeyHex, conn.remoteAddress).allowed) return;
      for (const cb of [...ouvintes]) cb(raw);
    });
    const comLimite = {
      send: (frame: Uint8Array) => transport.send(frame),
      onFrame: (cb: (raw: Uint8Array) => void) => {
        ouvintes.add(cb);
      },
      onDown: (cb: () => void) => transport.onDown(cb),
    };

    const server = new RpcServer({ protocol: 'dm', transport: comLimite, maxFrameBytes, ...(deps.aoFalhar === undefined ? {} : { aoFalhar: deps.aoFalhar }) });
    server.register('dmHello', (body) => responderHello(conn.remotePublicKeyHex, body));
    server.register('dmHave', (body) => responderHave(conversationId, body));

    const client = new RpcClient({
      protocol: 'dm',
      transport: comLimite,
      role: parAceito ? 'member' : 'pre-member',
      maxFrameBytes,
    });
    client.onNotify((topic, body) => {
      if (topic === 'dm.typing') {
        const p = parse(body);
        const on = p?.['on'] === true;
        // Efêmero, corrigido por TTL, at-most-once (**L-13**): nada disto é persistido, e uma
        // perda se conserta sozinha em 5 s.
        if (on) typingDoPar.set(conversationId, agora() + DM_TYPING_TTL_MS);
        else typingDoPar.delete(conversationId);
        emitir('dm.typing', { conversationId, on });
        return;
      }
      // §31.15 — este quadro entrou por um canal que o Noise amarrou à chave do par: um terceiro não tem por onde mandá-lo.
      if (topic === 'dm.signal' || topic === 'dm.call') {
        const p = parse(body);
        if (p !== null) chamada?.chegou(conversationId, topic, p);
      }
    });

    const canal: Canal = {
      conversationId,
      peerKeyHex: conn.remotePublicKeyHex,
      stream: conn.stream as unknown as object,
      transport,
      server,
      client,
      apresentado: false,
      perguntando: false,
      deNovo: false,
      confirmei: 0,
      confirmando: false,
      recusas: 0,
      depois: undefined,
      pedido: null,
      aceito: parAceito,
      promover() {
        if (canal.aceito) return;
        canal.aceito = true;
        const teto = deps.limites?.maxFrameBytesAceito ?? RPC_FRAME_MAX_BYTES_DM_ACCEPTED;
        transport.elevarTeto(teto);
        server.elevarTeto(teto);
        client.elevarTeto(teto);
        client.setRole('member');
        limitador = limiteAceito;
      },
    };
    canalCriado = canal;
    canais.set(conversationId, canal);
    void chamarHello(canal);
  };

  // ── §31.8 — `dm.typing` ────────────────────────────────────────────────────────────

  const setTyping = (conversationId: string, on: boolean): { ok: true } | { ok: false; code: string } => {
    const canal = canais.get(conversationId);
    // Nunca enfileira (§31.16.1): sem canal, a notificação simplesmente não acontece.
    if (canal === undefined) return { ok: true };
    const ultimo = typingMeu.get(conversationId);
    const now = agora();
    if (on && ultimo !== undefined && now - ultimo < DM_TYPING_RATE_MS) {
      return { ok: false, code: 'E_RATE_LIMITED' };
    }
    if (on) typingMeu.set(conversationId, now);
    else typingMeu.delete(conversationId);
    canal.server.notify('dm.typing', json({ on }));
    return { ok: true };
  };

  const procura = (conversationId: string): void => {
    const row = canais.has(conversationId) ? null : deps.dm.conversa(conversationId);
    if (row !== null) deps.swarm.chamar(row.peer_key.toString('hex'));
  };

  // ── Ciclo de vida ──────────────────────────────────────────────────────────────────

  // Pela fachada, e não por `swarm.backend`: a conversa direta pode ser montada junto com a
  // identidade (§31, emenda de 2026-09-03), e nessa ordem o backend de rede ainda não foi
  // anexado. Ler o backend uma vez deixaria este transporte surdo para sempre.
  /**
   * §31.8 — o lado que atende. O `p2p-dm/1` é aberto pelos dois, mas um dos lados pode chegar
   * sem canal: fechou-o ao esquecer, ou o par acabou de desbloquear. Quando o par abre e aqui
   * não há canal, `avaliar` decide — cria o canal, que o `protomux` casa com o pedido, ou
   * recusa calado (`blocked`), que é o silêncio de §31.9 regra 2.
   */
  const atender = (conn: SwarmConnection): void => {
    const conversationId = idDoPar(conn.remotePublicKeyHex);
    if (conversationId === null) return;
    protomuxAoAbrirem(
      mux(conn.stream as unknown as object) as never,
      { protocol: 'dm', id: Buffer.from(conversationId, 'hex') },
      () => avaliar(conn),
    );
  };

  const off = deps.swarm.onConexao((conn) => {
    vivas.add(conn);
    // A conexão que morreu sai dos dois mapas: sem isto, cada reconexão deixava o stream
    // morto (e o mux dele) preso aqui até o processo acabar, e todo `refresh` reavaliava
    // conexões que não existem mais.
    const stream = conn.stream as unknown as object;
    conn.stream.once('close', () => {
      vivas.delete(conn);
      muxes.delete(stream);
    });
    atender(conn);
    avaliar(conn);
  });

  refresh();

  return {
    refresh,
    novidade(conversationId: string): void {
      const canal = canais.get(conversationId);
      if (canal === undefined) procura(conversationId);
      else if (!canal.apresentado) void chamarHello(canal);
    },
    leitura(conversationId: string): void {
      const canal = canais.get(conversationId);
      if (canal !== undefined) void confirmar(canal);
    },
    procura,
    setTyping,
    diz: (conversationId, topico, corpo) => canais.get(conversationId)?.server.notify(topico, json(corpo)) ?? false,
    ouveAChamada(o): void {
      chamada = o;
    },
    typingDoPar(conversationId: string): boolean {
      const ate = typingDoPar.get(conversationId);
      if (ate === undefined) return false;
      if (ate <= agora()) {
        typingDoPar.delete(conversationId);
        return false;
      }
      return true;
    },
    channelCount(): number {
      return canais.size;
    },
    connectionCount(): number {
      return vivas.size;
    },
    async stop(): Promise<void> {
      parado = true;
      off();
      for (const id of [...canais.keys()]) fecharCanal(id);
      vivas.clear();
      muxes.clear();
      await Promise.resolve();
    },
  };
}
