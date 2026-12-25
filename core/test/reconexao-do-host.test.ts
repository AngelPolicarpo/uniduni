// §22.3 (emenda de 2026-12-25) — o membro reencontra o host que volta.
//
// O hyperswarm tenta o par quatro vezes, em cerca de 25 s, e só consulta o tópico de novo dali a
// dez minutos. Um host que reiniciava o computador voltava, e ninguém percebia: medido na 1.8.0,
// com 45 e 60 s de ausência os membros não reconectaram nos 45 s seguintes, e reabrir o
// aplicativo resolvia em 0,1 s.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import createTestnet from 'hyperdht/testnet.js';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { HyperswarmBackend } from '../src/l0/swarm/hyperswarm.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import type { SwarmBackendPort } from '../src/l0/swarm/ports.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { bootCore, type CoreRuntime } from '../src/composition/boot.ts';
import { startCommunityTransport, type CommunityTransport } from '../src/composition/transport.ts';
import { tempDir } from './helpers/composition.ts';
import { keypairFromSeed } from './helpers/world.ts';

type No = {
  readonly dir: string;
  readonly runtime: CoreRuntime;
  readonly transport: CommunityTransport;
  readonly manifest: ManifestDb;
  pedir(cmd: string, arg: unknown): Promise<Record<string, unknown>>;
  mensagens(): string[];
  close(): Promise<void>;
};

async function no(rotulo: string, backend: SwarmBackendPort, opts: { dir?: string; lacos?: boolean } = {}): Promise<No> {
  const identity = keypairFromSeed(rotulo);
  const dir = opts.dir ?? tempDir(`reconexao-${rotulo}`);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const view = openViewDb(path.join(dir, 'view.db'));
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const swarm = new Swarm({ backend });
  const lacos = opts.lacos ?? true;
  const runtime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm,
    dataKey: Buffer.alloc(32, 11),
    identity: () => identity,
    identityProfile: () => ({ displayName: rotulo, avatarColor: 2 }),
    foldBuildId: 'reconexao',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    now: () => Date.now(),
    schedule: (fn: () => void, ms: number) => (lacos ? setTimeout(fn, ms) : 0),
    cancel: (h: unknown) => clearTimeout(h as NodeJS.Timeout),
  });
  const transport = startCommunityTransport({ runtime, swarm });
  await transport.flush();
  const pendentes = new Map<number, (r: Record<string, unknown>) => void>();
  let proximo = 0;
  rendererSide.onMessage((frame) => {
    if (frame.t !== 'res') return;
    pendentes.get(frame.id)?.({ ok: frame.ok, code: frame.err?.code, ...((frame.data ?? {}) as Record<string, unknown>) });
    pendentes.delete(frame.id);
  });
  return {
    dir,
    runtime,
    transport,
    manifest,
    pedir: (cmd, arg) =>
      new Promise((resolve) => {
        const id = ++proximo;
        pendentes.set(id, resolve);
        rendererSide.postMessage({ t: 'req', epoch: 1, id, cmd, arg, authToken: 'ok' });
      }),
    mensagens: () => (view.prepare('SELECT content FROM messages').all() as Array<{ content: string }>).map((r) => r.content),
    async close() {
      await transport.stop().catch(() => {});
      await runtime.close().catch(() => {});
      view.close();
      manifest.close();
    },
  };
}

async function ate(cond: () => boolean, msg: string, timeoutMs: number): Promise<void> {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`${msg} (esperou ${timeoutMs} ms)`);
}

describe('§22.3 — o host volta, e os membros o reencontram', () => {
  let rede: Awaited<ReturnType<typeof createTestnet>>;
  const abertos: No[] = [];
  before(async () => {
    rede = await createTestnet(3);
  });
  after(async () => {
    for (const n of abertos) await n.close().catch(() => {});
    for (const n of abertos) fs.rmSync(n.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    await rede.destroy();
  });

  it('mesmo depois que o hyperswarm desistiu do par, e a mensagem que esperava sai', async () => {
    let consultas = 0;
    const novo = async (rotulo: string, dir?: string): Promise<No> => {
      const backend = new HyperswarmBackend({ bootstrap: rede.bootstrap, keyPair: keypairFromSeed(rotulo) });
      const procurar = backend.procurar.bind(backend);
      backend.procurar = (topicHex) => {
        consultas++;
        procurar(topicHex);
      };
      const n = await no(rotulo, backend, dir !== undefined ? { dir } : {});
      abertos.push(n);
      return n;
    };
    const host = await novo('volta-dona');
    const criada = await host.pedir('community.create', { name: 'Raiz', iconColor: 1 });
    const communityId = String(criada['communityId']);
    const convite = await host.pedir('invite.create', { communityId, maxUses: 5 });
    await host.transport.flush();
    const ana = await novo('volta-ana');
    assert.equal((await ana.pedir('invite.redeem', { codeOrLink: convite['code'] }))['ok'], true);
    const status = (): string | undefined => ana.runtime.hostStatus?.statusOf(communityId);
    await ate(() => status() === 'online', 'a ana não entrou', 20_000);

    // As quatro tentativas levam cerca de 25 s para acabar. Aqui elas acabam já: nenhum par volta
    // ao temporizador, que é o estado em que o membro fica depois delas.
    const RetryTimer = createRequire(import.meta.url)('hyperswarm/lib/retry-timer.js') as { prototype: { add(p: unknown): boolean } };
    const original = RetryTimer.prototype.add;
    RetryTimer.prototype.add = () => false;
    try {
      await host.close();
      await ate(() => status() !== 'online', 'a ana não percebeu a queda', 20_000);
      const enviada = await ana.pedir('message.send', {
        communityId,
        channelId: criada['defaultChannelId'],
        content: 'esperando',
        mentions: [],
        clientRef: 'r1',
      });
      assert.equal(enviada['ok'], true);
      const deVolta = await novo('volta-dona', host.dir);
      await ate(() => status() === 'online', 'o host voltou e a ana não o reencontrou', 30_000);
      await ate(() => deVolta.mensagens().includes('esperando'), 'a mensagem que esperava não saiu', 10_000);
      assert.ok(consultas > 0);
      const jaFeitas = consultas;
      for (let min = 0; min < 10; min++) ana.transport.procurarHosts(Date.now() + min * 60_000);
      assert.equal(consultas, jaFeitas, 'com o host conectado não há o que procurar');
    } finally {
      RetryTimer.prototype.add = original;
    }
  });
});

describe('§22.1 `host.search` — quem procura, e quando', () => {
  /** Dois nós sem rede: o que se confere é quais consultas o núcleo pede, e a que horas. */
  async function rig(rotulo: string) {
    const consultas: string[] = [];
    const backend: SwarmBackendPort = {
      join: () => {},
      leave: () => {},
      procurar: (topicHex) => void consultas.push(topicHex),
      flush: async () => {},
      onConnection: () => () => {},
      connectionCount: () => 0,
      destroy: async () => {},
    };
    const n = await no(rotulo, backend, { lacos: false });
    return { n, consultas };
  }

  /** Uma comunidade de que este nó é só membro, ainda sem nada do log. */
  async function comoMembro(rotulo: string) {
    const { n, consultas } = await rig(rotulo);
    const core = keypairFromSeed(`${rotulo}-core`).publicKey;
    const communityId = core.toString('hex');
    n.manifest.upsertCommunity({ communityId, coreKey: core, blobsKey: keypairFromSeed(`${rotulo}-blobs`).publicKey, isHost: false, joinedAt: 1 });
    await n.close();
    const consultasDepois: string[] = [];
    const backend: SwarmBackendPort = {
      join: () => {},
      leave: () => {},
      procurar: (topicHex) => void consultasDepois.push(topicHex),
      flush: async () => {},
      onConnection: () => () => {},
      connectionCount: () => 0,
      destroy: async () => {},
    };
    const membro = await no(rotulo, backend, { dir: n.dir, lacos: false });
    assert.equal(consultas.length, 0);
    return { membro, communityId, consultas: consultasDepois };
  }

  const fechar = async (n: No): Promise<void> => {
    await n.close();
    fs.rmSync(n.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  };

  it('o membro sem o host segue a curva de §22.3 e não para no teto', async () => {
    const { membro, consultas } = await comoMembro('curva');
    try {
      const horas: number[] = [];
      for (let s = 0; s <= 600; s++) {
        const antes = consultas.length;
        membro.transport.procurarHosts(1_000_000 + s * 1_000);
        if (consultas.length > antes) horas.push(s);
      }
      const esperas = horas.map((h, i) => h - (horas[i - 1] ?? 0));
      // 1, 2, 4, 8, 16, 32, 60, 60… s, com ±20 % e a folga de um giro.
      const nominais = [1, 2, 4, 8, 16, 32];
      assert.ok(horas.length >= 12, `parou de procurar: ${horas.join(', ')}`);
      esperas.forEach((e, i) => {
        const nominal = nominais[i] ?? 60;
        assert.ok(e >= Math.floor(nominal * 0.8) && e <= Math.ceil(nominal * 1.2) + 1, `espera ${i}: ${e} s, a curva diz ${nominal} s`);
      });
    } finally {
      await fechar(membro);
    }
  });

  it('o relógio que volta não prende a procura', async () => {
    const { membro, consultas } = await comoMembro('relogio');
    try {
      membro.transport.procurarHosts(9_000_000);
      membro.transport.procurarHosts(1_000_000);
      assert.equal(consultas.length, 1);
    } finally {
      await fechar(membro);
    }
  });

  it('não procura quando reencontrar o host não muda nada', async () => {
    const { membro, communityId, consultas } = await comoMembro('incompativel');
    try {
      membro.runtime.hostStatus!.noteSubmit(communityId, [{ ok: false, code: 'E_VERSION_UNSUPPORTED' }] as never);
      assert.equal(membro.runtime.hostStatus!.statusOf(communityId), 'incompatible');
      for (let s = 0; s < 120; s++) membro.transport.procurarHosts(1_000_000 + s * 1_000);
      assert.equal(consultas.length, 0);
    } finally {
      await fechar(membro);
    }
  });

  it('para quando a pessoa sai da comunidade', async () => {
    const { membro, communityId, consultas } = await comoMembro('saida');
    try {
      membro.transport.procurarHosts(1_000_000);
      membro.transport.procurarHosts(1_010_000);
      assert.equal(consultas.length, 1);
      membro.transport.leaveCommunity(communityId);
      membro.transport.procurarHosts(1_900_000);
      assert.equal(consultas.length, 1);
    } finally {
      await fechar(membro);
    }
  });

  it('o host não procura a própria comunidade, e o laço roda por segundo', async () => {
    const { n, consultas } = await rig('dona-parada');
    try {
      assert.equal((await n.pedir('community.create', { name: 'Raiz', iconColor: 1 }))['ok'], true);
      for (let s = 0; s < 120; s++) n.transport.procurarHosts(1_000_000 + s * 1_000);
      assert.equal(consultas.length, 0);
      await n.runtime.loops!.runNow('host.search');
      assert.equal(consultas.length, 0);
    } finally {
      await fechar(n);
    }
  });
});
