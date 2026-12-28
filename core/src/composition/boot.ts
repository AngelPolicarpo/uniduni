// A partida do núcleo (§3.3, §4): onde as peças se conhecem. Nenhuma regra nasce aqui, e nada daqui abre a rede: quem a
// liga é o processo, com `startCommunityTransport`, quando já há uma identidade.
//
// **O app não espera o disco.** O `hello` sai com tudo montado e nada lido: as comunidades e as conversas diretas abrem
// em segundo plano, a que está na tela primeiro, e cada comando espera só o que ele usa.
import path from 'node:path';
import sodium from 'sodium-native';
import { resolveConfig, type ConfigResolvida } from '../l0/config/index.ts';
import type { IdentityManager } from '../l0/identity/index.ts';
import { FallbackKeystoreOracle } from '../l0/keystore/index.ts';
import type { ManifestDb } from '../l0/manifest/index.ts';
import type { Swarm } from '../l0/swarm/index.ts';
import { VIEW_SCHEMA_VERSION, type ViewDb } from '../l0/view/index.ts';
import { dmConversationId } from '../l1/dmCodec/index.ts';
import { OP_VERSION } from '../l1/opCodec/index.ts';
import type { Par } from '../l1/ordem/index.ts';
import type { BlobManager } from '../l2/blobs/index.ts';
import { Diagnostics, classificarNat } from '../l2/diagnostics/index.ts';
import { SearchService } from '../l2/search/index.ts';
import { escopoDeConfirmacao } from '../l3/ipcMain/index.ts';
import { registraComandos } from '../l3/ipcRenderer/commands.ts';
import { registerDmCommands } from '../l3/ipcRenderer/dmCommands.ts';
import { EventFanout } from '../l3/ipcRenderer/fanout.ts';
import { IpcServer, type IpcPort } from '../l3/ipcRenderer/index.ts';
import { AdmissionService } from './admission.ts';
import { Anexos } from './anexos.ts';
import { criaComandos } from './comandos.ts';
import type { Comunidade, Evento } from './comunidade.ts';
import { Comunidades } from './comunidades.ts';
import { criaConversas, type Conversas } from './conversas.ts';
import { chaveDeAnexos } from './coreDeAnexos.ts';
import { cuidaDosBancos, cuidaDosRegistros } from './cuidados.ts';
import type { DmRuntime } from './dmRuntime.ts';
import { VigiaDeEspaco, type EstadoDoEspaco, type VigiaDeEspacoDeps } from './espacoEmDisco.ts';
import { IdentityService, PRESENCE_VALUES, insecureFallbackKeystorePort, type IdentityKeystorePort, type LocalPresence } from './identity.ts';
import { startJobs, startLoops, type JobRunner, type LoopRunner } from './jobs.ts';
import { confereOLugar } from './lugar.ts';
import { MetricsRegistry, NdjsonLogger, qualErro, serieId, type LogFields, type LoggerPort } from './logger.ts';
import { Mensagens } from './mensagens.ts';
import { Midia } from './midia.ts';
import { Perfil, type ResumoDaIdentidade } from './perfil.ts';
import { blobAttachmentPort, queryCommunityPort, queryInvitesPort, viewAttachmentResolver } from './ports.ts';
import { ajudaEscolhida } from './preferences.ts';
import { queryReadPorts } from './queries.ts';
import type { BootIdentityLike } from './segredos.ts';
import { sondarStun } from './sondaStun.ts';
import { consultados, stunDeTerceiros } from './stunDeTerceiros.ts';
import type { CommunityTransport, RuntimeDaRede } from './transport.ts';
import { NaoLidas } from './unread.ts';
import { Voz, type PedidoDeCaptura } from './voz.ts';
import { executeWipe } from './wipe.ts';

export type { ResumoDaIdentidade };
export type Fase = 'awaiting-identity' | 'ready' | 'draining' | 'stopped';

export type BootDeps = {
  /** A pasta desta conta (§10.1). */
  readonly dataDir: string;
  readonly manifest: ManifestDb;
  readonly view: ViewDb;
  readonly swarm: Swarm;
  /** §5.4 — protege no disco os segredos desta conta. */
  readonly dataKey: Buffer;
  identity(): BootIdentityLike | null;
  /** O nome e a cor com que se entra num lugar. */
  identityProfile?(): { readonly displayName: string; readonly avatarColor: number } | null;
  /** Quem cuida da conta. Sem ele, os comandos `identity.*` não existem. */
  readonly identityManager?: IdentityManager | undefined;
  /** §3.2/A13 — o cofre do sistema, pelo processo principal. Sem ele, o modo sem cofre, que pede um aceite. */
  readonly keystore?: IdentityKeystorePort | undefined;
  /** §10.6 — a marca das regras deste programa: se mudou, o que está no banco é refeito. */
  readonly foldBuildId: string;
  /** §3.1 — a porta até a tela. */
  readonly ipcPort: IpcPort;
  /** §15.1 — quantas vezes o núcleo já subiu nesta abertura do app. */
  readonly epoch: number;
  /** §15.3 — a confirmação que só o sistema dá. Vale para um comando e para o alvo dele. */
  readonly tokenVerifier: { consume(token: string, cmd: string, escopo: string | null): boolean };
  /** §27.2 — já resolvida. Sem ela, só o ambiente conta. */
  readonly config?: ConfigResolvida | undefined;
  readonly buildChannel?: 'prod' | 'dev' | undefined;
  readonly logger?: LoggerPort | undefined;
  /** O que só quem abriu o núcleo sabe estar fora do padrão da rede (§25.5). */
  readonly redeForaDoPadrao?: readonly string[] | undefined;
  readonly diagnostics?: Pick<Diagnostics, 'run' | 'snapshot'> | undefined;

  // ── O que só o processo principal faz (§15.7) ───────────────────────────────────────
  /** A caixa de escolher um arquivo. O caminho nunca vem da tela. */
  pickFile?(onde: string): Promise<{ readonly path: string; readonly sizeBytes: number } | null> | { readonly path: string; readonly sizeBytes: number } | null;
  onReveal?(a: { readonly path: string; readonly mode: 'open' | 'folder' }): void;
  saveFile?(a: { readonly suggestedName: string; readonly data: Buffer }): Promise<{ ok: true } | { ok: false; code: string }>;
  readFile?(): Promise<Buffer | null>;
  /** As chaves das outras contas deste computador (§3.6). */
  identidadesDeOutrasContas?(): Promise<readonly string[]>;
  /** A conta nasceu, voltou ou mudou de aparência. `null`: foi apagada. */
  aoMudarIdentidade?(resumo: ResumoDaIdentidade | null): void;
  /** Sair do processo. */
  exit?(): void;
  /** §15.2 — sair limpo e voltar. */
  reiniciar?(): void;
  /** §10.8 — quem apaga tudo é que solta, por último, a pasta. */
  readonly lock?: { release(): void } | undefined;

  // ── Só nos testes ───────────────────────────────────────────────────────────────────
  readonly now?: (() => number) | undefined;
  readonly schedule?: ((fn: () => void, ms: number) => unknown) | undefined;
  readonly cancel?: ((h: unknown) => void) | undefined;
  readonly vigiaDeEspaco?: Partial<Pick<VigiaDeEspacoDeps, 'cadenciaMs' | 'livre' | 'agendar' | 'cancelar' | 'folgaBytes'>> | undefined;
  /** Tudo o que espera, mais rápido. */
  readonly vezes?: number | undefined;
};

export type CoreRuntime = RuntimeDaRede & {
  readonly ipc: IpcServer;
  readonly fanout: EventFanout;
  readonly comunidades: Comunidades;
  readonly anexos: Anexos;
  readonly blobs: BlobManager;
  readonly midia: Midia;
  readonly voz: Voz;
  readonly search: SearchService;
  readonly admissao: AdmissionService;
  readonly espaco: VigiaDeEspaco;
  readonly jobs: JobRunner;
  readonly loops: LoopRunner;
  readonly logger: LoggerPort;
  readonly metricas: MetricsRegistry;
  readonly phase: Fase;
  /** As conversas diretas. `null` enquanto não há identidade. */
  readonly dm: DmRuntime | null;
  /** O que estava no disco já abriu, ou desistiu. */
  readonly abriuTodas: Promise<void>;
  /** Quem a rede deixa chegar (§14.3): só é recusado quem está banido em tudo o que temos em comum. */
  readonly firewall: { commonCommunityIds(peerKeyHex: string): readonly string[]; bannedIn(peerKeyHex: string, communityId: string): boolean };
  /** §15.7 — o processo principal pergunta antes de deixar a tela capturar qualquer coisa. */
  authorizeCapture(a: PedidoDeCaptura): { readonly allowed: boolean; readonly reason?: string; readonly sourceTypes: readonly ('screen' | 'window')[]; readonly audio: boolean };
  /** Espera o que ainda só existe aqui chegar a alguém, e fecha. Pede a rede de pé. */
  shutdown(a?: { readonly budgetMs?: number }): Promise<{ readonly drainedMs: number; readonly pendingOps: number }>;
  close(): Promise<void>;
};

/** O que fechar leva, tirado do tempo que se dá para sair. */
const FECHA_MS = 1_500;
/** §18.6 — a resposta chega à tela antes de o processo sair. */
const SAI_MS = 25;

type SemVazios<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & { [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined> };
/** O que não foi dado não vai como `undefined`: fica de fora. */
const semVazios = <T extends object>(x: T): SemVazios<T> => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined)) as SemVazios<T>;

export async function bootCore(deps: BootDeps): Promise<CoreRuntime> {
  const { dataDir, manifest, view, swarm, dataKey, foldBuildId, epoch, vezes } = deps;
  const config = deps.config ?? resolveConfig();
  const agora = deps.now ?? Date.now;
  const buildChannel = deps.buildChannel ?? 'prod';
  const coresDir = path.join(dataDir, 'cores');
  const registros = path.join(dataDir, 'logs');
  const identity = (): BootIdentityLike | null => deps.identity();
  const eu = (): Buffer | null => identity()?.publicKey ?? null;
  const euHex = (): string | null => eu()?.toString('hex') ?? null;
  const par = (): Par | null => {
    const i = identity();
    return i === null ? null : { publicKey: i.publicKey, assina: (msg) => { const s = Buffer.alloc(sodium.crypto_sign_BYTES); sodium.crypto_sign_detached(s, msg, i.secretKey); return s; } };
  };
  const pref = (chave: string): string | null => manifest.devicePref(chave);

  // ── O que todos usam: os registros, as medidas, o disco e a tela ──────────────────────

  const logger = deps.logger ?? new NdjsonLogger({ dir: registros, now: agora, level: config.logLevel, buildChannel });
  for (const { key, given, used, source } of config.invalid) logger.warn('config', 'config.invalid', { key, given, used, source });
  const metricas = new MetricsRegistry();
  const diz = (onde: string) => (nivel: 'info' | 'warn' | 'error', texto: string, dado: Readonly<Record<string, unknown>>): void => { logger.log(nivel, onde, texto, dado as LogFields); };

  let dizEspaco: (estado: EstadoDoEspaco) => void = () => {};
  const espaco = new VigiaDeEspaco({
    dir: dataDir, folgaBytes: config.storageResumeFreeBytes, ...deps.vigiaDeEspaco,
    aoMudar: (estado) => {
      logger.log(estado === 'full' ? 'error' : 'warn', 'storage', `storage.${estado}`, estado === 'full' ? { code: 'E_STORAGE_FULL' } : {});
      dizEspaco(estado);
    },
    // O espaço voltou, mas quem guarda os registros só volta a gravar reaberto (§15.2).
    aoRecuperar: () => { if (deps.reiniciar !== undefined) deps.reiniciar(); else void close().then(sai); },
  });
  const sai = (): void => { (deps.exit ?? (() => process.exit(0)))(); };
  /** Todo erro que não é recusa nossa passa por aqui: falta de espaço é tratada, e o que ninguém esperava fica no registro. */
  const classificarFalha = async (erro: unknown): Promise<string | null> => {
    const codigo = await espaco.classificar(erro);
    const qual = qualErro(erro);
    if (codigo !== 'E_STORAGE_FULL' && !qual.startsWith('E_')) logger.error('core', 'inesperado', { code: qual });
    return codigo;
  };
  const falhouGravando = (erro: unknown): void => { void classificarFalha(erro).catch(() => {}); };

  const ipc = new IpcServer({
    epoch, port: deps.ipcPort, tokenVerifier: deps.tokenVerifier, buildChannel,
    subWindow: config.ipcSubWindow, staleMs: config.ipcStaleMs, escopoDeConfirmacao, classificarFalha,
    identityStatus: { get isLoaded() { return identity() !== null; } },
  });
  const fanout = new EventFanout(ipc);
  dizEspaco = (state) => { fanout.emit({ topic: 'core.storage', data: { state } }); };

  /** Tudo o que uma comunidade diz passa por aqui: vai à tela, e o que importa fica no registro. */
  const emite = (communityId: string, ev: Evento): void => {
    const { opId, code, seq, status } = ev.data as { opId?: string; code?: string; seq?: number; status?: string };
    if (ev.topic === 'message.accepted') metricas.inc('outbox.accepted');
    else if (ev.topic === 'message.failed' || ev.topic === 'op.undone') {
      metricas.inc(ev.topic === 'op.undone' ? 'outbox.undone' : 'outbox.failed');
      logger.warn('outbox', ev.topic, semVazios({ communityId, opId, code, seq }));
    } else if (ev.topic === 'connection.changed') logger.info('connection', String(status), { communityId });
    fanout.emit(ev, { communityId });
  };

  // O banco é de outra versão do app: refaz-se do registro de cada um (§10.3).
  if (view.schemaVersionMismatch()) view.wipe();
  const lugar = await confereOLugar(dataDir, () => {
    logger.warn('core', 'a pasta é uma cópia');
    manifest.poePorConferir(euHex(), agora());
  }).catch((e: unknown) => { logger.warn('core', 'lugar', { code: qualErro(e) }); return undefined; });

  // ── Quem sou eu, e como estou ─────────────────────────────────────────────────────────

  const gravada = deps.identityManager?.record?.presence;
  let presenca: LocalPresence = PRESENCE_VALUES.find((p) => p === gravada) ?? 'online';
  const visivel = (): boolean => presenca !== 'invisible';
  const estou = (como: LocalPresence): void => {
    presenca = como;
    for (const c of comunidades.todas()) c.gente.estou(como);
    midia.mudouAAjuda();
  };

  // ── As comunidades ────────────────────────────────────────────────────────────────────

  let conversas: Conversas | null = null;
  let abriuTodas: Promise<void> | null = null;

  const anexos = new Anexos({
    manifest, view, dataKey, dataDir, coresDir, swarm, eu, visivel, agora, diz: diz('blobs'),
    recusaDeAnexo: async (escopo) => (conversas !== null && conversas.runtime.dm.conversa(escopo) !== null && !(await conversas.runtime.conferirAnexos(escopo)) ? 'E_DM_FORKED' : null),
    conversaLida: (id) => conversas?.runtime.lida(id) ?? false,
    limites: { ttlMs: config.stagingTicketTtlMs, orphanMs: config.stagingOrphanMs, cacheMaxBytes: config.blobCacheMaxBytes },
    cabeNoDisco: (bytes) => espaco.cabe(bytes),
    emite: ({ topic, data, communityId }) => { fanout.emit({ topic, data }, communityId === undefined ? {} : { communityId }); },
    ...semVazios({ vezes }),
  });
  const { blobs } = anexos;
  const comunidades = new Comunidades({
    dir: coresDir, manifest, view, par, relogio: agora, guardaPorDias: config.removedRetentionDays, emite, anexos, foldBuildId,
    rejectedLogMax: config.rejectedLogMax, aoFalhar: classificarFalha, diz: diz('community'),
    ...semVazios({ vezes, lugar }),
  });
  anexos.liga(comunidades);
  // Quem conta e quem mostra ouve antes de a primeira abrir.
  const naoLidas = new NaoLidas({ comunidades, manifest, view, emite });
  const midia = new Midia({
    swarm, eu: euHex, visivel, agora, ...semVazios({ vezes }),
    stunDeTerceiros: () => consultados(stunDeTerceiros(pref)),
    ajuda: () => ajudaEscolhida(pref),
    limites: {
      allocTtlMs: config.turnAllocTtlMs, maxAllocsPerMember: config.turnAllocPerMember, rateKbps: config.turnRateKbps,
      bytesPorDia: config.relayMaxBytesPerDay, pessoas: config.relayMaxAllocs,
    },
    aoMudarCaminhos: (data) => { fanout.emit({ topic: 'voice.paths', data }); },
  });
  comunidades.on('abriu', (c: Comunidade) => { c.gente.estou(presenca); midia.abriu(c); });
  comunidades.on('fechou', (c) => { midia.fechou(c.communityId); });
  comunidades.on('sala', (c, ids) => { midia.mudouASala(c, ids); });
  const voz = new Voz({ comunidades, midia, conversas: () => conversas?.chamadas ?? null });

  // ── A rede, quando ela subir ──────────────────────────────────────────────────────────

  let rede: CommunityTransport | null = null;
  const esperamARede = new Set<(t: CommunityTransport) => void>();
  const onTransport = (cb: (t: CommunityTransport) => void): (() => void) => {
    esperamARede.add(cb);
    if (rede !== null) cb(rede);
    return () => { esperamARede.delete(cb); };
  };
  onTransport((t) => { midia.ligarEnderecos(t); });

  const apresentacao = (): { readonly displayName: string; readonly avatarColor: number } | null => deps.identityProfile?.() ?? null;
  const selfKey = (): BootIdentityLike | null => { const i = identity(); return i === null ? null : { ...i, ...apresentacao() }; };
  const admissao = new AdmissionService({
    comunidades, swarm, config, onTransport, selfKey, par, profile: apresentacao, classificarFalha, emite,
    chaveDeAnexos: (communityId) => chaveDeAnexos({ manifest, dataKey, communityId }),
    ...semVazios({ vezes }),
  });

  // ── A conta ───────────────────────────────────────────────────────────────────────────

  const servico = deps.identityManager === undefined ? null : new IdentityService({
    manager: deps.identityManager, manifest, view, dataDir, dataKey: () => dataKey, now: agora,
    keystore: deps.keystore ?? insecureFallbackKeystorePort(new FallbackKeystoreOracle()),
    ...semVazios({ saveFile: deps.saveFile, readFile: deps.readFile, identidadesDeOutrasContas: deps.identidadesDeOutrasContas }),
  });
  const conta = servico === null ? null : {
    servico,
    perfil: new Perfil({ conta: servico.manager, manifest, comunidades, conversas: () => conversas?.runtime ?? null, diz: diz('perfil'), ...semVazios({ aoMudar: deps.aoMudarIdentidade }) }),
  };

  // ── As conversas diretas ──────────────────────────────────────────────────────────────

  /** Enquanto elas abrem, quem pede algo delas espera. */
  let conversasLidas: Promise<void> = Promise.resolve();
  let montando: Promise<void> | null = null;
  /** Só com identidade: o nome de uma conversa sai das chaves das duas pessoas (§31.2). Chamar de novo não faz nada. */
  const montaConversas = (): Promise<void> => (montando ??= (async () => {
    conversas = await criaConversas({
      manifest, view, swarm, dataKey, coresDir, foldBuildId, config, identity, apresentacao, comunidades, anexos, midia, voz,
      perfil: conta?.perfil ?? null, agora, aoFalhar: falhouGravando,
      abriuTodas: () => abriuTodas ?? Promise.resolve(),
      emite: (topic, data) => { fanout.emit({ topic, data }); },
      aoFalharAbrir: (_id, erro) => { logger.error('dm', 'uma conversa não abriu', { code: qualErro(erro) }); falhouGravando(erro); },
    });
    const { runtime, superficie } = conversas;
    conversasLidas = runtime.boot().catch((e: unknown) => { logger.error('dm', 'as conversas não abriram', { code: qualErro(e) }); });
    registerDmCommands({ register: (cmd, classe, faz) => { ipc.register(cmd, classe, async (arg, ctx) => { await conversasLidas; return faz(arg, ctx); }); } }, superficie);
  })().catch((e: unknown) => {
    // Sem elas o resto do app funciona. A próxima identidade, ou a próxima abertura, tenta de novo.
    montando = null;
    logger.error('dm', 'mount-failed', { code: qualErro(e) });
  }));
  const abreOQueHa = (): void => { abriuTodas ??= comunidades.abreTodas(manifest.getNavigation().activeCommunityId ?? undefined).catch((e: unknown) => { logger.error('community', 'nem todas abriram', { code: qualErro(e) }); }); };

  // ── O começo e o fim ──────────────────────────────────────────────────────────────────

  let fase: Fase = identity() === null ? 'awaiting-identity' : 'ready';
  const identidadePronta = async (): Promise<void> => {
    if (fase === 'awaiting-identity') {
      fase = 'ready';
      fanout.emit({ topic: 'core.ready', data: { phase: fase, epoch } });
    }
    await montaConversas();
    abreOQueHa();
  };

  let fechando: Promise<void> | null = null;
  /** Primeiro quem fala com os outros, por último o disco. Uma parte que falha não impede as outras de fechar. */
  const close = (): Promise<void> => (fechando ??= (async () => {
    if (fase !== 'draining') fase = 'draining';
    const partes: readonly (() => unknown)[] = [
      () => jobs.stop(), () => loops.stop(), () => admissao.stop(), () => espaco.fechar(),
      () => montando, () => conversas?.chamadas.close(), () => conversas?.runtime.close(), () => conversasLidas,
      () => midia.fecha(), () => comunidades.fecha(), () => abriuTodas, () => anexos.close(), () => ipc.close(),
      () => { for (const banco of [view, manifest]) banco.pragma('wal_checkpoint(TRUNCATE)'); },
    ];
    for (const parte of partes) try { await parte(); } catch (e) { logger.warn('core', 'close-failed', { code: qualErro(e) }); }
    fase = 'stopped';
    logger.close();
  })());
  const shutdown = async ({ budgetMs = config.drainBudgetMs }: { readonly budgetMs?: number } = {}): Promise<{ readonly drainedMs: number; readonly pendingOps: number }> => {
    const comeco = performance.now();
    if (fechando === null) fase = 'draining';
    const pendingOps = fechando === null ? await comunidades.entregaTudo(Math.max(0, budgetMs - FECHA_MS)).catch(() => 0) : 0;
    await close();
    return { drainedMs: Math.round(performance.now() - comeco), pendingOps };
  };
  const apagaTudo = async (): Promise<{ readonly ok: true } | { readonly ok: false; readonly code: string; readonly stage?: string }> => {
    if (servico === null) return { ok: false, code: 'E_INTERNAL' };
    const r = await executeWipe({
      dataDir, swarm, closeRuntime: close, view, manifest,
      wipeIdentity: () => { servico.manager.wipe(); },
      wipeDataKey: () => { sodium.sodium_memzero(dataKey); },
      ...(deps.lock === undefined ? {} : { releaseLock: () => { deps.lock?.release(); } }),
    });
    if (!r.ok) return r;
    // Antes de sair: é o que faz o processo principal tirar a conta da lista, em vez de reabri-la vazia.
    try { deps.aoMudarIdentidade?.(null); } catch {}
    setTimeout(sai, SAI_MS);
    return { ok: true };
  };

  // ── O que a tela pede ─────────────────────────────────────────────────────────────────

  const minhaFoto = (): Buffer | null => deps.identityManager?.record?.avatarImage ?? null;
  const arquivos = blobAttachmentPort({ blobs, pickFile: async (onde) => (await deps.pickFile?.(onde)) ?? null, anexo: viewAttachmentResolver(view), ...semVazios({ onReveal: deps.onReveal }) });
  const search = new SearchService({ view, clock: { now: agora } });
  const stateFor = (id: string) => comunidades.de(id)?.ds ?? null;
  registraComandos(ipc, criaComandos({
    epoch, foldBuildId, buildChannel, espaco, comunidades, admissao, voz, conta, busca: search, arquivos,
    diagnostico: deps.diagnostics ?? new Diagnostics({
      swarm, metrics: metricas, clock: { now: agora },
      // O que a rede já observou deste computador, sem mandar nada para medir de novo.
      nat: { probe: async () => { const o = swarm.backend?.natObservation?.() ?? null; if (o === null) throw new Error('a rede ainda não viu este computador de fora'); return classificarNat(o); } },
      // Pela mesma socket da voz, e só a quem a pessoa aceita que se pergunte (§17.2).
      stun: { probe: async () => { const tap = swarm.backend?.mediaSocket?.() ?? null; return tap !== null && sondarStun(tap, consultados(stunDeTerceiros(pref))); } },
      relay: { available: () => midia.garantir()?.servindoRelay ?? false },
    }),
    criacao: { comunidades, manifest, dataKey, selfKey, drainBudgetMs: config.drainBudgetMs, classificarFalha, diz: diz('community') },
    mensagens: new Mensagens({
      comunidades, manifest,
      // Um arquivo guardado para um lugar não serve em outro.
      anexo: (communityId, ticketId) => { const x = arquivos.staged(ticketId); return x !== null && x.blobsCoreKey === blobs.localCoreKey(communityId)?.toString('hex') ? x : null; },
    }),
    leituras: queryReadPorts({ view, manifest, comunidades, selfKeyHex: euHex, minhaFoto, blobs, configInvalida: config.invalid, ...semVazios({ redeForaDoPadrao: deps.redeForaDoPadrao }) }),
    comunidade: queryCommunityPort({ stateFor, selfKeyHex: euHex, connectionOf: (id) => comunidades.ligacao(id) }),
    convites: queryInvitesPort({ stateFor, manifest }),
    preferencias: { manifest, naoLidas, aoNavegar: () => { rede?.mudouOFoco(); }, aoMudarAAjuda: () => { midia.mudouAAjuda(); } },
    fase: () => fase, identidadePronta, estou, apagaTudo, encerra: shutdown,
  }), (id) => comunidades.pronta(id));
  if (identity() !== null) await montaConversas();

  // ── De tempos em tempos (§22) ─────────────────────────────────────────────────────────

  const relogios = {
    schedule: deps.schedule ?? ((fn: () => void, ms: number): unknown => setTimeout(fn, ms).unref()),
    cancel: deps.cancel ?? ((h: unknown): void => { clearTimeout(h as NodeJS.Timeout); }),
    onError: (nome: string, erro: unknown): void => { logger.warn('jobs', nome, { code: qualErro(erro) }); falhouGravando(erro); },
  };
  const jobs = startJobs({
    ...relogios,
    memoria: {
      agora,
      ultima: (nome) => { const v = Number(pref(`job:${nome}`) ?? NaN); return Number.isFinite(v) ? v : null; },
      rodou: (nome, em) => { manifest.setDevicePref(`job:${nome}`, String(em)); },
    },
    bodies: {
      'invite.topicSweep': () => { admissao.sweepInviteTopics(); },
      // Com o disco cheio, o que se apaga pode ser o que falta gravar.
      'staging.gc': async () => { if (espaco.estado === 'ok') await anexos.limpaEnvios(); },
      'blob.gc': async () => { await anexos.limpaCopias(); },
      'removed.purge': async () => { await comunidades.limpaVencidas(); },
      'db.maintenance': () => cuidaDosBancos([manifest, view]),
      'log.rotate': () => cuidaDosRegistros(registros, agora(), { retentionDays: config.logRetentionDays, maxTotalBytes: config.logMaxTotalBytes }),
    },
  });
  const loops = startLoops({
    ...relogios,
    bodies: {
      'metrics.flush': () => {
        metricas.setGauge('swarm.peers', swarm.getStats().peerCount);
        for (const c of comunidades.lista()) metricas.setGauge(`outbox.depth.${serieId(c.communityId)}`, manifest.contaDaFila(c.communityId));
      },
      'media.sweep': async () => { midia.varre(); await blobs.fechaParadas(); },
    },
  });

  // ── Pronto ────────────────────────────────────────────────────────────────────────────

  // O primeiro quadro (§15.1): daqui em diante a tela pode pedir qualquer coisa.
  ipc.sendHello(foldBuildId, OP_VERSION, Number(VIEW_SCHEMA_VERSION));
  if (epoch > 1) fanout.emit({ topic: 'core.restarted', data: { epoch, attempt: epoch - 1 } });
  if (identity() !== null) {
    fanout.emit({ topic: 'core.ready', data: { phase: 'ready', epoch } });
    abreOQueHa();
  }
  // O que ficou de um envio interrompido só se sabe se ainda tem dono depois de ler tudo.
  void (abriuTodas ?? Promise.resolve()).then(async () => { if (fechando === null) await blobs.limparStagingAbandonado(); }).catch(() => {});
  logger.info('core', 'booted', { epoch, code: fase });

  const daConversaCom = (parHex: string): string | null => { const k = eu(); return k === null ? null : dmConversationId(k, Buffer.from(parHex, 'hex')); };
  const anexoDaConversa = (parHex: string, conversationId: string): boolean => conversas?.runtime.dm.autorizaDm(Buffer.from(parHex, 'hex'), conversationId) ?? false;

  return {
    ipc, fanout, comunidades, anexos, blobs, midia, voz, search, admissao, espaco, jobs, loops, logger, metricas, config,
    get phase() { return fase; },
    get dm() { return conversas?.runtime ?? null; },
    get abriuTodas() { return abriuTodas ?? Promise.resolve(); },

    anexoDaConversa,
    temConversa: (parHex) => { const id = daConversaCom(parHex); return id !== null && anexoDaConversa(parHex, id); },
    comunidadeEmFoco: () => manifest.getNavigation().activeCommunityId ?? null,
    attachTransport: (t) => { rede = t; for (const cb of [...esperamARede]) cb(t); },
    firewall: {
      commonCommunityIds: (parHex) => comunidades.todas().filter((c) => c.ds.members.has(parHex)).map((c) => c.communityId),
      bannedIn: (parHex, communityId) => comunidades.de(communityId)?.ds.members.get(parHex)?.state === 'banned',
    },

    authorizeCapture: (a) => { const r = voz.autorizaCaptura(a); return { ...r, sourceTypes: r.allowed ? ['screen', 'window'] : [] }; },
    shutdown, close,
  };
}
