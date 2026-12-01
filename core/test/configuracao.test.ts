// §27.2 — a configuração operacional (emenda de 2026-12-01, B82).
//
// Até esta data o registro lia do ambiente 15 das 54 variáveis da tabela, não lia
// `config.json`, não clampava nada, e três das que lia nunca chegavam ao módulo que as usaria
// (`BlobManager`). Este arquivo prova as três metades que faltavam:
//
//   1. O REGISTRO: precedência ambiente > `config.json` > default, clamp para a faixa,
//      valor ilegível trocado pelo default, e cada caso listado em `invalid` com a origem.
//   2. O LOG: `config.invalid{key, given, used, source}` sai no escopo `config` — e só nele,
//      porque §24.2 é allowlist POR ESCOPO.
//   3. A LIGAÇÃO: o núcleo montado entrega cada valor ao módulo que o aplica. É a metade que
//      o teste do registro sozinho não pegaria: o defeito do B82 era justamente um valor
//      lido e jogado fora.
//
// E o alarme de relógio de §11.4 (fecha `DS-29`), que configurava um limiar sem existir.
//
// Verificado por mutação, um a um: trocar o clamp por "aceita qualquer inteiro", trocar o
// ilegível por "usa a fonte seguinte", tirar `ttlMs` do `BlobManager`, tirar `intervals`
// dos loops, tirar o `clockAlarmMs` do host e inverter a borda do alarme — cada um derruba
// o caso que o nomeia.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  DEFAULT_CONFIG,
  VARIAVEIS,
  lerArquivoDeConfig,
  resolveConfig,
  type ConfigResolvida,
} from '../src/l0/config/index.ts';
import { deriveCommunityKeyPairs, type CoreHandle } from '../src/l0/corestore/index.ts';
import { ManifestDb } from '../src/l0/manifest/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { HostAdmission } from '../src/l2/communityHost/index.ts';
import { decodeHostRecord } from '../src/l1/opCodec/index.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { bootCore } from '../src/composition/boot.ts';
import { NdjsonLogger } from '../src/composition/logger.ts';
import { hostRecordSigner, storeCommunitySeed } from '../src/composition/ports.ts';
import { tempDir } from './helpers/composition.ts';
import { T0, World, genesis, makeRecord } from './helpers/world.ts';

const semAmbiente = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...extra });

// ─── 1. O registro ─────────────────────────────────────────────────────────────────────

describe('§27.2 — o registro resolve, clampa e nomeia o que ajustou', () => {
  it('sem ambiente nem arquivo: os defaults da tabela, nada em `invalid`', () => {
    const c = resolveConfig({}, { env: semAmbiente(), arquivo: null });
    assert.deepEqual(c.invalid, []);
    assert.equal(c.outboxMaxItems, 500);
    assert.equal(c.drainBudgetMs, 5_000);
    assert.equal(c.logLevel, 'info');
    assert.deepEqual(c.inviteRatePerPeer, { max: 10, janelaMs: 60_000 });
    assert.equal(c.turnAnnounce, false);
    assert.ok(Object.isFrozen(c));
  });

  it('todo default está dentro da própria faixa, e cada campo tem uma variável só', () => {
    const campos = new Set<string>();
    for (const [nome, v] of Object.entries(VARIAVEIS)) {
      if (v.tipo === 'shell') continue;
      assert.ok(!campos.has(v.campo), `${nome}: campo repetido`);
      campos.add(v.campo);
      if (v.tipo === 'int') assert.ok(v.padrao >= v.min && v.padrao <= v.max, `${nome}: default fora da faixa`);
    }
  });

  it('fora da faixa é CLAMPADO para o limite mais próximo, com o pedido e o usado', () => {
    const c = resolveConfig({}, {
      env: semAmbiente({ P2P_OUTBOX_MAX_ITEMS: '99999', P2P_GROUP_COMMIT_MAX: '0', P2P_DRAIN_BUDGET_MS: '60000' }),
    });
    assert.equal(c.outboxMaxItems, 5_000);
    assert.equal(c.groupCommitMax, 1);
    // A faixa termina em 7 000 porque o main encerra o processo em 8 s (§3.3).
    assert.equal(c.drainBudgetMs, 7_000);
    assert.deepEqual(
      c.invalid.find((i) => i.key === 'P2P_OUTBOX_MAX_ITEMS'),
      { key: 'P2P_OUTBOX_MAX_ITEMS', given: '99999', used: '5000', source: 'env' },
    );
    assert.equal(c.invalid.length, 3);
  });

  it('ilegível usa o DEFAULT — inclusive o `NaN` que passava adiante', () => {
    const c = resolveConfig({}, {
      env: semAmbiente({ P2P_TURN_RATE_KBPS: 'abc', P2P_IPC_STALE_MS: '1.5', P2P_TURN_ANNOUNCE: 'yes', P2P_LOG_LEVEL: 'verboso' }),
    });
    assert.equal(c.turnRateKbps, 512);
    assert.equal(c.ipcStaleMs, 3_000);
    assert.equal(c.turnAnnounce, false);
    assert.equal(c.logLevel, 'info');
    assert.equal(c.invalid.length, 4);
    assert.ok(c.invalid.every((i) => i.source === 'env'));
  });

  it('booleano, opção e taxa nas formas da tabela', () => {
    const c = resolveConfig({}, {
      env: semAmbiente({ P2P_TURN_ANNOUNCE: '1', P2P_LOG_LEVEL: 'TRACE', P2P_INVITE_RATE_PER_PEER: '20 / 30 s', P2P_INVITE_RATE_PER_SUBNET: '5000/60' }),
    });
    assert.equal(c.turnAnnounce, true);
    assert.equal(c.logLevel, 'trace');
    assert.deepEqual(c.inviteRatePerPeer, { max: 20, janelaMs: 30_000 });
    assert.deepEqual(c.inviteRatePerSubnet, { max: 1_000, janelaMs: 60_000 });
    assert.deepEqual(c.invalid.map((i) => [i.key, i.used]), [['P2P_INVITE_RATE_PER_SUBNET', '1000/60']]);
  });

  it('§24.1 — o canal dev liga `debug` só quando ninguém escolheu o nível', () => {
    assert.equal(resolveConfig({}, { env: semAmbiente({ P2P_BUILD_CHANNEL: 'dev' }) }).logLevel, 'debug');
    assert.equal(resolveConfig({}, { env: semAmbiente({ P2P_BUILD_CHANNEL: 'dev', P2P_LOG_LEVEL: 'warn' }) }).logLevel, 'warn');
  });

  it('precedência: ambiente > `config.json` > override > default', () => {
    const arquivo = { texto: JSON.stringify({ P2P_OUTBOX_MAX_ITEMS: 100, P2P_FLUSH_RATE_PER_S: 40 }) };
    const c = resolveConfig({ outboxMaxItems: 300, flushRatePerS: 30, groupCommitMax: 32 }, {
      env: semAmbiente({ P2P_OUTBOX_MAX_ITEMS: '200' }),
      arquivo,
    });
    assert.equal(c.outboxMaxItems, 200, 'o ambiente vence o arquivo');
    assert.equal(c.flushRatePerS, 40, 'o arquivo vence o override');
    assert.equal(c.groupCommitMax, 32, 'o override vence o default');
    assert.deepEqual(c.invalid, []);
  });

  it('ilegível no ambiente NÃO reativa o arquivo: um erro de digitação não ressuscita valor esquecido', () => {
    const c = resolveConfig({}, {
      env: semAmbiente({ P2P_OUTBOX_MAX_ITEMS: 'quinhentos' }),
      arquivo: { texto: JSON.stringify({ P2P_OUTBOX_MAX_ITEMS: 100 }) },
    });
    assert.equal(c.outboxMaxItems, 500);
    assert.equal(c.invalid[0]?.source, 'env');
  });

  it('`config.json` aceita número ou texto, e o clamp vale igual', () => {
    const c = resolveConfig({}, {
      env: semAmbiente(),
      arquivo: { texto: JSON.stringify({ P2P_HOST_QUEUE_DEPTH: '64', P2P_IPC_SUB_WINDOW: 1, P2P_TURN_ANNOUNCE: true }) },
    });
    assert.equal(c.hostQueueDepth, 64);
    assert.equal(c.ipcSubWindow, 16);
    assert.equal(c.turnAnnounce, true);
    assert.deepEqual(c.invalid, [{ key: 'P2P_IPC_SUB_WINDOW', given: '1', used: '16', source: 'file' }]);
  });

  it('§25.5 — as chaves só-ambiente não vêm do arquivo, e o valor delas não é repetido', () => {
    const c = resolveConfig({}, {
      env: semAmbiente(),
      arquivo: {
        texto: JSON.stringify({
          P2P_STUN_SERVERS: 'stun:evil.example:3478',
          P2P_DATA_DIR: '/home/alguem/pasta',
          P2P_BUILD_CHANNEL: 'dev',
          P2P_INVENTADA: '/outro/caminho',
        }),
      },
    });
    assert.deepEqual(c.stunServers, DEFAULT_CONFIG.stunServers);
    assert.equal(c.p2pBuildChannel, 'prod', 'um arquivo não liga o canal dev');
    assert.equal(c.invalid.length, 4);
    // §24.2 — o valor pode ser caminho de arquivo do usuário: nem log nem tela o repetem.
    assert.ok(c.invalid.every((i) => i.given === '(omitido)' && i.source === 'file'));
    assert.ok(!JSON.stringify(c.invalid).includes('/home/alguem'));
  });

  it('arquivo malformado, que não é objeto ou ilegível é ignorado inteiro, com uma entrada só', () => {
    for (const [arquivo, given] of [
      [{ texto: '{ P2P_OUTBOX_MAX_ITEMS: 1' }, 'JSON inválido'],
      [{ texto: '[1, 2]' }, 'não é um objeto JSON'],
      [{ erro: 'EACCES' }, 'não foi possível ler (EACCES)'],
    ] as const) {
      const c = resolveConfig({}, { env: semAmbiente(), arquivo });
      assert.deepEqual(c.invalid, [{ key: 'config.json', given, used: 'arquivo ignorado', source: 'file' }]);
      assert.equal(c.outboxMaxItems, 500);
    }
  });

  it('`lerArquivoDeConfig`: ausente é `null`, presente é o texto', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2p-config-'));
    try {
      assert.equal(lerArquivoDeConfig(path.join(dir, 'config.json')), null);
      fs.writeFileSync(path.join(dir, 'config.json'), '{"P2P_LOG_LEVEL":"warn"}');
      assert.deepEqual(lerArquivoDeConfig(path.join(dir, 'config.json')), { texto: '{"P2P_LOG_LEVEL":"warn"}' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('§17.2 guarda 2 — `P2P_STUN_SERVERS=""` continua sendo o desligamento explícito', () => {
    assert.deepEqual(resolveConfig({}, { env: semAmbiente({ P2P_STUN_SERVERS: '' }) }).stunServers, []);
  });
});

// ─── 2. O log ──────────────────────────────────────────────────────────────────────────

describe('§24.2/§27.2 — `config.invalid` no log, e só no escopo `config`', () => {
  it('o nível configurado filtra, e os campos de configuração só passam no escopo dela', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2p-log-'));
    try {
      const log = new NdjsonLogger({ dir, now: () => T0, level: 'warn' });
      log.info('rede', 'some');
      log.warn('config', 'config.invalid', { key: 'P2P_X', given: '9', used: '1', source: 'env' });
      log.warn('rede', 'vaza?', { key: 'P2P_X', given: 'segredo' });
      const linhas = fs
        .readFileSync(path.join(dir, fs.readdirSync(dir)[0]!), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      assert.equal(linhas.length, 2, '`info` abaixo de `warn` não entra');
      assert.equal(linhas[0]?.['key'], 'P2P_X');
      assert.equal(linhas[0]?.['used'], '1');
      assert.equal(linhas[1]?.['key'], undefined, 'fora do escopo `config` o campo não existe');
      assert.equal(linhas[1]?.['given'], undefined);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ─── 3. §11.4 — o relógio do host ──────────────────────────────────────────────────────

describe('§11.4 (fecha `DS-29`) — relógio do host atrás do log: aceita, carimba com `lastHostTs` e avisa', () => {
  function admissao(agora: { t: number }, avisos: Array<number | null>) {
    const world = new World();
    const g = genesis(world);
    const blocos: Uint8Array[] = [...world.log];
    const core = {
      get length() {
        return blocos.length;
      },
      append: async (novos: readonly Uint8Array[]) => {
        blocos.push(...novos);
      },
    };
    const admission = new HostAdmission({
      core,
      state: world.state,
      makeHostRecord: hostRecordSigner(world.core.secretKey),
      now: () => agora.t,
      // Grupo de um: o commit sai na hora, sem o timer `unref` da janela de §11.5.
      groupMax: 1,
      clockAlarmMs: 60_000,
      onClockSuspect: (atraso) => avisos.push(atraso),
    });
    const ultimo = world.state.lastHostTs;
    const enviar = async () => {
      const rec = makeRecord(world.core, {
        kind: 'message.send',
        author: g.founder,
        authorSeq: world.next(g.founder),
        hostTs: ultimo,
        payload: { channelId: g.channelId, content: 'mensagem', mentions: [] },
      });
      return await admission.submit(decodeHostRecord(rec)!.envelope);
    };
    return { admission, enviar, ultimo };
  }

  it('atrás do limiar: a submissão passa, o carimbo é o do log e o aviso sai UMA vez', async () => {
    const agora = { t: 0 };
    const avisos: Array<number | null> = [];
    const r = admissao(agora, avisos);
    agora.t = r.ultimo - 10 * 60_000;
    const a = await r.enviar();
    assert.equal(a.ok, true, 'relógio errado não para a comunidade');
    assert.equal(a.ok && a.hostTs, r.ultimo, 'R-1 — carimbado com `lastHostTs`');
    assert.equal(r.admission.clockSkewMs, 10 * 60_000);
    await r.enviar();
    assert.deepEqual(avisos, [10 * 60_000], 'um relógio atrasado avisa uma vez, não por submissão');

    agora.t = r.ultimo + 1_000;
    await r.enviar();
    assert.equal(r.admission.clockSkewMs, null);
    assert.deepEqual(avisos, [10 * 60_000, null], 'a volta também é transição');
  });

  it('dentro do limiar não há aviso', async () => {
    const agora = { t: 0 };
    const avisos: Array<number | null> = [];
    const r = admissao(agora, avisos);
    agora.t = r.ultimo - 59_000;
    await r.enviar();
    assert.deepEqual(avisos, []);
    assert.equal(r.admission.clockSkewMs, null);
  });
});

// ─── 4. A ligação no núcleo montado ────────────────────────────────────────────────────

const SEED = Buffer.alloc(32, 21);
const DATA_KEY = Buffer.alloc(32, 3);

function memoryCore(blocks: Uint8Array[], key: Buffer): CoreHandle & { append(b: readonly Uint8Array[]): Promise<void> } {
  const listeners = new Set<() => void>();
  return {
    key,
    get length() {
      return blocks.length;
    },
    get: async (seq: number) => blocks[seq] ?? null,
    onAppend: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    append: async (novos: readonly Uint8Array[]) => {
      blocks.push(...novos.map((b) => Buffer.from(b)));
      for (const l of listeners) l();
    },
    close: async () => {},
  };
}

async function tick(vezes = 12): Promise<void> {
  for (let i = 0; i < vezes; i++) await Promise.resolve();
  await new Promise((r) => setImmediate(r));
}

async function nucleoHospedeiro(config: ConfigResolvida, relogio: { agora: number }) {
  const dir = tempDir('config');
  const pares = deriveCommunityKeyPairs(SEED);
  const world = new World(pares.log);
  const g = genesis(world);
  const communityId = pares.log.publicKey.toString('hex');
  const core = memoryCore([...world.log].map((b) => Buffer.from(b)), pares.log.publicKey);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  storeCommunitySeed(
    manifest,
    { communityId, coreKey: pares.log.publicKey, blobsKey: pares.blobs.publicKey, communitySeed: SEED, isHost: true, joinedAt: T0 },
    DATA_KEY,
  );
  const view = openViewDb(path.join(dir, 'view.db'));
  const agendados: number[] = [];
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const eventos: Array<{ topic: string; data: Record<string, unknown> }> = [];
  rendererSide.onMessage((frame) => {
    if (frame.t === 'ev') eventos.push({ topic: frame.topic, data: frame.data as Record<string, unknown> });
  });
  const runtime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm: new Swarm(),
    dataKey: DATA_KEY,
    identity: () => g.founder,
    foldBuildId: 'configuracao',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    now: () => relogio.agora,
    schedule: (_fn, ms) => {
      agendados.push(ms);
      return agendados.length;
    },
    cancel: () => {},
    openCore: async () => core,
    config,
  });
  let proximo = 7000;
  async function request(cmd: string, arg: unknown): Promise<{ ok: boolean; data: unknown }> {
    const id = proximo++;
    const resposta = new Promise<{ ok: boolean; data: unknown }>((resolve) => {
      rendererSide.onMessage((frame) => {
        if (frame.t === 'res' && frame.id === id) resolve({ ok: frame.ok, data: frame.data });
      });
    });
    rendererSide.postMessage({ t: 'req', epoch: 1, id, cmd, arg, authToken: 'ok' });
    return await resposta;
  }
  async function subscribe(topic: string): Promise<void> {
    rendererSide.postMessage({ t: 'sub', epoch: 1, id: proximo++, topic });
    await tick();
  }
  return {
    dir,
    g,
    communityId,
    runtime,
    agendados,
    eventos,
    request,
    subscribe,
    ultimoCarimbo: () => runtime.get(communityId)!.projector.ds.lastHostTs,
    async cleanup() {
      await runtime.close();
      view.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

describe('§27.2 — o núcleo montado entrega cada valor a quem o aplica', () => {
  const config = resolveConfig({}, {
    env: semAmbiente({
      P2P_OUTBOX_RECONCILE_MS: '6100',
      P2P_REPLICATION_WATCH_MS: '1300',
      P2P_HELLO_INTERVAL_MS: '7100',
      P2P_PRESENCE_TICK_MS: '900',
      P2P_STAGING_TICKET_TTL_MS: '120000',
      P2P_LOG_RETENTION_DAYS: '1',
      P2P_HOST_CLOCK_ALARM_MS: '60000',
      P2P_OUTBOX_MAX_ITEMS: '99999',
      // Grupo de um: o commit de §11.5 sai na hora. No default (64) ele esperaria a janela de
      // 4 ms num timer `unref`, que o rig sem rede deixa o loop de eventos esvaziar antes.
      P2P_GROUP_COMMIT_MAX: '1',
    }),
    arquivo: { texto: '{"P2P_INVENTADA": 1}' },
  });

  it('os loops de §22.1 armam com as cadências configuradas', async () => {
    const r = await nucleoHospedeiro(config, { agora: T0 + 1_000 });
    try {
      for (const ms of [6_100, 1_300, 7_100, 900]) assert.ok(r.agendados.includes(ms), `${ms} ms não foi armado`);
      assert.equal(r.runtime.config, config, 'o runtime guarda a configuração que recebeu, congelada');
    } finally {
      await r.cleanup();
    }
  });

  it('o `BlobManager` recebe o prazo do ticket (antes: lido e jogado fora)', async () => {
    const r = await nucleoHospedeiro(config, { agora: T0 + 1_000 });
    try {
      assert.equal(r.runtime.blobs.tickets.ttlMs, 120_000);
    } finally {
      await r.cleanup();
    }
  });

  it('`query.preferences` → `network.invalidConfig` e a linha `config.invalid` no log', async () => {
    const r = await nucleoHospedeiro(config, { agora: T0 + 1_000 });
    try {
      const prefs = (await r.request('query.preferences', {})).data as { network: { invalidConfig: unknown[] } };
      assert.deepEqual(prefs.network.invalidConfig, [
        { key: 'P2P_INVENTADA', given: '(omitido)', used: 'ignorada: o Uniduni não conhece esta chave', source: 'file' },
        { key: 'P2P_OUTBOX_MAX_ITEMS', given: '99999', used: '5000', source: 'env' },
      ]);
      const logs = path.join(r.dir, 'logs');
      const texto = fs.readdirSync(logs).map((f) => fs.readFileSync(path.join(logs, f), 'utf8')).join('');
      assert.match(texto, /"scope":"config","msg":"config.invalid","key":"P2P_OUTBOX_MAX_ITEMS","given":"99999","used":"5000","source":"env"/);
    } finally {
      await r.cleanup();
    }
  });

  it('`log.rotate` aplica a retenção configurada (1 dia), não a de 7', async () => {
    const r = await nucleoHospedeiro(config, { agora: T0 + 1_000 });
    try {
      const logs = path.join(r.dir, 'logs');
      fs.mkdirSync(logs, { recursive: true });
      const diasAtras = (n: number) => new Date(T0 + 1_000 - n * 86_400_000).toISOString().slice(0, 10);
      const velho = `core-${diasAtras(3)}.ndjson`;
      fs.writeFileSync(path.join(logs, velho), '{}\n');
      await r.runtime.jobs!.runNow('log.rotate');
      assert.equal(fs.existsSync(path.join(logs, velho)), false, 'com retenção de 1 dia, 3 dias atrás sai');
    } finally {
      await r.cleanup();
    }
  });

  it('§11.4 — o relógio do host volta atrás: `core.clockSuspect` e `clockSkewMs` em `query.communities`', async () => {
    const relogio = { agora: T0 + 1_000 };
    const r = await nucleoHospedeiro(config, relogio);
    try {
      await r.subscribe('core.clockSuspect');
      const ultimo = r.ultimoCarimbo();
      relogio.agora = ultimo - 5 * 60_000;
      const enviada = await r.request('message.send', { communityId: r.communityId, channelId: r.g.channelId, content: 'relógio', mentions: [] });
      assert.equal(enviada.ok, true, 'a escrita não é perdida por causa do relógio');
      // A fila durável entrega à admissão local no giro de flush de §22.1 (o agendador do
      // rig é inerte, então o giro é pedido à mão).
      await r.runtime.loops!.runNow('outbox.flush');
      for (let i = 0; i < 20 && !r.eventos.some((e) => e.topic === 'core.clockSuspect'); i++) await tick();
      const aviso = r.eventos.find((e) => e.topic === 'core.clockSuspect');
      assert.deepEqual(aviso?.data, { communityId: r.communityId, skewMs: 5 * 60_000 });
      const lista = (await r.request('query.communities', {})).data as Array<Record<string, unknown>>;
      assert.equal(lista.find((c) => c['id'] === r.communityId)?.['clockSkewMs'], 5 * 60_000);
    } finally {
      await r.cleanup();
    }
  });
});

describe('§19.2 (emenda de 2026-12-01) — o boot abre uma por vez, e a comunidade ativa primeiro', () => {
  it('a ativa de `local_navigation` abre antes das que vieram antes dela na tabela', async () => {
    const dir = tempDir('ordem');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    const ids: string[] = [];
    for (const n of [31, 32, 33]) {
      const seed = Buffer.alloc(32, n);
      const pares = deriveCommunityKeyPairs(seed);
      const id = pares.log.publicKey.toString('hex');
      ids.push(id);
      storeCommunitySeed(
        manifest,
        { communityId: id, coreKey: pares.log.publicKey, blobsKey: pares.blobs.publicKey, communitySeed: seed, isHost: true, joinedAt: T0 + n },
        DATA_KEY,
      );
    }
    manifest.setNavigationField('activeCommunityId', ids[2]!);
    const view = openViewDb(path.join(dir, 'view.db'));
    const abertas: string[] = [];
    const [coreSide] = MemoryIpcPort.createPair();
    const runtime = await bootCore({
      dataDir: dir,
      manifest,
      view,
      swarm: new Swarm(),
      dataKey: DATA_KEY,
      identity: () => null,
      foldBuildId: 'ordem',
      ipcPort: coreSide,
      epoch: 1,
      tokenVerifier: { consume: () => true },
      hostTurnSecret: () => Buffer.alloc(32, 7),
      now: () => T0 + 1_000,
      schedule: () => 0,
      cancel: () => {},
      // Registra a ordem e recusa: o que se mede é quem o boot tenta abrir primeiro, e uma
      // comunidade que não abre não impede as outras (§19.2).
      openCore: async (a) => {
        abertas.push(a.communityId);
        throw new Error('sem core neste teste');
      },
    });
    try {
      assert.deepEqual(abertas, [ids[2], ids[0], ids[1]]);
    } finally {
      await runtime.close();
      view.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });
});
