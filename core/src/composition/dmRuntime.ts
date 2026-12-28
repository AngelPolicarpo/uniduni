// A montagem do subsistema de conversa direta (§31) — raiz de composição (§4).
//
// Quatro peças existem e nenhuma se conhece, por desenho: `dmCodec`/`dmFold` (L1) não fazem
// I/O; `dmProjector` (L1→L0) é o **único** escritor de `view.db` e não decide nada;
// `directMessages` (L2) é a política e não importa transporte nem codec; `composition/dm.ts`
// é o fio. Este arquivo é o que as liga, e é o único lugar onde a chave secreta de identidade
// e a `dmContentKey` coexistem com o resto.
//
// O que ele decide, e por quê:
//
//   §31.3   a `dmContentKey` é derivada **aqui** e não sai daqui. Ela entra no `DmContext` do
//           projetor e no escritor; nenhuma porta de `directMessages` a carrega, e ela nunca
//           cruza o IPC-R (§3.2 item 5, sem exceção).
//   §31.10  escrever é `core.append` no próprio core, com a barreira do `self_high_water`
//           **antes** — que é de `directMessages` (§103). Aqui só se constrói o registro.
//   §10.5   a segunda metade da barreira: `dm_local_read_state` recomputado no boot e
//           `dm.unreadChanged` depois do commit. §4 não dá `manifest` ao `dmProjector` nem
//           `view` a `directMessages`, então o cruzamento das duas é de quem compõe o boot —
//           exatamente como já acontece com o `local_read_state` da comunidade.
//   §31.16.2 os doze eventos saem por um `onEvent` só, e é o `EventFanout` que os roteia.

import path from 'node:path';

import sodium from 'sodium-native';

import { computeHandle } from '../l0/identity/index.ts';

import { deriveDmBlobsKeyPair, type CoreHandle, type WritableCoreHandle } from '../l0/corestore/index.ts';
import { Loja } from '../l0/corestore/loja.ts';
import type { ManifestDb } from '../l0/manifest/index.ts';
import type { Swarm } from '../l0/swarm/index.ts';
import type { ViewDb } from '../l0/view/index.ts';
import {
  DM_KINDS,
  DM_VERSION,
  decodeDmEnvelope,
  decodeDmOp,
  dmContentKey,
  dmConversationKey,
  dmCorePossessionHash,
  dmOpSigningHash,
  encodeDmEnvelope,
  encodeDmOp,
  encodeDmPayload,
  sealDmPayload,
  type DmHeader,
  type DmKindName,
  type DmPayloadOf,
} from '../l1/dmCodec/index.ts';
import { checkDmMessageContent, DmMessagesEmMemoria, emptyDmState, ordSumOf, type DmOrigin, type DmState } from '../l1/dmFold/index.ts';
import {
  DmProjector,
  corteDoEstado,
  estadoDoCorte,
  fotosDoCorte,
  lePonto,
  lerCorte,
  serializarCorte,
  type DmFotos,
  type DmIdentidadeDaConversa,
  type DmProjectedEvent,
} from '../l1/dmProjector/index.ts';
import { dmEntityId } from '../l1/idgen/index.ts';
import {
  DirectMessages,
  type DmEvent,
  type DmRecomposicao,
  type DmSyncState,
} from '../l2/directMessages/index.ts';
import { startDmTransport, type DmTransport } from './dm.ts';
import { dmQueryPorts, type DmQueryPorts, type SharedCommunityDto } from './dmQueries.ts';
import { aeadSealPacked } from './segredos.ts';

/** O recorte do `attachment` de §31.5 que a guarda de RD-11 e a de §13.7 precisam ver. */
type DmAnexoDoPayload = {
  readonly blob?: { readonly blobsCoreKey?: Buffer };
  readonly hash: Buffer;
};

/**
 * §31.13 (B57, §103.1) — quanto a saída de `desynced` espera o par dizer o que tem do meu core.
 * Não é ritmo de produto: o `sync` do hypercore chega um ou dois round-trips depois de o core
 * entrar no mux. O prazo só impede que uma tentativa sem contato fique pendurada; sem contato,
 * o desfecho é `indisponivel`, e a próxima conexão tenta de novo.
 */
const RECOMPOSICAO_ESPERA_MS = 15_000;
const RECOMPOSICAO_PASSO_MS = 100;

function dormir(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * §31.13 — a saída de `desynced` (B57, §103.1; `ACHADO-G14-01` e `-05`), medida em
 * `hypercore@11.35.1` por `test/dm-desynced.test.ts`.
 *
 * O core próprio encurtado entra no mux do canal como sempre — o meu core eu sirvo (§31.13) —,
 * e no primeiro `sync` do par o hypercore pede sozinho a atualização assinada: a árvore volta
 * ao comprimento que o par tem, assinada pela minha própria chave. Daí em diante appendar não
 * bifurca, mesmo sem os blocos aqui: quem decide o índice do próximo append é a árvore, não o
 * bloco. Isso também foi medido com o par tendo limpado os blocos (§31.19).
 *
 * - `restaurado`: o par disse o que tem, a árvore chegou a isso, e isso cobre a marca.
 * - `inexistente`: a árvore chegou ao que o par tem, e a marca está acima. O que falta não
 *   está em lugar nenhum que se alcance: é o append que não landou de `ACHADO-G14-05`.
 * - `indisponivel`: nenhum par disse o que tem no prazo, **ou disse mais do que chegou**. O
 *   segundo caso é o que não pode virar `inexistente`: baixar a marca abaixo do que o par tem
 *   e appendar ali é o fork de `ACHADO-G14-02`.
 */
export async function recomporDoPar(a: {
  readonly core: CoreHandle;
  readonly alvo: number;
  /** O núcleo está fechando: para de esperar. */
  readonly parado: () => boolean;
  readonly esperaMs?: number;
  readonly passoMs?: number;
}): Promise<DmRecomposicao> {
  const { core } = a;
  if (core.remoteLengths === undefined) return { resultado: 'indisponivel' };
  const limite = performance.now() + (a.esperaMs ?? RECOMPOSICAO_ESPERA_MS);
  let doPar: number | null = null;
  for (;;) {
    const comprimentos = core.remoteLengths();
    if (comprimentos.length > 0) {
      doPar = Math.max(...comprimentos);
      if (core.length >= doPar) break;
    }
    if (a.parado() || performance.now() >= limite) break;
    await dormir(a.passoMs ?? RECOMPOSICAO_PASSO_MS);
  }
  if (doPar === null || core.length < doPar) return { resultado: 'indisponivel' };
  return core.length >= a.alvo ? { resultado: 'restaurado' } : { resultado: 'inexistente' };
}

function recusar(code: string, extra: Record<string, unknown> = {}): never {
  throw Object.assign(new Error(code), { code, ...extra });
}

export type DmRuntimeDeps = {
  /** B65 — a falha de escrita da projeção da conversa vai para o vigia do disco. */
  readonly aoFalharEscrita?: (err: unknown) => void;
  readonly manifest: ManifestDb;
  readonly view: ViewDb;
  readonly swarm: Swarm;
  /** §5.1 — a identidade local. `null` enquanto o núcleo está em `awaiting-identity`. */
  identity(): { readonly publicKey: Buffer; readonly secretKey: Buffer } | null;
  /** §5.4 — a Data Key, para cifrar o atalho `self_core_seed_enc` de §31.12. */
  readonly dataKey: Buffer;
  /** Diretório dos cores desta instalação (§10.1). */
  readonly coresDir: string;
  /** §10.6 — hash do binário do `dmFold`, o mesmo `foldBuildId` do resto do boot. */
  readonly foldBuildId: string;
  /** §31.16.2 — a saída única dos doze eventos. */
  onEvent(topic: string, data: Readonly<Record<string, unknown>>): void;
  /**
   * §31.5 — o perfil que vai no `dm.hello` de gênese. §31.7.5 exige `displayName` de **2 a
   * 32 code points**: um nome vazio faz o `dmFold` recusar a gênese com `E_VALIDATION`, e RD-1
   * marca aquele lado **inteiro** como `invalid` — a conversa nasce morta. A composição
   * entrega o perfil da identidade (emenda de 2026-12-10); o `handle` de §6.1, derivado da
   * chave e nunca vazio, é só o piso.
   */
  perfil?(): { readonly displayName: string; readonly avatarColor: number } | null;
  /** §31.9 regra 5 — tem comunidade em comum com este par? */
  compartilhaComunidade?(peerKey: Buffer): boolean | Promise<boolean>;
  /**
   * §31.16.3 `query.sharedCommunities` (emenda de 2026-12-10) — QUAIS comunidades, com o
   * nome que o par usa em cada uma. A composição deriva `compartilhaComunidade` desta mesma
   * função, para a tela e a política nunca discordarem.
   */
  comunidadesEmComum?(peerKey: Buffer): readonly SharedCommunityDto[];
  now?(): number;
  /** §27.2 `P2P_REMOVED_RETENTION_DAYS`. */
  retentionDays?: number;
  /**
   * §31.18/§27.2 (emenda de 2026-12-01, B82) — os quatro `P2P_DM_*` e os dois tetos de
   * frame de §14.4 com a coluna que se aplica. Ausente (rig), os defaults dos módulos.
   */
  readonly limites?: {
    readonly maxConversations: number;
    readonly pendingMax: number;
    readonly pendingMaxRecords: number;
    readonly storageWarnBytes: number;
    readonly maxFrameBytesAceito: number;
    readonly maxFrameBytesDesconhecido: number;
  };
  /**
   * §31.14 — o core de **blobs** desta conversa, anexado ao `BlobManager` de §13.
   *
   * A porta existe porque §4 não deixa `dmRuntime` conhecer `blobs` (L2) nem o
   * `corestore` de blobs: quem liga os dois é quem compõe o boot. A `seed` que atravessa é
   * a de §31.3 derivada aqui — ela é material de identidade, e derivá-la fora seria dar o
   * `identitySeed` a mais um módulo.
   *
   * Ausente = conversa sem anexos (o rig de teste dos cabos, e o caminho de `pending-in`,
   * que não tem core nenhum). Nesse caso `dm.send` com anexo recusa em vez de escrever um
   * `blobsCoreKey` que ninguém serve.
   */
  blobs?: {
    /** Abre/anexa o core de blobs local desta conversa e devolve a chave pública dele. */
    anexar(conversationId: string, seed: Buffer): Promise<Buffer>;
    /** Fecha o core, sem apagar nada. */
    soltar(conversationId: string): Promise<void>;
    /** §31.19 — `dm.forget`: os arquivos dos dois lados saem do disco. Do meu core fica a contagem dos blocos. */
    apagar?(conversationId: string): Promise<void>;
    /** §31.14 (emenda de 2026-12-25) — abre a cópia daqui do core de anexos do par, sem baixar. */
    abrirCopiaDoPar?(conversationId: string, blobsCoreKey: Buffer): Promise<void>;
    /** §31.14 (emenda de 2026-12-25) — o par disse o que tem do meu, e o meu já chegou a isso? */
    alcancaOPar?(conversationId: string): boolean;
    /** §31.14 (emenda de 2026-12-25) — o próximo anexo começa no bloco `blocos`, ou depois; `false` se não deu. */
    pularAte?(conversationId: string, blocos: number): Promise<boolean>;
    /**
     * §31.8(4) (emenda de 2026-12-07) — reconfere a quem os anexos desta conversa são servidos.
     * O estado da conversa decide (`autorizaDm`): bloqueada, os blocos param de sair.
     */
    reavaliar?(conversationId: string): void;
    /**
     * §13.7 regra 1 — este núcleo escreveu mesmo este blob? `dm.send` recebe o `attachment`
     * completo no argumento (§31.16.1), diferente de `message.send`, que manda só o
     * `ticketId`; a regra é a mesma nos dois, e sem este confronto o renderer poderia
     * apontar a mensagem para bytes que ninguém staged.
     */
    foiStaged(a: {
      readonly blobsCoreKey: Buffer;
      readonly blobIdHex: string;
      readonly hash: Buffer;
    }): boolean;
    /**
     * §31.16.3 — o estado de download deste blob (`local_blob_cache`, §13.4), para o
     * `AttachmentDto` que a query devolve. §31.14 reutiliza os oito estados de cache sem
     * alteração; a query da DM precisava lê-los, e não lia.
     */
    cache?(blobsCoreKey: Buffer, blobIdHex: string): {
      readonly state: string;
      readonly bytesDownloaded: number;
      readonly path: string | null;
    } | null;
  };
  /** §31.13 (emenda de 2026-12-25) — o `dm.hello` foi escrito no contato, e não no comando. */
  aoNascerDepois?(conversationId: string): void;
  /** Uma conversa não abriu na partida. As outras seguem, e esta é tentada de novo quando alguém a usar. */
  aoFalharAbrir?(conversationId: string, erro: unknown): void;
  /** Injetável para teste: sem isto, cores de verdade em disco. */
  abrirCore?(a: {
    readonly conversationId: string;
    readonly own: boolean;
    readonly keyPair?: { readonly publicKey: Buffer; readonly secretKey: Buffer };
    readonly coreKey?: Buffer;
  }): Promise<CoreHandle>;
};

/** Estado vivo por conversa que não mora em banco nenhum. */
type Vivo = {
  projetor: DmProjector;
  /** `'lo'` quando a minha chave de identidade é a menor das duas (§31.2). */
  readonly meuLado: DmOrigin;
  readonly contentKey: Buffer;
  readonly selfCore: CoreHandle | null;
  ultimoDeliveredUpTo: number;
};

export type DmRuntime = {
  readonly dm: DirectMessages;
  readonly transport: DmTransport;
  readonly queries: DmQueryPorts;
  /**
   * §31.10 — a terceira classe de escrita: síncrona, com o registro **já no log**. A tela repete, com o mesmo `clientRef`,
   * o pedido que ficou sem resposta quando o núcleo reiniciou: o que já entrou não entra de novo.
   */
  escrever<K extends DmKindName>(
    conversationId: string,
    kind: K,
    payload: DmPayloadOf<K>,
    clientRef?: string,
  ): Promise<{ readonly messageId: string; readonly ordSum: number }>;
  /** `dm.markRead` (§31.16.1) — zera a contagem por watermark (A28). */
  markRead(conversationId: string): { readonly unreadCount: 0 };
  /** `dm.activate` (§31.16.1) — a pessoa abriu esta conversa: procura-se a outra ponta já. */
  activate(conversationId: string): void;
  /**
   * §31.14 / RD-11 — o core de blobs **local** desta conversa. É o que `blob.stage` grava e
   * o que a guarda de RD-11 confere antes de deixar um anexo entrar no log.
   */
  blobsCoreKeyOf(conversationId: string): Buffer | null;
  /**
   * §31.14 (emenda de 2026-12-25) — dá para anexar nesta conversa? `false` só depois de restaurar
   * um backup, enquanto não se sabe até onde os meus anexos de antes chegaram ao par.
   */
  conferirAnexos(conversationId: string): Promise<boolean>;
  /** O que escrevi aqui já foi todo lido do disco? Antes disso, a falta de uma mensagem no banco não diz nada. */
  lida(conversationId: string): boolean;
  boot(): Promise<void>;
  close(): Promise<void>;
};

export async function criarDmRuntime(deps: DmRuntimeDeps): Promise<DmRuntime> {
  const now = deps.now ?? Date.now;
  const vivos = new Map<string, Vivo>();
  /** Fechando: a saída de `desynced` em curso para de esperar o par. */
  let fechado = false;

  const eu = (): { publicKey: Buffer; secretKey: Buffer } => {
    const i = deps.identity();
    if (i === null) recusar('E_UNKNOWN_COMMAND');
    return i;
  };

  // ── §31.3 — a derivação que não sai daqui ──────────────────────────────────────────

  const chaveDeConteudo = (conversationKey: Buffer, peerKey: Buffer): Buffer => {
    const k = dmContentKey(eu().secretKey, peerKey, conversationKey);
    if (k === null) recusar('E_INTERNAL');
    return k;
  };

  /** O perfil local, com o piso de §31.7.5 garantido. */
  const perfil = (): { displayName: string; avatarColor: number } => {
    const p = deps.perfil?.();
    const nome = p?.displayName ?? '';
    return {
      displayName: nome.trim().length >= 2 ? nome : computeHandle(eu().publicKey),
      avatarColor: p?.avatarColor ?? 0,
    };
  };

  const assinar = (digest: Buffer): Buffer => {
    const sig = Buffer.alloc(sodium.crypto_sign_BYTES);
    sodium.crypto_sign_detached(sig, digest, eu().secretKey);
    return sig;
  };

  // ── Cores ──────────────────────────────────────────────────────────────────────────

  /** §5.3 — os dois lados de todas as conversas, num banco só. Cada um é da conversa dele, diga o par o que disser. */
  const loja = new Loja(path.join(deps.coresDir, 'dm', 'registros'), 'mensagens');

  /**
   * Cabos abertos, por `(conversa, lado)`: um só de cada, sempre.
   *
   * `directMessages` remonta a conversa a cada transição de estado (aceite, desbloqueio,
   * vínculo de core), e cada remontagem repede os dois cabos. Quem tem o ciclo de vida do core é a
   * composição (§4); é aqui que ele mora.
   *
   * O que o mapa guarda é a **promessa**, não o cabo pronto: o aceite vem do IPC-R e o vínculo de
   * `peerCoreKey` vem do handshake do fio, por caminhos independentes, e o segundo espera o primeiro
   * em vez de abrir outro. Uma abertura que falha sai do mapa: cachear a rejeição faria um erro
   * transitório condenar a conversa até o próximo boot.
   */
  const cabos = new Map<string, Promise<CoreHandle>>();

  const cabo = <T extends CoreHandle>(chave: string, abrir: () => Promise<T>): Promise<T> => {
    const existente = cabos.get(chave);
    if (existente !== undefined) return existente as Promise<T>;
    const novo = abrir().catch((erro: unknown) => {
      cabos.delete(chave);
      throw erro;
    }) as Promise<T>;
    cabos.set(chave, novo);
    return novo;
  };

  const abrirProprio = async (a: {
    conversationId: string;
    keyPair: { publicKey: Buffer; secretKey: Buffer };
  }): Promise<WritableCoreHandle> =>
    await cabo(`${a.conversationId}:self`, async () =>
      deps.abrirCore !== undefined
        ? ((await deps.abrirCore({ conversationId: a.conversationId, own: true, keyPair: a.keyPair })) as WritableCoreHandle)
        : await loja.abre({ key: a.keyPair.publicKey, par: a.keyPair, dono: `${a.conversationId}/self` }),
    );

  const abrirDoPar = async (a: { conversationId: string; coreKey: Buffer }): Promise<CoreHandle> =>
    await cabo(`${a.conversationId}:peer`, async () =>
      deps.abrirCore !== undefined
        ? await deps.abrirCore({ conversationId: a.conversationId, own: false, coreKey: a.coreKey })
        : await loja.abre({ key: a.coreKey, dono: `${a.conversationId}/peer` }),
    );

  /**
   * §31.13 — a saída de `desynced` (`recomporDoPar`). Com a árvore de volta, os blocos vêm
   * depois, em background, para a projeção — a partir da marca de esquecimento, como o core do
   * par em `ligarReplicacao`, e relida depois da espera: a conversa pode ter sido esquecida
   * enquanto isso, e pedir da marca antiga traria de volta o que a pessoa mandou apagar.
   */
  const recompor = async (a: {
    readonly conversationId: string;
    readonly core: CoreHandle;
    readonly alvo: number;
  }): Promise<DmRecomposicao> => {
    const r = await recomporDoPar({ core: a.core, alvo: a.alvo, parado: () => fechado });
    if (r.resultado !== 'indisponivel') {
      const row = deps.manifest.getDmConversation(a.conversationId);
      if (row !== null && row.state !== 'left') a.core.download?.(row.forgotten_self_length ?? 0);
    }
    return r;
  };

  // ── §10.5 — a segunda metade da barreira ───────────────────────────────────────────

  /**
   * `dm_local_read_state` recomputado, e `dm.unreadChanged` **depois** do commit. A contagem é uma consulta (A28), nunca um
   * acumulador: refazê-la não conta nada duas vezes.
   */
  const recomputarNaoLidas = (conversationId: string): void => {
    const marca = deps.manifest.getDmReadState(conversationId);
    const n = queries.naoLidas(conversationId);
    if (marca !== null && marca.unread_count === n) return;
    deps.manifest.setDmReadState(conversationId, marca?.read_up_to ?? 0, n);
    deps.onEvent('dm.unreadChanged', { conversationId, unreadCount: n });
  };

  // ── §31.16.2 — a saída única dos eventos ───────────────────────────────────────────

  const notificarEntrega = (conversationId: string): void => {
    const vivo = vivos.get(conversationId);
    if (vivo === undefined) return;
    const upTo = entregueAte(conversationId);
    if (upTo > vivo.ultimoDeliveredUpTo) {
      vivo.ultimoDeliveredUpTo = upTo;
      deps.onEvent('dm.delivered', {
        conversationId,
        deliveredUpTo: upTo,
      });
    }
  };

  const eventosDoProjetor = (conversationId: string) => (events: readonly DmProjectedEvent[]): void => {
    for (const ev of events) deps.onEvent(ev.topic, { conversationId, ...ev.data });
    // Depois do commit, e só quando algo chegou: a contagem é derivada do que foi projetado.
    recomputarNaoLidas(conversationId);
    // §31.11 — um registro do par pode trazer no `ack` o que ele recebeu de mim; e ele quer saber que o dele chegou.
    notificarEntrega(conversationId);
    transporte?.leitura(conversationId);
  };

  /**
   * O transporte nasce depois da política (ele depende de `dm`), e a política precisa
   * acordá-lo: por isso a referência é tardia em vez de um parâmetro.
   */
  let transporte: DmTransport | null = null;

  const eventosDaPolitica = (ev: DmEvent): void => {
    deps.onEvent(ev.topic, ev.data);
    // §31.8 — a descoberta segue o **estado** da conversa, e quem o muda é L2: `abrir`,
    // `aceitar`, `bloquear`, `desbloquear` e `esquecer` são comandos de §31.16.1 que o
    // transporte não vê passar. Sem esta releitura, um `pending-out` recém-aberto só
    // procuraria o par no boot seguinte — a primeira mensagem ficava no log de quem
    // escreveu até alguém reiniciar o núcleo (defeito de 2026-09-03). `refresh` é
    // idempotente, e é o próprio `DmTransport` que declara isso.
    if (ev.topic === 'dm.conversationChanged' || ev.topic === 'dm.requested') {
      transporte?.refresh();
      const conversationId = (ev.data as { conversationId?: unknown }).conversationId;
      if (typeof conversationId === 'string') deps.blobs?.reavaliar?.(conversationId);
    }
  };

  // ── §31.11 — entrega e lag, derivados do `DmState` ─────────────────────────────────

  const outroLado = (o: DmOrigin): DmOrigin => (o === 'lo' ? 'hi' : 'lo');

  const doPar = (conversationId: string) => {
    const vivo = vivos.get(conversationId);
    return vivo?.projetor.state.sides[outroLado(vivo.meuLado)];
  };

  /**
   * §31.11 — até onde o par recebeu o que escrevi: o que ele disse (`dmHave`), ou o `ack` do que ele escreveu. O segundo vai
   * no registro dele, e volta com ele quando se restaura um backup.
   */
  const entregueAte = (conversationId: string): number =>
    Math.max(doPar(conversationId)?.lastAck ?? 0, deps.manifest.getDmConversation(conversationId)?.delivered_up_to ?? 0);

  const estado = (conversationId: string): DmState | null => vivos.get(conversationId)?.projetor.state ?? null;

  // ── O projetor, montado por `directMessages` (§103) ────────────────────────────────

  /**
   * §31.14 — o core de blobs local por conversa, uma promessa por conversa, pela mesma
   * razão que `cabos`: duas montagens concorrentes abririam o mesmo diretório duas vezes
   * (§105.5 defeito 4). O `hyperblobs` sofre do mesmo lock que o `hypercore`.
   */
  const blobsLocais = new Map<string, Promise<Buffer>>();

  const anexarBlobs = (conversationId: string): Promise<Buffer> | null => {
    const porta = deps.blobs;
    if (porta === undefined) return null;
    const existente = blobsLocais.get(conversationId);
    if (existente !== undefined) return existente;
    const identidade = eu();
    // §31.3 — a semente é derivada AQUI, junto das outras, e sai daqui direto para quem
    // abre o core. Ela não cruza porta de `directMessages` e não cruza o IPC-R.
    const { seed } = deriveDmBlobsKeyPair(
      identidade.secretKey.subarray(0, sodium.crypto_sign_SEEDBYTES),
      Buffer.from(conversationId, 'hex'),
    );
    const p = porta.anexar(conversationId, seed).catch((erro: unknown) => {
      blobsLocais.delete(conversationId);
      throw erro;
    });
    blobsLocais.set(conversationId, p);
    return p;
  };

  /** A chave já resolvida, para quem precisa dela sem esperar (`blobsCoreKeyOf`). */
  const blobsPorConversa = new Map<string, Buffer>();

  /**
   * A chave do core de blobs desta conversa, **esperando o anexo em voo**. `montarProjetor`
   * dispara `anexarBlobs` sem aguardar — de propósito, porque uma conversa sem anexos não
   * pode depender disso para nascer —, e a guarda de RD-11 cai exatamente na janela entre a
   * montagem e a resolução. Esperar aqui troca um `E_VALIDATION` enganoso por alguns
   * milissegundos; uma falha real continua devolvendo `null`, que a guarda recusa.
   */
  const chaveDeBlobs = async (conversationId: string): Promise<Buffer | null> => {
    const pronta = blobsPorConversa.get(conversationId);
    if (pronta !== undefined) return pronta;
    const emVoo = blobsLocais.get(conversationId);
    if (emVoo === undefined) return null;
    return await emVoo.catch(() => null);
  };

  /**
   * §31.14 (emenda de 2026-12-25) — a chave do core de anexos de uma conversa é derivada e não
   * pode ser trocada (RD-11), então quem perdeu os blocos volta a escrever **no mesmo core**. O
   * bloco que repete um índice que o par já tem não entra na cópia dele: o anexo sai, a mensagem
   * chega, e o download não termina nunca. Dá para escrever quando:
   *
   * - o meu log voltou, está lido até o fim, e nele não há anexo meu: o par nunca soube desta
   *   chave; ou
   * - há, e o par disse o que tem do core, e o meu já chegou a isso (a árvore volta pela
   *   replicação, como a do log).
   *
   * No segundo caso, o que o par tem pode ser menos do que o log aponta: ele só guarda o que
   * baixou. O próximo anexo começa depois do último que o log conhece, e não no meio dele: dois
   * anexos na mesma faixa são o mesmo `blobId`, e o download de um acha o outro.
   */
  const conferirAnexos = async (conversationId: string): Promise<boolean> => {
    const row = deps.manifest.getDmConversation(conversationId);
    if (row === null || row.blobs_unconfirmed_at == null) return true;
    const vivo = vivos.get(conversationId);
    if (row.log_unconfirmed_at != null || vivo === undefined || vivo.selfCore === null) return false;
    const meu = vivo.projetor.state.sides[vivo.meuLado];
    if (meu.length < vivo.selfCore.length) return false;
    if (meu.blobsCoreKey !== undefined) {
      if (deps.blobs?.alcancaOPar?.(conversationId) !== true) return false;
      const fim = fimDosMeusAnexos(conversationId, meu.blobsCoreKey);
      if ((await deps.blobs.pularAte?.(conversationId, fim)) !== true) return false;
    }
    deps.manifest.confirmarAnexosDm(conversationId);
    return true;
  };

  /** Onde termina, no meu core, o último anexo meu que a conversa mostra. */
  const fimDosMeusAnexos = (conversationId: string, chave: Buffer): number => {
    const linhas = deps.view
      .prepare('SELECT blob_id FROM dm_attachments WHERE conversation_id = ? AND blobs_core_key = ? AND owner_key = ?')
      .all(conversationId, chave, eu().publicKey) as Array<{ blob_id: string }>;
    return linhas.reduce((fim, l) => {
      const b = JSON.parse(l.blob_id) as { blockOffset: number; blockLength: number };
      return Math.max(fim, b.blockOffset + b.blockLength);
    }, 0);
  };

  /**
   * O outro lado da mesma regra: quem restaurou só descobre o que eu tenho dos anexos dele se a
   * minha cópia estiver no cabo, e ela só abria quando eu baixava alguma coisa. Num pedido ainda
   * não aceito, não: ele não paga um core a mais nesta máquina (§31.9).
   */
  const abrirCopiaDoPar = (conversationId: string): void => {
    const vivo = vivos.get(conversationId);
    if (vivo === undefined || deps.manifest.getDmConversation(conversationId)?.state !== 'accepted') return;
    const chave = vivo.projetor.state.sides[outroLado(vivo.meuLado)].blobsCoreKey;
    if (chave !== undefined) void deps.blobs?.abrirCopiaDoPar?.(conversationId, chave).catch(() => {});
  };

  /** O estado que o banco ainda guarda, para o corte sem projetor vivo: o ponto salvo, ou, se não há um, o corte anterior. */
  const estadoSalvo = (id: DmIdentidadeDaConversa, anterior: string | null): DmState => {
    const corteAnterior = lerCorte(anterior);
    return lePonto(deps.view, id.conversationId, 'topo', new DmMessagesEmMemoria())?.estado
      ?? (corteAnterior !== null ? estadoDoCorte(corteAnterior, id) : emptyDmState(id.conversationKey, id.loKey, id.hiKey, id.conversationId));
  };
  const fotosSalvas = (id: DmIdentidadeDaConversa, anterior: string | null): DmFotos => {
    const corteAnterior = lerCorte(anterior);
    const linhas = deps.view.prepare('SELECT identity_key, avatar_image FROM dm_participants WHERE conversation_id = ?').all(id.conversationId) as { identity_key: Buffer; avatar_image: Buffer | null }[];
    if (linhas.length === 0) return corteAnterior === null ? {} : fotosDoCorte(corteAnterior);
    return Object.fromEntries(linhas.flatMap((l) => (l.avatar_image === null ? [] : [[l.identity_key.equals(id.loKey) ? 'lo' : 'hi', l.avatar_image]])));
  };

  const montarProjetor = async (a: {
    conversationId: string;
    conversationKey: Buffer;
    loKey: Buffer;
    hiKey: Buffer;
    lo: CoreHandle | null;
    hi: CoreHandle | null;
    loCoreKey?: Buffer;
    hiCoreKey?: Buffer;
    /** §31.19 (B78) — o ponto de corte de uma conversa esquecida e retomada. */
    corte?: string | null;
  }) => {
    // `directMessages` remonta a conversa a cada transição (aceite, desbloqueio, vínculo de
    // core) e descarta o `Runtime` anterior — a referência dele ao projetor velho vai junto.
    // Quem ainda a tem é este mapa, e parar o projetor velho é obrigação daqui: dois
    // projetores da mesma conversa gravariam um por cima do outro.
    const anterior = vivos.get(a.conversationId);
    anterior?.projetor.stop();

    const identidade = eu();
    const meuLado: DmOrigin = a.loKey.equals(identidade.publicKey) ? 'lo' : 'hi';
    const peerKey = meuLado === 'lo' ? a.hiKey : a.loKey;
    const contentKey = chaveDeConteudo(a.conversationKey, peerKey);
    const selfCore = meuLado === 'lo' ? a.lo : a.hi;
    const corte = lerCorte(a.corte);
    const identidadeDaConversa = {
      conversationId: a.conversationId,
      conversationKey: a.conversationKey,
      loKey: a.loKey,
      hiKey: a.hiKey,
    };
    const projetor = new DmProjector(
      deps.view,
      { lo: a.lo, hi: a.hi },
      {
        conversationId: a.conversationId,
        conversationKey: a.conversationKey,
        loKey: a.loKey,
        hiKey: a.hiKey,
        contentKey,
        ...(a.loCoreKey !== undefined ? { loCoreKey: a.loCoreKey } : {}),
        ...(a.hiCoreKey !== undefined ? { hiCoreKey: a.hiCoreKey } : {}),
      },
      {
        foldBuildId: deps.foldBuildId,
        meuLado,
        now,
        onEvent: eventosDoProjetor(a.conversationId),
        onPanic: (ordSum, kind) => deps.onEvent('dmFold.panic', { conversationId: a.conversationId, ordSum, kind }),
        ...(deps.aoFalharEscrita !== undefined ? { onFailure: deps.aoFalharEscrita } : {}),
        ...(corte !== null ? { base: () => estadoDoCorte(corte, identidadeDaConversa), fotos: fotosDoCorte(corte) } : {}),
      },
    );
    const vivo: Vivo = {
      projetor,
      meuLado,
      contentKey,
      selfCore,
      ultimoDeliveredUpTo: 0,
    };
    vivos.set(a.conversationId, vivo);
    vivo.ultimoDeliveredUpTo = entregueAte(a.conversationId);
    // §31.14 — o core de blobs nasce com a conversa, e não com o primeiro anexo: quem
    // baixa um anexo meu precisa me achar no tópico de §13.4, e o anúncio é do dono do
    // core. Esperar o primeiro `blob.stage` deixaria a janela em que o par pede e ninguém
    // responde. A falha não derruba a montagem — uma conversa sem anexos continua inteira.
    const blobs = anexarBlobs(a.conversationId);
    if (blobs !== null) {
      void blobs.then(
        (chave) => blobsPorConversa.set(a.conversationId, chave),
        () => deps.onEvent('dm.sync', { conversationId: a.conversationId, state: 'stalled', lag: 0, reason: 'no-provider' }),
      );
    }
    return projetor;
  };

  // ── `directMessages` (L2) ──────────────────────────────────────────────────────────

  const dm = new DirectMessages({
    manifest: deps.manifest,
    ...(deps.limites !== undefined
      ? { maxConversations: deps.limites.maxConversations, pendingMax: deps.limites.pendingMax }
      : {}),
    // A `seed` são os 32 primeiros bytes da chave secreta Ed25519 (§5.1, `identitySeedOf`).
    get identity() {
      const i = eu();
      return { publicKey: i.publicKey, seed: i.secretKey.subarray(0, sodium.crypto_sign_SEEDBYTES) };
    },
    cripto: {
      conversationKey: (peerKey) => dmConversationKey(eu().publicKey, peerKey),
      // RD-1 — a gênese daquele lado: `dm.hello` no índice 0, `authorSeq = 1`, `ack = 0`.
      hello: ({ conversationKey, peerKey, selfCoreKey }) =>
        registro({
          conversationKey,
          peerKey,
          kind: 'dm.hello',
          authorSeq: 1,
          ack: 0,
          payload: { peerKey, coreProof: assinar(dmCorePossessionHash(conversationKey, selfCoreKey)), ...perfil() },
        }),
      // §31.12 — atalho **derivável**: o boot o reescreve quando falta ou não decifra.
      selarSemente: (seed) => aeadSealPacked(deps.dataKey, seed),
    },
    cores: {
      abrirProprio,
      abrirDoPar,
      // §31.13 — a saída de `desynced` exige o par (§103.1); quem a dispara é o canal
      // apresentado (`composition/dm.ts`).
      recompor,
      // Fica o primeiro registro: não é conversa, é quem a pessoa é, e quem ainda não o recebeu vai pedi-lo.
      limpar: async ({ core }) => { if (core.length > 1) await core.clear?.(1, core.length - 1); },
    },
    projetor: {
      montar: montarProjetor,
      /**
       * §31.19 regra 2 (B78) — o ponto de corte, tirado **antes** de a projeção sair. Sem projetor montado (uma conversa
       * bloqueada, depois de reiniciar), vale o que está no banco.
       */
      corte: (a) => {
        const id = { conversationId: a.conversationId, conversationKey: a.conversationKey, loKey: a.loKey, hiKey: a.hiKey };
        const vivo = vivos.get(a.conversationId);
        return serializarCorte(corteDoEstado(vivo?.projetor.state ?? estadoSalvo(id, a.anterior), a.marcas, fotosSalvas(id, a.anterior)));
      },
      limpar: (conversationId) => {
        vivos.get(conversationId)?.projetor.stop();
        vivos.delete(conversationId);
        // §31.19 — os arquivos saem junto: guardá-los seria continuar entregando bytes de uma
        // conversa que a pessoa mandou apagar.
        blobsLocais.delete(conversationId);
        blobsPorConversa.delete(conversationId);
        if (deps.blobs !== undefined) void (deps.blobs.apagar ?? deps.blobs.soltar).call(deps.blobs, conversationId).catch(() => {});
        // §31.19 — as quatro tabelas `dm_*`, o log de recusas, os pontos salvos e o diário.
        // Nada em `manifest.db` é tocado: a linha de `dm_conversations` sobrevive (**L-25**).
        deps.view.purgeConversationData(conversationId);
      },
    },
    onEvent: eventosDaPolitica,
    now,
    ...(deps.compartilhaComunidade !== undefined ? { compartilhaComunidade: deps.compartilhaComunidade } : {}),
    ...(deps.retentionDays !== undefined ? { retentionDays: deps.retentionDays } : {}),
    ...(deps.aoNascerDepois !== undefined ? { aoNascerDepois: deps.aoNascerDepois } : {}),
    ...(deps.aoFalharAbrir !== undefined ? { aoFalharAbrir: deps.aoFalharAbrir } : {}),
    sincronizacao: (conversationId): DmSyncState | null => {
      const s = estado(conversationId);
      if (s === null) return null;
      const vivo = vivos.get(conversationId);
      /* c8 ignore next */
      if (vivo === undefined) return null;
      const par = s.sides[outroLado(vivo.meuLado)];
      // §31.13 — `synced` é "os dois lados interpretados até a cabeça". O `lag` real depende
      // de conhecer a cabeça do par, que é do transporte; sem ele, `peer-offline`.
      return par.length > 0 ? 'synced' : null;
    },
  });

  // ── §31.10 — a construção do registro ──────────────────────────────────────────────

  /**
   * Um registro de §31.4, assinado e cifrado. **Aqui não há barreira nenhuma**: quem grava o
   * `self_high_water` antes do append é `directMessages.append` (§103), e quem chama esta
   * função já decidiu que vai appendar.
   */
  function registro<K extends DmKindName>(a: {
    conversationKey: Buffer;
    peerKey: Buffer;
    kind: K;
    authorSeq: number;
    ack: number;
    payload: DmPayloadOf<K>;
  }): Uint8Array {
    const identidade = eu();
    const header: DmHeader = {
      v: DM_VERSION,
      conversationId: a.conversationKey,
      kind: DM_KINDS[a.kind],
      author: identidade.publicKey,
      authorSeq: a.authorSeq,
      ts: now(),
      ack: a.ack,
    };
    const contentKey = chaveDeConteudo(a.conversationKey, a.peerKey);
    const plaintext = encodeDmPayload(a.kind, a.payload);
    const payload = sealDmPayload(contentKey, header, plaintext);
    // §31.3 regra 5 — zerada após o uso.
    sodium.sodium_memzero(contentKey);
    if (payload === null) recusar('E_INTERNAL');
    const opBytes = encodeDmOp({ ...header, payload });
    return encodeDmEnvelope({ op: opBytes, sig: assinar(dmOpSigningHash(opBytes)) });
  }

  /** O que eu já tinha lido do outro quando gravei isto: com o índice, dá o lugar dele na conversa (§31.6). */
  const ackDoMeu = async (conversationId: string, index: number): Promise<number | null> => {
    const bloco = await dm.coreDe(conversationId)?.get(index);
    const env = bloco == null ? null : decodeDmEnvelope(bloco);
    return (env === null ? null : decodeDmOp(env.op))?.ack ?? null;
  };

  const escrever = async <K extends DmKindName>(
    conversationId: string,
    kind: K,
    payload: DmPayloadOf<K>,
    clientRef?: string,
  ): Promise<{ messageId: string; ordSum: number }> => {
    const row = deps.manifest.getDmConversation(conversationId);
    if (row === null) recusar('E_NOT_FOUND');
    await dm.garante(conversationId);
    const vivo = vivos.get(conversationId);
    const s = vivo?.projetor.state;
    // §31.4 — `v` ou `kind` desconhecido nesta conversa bloqueia a escrita local nela.
    if (s?.partialInterpretation === true) recusar('E_VERSION_UNSUPPORTED');

    // §31.9 regra 1 — antes do aceite não existe o meu core. `append` reconfere dentro da
    // trava; aqui a recusa é só a que não vale a pena enfileirar.
    if (dm.coreDe(conversationId) === null) recusar('E_DM_NOT_AUTHORIZED');
    const conversationKey = Buffer.from(conversationId, 'hex');

    // §31.7.5 — fora do limite, o `dmFold` recusa o registro dos dois lados, e quem escreveu já
    // teria ouvido `written`. O anexo sem texto cai aqui: o conteúdo é de 1 a 4000 também com ele.
    const { content } = payload as { content?: string };
    if (content !== undefined && !checkDmMessageContent(content).ok) recusar('E_VALIDATION', { field: 'content' });

    // RD-11, a metade que **este** nó controla: o `blobsCoreKey` de um anexo tem de ser o
    // core de blobs de DM do autor daquela mensagem — e o autor, aqui, sou eu.
    //
    // O que a guarda fecha e o que ela não fecha (B66). Do lado da ESCRITA, ela é total:
    // um anexo com chave que não é a minha não entra no meu log, ponto. Do lado da
    // LEITURA, o `dmFold` só consegue exigir que todo anexo de um lado repita a chave do
    // primeiro daquele lado (§31.7.2, `blobsCoreKey`), porque `dmBlobsSeed` é derivável só
    // por quem tem o `identitySeed` e a chave resultante não é declarada em lugar nenhum
    // do fio. Fechar o primeiro anexo exige texto normativo — é B66, e não se inventa aqui.
    const anexo = (payload as { attachment?: DmAnexoDoPayload }).attachment;
    if (anexo?.blob?.blobsCoreKey !== undefined) {
      // O core de blobs nasce com a conversa, mas nasce numa promessa (`anexarBlobs`): entre
      // montar e anexar há uma janela em que a chave certa ainda não está no mapa. Recusar ali
      // seria dizer `E_VALIDATION` a um anexo correto — o mesmo código de uma violação real de
      // RD-11 —, então a janela se **espera**, não se responde.
      const minha = await chaveDeBlobs(conversationId);
      if (minha === null || !minha.equals(anexo.blob.blobsCoreKey)) {
        recusar('E_VALIDATION', { field: 'attachment' });
      }
      // §13.7 regra 1 — e o blob tem de existir aqui. A ordem é blob primeiro, mensagem
      // depois; uma mensagem que aponte para bytes não escritos é a promessa que o autor
      // não pode cumprir.
      if (
        deps.blobs !== undefined &&
        !deps.blobs.foiStaged({
          blobsCoreKey: anexo.blob.blobsCoreKey,
          blobIdHex: anexo.hash.subarray(0, 16).toString('hex'),
          hash: anexo.hash,
        })
      ) {
        recusar('E_BLOB_NOT_STAGED');
      }
    }

    // RD-3 — o contador é `core.length + 1`, recuperado do próprio core. **Não existe
    // `dm_author_seq`** (§31.12): uma tabela a menos do que a comunidade precisa. Derivar aqui
    // fora seria derivá-lo de um comprimento que outra escrita em voo já vai mudar: quem passa
    // pela trava por conversa de §31.10 é `directMessages.append`, e por isso o registro é
    // construído **dentro** dela, com o índice que vai valer.
    let ack = 0;
    const lido = async (): Promise<void> => vivos.get(conversationId)?.projetor.meuEmDia();
    const r = await dm.append(conversationId, (index) => {
      // §31.6 — `ack` é quantos registros do log do par eu já interpretei. Lido aqui dentro
      // pelo mesmo motivo do `authorSeq`: é o valor do momento do append.
      const atual = vivos.get(conversationId);
      const st = atual?.projetor.state;
      ack = atual === undefined || st === undefined ? 0 : st.sides[outroLado(atual.meuLado)].length;
      const novo = registro({ conversationKey, peerKey: row.peer_key, kind, authorSeq: index + 1, ack, payload });
      // Gravar é para sempre, e o que a regra recusa ficaria no log sem efeito nenhum, com a tela dizendo que deu certo:
      // editar a mensagem do outro, ou uma que acabou de ser apagada.
      const dito = atual?.projetor.ensaia(novo, atual.meuLado, index);
      if (dito != null && dito.decision !== 'APPLIED') recusar(dito.reason ?? 'E_VALIDATION', dito.field === undefined ? {} : { field: dito.field });
      return [novo];
    }, lido, clientRef);
    if (r.ok !== true) recusar(r.code, r.limit !== undefined ? { limit: r.limit } : {});
    if (r.repetida === true) ack = (await ackDoMeu(conversationId, r.from)) ?? 0;
    transporte?.novidade(conversationId);
    // Quem escreveu e pergunta em seguida já se encontra na conversa.
    await lido();

    return {
      // §31.4 — a **única** entidade com id próprio é a mensagem; reação, edição e deleção
      // referenciam a mensagem e não têm identidade (§31.5).
      messageId: dmEntityId('message', conversationKey, eu().publicKey, r.from + 1),
      ordSum: ordSumOf(r.from, ack),
    };
  };

  // ── Consultas e fio ────────────────────────────────────────────────────────────────

  const queries = dmQueryPorts({
    view: deps.view,
    manifest: deps.manifest,
    dm,
    selfKeyHex: () => deps.identity()?.publicKey.toString('hex') ?? null,
    deliveredUpTo: entregueAte,
    // §31.13 — `lag` é "registros por interpretar". Sem a cabeça do par (que é do fio), o
    // honesto é 0: um número inventado seria pior do que nenhum.
    lagOf: () => 0,
    partialOf: (id) => {
      const s = estado(id);
      return {
        partial: s?.partialInterpretation === true,
        // §31.16.2 — as listas são as do `DmState` (§31.7.2, emenda de 2026-09-05). Antes elas
        // eram vazias por construção, e a query dizia "parcial" sem dizer de quê.
        unknownKinds: [...(s?.unknownKinds ?? [])],
        unknownVersions: [...(s?.unknownVersions ?? [])],
      };
    },
    ...(deps.blobs?.cache !== undefined ? { blobCache: deps.blobs.cache.bind(deps.blobs) } : {}),
    ...(deps.limites !== undefined ? { storageWarnBytes: deps.limites.storageWarnBytes } : {}),
    ...(deps.comunidadesEmComum !== undefined
      ? { comunidadesEmComum: (hex: string) => deps.comunidadesEmComum!(Buffer.from(hex, 'hex')) }
      : {}),
  });

  const transport = startDmTransport({
    swarm: deps.swarm,
    dm,
    ...(deps.limites !== undefined
      ? {
          limites: {
            maxFrameBytesAceito: deps.limites.maxFrameBytesAceito,
            maxFrameBytesDesconhecido: deps.limites.maxFrameBytesDesconhecido,
            pendingMaxRecords: deps.limites.pendingMaxRecords,
          },
        }
      : {}),
    get identity() {
      return eu();
    },
    onEvent: (topic, data) => deps.onEvent(topic, data),
    ...(deps.aoFalharEscrita !== undefined ? { aoFalhar: deps.aoFalharEscrita } : {}),
    clock: { now },
    aoContatar: abrirCopiaDoPar,
    li: (id) => doPar(id)?.length ?? 0,
    aoEntregar: (id, ate) => { if (deps.manifest.dmEntregou(id, ate)) notificarEntrega(id); },
    conferirAnexos,
  });
  transporte = transport;

  return {
    dm,
    transport,
    queries,
    escrever,

    markRead(conversationId: string) {
      const row = deps.manifest.getDmConversation(conversationId);
      if (row === null) recusar('E_NOT_FOUND');
      // A28 — a marca é a última que a outra pessoa escreveu; a contagem vira 0 por construção.
      deps.manifest.setDmReadState(conversationId, queries.ultimaDela(conversationId), 0);
      deps.onEvent('dm.unreadChanged', { conversationId, unreadCount: 0 });
      return { unreadCount: 0 as const };
    },

    blobsCoreKeyOf(conversationId: string) {
      return blobsPorConversa.get(conversationId) ?? null;
    },

    conferirAnexos,

    lida(conversationId: string) {
      const vivo = vivos.get(conversationId);
      return vivo !== undefined && vivo.projetor.state.sides[vivo.meuLado].length >= (vivo.selfCore?.length ?? 0);
    },

    /**
     * Só a procura depende da tela. Ler o que chega, não: é da leitura que saem o aviso e a contagem de não lidas, e quem
     * está noutra conversa, ou numa comunidade, precisa dos dois.
     */
    activate(conversationId: string) {
      if (deps.manifest.getDmConversation(conversationId) === null) recusar('E_NOT_FOUND');
      transporte?.procura(conversationId);
    },

    async boot() {
      await dm.boot();
      // §31.12 — no boot, o watermark de cada conversa é reconferido contra a query.
      for (const row of deps.manifest.listDmConversations()) {
        if (row.state === 'left') continue;
        recomputarNaoLidas(row.conversation_id);
      }
      transport.refresh();
    },

    async close() {
      fechado = true;
      await transport.stop();
      await dm.close();
      for (const vivo of vivos.values()) {
        vivo.projetor.stop();
        // §31.3 regra 5 e §31.23 — higiene criptográfica: zera chave de conteúdo retida
        vivo.contentKey.fill(0);
      }
      vivos.clear();
      // `cabos` guarda promessas: uma abertura ainda em voo tem de ser esperada antes de
      // fechar, ou o core sobrevive ao `close` sem dono. Uma que falhou já se removeu do
      // mapa, mas pode chegar aqui na janela da microtask — e um fechamento não é o lugar
      // de propagar aquele erro.
      for (const c of cabos.values()) {
        await c.then((h) => h.close()).catch(() => {});
      }
      cabos.clear();
      await loja.close();
      // Uma abertura ainda em voo não tem o que soltar: solta antes de chegar, o core abriria depois
      // do `close()` e seguraria o diretório sem dono (o mesmo cuidado de `cabos`, acima).
      for (const [id, abertura] of blobsLocais) {
        await abertura.catch(() => {});
        await deps.blobs?.soltar(id).catch(() => {});
      }
      blobsLocais.clear();
      blobsPorConversa.clear();
    },
  };
}
