// `config` — L0, configuração operacional de §27.2.
//
// §4: não depende de nenhum módulo, congelada no boot.
// §1.5 e §4: nunca expõe valores ao fold.
//
// **Emenda de 2026-12-01 (B82).** Até esta data o módulo lia do ambiente 15 das 54
// variáveis da tabela, não lia `config.json`, não clampava nada e três das que lia
// (`P2P_BLOB_CACHE_MAX_BYTES`, `P2P_STAGING_TICKET_TTL_MS`, `P2P_STAGING_ORPHAN_MS`) nunca
// chegavam ao `BlobManager`. Agora a tabela de §27.2 inteira mora em `VARIAVEIS`, num lugar
// só, e quem aplica cada valor o recebe daqui. O teste de §27.3 confere a tabela da spec
// contra este registro nos dois sentidos — foi a falta dele que deixou o B82 acontecer.

import fs from 'node:fs';

const KiB = 1024;
const MiB = 1024 * KiB;
const GiB = 1024 * MiB;
const SEGUNDO = 1000;
const MINUTO = 60 * SEGUNDO;
const HORA = 60 * MINUTO;
/** Faixa declarada como "≥ N": o teto é o maior inteiro exato. */
const SEM_TETO = Number.MAX_SAFE_INTEGER;
/**
 * §27.1 `MAX_ENVELOPE_BYTES` (32 KiB) — o piso de `P2P_RPC_MAX_FRAME_BYTES`. Transcrito aqui
 * porque L0 não importa L1; o teste de §27.3 confere que os dois números são o mesmo.
 */
export const PISO_DO_FRAME_DE_MEMBRO = 32 * KiB;

export type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'trace';
export const LOG_LEVELS: readonly LogLevel[] = ['error', 'warn', 'info', 'debug', 'trace'];

/** Taxa de admissão de §12.6: `max` pedidos por janela de `janelaMs`. */
export type Taxa = { readonly max: number; readonly janelaMs: number };

export type AppConfig = {
  /** §15.3 — **constante de build**: só ambiente; um arquivo não liga o canal `dev`. */
  readonly p2pBuildChannel: 'prod' | 'dev';
  /**
   * §17.2 — STUN de terceiros. Este campo é só o que o AMBIENTE e o default dizem. A lista
   * que o núcleo usa de fato também ouve a escolha da pessoa (`local_device_pref.thirdPartyStun`,
   * §6.15), e quem a compõe é `composition/stunDeTerceiros.ts`: ler só daqui ignoraria a
   * chave da tela.
   */
  readonly stunServers: readonly string[];
  readonly logLevel: LogLevel;
  readonly logRetentionDays: number;
  readonly logMaxTotalBytes: number;
  /** §14.2 — sem efeito até o B46 (o escalonador não tem chamador). */
  readonly swarmMaxConnections: number;
  /** §14.2 — sem efeito até o B46. */
  readonly hostMaxPeers: number;
  /** §14.2 — sem efeito até o B46. */
  readonly bgRotationMs: number;
  readonly preMemberConnBudget: number;
  readonly projectorBatch: number;
  readonly dsSnapshotInterval: number;
  readonly reprojectProgressSeq: number;
  readonly outboxMaxItems: number;
  readonly outboxMaxAgeMs: number;
  readonly outboxReconcileMs: number;
  readonly groupCommitWindowMs: number;
  readonly groupCommitMax: number;
  readonly hostQueueDepth: number;
  readonly flushRatePerS: number;
  readonly reconnectFlushDelayMs: number;
  readonly replicationWatchMs: number;
  readonly replicationStallMs: number;
  readonly ipcSubWindow: number;
  readonly ipcStaleMs: number;
  readonly blobCacheMaxBytes: number;
  readonly stagingTicketTtlMs: number;
  readonly drainBudgetMs: number;
  readonly removedRetentionDays: number;
  readonly inactiveCommunityDays: number;
  readonly presenceTickMs: number;
  readonly turnRateKbps: number;
  readonly relayMaxBytesPerDay: number;
  readonly rpcMaxFrameBytes: number;
  readonly preMemberMaxFrameBytes: number;
  readonly inviteRatePerPeer: Taxa;
  readonly inviteRatePerSubnet: Taxa;
  readonly helloIntervalMs: number;
  readonly hostClockAlarmMs: number;
  readonly stagingOrphanMs: number;
  readonly rejectedLogMax: number;
  readonly turnAllocTtlMs: number;
  readonly turnAllocPerMember: number;
  readonly turnSessionMaxBytes: number;
  /**
   * §17.3 — anunciar o TURN do host em `iceServers`. **Desligado**: o caminho relayado tem
   * teste de loopback e nenhuma medida em rede real, e anunciá-lo quebrou chamada — o
   * `TurnPort` do Chromium retenta, a coleta de candidatos não termina e o ICE reinicia
   * antes de convergir. `P2P_TURN_ANNOUNCE=1` liga para quem for medir.
   */
  readonly turnAnnounce: boolean;
  readonly relayMaxAllocs: number;
  readonly dmMaxConversations: number;
  readonly dmPendingMax: number;
  readonly dmPendingMaxRecords: number;
  readonly dmStorageWarnBytes: number;
  /**
   * §27.2 (emenda de 2026-12-01, B65) — a folga de disco. Uma escrita que falha com o volume
   * abaixo dela é `E_STORAGE_FULL`; o núcleo em `full` só reinicia quando aparece esta folga
   * além do que havia na falha; e o `blob.stage` recusa antes de gravar o anexo que a comeria.
   * Nunca aparece na tela.
   */
  readonly storageResumeFreeBytes: number;
};

type Campo = keyof AppConfig;

type VariavelInteira = {
  readonly tipo: 'int';
  readonly campo: Campo;
  readonly padrao: number;
  readonly min: number;
  readonly max: number;
};
type VariavelBooleana = { readonly tipo: 'bool'; readonly campo: Campo; readonly padrao: boolean };
type VariavelDeOpcao = {
  readonly tipo: 'enum';
  readonly campo: Campo;
  readonly padrao: string;
  readonly valores: readonly string[];
};
type VariavelDeTaxa = {
  readonly tipo: 'taxa';
  readonly campo: Campo;
  readonly padrao: Taxa;
  readonly maxMin: number;
  readonly maxMax: number;
  readonly janelaMinS: number;
  readonly janelaMaxS: number;
};
/** `P2P_STUN_SERVERS` — lista com o parser de §17.2; a forma vazia é o desligamento. */
type VariavelDeStun = { readonly tipo: 'stun'; readonly campo: Campo; readonly padrao: readonly string[] };
/** `P2P_DATA_DIR`/`P2P_BOOTSTRAP` — quem lê é o shell (§25.5); o registro só as declara. */
type VariavelDoShell = { readonly tipo: 'shell' };

export type Variavel = (
  | VariavelInteira
  | VariavelBooleana
  | VariavelDeOpcao
  | VariavelDeTaxa
  | VariavelDeStun
  | VariavelDoShell
) & {
  /** §25.5 — nunca vem de `config.json`; o arquivo que a traz recebe `config.invalid`. */
  readonly soAmbiente?: true;
  /**
   * Item do backlog que dá efeito a esta variável. Hoje só o B46: o escalonador de §14.2
   * é código sem chamador, e o número que ele aplicaria é política sem medida. A variável
   * é lida e clampada, mas não muda nada até lá — e o teste de §27.3 só aceita esta exceção
   * nomeada.
   */
  readonly semEfeitoAte?: 'B46';
};

const int = (campo: Campo, padrao: number, min: number, max: number): VariavelInteira => ({ tipo: 'int', campo, padrao, min, max });

/**
 * §27.2 — a tabela, na ordem da spec. A chave é o nome da variável; é com ele que o ambiente
 * e o `config.json` a escrevem. Três linhas da spec não estão aqui porque saíram dela na
 * mesma emenda: `P2P_DHT_PERSIST`, `P2P_OPEN_CONCURRENCY` e `P2P_TESTNET` configuravam
 * mecanismos que não existem.
 */
export const VARIAVEIS: Readonly<Record<string, Variavel>> = {
  P2P_DATA_DIR: { tipo: 'shell', soAmbiente: true },
  P2P_BOOTSTRAP: { tipo: 'shell', soAmbiente: true },
  P2P_STUN_SERVERS: { tipo: 'stun', campo: 'stunServers', padrao: ['stun:stun.l.google.com:19302'], soAmbiente: true },
  P2P_LOG_LEVEL: { tipo: 'enum', campo: 'logLevel', padrao: 'info', valores: LOG_LEVELS },
  P2P_LOG_RETENTION_DAYS: int('logRetentionDays', 7, 1, 90),
  P2P_LOG_MAX_TOTAL_BYTES: int('logMaxTotalBytes', 200 * MiB, 10 * MiB, SEM_TETO),
  P2P_SWARM_MAX_CONNECTIONS: { ...int('swarmMaxConnections', 128, 8, 512), semEfeitoAte: 'B46' },
  P2P_HOST_MAX_PEERS: { ...int('hostMaxPeers', 256, 16, 1024), semEfeitoAte: 'B46' },
  P2P_PREMEMBER_CONN_BUDGET: int('preMemberConnBudget', 8, 1, 64),
  P2P_BG_ROTATION_MS: { ...int('bgRotationMs', 60_000, 5_000, 600_000), semEfeitoAte: 'B46' },
  P2P_PROJECTOR_BATCH: int('projectorBatch', 256, 32, 2048),
  P2P_DS_SNAPSHOT_INTERVAL: int('dsSnapshotInterval', 5_000, 500, 100_000),
  P2P_REPROJECT_PROGRESS_SEQ: int('reprojectProgressSeq', 100_000, 1_000, SEM_TETO),
  P2P_OUTBOX_MAX_ITEMS: int('outboxMaxItems', 500, 10, 5_000),
  P2P_OUTBOX_MAX_AGE_MS: int('outboxMaxAgeMs', 72 * HORA, HORA, SEM_TETO),
  P2P_OUTBOX_RECONCILE_MS: int('outboxReconcileMs', 30_000, 5_000, 600_000),
  P2P_GROUP_COMMIT_WINDOW_MS: int('groupCommitWindowMs', 4, 0, 50),
  P2P_GROUP_COMMIT_MAX: int('groupCommitMax', 64, 1, 512),
  P2P_HOST_QUEUE_DEPTH: int('hostQueueDepth', 512, 32, 8_192),
  P2P_FLUSH_RATE_PER_S: int('flushRatePerS', 20, 1, 500),
  P2P_RECONNECT_FLUSH_DELAY_MS: int('reconnectFlushDelayMs', 1_000, 0, 30_000),
  P2P_REPLICATION_WATCH_MS: int('replicationWatchMs', 5_000, 1_000, 60_000),
  P2P_REPLICATION_STALL_MS: int('replicationStallMs', 20_000, 5_000, 300_000),
  P2P_IPC_SUB_WINDOW: int('ipcSubWindow', 256, 16, 4_096),
  P2P_IPC_STALE_MS: int('ipcStaleMs', 3_000, 500, 30_000),
  P2P_BLOB_CACHE_MAX_BYTES: int('blobCacheMaxBytes', 20 * GiB, GiB, SEM_TETO),
  P2P_STAGING_TICKET_TTL_MS: int('stagingTicketTtlMs', 15 * MINUTO, MINUTO, HORA),
  // Emenda de 2026-12-01: a faixa era 1 000–60 000, e o main encerra o processo em 8 s
  // (§3.3). Um orçamento acima disso nunca seria cumprido — o teto é o que cabe nele.
  P2P_DRAIN_BUDGET_MS: int('drainBudgetMs', 5_000, 1_000, 7_000),
  P2P_REMOVED_RETENTION_DAYS: int('removedRetentionDays', 7, 0, 365),
  P2P_INACTIVE_COMMUNITY_DAYS: int('inactiveCommunityDays', 30, 1, 365),
  P2P_PRESENCE_TICK_MS: int('presenceTickMs', 2_000, 500, 30_000),
  P2P_TURN_RATE_KBPS: int('turnRateKbps', 512, 64, 4_096),
  P2P_RELAY_MAX_BYTES_PER_DAY: int('relayMaxBytesPerDay', 5 * GiB, 100 * MiB, SEM_TETO),
  P2P_BUILD_CHANNEL: { tipo: 'enum', campo: 'p2pBuildChannel', padrao: 'prod', valores: ['prod', 'dev'], soAmbiente: true },
  P2P_RPC_MAX_FRAME_BYTES: int('rpcMaxFrameBytes', 64 * KiB, PISO_DO_FRAME_DE_MEMBRO, SEM_TETO),
  P2P_PREMEMBER_MAX_FRAME_BYTES: int('preMemberMaxFrameBytes', 4 * KiB, KiB, 64 * KiB),
  P2P_INVITE_RATE_PER_PEER: {
    tipo: 'taxa',
    campo: 'inviteRatePerPeer',
    padrao: { max: 10, janelaMs: 60_000 },
    maxMin: 1,
    maxMax: 1_000,
    janelaMinS: 1,
    janelaMaxS: 3_600,
  },
  P2P_INVITE_RATE_PER_SUBNET: {
    tipo: 'taxa',
    campo: 'inviteRatePerSubnet',
    padrao: { max: 30, janelaMs: 60_000 },
    maxMin: 1,
    maxMax: 1_000,
    janelaMinS: 1,
    janelaMaxS: 3_600,
  },
  P2P_HELLO_INTERVAL_MS: int('helloIntervalMs', 30_000, 5_000, 300_000),
  P2P_HOST_CLOCK_ALARM_MS: int('hostClockAlarmMs', 300_000, 60_000, 3_600_000),
  P2P_STAGING_ORPHAN_MS: int('stagingOrphanMs', 24 * HORA, HORA, SEM_TETO),
  P2P_REJECTED_LOG_MAX: int('rejectedLogMax', 2_000, 0, 100_000),
  P2P_TURN_ALLOC_TTL_MS: int('turnAllocTtlMs', 600_000, 60_000, 3_600_000),
  P2P_TURN_ALLOC_PER_MEMBER: int('turnAllocPerMember', 2, 1, 8),
  P2P_TURN_SESSION_MAX_BYTES: int('turnSessionMaxBytes', 2 * GiB, 64 * MiB, SEM_TETO),
  P2P_TURN_ANNOUNCE: { tipo: 'bool', campo: 'turnAnnounce', padrao: false },
  P2P_RELAY_MAX_ALLOCS: int('relayMaxAllocs', 4, 1, 32),
  P2P_DM_MAX_CONVERSATIONS: int('dmMaxConversations', 500, 1, 5_000),
  P2P_DM_PENDING_MAX: int('dmPendingMax', 100, 0, 1_000),
  P2P_DM_PENDING_MAX_RECORDS: int('dmPendingMaxRecords', 32, 1, 256),
  P2P_DM_STORAGE_WARN_BYTES: int('dmStorageWarnBytes', GiB, 16 * MiB, SEM_TETO),
  P2P_STORAGE_RESUME_FREE_BYTES: int('storageResumeFreeBytes', 64 * MiB, 16 * MiB, SEM_TETO),
};

/** §27.2 — `config.invalid{key, given, used, source}`: o que foi pedido, e o que valeu. */
export type ConfigInvalida = {
  readonly key: string;
  readonly given: string;
  readonly used: string;
  readonly source: 'env' | 'file';
};

export type ConfigResolvida = Readonly<AppConfig> & { readonly invalid: readonly ConfigInvalida[] };

/**
 * O `config.json` como o shell o encontrou: ausente (`null`), lido, ou ilegível. A leitura
 * é separada da resolução para que esta continue pura e testável sem disco.
 */
export type ArquivoDeConfig = { readonly texto: string } | { readonly erro: string } | null;

/** Nome do arquivo, em `userData` (§27.2) — a raiz que `P2P_DATA_DIR` aponta no app. */
export const NOME_DO_ARQUIVO_DE_CONFIG = 'config.json';

export function lerArquivoDeConfig(caminho: string): ArquivoDeConfig {
  try {
    return { texto: fs.readFileSync(caminho, 'utf8') };
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'ENOENT') return null;
    return { erro: code ?? 'ilegível' };
  }
}

/** `stun:host:porta` ou `stuns:host:porta` — qualquer outra coisa é descartada, não corrigida. */
function lerStunServers(bruto: string | undefined): readonly string[] {
  if (bruto === undefined) return [];
  return bruto
    .split(',')
    .map((x) => x.trim())
    .filter((x) => /^stuns?:[^\s]+$/i.test(x));
}

/**
 * §17.2/§25.5 — a lista que o AMBIENTE impõe, ou `undefined` quando `P2P_STUN_SERVERS` não
 * está definida. A distinção é a mesma da guarda 2 de §17.2: "definida e vazia" é o
 * desligamento explícito, e "não definida" devolve a palavra a quem vem depois — a escolha
 * da pessoa na tela (emenda de 2026-12-01, B29) e, sem ela, o default.
 *
 * Lida a cada uso, e não do registro congelado, porque `stunDeTerceiros.ts` também a lê
 * por uso (§99.13) — e o ambiente do processo não muda depois do `fork`.
 */
export function stunServersDoAmbiente(): readonly string[] | undefined {
  const bruto = process.env['P2P_STUN_SERVERS'];
  return bruto === undefined ? undefined : lerStunServers(bruto);
}

/** O valor bruto, de onde quer que venha, como texto curto para log e tela. */
function comoTexto(v: unknown): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v) ?? String(v);
  return s.length > 64 ? `${s.slice(0, 61)}...` : s;
}

function taxaComoTexto(t: Taxa): string {
  return `${t.max}/${t.janelaMs / 1000}`;
}

/** Inteiro exato, vindo de texto (ambiente) ou de número (JSON). Qualquer outra coisa: `null`. */
function inteiro(v: unknown): number | null {
  if (typeof v === 'number') return Number.isSafeInteger(v) ? v : null;
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!/^-?\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : null;
}

function booleano(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v !== 'string') return null;
  const t = v.trim().toLowerCase();
  if (t === '1' || t === 'true') return true;
  if (t === '0' || t === 'false') return false;
  return null;
}

/** `"10/60"` ou `"10 / 60 s"` — pedidos por janela em segundos, a forma da tabela. */
function taxa(v: unknown): { max: number; janelaS: number } | null {
  if (typeof v !== 'string') return null;
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*s?\s*$/.exec(v);
  if (m === null) return null;
  return { max: Number(m[1]), janelaS: Number(m[2]) };
}

const prender = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));

type Leitura = { valor: unknown; invalida?: { given: string; used: string } };

/** Interpreta um valor bruto conforme o tipo; fora da faixa clampa, ilegível usa o default. */
function interpretar(v: Variavel, bruto: unknown): Leitura {
  switch (v.tipo) {
    case 'int': {
      const n = inteiro(bruto);
      if (n === null) return { valor: v.padrao, invalida: { given: comoTexto(bruto), used: String(v.padrao) } };
      const preso = prender(n, v.min, v.max);
      return preso === n ? { valor: n } : { valor: preso, invalida: { given: comoTexto(bruto), used: String(preso) } };
    }
    case 'bool': {
      const b = booleano(bruto);
      return b === null
        ? { valor: v.padrao, invalida: { given: comoTexto(bruto), used: String(v.padrao) } }
        : { valor: b };
    }
    case 'enum': {
      const s = typeof bruto === 'string' ? bruto.trim().toLowerCase() : null;
      return s !== null && v.valores.includes(s)
        ? { valor: s }
        : { valor: v.padrao, invalida: { given: comoTexto(bruto), used: v.padrao } };
    }
    case 'taxa': {
      const t = taxa(bruto);
      if (t === null) return { valor: v.padrao, invalida: { given: comoTexto(bruto), used: taxaComoTexto(v.padrao) } };
      const max = prender(t.max, v.maxMin, v.maxMax);
      const janelaS = prender(t.janelaS, v.janelaMinS, v.janelaMaxS);
      const valor: Taxa = { max, janelaMs: janelaS * 1000 };
      return max === t.max && janelaS === t.janelaS
        ? { valor }
        : { valor, invalida: { given: comoTexto(bruto), used: taxaComoTexto(valor) } };
    }
    case 'stun':
      return { valor: lerStunServers(typeof bruto === 'string' ? bruto : undefined) };
    case 'shell':
      return { valor: undefined };
  }
}

/** Os valores do arquivo, já separados do que nele está errado. */
function lerObjetoDoArquivo(arquivo: ArquivoDeConfig, invalidas: ConfigInvalida[]): Record<string, unknown> {
  if (arquivo === null) return {};
  const arquivoInteiro = (given: string): Record<string, unknown> => {
    invalidas.push({ key: NOME_DO_ARQUIVO_DE_CONFIG, given, used: 'arquivo ignorado', source: 'file' });
    return {};
  };
  if ('erro' in arquivo) return arquivoInteiro(`não foi possível ler (${arquivo.erro})`);
  let objeto: unknown;
  try {
    objeto = JSON.parse(arquivo.texto);
  } catch {
    return arquivoInteiro('JSON inválido');
  }
  if (typeof objeto !== 'object' || objeto === null || Array.isArray(objeto)) return arquivoInteiro('não é um objeto JSON');
  const valido: Record<string, unknown> = {};
  for (const [chave, valor] of Object.entries(objeto as Record<string, unknown>)) {
    const v = VARIAVEIS[chave];
    // O valor de uma chave desconhecida ou proibida não vai para o log nem para a tela: ele
    // pode ser um caminho de arquivo (§24.2), e o que a pessoa precisa saber é a chave.
    if (v === undefined) {
      invalidas.push({ key: chave, given: '(omitido)', used: 'ignorada: o Uniduni não conhece esta chave', source: 'file' });
    } else if (v.soAmbiente === true) {
      invalidas.push({ key: chave, given: '(omitido)', used: 'ignorada: esta chave só vale como variável de ambiente', source: 'file' });
    } else {
      valido[chave] = valor;
    }
  }
  return valido;
}

/**
 * §27.2 — resolve a configuração UMA vez, no boot. Precedência: ambiente > `config.json` >
 * `overrides` (programático, só teste e rig) > default. A fonte que vence é escolhida pela
 * PRESENÇA; um valor presente e ilegível usa o default, nunca a fonte seguinte — escolher a
 * seguinte faria um erro de digitação no ambiente reativar um arquivo esquecido.
 *
 * Fora da faixa: clampado para o limite mais próximo. Ilegível (não é inteiro, booleano,
 * opção ou taxa): o default. Cada caso entra em `invalid`, que o boot registra como
 * `config.invalid` e a aba Rede mostra.
 */
export function resolveConfig(
  overrides: Partial<AppConfig> = {},
  fontes: { readonly env?: NodeJS.ProcessEnv; readonly arquivo?: ArquivoDeConfig } = {},
): ConfigResolvida {
  const env = fontes.env ?? process.env;
  const invalid: ConfigInvalida[] = [];
  const doArquivo = lerObjetoDoArquivo(fontes.arquivo ?? null, invalid);
  const saida: Record<string, unknown> = {};
  let nivelDoLogPadrao = true;

  for (const [nome, v] of Object.entries(VARIAVEIS)) {
    if (v.tipo === 'shell') continue;
    const doAmbiente = env[nome];
    let leitura: Leitura;
    let fonte: 'env' | 'file' | null = null;
    if (doAmbiente !== undefined) {
      fonte = 'env';
      leitura = interpretar(v, doAmbiente);
    } else if (nome in doArquivo) {
      fonte = 'file';
      leitura = interpretar(v, doArquivo[nome]);
    } else {
      const programatico = overrides[v.campo];
      leitura = { valor: programatico !== undefined ? programatico : v.padrao };
    }
    if (leitura.invalida !== undefined && fonte !== null) invalid.push({ key: nome, ...leitura.invalida, source: fonte });
    if (nome === 'P2P_LOG_LEVEL' && (fonte !== null || overrides.logLevel !== undefined)) nivelDoLogPadrao = false;
    saida[v.campo] = leitura.valor;
  }
  // §24.1 — `debug` desligado em produção; o canal `dev` o liga quando ninguém escolheu.
  if (nivelDoLogPadrao && saida['p2pBuildChannel'] === 'dev') saida['logLevel'] = 'debug';

  return Object.freeze({ ...(saida as AppConfig), invalid: Object.freeze(invalid) });
}

/** Os defaults da tabela — o que `resolveConfig` devolve sem ambiente, sem arquivo e sem override. */
export const DEFAULT_CONFIG: Readonly<AppConfig> = resolveConfig({}, { env: {}, arquivo: null });
