// B48 — o mundo e os nós do teste de `voz-host-reinicia.test.ts`, compartilhados com o
// processo filho que faz o papel do host (`hostDoKaraoke.ts`). O host precisa morrer de
// verdade — `kill -9`, sem `close`, sem revogação de saída —, e isso só um processo à parte dá.
//
// Determinístico de propósito: o pai e o filho constroem o MESMO log a partir das mesmas
// sementes, e é assim que concordam sobre a comunidade sem trocar nada além do bootstrap.

import fs from 'node:fs';
import path from 'node:path';

import { createCore, deriveCommunityKeyPairs, openCore, type WritableCoreHandle } from '../../src/l0/corestore/index.ts';
import { ManifestDb } from '../../src/l0/manifest/index.ts';
import { openViewDb } from '../../src/l0/view/index.ts';
import { Swarm } from '../../src/l0/swarm/index.ts';
import { HyperswarmBackend } from '../../src/l0/swarm/hyperswarm.ts';
import { IpcClient, MemoryIpcPort } from '../../src/l3/ipcRenderer/index.ts';
import { bootCore, type CoreRuntime } from '../../src/composition/boot.ts';
import { storeCommunitySeed } from '../../src/composition/ports.ts';
import { startCommunityTransport, type CommunityTransport } from '../../src/composition/transport.ts';
import { tempDir } from './composition.ts';
import { T0, World, genesis, joinMember, type Keypair } from './world.ts';

const SEED = Buffer.alloc(32, 48);
const DATA_KEY = Buffer.alloc(32, 15);
const PARES = deriveCommunityKeyPairs(SEED);
export const COMMUNITY_ID = PARES.log.publicKey.toString('hex');

export type Bootstrap = ReadonlyArray<{ readonly host: string; readonly port: number }>;

/** A comunidade: um canal de voz em modo fila (§6.6 `speechMode = 1`) e dois membros. */
export function mundoDoKaraoke(): {
  readonly blocks: readonly Buffer[];
  readonly canalDeVoz: string;
  readonly fundador: Keypair;
  readonly ana: Keypair;
  readonly bia: Keypair;
} {
  const world = new World(PARES.log);
  const g = genesis(world);
  const seq = world.next(g.founder);
  world.submit({
    kind: 'channel.create',
    author: g.founder,
    authorSeq: seq,
    hostTs: T0,
    payload: { categoryId: g.categoryId, type: 1, name: 'karaoke', readOnlyForRoleIds: [], speechMode: 1 },
  });
  const canalDeVoz = world.id('channel', g.founder, seq);
  const ana = joinMember(g, 'ana-karaoke');
  const bia = joinMember(g, 'bia-karaoke');
  return { blocks: [...world.log].map((b) => Buffer.from(b)), canalDeVoz, fundador: g.founder, ana, bia };
}

export type NoDoKaraoke = {
  readonly rotulo: string;
  readonly runtime: CoreRuntime;
  readonly transport: CommunityTransport;
  readonly dir: string;
  readonly ipc: IpcClient;
  /** Tudo que chegou ao "renderer" deste nó nos tópicos de voz, na ordem. */
  readonly eventos: Array<{ readonly topic: string; readonly data: Record<string, unknown> }>;
  fechar(): Promise<void>;
};

const TOPICOS = ['voice.failed', 'voice.revoked', 'voice.queueChanged', 'voice.roster', 'voice.occupancyChanged'] as const;

/** Um nó real: `bootCore`, Hyperswarm na DHT local, transporte de §16.1 e um IPC-R em memória. */
export async function subirNoDoKaraoke(opts: {
  readonly rotulo: string;
  readonly bootstrap: Bootstrap;
  readonly identity: Keypair;
  readonly hosted: boolean;
  readonly dir?: string;
  readonly genesisBlocks?: readonly Uint8Array[];
}): Promise<NoDoKaraoke> {
  const dir = opts.dir ?? tempDir(opts.rotulo);
  const corePath = path.join(dir, 'core');
  const core =
    opts.hosted && !fs.existsSync(corePath) ? await createCore(corePath, PARES.log) : await openCore(corePath, PARES.log.publicKey);
  if (opts.hosted && opts.genesisBlocks !== undefined) await (core as WritableCoreHandle).append(opts.genesisBlocks);

  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  if (opts.hosted) {
    storeCommunitySeed(
      manifest,
      { communityId: COMMUNITY_ID, coreKey: PARES.log.publicKey, blobsKey: PARES.blobs.publicKey, communitySeed: SEED, isHost: true, joinedAt: T0 },
      DATA_KEY,
    );
  } else {
    manifest.upsertCommunity({ communityId: COMMUNITY_ID, coreKey: PARES.log.publicKey, blobsKey: PARES.blobs.publicKey, isHost: false, joinedAt: T0 });
  }
  const view = openViewDb(path.join(dir, 'view.db'));
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const ipc = new IpcClient();
  ipc.attach(rendererSide);
  const hello = ipc.waitForHello(10_000);
  const swarm = new Swarm({ backend: new HyperswarmBackend({ bootstrap: opts.bootstrap, keyPair: opts.identity }) });
  const runtime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm,
    dataKey: DATA_KEY,
    identity: () => opts.identity,
    foldBuildId: 'karaoke-b48',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    now: () => Date.now(),
    // Sem loops: o que este teste mede é o que acontece SEM renovação nem varredura — o
    // caso em que nada está em voo quando o host morre.
    schedule: () => 0,
    cancel: () => {},
    openCore: async () => core,
  });
  await hello;
  const transport = startCommunityTransport({ runtime, swarm });
  await transport.flush();

  const eventos: Array<{ topic: string; data: Record<string, unknown> }> = [];
  for (const topic of TOPICOS) ipc.subscribe(topic, (data) => eventos.push({ topic, data: data as Record<string, unknown> }));

  return {
    rotulo: opts.rotulo,
    runtime,
    transport,
    dir,
    ipc,
    eventos,
    async fechar() {
      await transport.stop();
      await runtime.close();
      await new Promise((r) => setTimeout(r, 25));
      view.close();
      manifest.close();
    },
  };
}
