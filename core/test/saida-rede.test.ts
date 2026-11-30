// §11.1 (emenda de 2026-11-30, B72) — a saída de uma comunidade chega aos outros.
//
// O defeito: `community.leave` fechava a comunidade no mesmo passo em que enfileirava o
// `member.leave` — rede desligada, fila fora do laço de envio —, e o boot não reabre
// comunidade deixada. A op ficava `queued` para sempre, e o host continuava vendo a pessoa
// como membro ativo, com ele online o tempo todo. Medido antes da correção com estes mesmos
// dois nós: 10 s depois da saída, `active` no host e o log do mesmo tamanho.
//
// Dois nós numa `hyperdht/testnet`, a régua de §45–§47, com os laços de §22.1 ligados.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import createTestnet from 'hyperdht/testnet.js';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { HyperswarmBackend } from '../src/l0/swarm/hyperswarm.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { bootCore, type CoreRuntime } from '../src/composition/boot.ts';
import { startCommunityTransport, type CommunityTransport } from '../src/composition/transport.ts';
import { tempDir } from './helpers/composition.ts';
import { T0, keypairFromSeed } from './helpers/world.ts';

const DATA_KEY = Buffer.alloc(32, 11);
type Bootstrap = ReadonlyArray<{ readonly host: string; readonly port: number }>;

type No = {
  readonly runtime: CoreRuntime;
  readonly transport: CommunityTransport;
  readonly manifest: ManifestDb;
  readonly dir: string;
  /** Fecha sem apagar o armazenamento — para reabrir com `dir`. */
  parar(): Promise<void>;
  request(cmd: string, arg: unknown): Promise<{ ok: boolean; data: unknown; code: string | null; field: string | null }>;
  close(): Promise<void>;
};

async function no(opts: {
  readonly rotulo: string;
  readonly bootstrap: Bootstrap;
  readonly identity: { publicKey: Buffer; secretKey: Buffer };
  readonly displayName: string;
  /** Reabrir o mesmo armazenamento — o "processo seguinte" da mesma instalação. */
  readonly dir?: string;
}): Promise<No> {
  const dir = opts.dir ?? tempDir(opts.rotulo);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const view = openViewDb(path.join(dir, 'view.db'));
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const backend = new HyperswarmBackend({ bootstrap: opts.bootstrap, keyPair: opts.identity });
  const swarm = new Swarm({ backend });

  const runtime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm,
    dataKey: DATA_KEY,
    identity: () => opts.identity,
    identityProfile: () => ({ displayName: opts.displayName, avatarColor: 2 }),
    foldBuildId: 'saida-rede',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    now: () => Date.now(),
    // Laços de verdade: a saída é entregue pelo giro de `outbox.flush` (§22.1), e é ele
    // que o defeito deixava sem a comunidade.
    schedule: (fn: () => void, ms: number) => setTimeout(fn, ms),
    cancel: (h: unknown) => clearTimeout(h as NodeJS.Timeout),
  });
  const transport = startCommunityTransport({ runtime, swarm });
  await transport.flush();

  async function request(cmd: string, arg: unknown): Promise<{ ok: boolean; data: unknown; code: string | null; field: string | null }> {
    const id = 9000 + Math.floor(Math.random() * 1000);
    const resposta = new Promise<{ ok: boolean; data: unknown; code: string | null; field: string | null }>((resolve) => {
      rendererSide.onMessage((frame) => {
        if (frame.t === 'res' && frame.id === id) {
          resolve({ ok: frame.ok, data: frame.data, code: frame.err?.code ?? null, field: frame.err?.field ?? null });
        }
      });
    });
    rendererSide.postMessage({ t: 'req', epoch: 1, id, cmd, arg, authToken: 'ok' });
    return await resposta;
  }

  return {
    runtime,
    transport,
    manifest,
    dir,
    request,
    async parar() {
      await transport.stop();
      await runtime.close();
      view.close();
      manifest.close();
    },
    async close() {
      await transport.stop().catch(() => {});
      await runtime.close().catch(() => {});
      try {
        view.close();
        manifest.close();
      } catch {
        // já fechados por `parar`
      }
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

/** Espera a condição — a DHT local é rápida, mas não é síncrona (mesma régua de §45). */
async function ate(cond: () => boolean, msg: string, timeoutMs = 30_000): Promise<void> {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`${msg} (esperou ${timeoutMs} ms)`);
}


describe('§11.1 — a saída de uma comunidade chega ao host', { timeout: 240_000 }, () => {
  let testnet: Awaited<ReturnType<typeof createTestnet>> | null = null;
  const abertos: No[] = [];

  after(async () => {
    for (const n of abertos.reverse()) await n.close();
    await testnet?.destroy();
  });

  async function comunidadeComMembro(rotulo: string): Promise<{ host: No; membro: No; communityId: string; membroHex: string; fundador: { publicKey: Buffer; secretKey: Buffer }; membroKp: { publicKey: Buffer; secretKey: Buffer } }> {
    const fundador = keypairFromSeed(`fund-${rotulo}`);
    const host = await no({ rotulo: `host-${rotulo}`, bootstrap: testnet!.bootstrap, identity: fundador, displayName: 'Dona' });
    abertos.push(host);
    const criada = await host.request('community.create', { name: 'Raiz', iconEmoji: '🚪', iconColor: 1 });
    assert.ok(criada.ok, JSON.stringify(criada));
    const { communityId } = criada.data as { communityId: string };
    const convite = await host.request('invite.create', { communityId, maxUses: 1 });
    const { code } = convite.data as { code: string };
    await host.transport.flush();

    const membroKp = keypairFromSeed(`bea-${rotulo}`);
    const membro = await no({ rotulo: `membro-${rotulo}`, bootstrap: testnet!.bootstrap, identity: membroKp, displayName: 'Bea' });
    abertos.push(membro);
    const red = await membro.request('invite.redeem', { codeOrLink: code });
    assert.ok(red.ok, JSON.stringify(red));
    const membroHex = membroKp.publicKey.toString('hex');
    const hc = host.runtime.get(communityId)!;
    await ate(() => hc.projector.ds.members.get(membroHex)?.state === 'active', 'a membra não entrou no host');
    const mc = membro.runtime.get(communityId)!;
    await ate(() => mc.projector.ds.members.get(membroHex)?.state === 'active', 'a réplica não projetou a entrada');
    await ate(() => membro.runtime.hostStatus?.statusOf(communityId) === 'online', 'o host não ficou online para a membra');
    return { host, membro, communityId, membroHex, fundador, membroKp };
  }

  it('com o host online, a saída chega, a comunidade fecha e não volta como removida', async () => {
    testnet = await createTestnet(3);
    await new Promise((r) => setTimeout(r, 1_000));
    const { host, membro, communityId, membroHex } = await comunidadeComMembro('online');

    const saida = await membro.request('community.leave', { communityId });
    assert.ok(saida.ok, JSON.stringify(saida));
    // Local e imediato, como antes: fora do recorte de escrita e da lista.
    assert.equal(membro.runtime.client.writeStateFor(communityId), null);

    const hc = host.runtime.get(communityId)!;
    await ate(() => hc.projector.ds.members.get(membroHex)?.state === 'left', 'o host nunca viu a saída');
    // A saída encerra: a comunidade fecha, a marca sai — e ela NÃO volta como "removida".
    await ate(() => membro.runtime.get(communityId) === undefined, 'a comunidade não fechou depois da entrega');
    const linha = membro.manifest.getCommunity(communityId) as { left_at: number | null; leave_pending: number };
    assert.notEqual(linha.left_at, null);
    assert.equal(linha.leave_pending, 0);
    // O host recusa quem saiu, e isso não é remoção (§18.4): sem esta guarda a comunidade
    // voltava ao rail em modo histórico, com "acesso revogado".
    assert.equal((linha as unknown as { removed_reason: string | null }).removed_reason, null);
  });

  it('com o host fora do ar, a saída espera — inclusive um reinício — e chega quando ele volta', async () => {
    const { host, membro, communityId, membroHex, fundador, membroKp } = await comunidadeComMembro('offline');
    const dirHost = host.dir;
    const dirMembro = membro.dir;

    // O host sai do ar antes da saída.
    await host.parar();
    abertos.splice(abertos.indexOf(host), 1);
    await ate(() => membro.runtime.hostStatus?.statusOf(communityId) !== 'online', 'a membra não percebeu o host fora', 60_000);

    const saida = await membro.request('community.leave', { communityId });
    assert.ok(saida.ok, JSON.stringify(saida));
    // O aplicativo da membra fecha com a saída pendente.
    await membro.parar();
    abertos.splice(abertos.indexOf(membro), 1);

    // O host volta, e depois a membra abre o aplicativo de novo.
    const host2 = await no({ rotulo: 'host-offline-2', bootstrap: testnet!.bootstrap, identity: fundador, displayName: 'Dona', dir: dirHost });
    abertos.push(host2);
    const membro2 = await no({ rotulo: 'membro-offline-2', bootstrap: testnet!.bootstrap, identity: membroKp, displayName: 'Bea', dir: dirMembro });
    abertos.push(membro2);
    // O boot reabriu a comunidade deixada só para entregar a saída — fora do recorte.
    assert.equal(membro2.runtime.client.isLeaving(communityId), true);
    assert.equal(membro2.runtime.client.writeStateFor(communityId), null);

    const hc = host2.runtime.get(communityId)!;
    await ate(() => hc.projector.ds.members.get(membroHex)?.state === 'left', 'a saída não chegou depois do reinício', 90_000);
    await ate(() => membro2.runtime.get(communityId) === undefined, 'a comunidade não fechou depois da entrega', 60_000);
    const linha = membro2.manifest.getCommunity(communityId) as { leave_pending: number; removed_reason: string | null };
    assert.equal(linha.leave_pending, 0);
    assert.equal(linha.removed_reason, null);
  });
});
