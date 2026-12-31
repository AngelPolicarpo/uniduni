// Pessoas de teste. Cada uma é um núcleo inteiro: a pasta, os bancos, a rede e a "tela" dela, que fala com o núcleo só pelo
// IPC, como a de verdade. A rede é a mesma do app, com uma DHT que só existe neste computador.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import createTestnet from 'hyperdht/testnet.js';
import { bootCore, type BootDeps, type CoreRuntime } from '../../src/composition/boot.ts';
import type { LoggerPort } from '../../src/composition/logger.ts';
import { startCommunityTransport, type CommunityTransport } from '../../src/composition/transport.ts';
import { resolveConfig, type ConfigResolvida } from '../../src/l0/config/index.ts';
import { IdentityManager } from '../../src/l0/identity/index.ts';
import { FallbackKeystoreOracle } from '../../src/l0/keystore/index.ts';
import { ManifestDb } from '../../src/l0/manifest/index.ts';
import { HyperswarmBackend } from '../../src/l0/swarm/hyperswarm.ts';
import { Swarm } from '../../src/l0/swarm/index.ts';
import type { SwarmConnection } from '../../src/l0/swarm/ports.ts';
import { openViewDb, type ViewDb } from '../../src/l0/view/index.ts';
import { AuthTokenStore, canonicalizarEscopo, comandoConfirmado } from '../../src/l3/ipcMain/index.ts';
import { IpcClient, MemoryIpcPort } from '../../src/l3/ipcRenderer/index.ts';

export type Aviso = { readonly topic: string; readonly data: Readonly<Record<string, unknown>>; readonly em: number };
export type Linha = { readonly nivel: string; readonly onde: string; readonly texto: string; readonly dado: Readonly<Record<string, unknown>> };
/** O que uma pessoa pode ter de diferente das outras. */
export type OpcoesDaPessoa = Partial<Pick<BootDeps, 'now' | 'vigiaDeEspaco' | 'pickFile' | 'saveFile' | 'readFile' | 'onReveal' | 'schedule' | 'cancel' | 'keystore' | 'buildChannel' | 'identidadesDeOutrasContas'>> & {
  /** Quantas vezes mais rápido corre o que espera. */
  readonly vezes?: number;
  readonly env?: Readonly<Record<string, string>>;
  readonly dir?: string;
  /** Sem rede nenhuma. */
  readonly semRede?: boolean;
};

const erroDe = (e: unknown): string => (e as { code?: string }).code ?? String(e);
export const dorme = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

/** Espera até que dê certo, ou diz o que viu por último. */
export async function ate<T>(oque: string, fn: () => T | Promise<T>, ms = Number(process.env['ATE_MS'] ?? 15_000)): Promise<NonNullable<Exclude<T, false>>> {
  const fim = performance.now() + ms;
  let visto: unknown;
  for (;;) {
    try {
      const v = await fn();
      if (v !== false && v !== null && v !== undefined) return v as NonNullable<Exclude<T, false>>;
      visto = v;
    } catch (e) { visto = e; }
    if (performance.now() > fim) throw new Error(`não aconteceu em ${ms} ms: ${oque} (por último: ${visto instanceof Error ? visto.message : JSON.stringify(visto)})`);
    await dorme(20);
  }
}

export class Pessoa {
  readonly nome: string;
  readonly dir: string;
  readonly #rede: Rede;
  readonly #o: OpcoesDaPessoa;
  readonly avisos: Aviso[] = [];
  readonly linhas: Linha[] = [];
  /** Os avisos do processo principal: `null` é a conta apagada. */
  readonly resumos: unknown[] = [];
  readonly fichas = new AuthTokenStore();
  epoch = 0;
  saiu = 0;
  core!: CoreRuntime;
  tela!: IpcClient;
  manager!: IdentityManager;
  manifest!: ManifestDb;
  view!: ViewDb;
  swarm!: Swarm;
  config!: ConfigResolvida;
  dataKey!: Buffer;
  transporte: CommunityTransport | null = null;
  #backend: HyperswarmBackend | null = null;
  readonly #conexoes = new Set<SwarmConnection>();
  /** As pessoas que este computador não alcança direto, pela chave. */
  readonly #longe = new Set<string>();
  #cortada = false;

  constructor(rede: Rede, nome: string, o: OpcoesDaPessoa) {
    this.nome = nome; this.#rede = rede; this.#o = o;
    this.dir = o.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), `uniduni-${nome}-`));
  }

  /** Como o `utilityProcess` abre: bancos, identidade, rede e núcleo, nesta ordem. */
  async abre(): Promise<this> {
    this.epoch++;
    fs.mkdirSync(this.dir, { recursive: true });
    const { env = {}, vezes = 1, dir: _d, semRede: _s, ...deps } = this.#o;
    this.config = resolveConfig({}, { env: { ...env }, arquivo: null });
    this.manifest = new ManifestDb(path.join(this.dir, 'manifest.db'));
    this.view = openViewDb(path.join(this.dir, 'view.db'));
    const oracle = new FallbackKeystoreOracle();
    this.manager = new IdentityManager(this.dir, oracle, this.manifest);
    await this.manager.load();
    const embrulhada = this.manifest.getSecret('data_key')?.ciphertext.toString('utf8').trim();
    this.dataKey = embrulhada === undefined || embrulhada === '' ? crypto.randomBytes(32) : Buffer.from(await oracle.unwrapDataKey(embrulhada), 'base64');
    this.swarm = new Swarm({ budget: { swarmMaxConnections: this.config.swarmMaxConnections, preMemberBudget: this.config.preMemberConnBudget } });
    this.swarm.onConexao((conn) => {
      if (this.#cortada || this.#longe.has(conn.remotePublicKeyHex)) { conn.close(); return; }
      this.#conexoes.add(conn);
      conn.stream.once('close', () => { this.#conexoes.delete(conn); });
    });
    this.#ligaBackend();
    const [nucleo, tela] = MemoryIpcPort.createPair();
    this.tela = new IpcClient();
    this.tela.attach(tela);
    const oi = this.tela.waitForHello(20_000);
    const logger: LoggerPort = {
      log: (nivel, onde, texto, dado) => { this.linhas.push({ nivel, onde, texto, dado: (dado ?? {}) as Record<string, unknown> }); },
      error: (onde, texto, dado) => { logger.log('error', onde, texto, dado); },
      warn: (onde, texto, dado) => { logger.log('warn', onde, texto, dado); },
      info: (onde, texto, dado) => { logger.log('info', onde, texto, dado); },
      close: () => {},
    };
    this.core = await bootCore({
      ...deps, dataDir: this.dir, manifest: this.manifest, view: this.view, swarm: this.swarm, dataKey: this.dataKey, vezes,
      identity: () => this.manager.getKeyPair(),
      identityManager: this.manager,
      identityProfile: () => { const r = this.manager.record; return r === null ? null : { displayName: r.displayName, avatarColor: r.avatarColor }; },
      foldBuildId: 'teste', ipcPort: nucleo, epoch: this.epoch, config: this.config, logger,
      tokenVerifier: { consume: (t, c, e) => this.fichas.consume(t, c, e) },
      aoMudarIdentidade: (r) => { this.resumos.push(r); if (r !== null) this.#ligaRede(); },
      exit: () => { this.saiu++; },
      reiniciar: () => { this.saiu++; },
    });
    const emit = this.core.fanout.emit.bind(this.core.fanout);
    this.core.fanout.emit = (ev, rota) => { this.avisos.push({ topic: ev.topic, data: ev.data, em: performance.now() }); emit(ev, rota); };
    this.#ligaRede();
    await oi;
    return this;
  }
  #ligaBackend(): void {
    const par = this.manager.getKeyPair();
    if (par === null || this.#backend !== null || this.#o.semRede === true) return;
    this.#backend = new HyperswarmBackend({
      bootstrap: this.#rede.bootstrap, keyPair: par,
      firewall: { commonCommunityIds: (k) => this.core?.firewall.commonCommunityIds(k) ?? [], bannedIn: (k, c) => this.core?.firewall.bannedIn(k, c) ?? false },
    });
    this.swarm.attachBackend(this.#backend);
  }
  #ligaRede(): void {
    this.#ligaBackend();
    if (this.#backend === null || this.transporte !== null || this.core === undefined) return;
    this.transporte = startCommunityTransport({ runtime: this.core, swarm: this.swarm, vezes: this.#o.vezes ?? 1 });
  }

  get key(): string { return this.manager.publicKeyHex!; }

  // ── A tela ────────────────────────────────────────────────────────────────────────────

  /** Um comando, como a tela o faz. Os que pedem a confirmação do sistema já vão com ela. */
  async pede<T = Record<string, unknown>>(cmd: string, arg: Record<string, unknown> = {}): Promise<T> {
    const linha = comandoConfirmado(cmd);
    const ficha = linha === null ? undefined : this.fichas.issue(cmd, linha.escopo === null ? null : canonicalizarEscopo(arg[linha.escopo]));
    // A recusa diz quem pediu o quê, e de que linha do teste.
    const aqui = new Error(`${this.nome} pediu ${cmd}`);
    try { return (await this.tela.request(cmd, arg, ficha)) as T; } catch (e) { throw Object.assign(aqui, { message: `${aqui.message}: ${erroDe(e)}`, code: (e as { code?: string }).code, cause: e }); }
  }
  /** O código com que o comando foi recusado, ou `null` se foi aceito. */
  async recusa(cmd: string, arg: Record<string, unknown> = {}): Promise<string | null> {
    try { await this.pede(cmd, arg); return null; } catch (e) { return erroDe(e); }
  }
  quantos(topic: string, serve: (d: Readonly<Record<string, unknown>>) => boolean = () => true): number { return this.avisos.filter((a) => a.topic === topic && serve(a.data)).length; }
  aviso(topic: string, serve: (d: Readonly<Record<string, unknown>>) => boolean = () => true, ms?: number): Promise<Readonly<Record<string, unknown>>> {
    return ate(`${this.nome} receber ${topic}`, () => this.avisos.find((a) => a.topic === topic && serve(a.data))?.data, ms);
  }
  /** A conta nasce pela tela, com o aceite de quem não tem cofre. */
  async nasce(): Promise<this> {
    await this.pede('identity.acceptInsecureKeystore');
    await this.pede('identity.create', { displayName: this.nome, avatarColor: 1 });
    return this;
  }
  /** Os textos de um canal, do mais velho ao mais novo. Uma mensagem apagada tem conteúdo nulo. */
  async textos(communityId: string, channelId: string, limit = 50): Promise<(string | null)[]> {
    const r = await this.pede<{ messages?: { content: string | null }[]; items?: { content: string | null }[] }>('query.messages', { communityId, channelId, limit });
    return (r.messages ?? r.items ?? []).map((m) => m.content);
  }

  // ── O cabo ────────────────────────────────────────────────────────────────────────────

  /** Puxa o cabo de rede: o que havia cai, e nada novo fica de pé. */
  corta(): void {
    this.#cortada = true;
    for (const c of this.#conexoes) c.close();
  }
  /** Os roteadores das duas não deixam uma falar direto com a outra. */
  separa(outra: Pessoa): void {
    this.#longe.add(outra.key);
    for (const c of this.#conexoes) if (c.remotePublicKeyHex === outra.key) c.close();
  }
  /** Põe o cabo de volta. O sistema avisa que a rede mudou, como faz com o cabo de verdade. */
  religa(): void {
    this.#cortada = false;
    this.#backend?.redeMudou();
  }

  // ── Sair ──────────────────────────────────────────────────────────────────────────────

  async #paraRede(): Promise<void> {
    const { transporte } = this;
    this.transporte = null;
    if (transporte !== null) await transporte.stop();
    else await this.#backend?.destroy();
    this.#backend = null;
  }
  /** Como o app fecha: espera entregar, para a rede, solta os bancos. */
  async fecha(): Promise<{ readonly drainedMs: number; readonly pendingOps: number }> {
    const r = await this.core.shutdown({ budgetMs: 4_000 });
    await this.#paraRede();
    this.#soltaBancos();
    return r;
  }
  #soltaBancos(): void { for (const b of [this.manifest, this.view]) try { b.close(); } catch {} }
  /** Fecha e abre de novo, com o que está no disco. */
  async reabre(): Promise<this> { await this.fecha(); return this.abre(); }
}

export class Rede {
  readonly bootstrap: { host: string; port: number }[];
  readonly #dht: { destroy(): Promise<void> };
  readonly pessoas: Pessoa[] = [];
  private constructor(dht: { bootstrap: { host: string; port: number }[]; destroy(): Promise<void> }) { this.#dht = dht; this.bootstrap = dht.bootstrap; }
  static async abre(): Promise<Rede> { return new Rede((await createTestnet(3)) as { bootstrap: { host: string; port: number }[]; destroy(): Promise<void> }); }

  /** Uma pessoa com o app aberto pela primeira vez, e já com a conta. */
  async pessoa(nome: string, o: OpcoesDaPessoa = {}): Promise<Pessoa> {
    const p = await this.instalacao(nome, o);
    return p.nasce();
  }
  /** O app aberto pela primeira vez: ainda sem conta. */
  async instalacao(nome: string, o: OpcoesDaPessoa = {}): Promise<Pessoa> {
    const p = new Pessoa(this, nome, o);
    this.pessoas.push(p);
    return p.abre();
  }
  async fecha(): Promise<void> {
    await Promise.allSettled(this.pessoas.map((p) => p.fecha()));
    await this.#dht.destroy();
    for (const p of this.pessoas) fs.rmSync(p.dir, { recursive: true, force: true });
  }
}
