// §14.3 (emenda de 2026-12-25) — quem está entrando lê o log aos pedaços, e o host continua
// servindo o resto.
//
// A comunidade existe para a réplica desde o registro 0; a entrada do fundador só vem no 3 (§19.1).
// Entre os dois, "o par é membro ativo?" responde não para o próprio host. Medido com o transporte
// real: a réplica cortava a replicação, ficava no registro 1, e reiniciar não a tirava dali.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import createTestnet from 'hyperdht/testnet.js';

import { resolveConfig } from '../src/l0/config/index.ts';
import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { HyperswarmBackend } from '../src/l0/swarm/hyperswarm.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { bootCore, type OpenCommunity } from '../src/composition/boot.ts';
import { startCommunityTransport } from '../src/composition/transport.ts';
import { tempDir } from './helpers/composition.ts';
import { keypairFromSeed } from './helpers/world.ts';

type Bootstrap = ReadonlyArray<{ readonly host: string; readonly port: number }>;
type Resposta = { readonly ok: boolean; readonly data: Record<string, unknown>; readonly code: string | null };

async function computador(o: { nome: string; bootstrap: Bootstrap; dir?: string; aoAbrir?: (c: OpenCommunity) => void }) {
  const identity = keypairFromSeed(`metade-${o.nome}`);
  const dir = o.dir ?? tempDir(`metade-${o.nome}`);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const view = openViewDb(path.join(dir, 'view.db'));
  const [coreSide, tela] = MemoryIpcPort.createPair();
  const swarm = new Swarm({ backend: new HyperswarmBackend({ bootstrap: o.bootstrap, keyPair: identity }) });
  const runtime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm,
    dataKey: Buffer.alloc(32, 5),
    // Um registro por lote: cada um deles é um estado em que a réplica pode ter parado.
    config: { ...resolveConfig(), projectorBatch: 1 },
    identity: () => identity,
    identityProfile: () => ({ displayName: o.nome, avatarColor: 2 }),
    foldBuildId: 'metade',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    now: () => Date.now(),
    schedule: (fn: () => void, ms: number) => setTimeout(fn, ms),
    cancel: (h: unknown) => clearTimeout(h as NodeJS.Timeout),
  });
  // Antes do transporte, que liga o core ao cabo neste mesmo gancho.
  runtime.onOpen((communityId) => o.aoAbrir?.(runtime.get(communityId)!));
  const transport = startCommunityTransport({ runtime, swarm });
  let proximo = 1;
  const pendentes = new Map<number, (r: Resposta) => void>();
  tela.onMessage((f) => {
    if (f.t !== 'res') return;
    pendentes.get(f.id)?.({ ok: f.ok, data: (f.data ?? {}) as Record<string, unknown>, code: f.err?.code ?? null });
    pendentes.delete(f.id);
  });
  return {
    hex: identity.publicKey.toString('hex'),
    dir,
    runtime,
    flush: () => transport.flush(),
    pedir: (cmd: string, arg: unknown) =>
      new Promise<Resposta>((resolve) => {
        const id = proximo++;
        pendentes.set(id, resolve);
        tela.postMessage({ t: 'req', epoch: 1, id, cmd, arg, authToken: 'ok' });
      }),
    async fechar(): Promise<void> {
      await transport.stop();
      await runtime.close();
      view.close();
      manifest.close();
    },
  };
}

async function ate(cond: () => boolean, msg: string, ms = 10_000): Promise<void> {
  const limite = Date.now() + ms;
  while (Date.now() < limite) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`esperando: ${msg}`);
}

describe('§14.3 (emenda de 2026-12-25) — a réplica que leu só um pedaço do log', { timeout: 60_000 }, () => {
  let testnet: Awaited<ReturnType<typeof createTestnet>>;
  let host: Awaited<ReturnType<typeof computador>>;
  let cid: string;
  const pastas: string[] = [];
  const abertos: Array<Awaited<ReturnType<typeof computador>>> = [];

  before(async () => {
    testnet = await createTestnet(3);
    host = await computador({ nome: 'dona', bootstrap: testnet.bootstrap });
    pastas.push(host.dir);
    const criada = await host.pedir('community.create', { name: 'Raiz', iconColor: 1 });
    assert.ok(criada.ok, JSON.stringify(criada));
    cid = String(criada.data['communityId']);
  });

  after(async () => {
    // Fechar de novo quem já fechou não custa nada; deixar aberto quem falhou prende o processo.
    for (const n of [...abertos, host]) await n.fechar().catch(() => {});
    await testnet.destroy();
    for (const d of pastas) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  });

  async function convite(): Promise<string> {
    const r = await host.pedir('invite.create', { communityId: cid, maxUses: 5 });
    assert.ok(r.ok, JSON.stringify(r));
    await host.flush();
    return String(r.data['code']);
  }

  it('não corta a replicação com o host enquanto a entrada dele não foi lida', async () => {
    const cortes: number[] = [];
    const ana = await computador({
      nome: 'ana',
      bootstrap: testnet.bootstrap,
      aoAbrir: (c) => {
        const original = c.core.unreplicate!.bind(c.core);
        c.core.unreplicate = (mux) => {
          cortes.push(c.projector.interpretedSeq);
          original(mux);
        };
      },
    });
    pastas.push(ana.dir);
    abertos.push(ana);
    await ana.flush();
    const r = await ana.pedir('invite.redeem', { codeOrLink: await convite() });
    assert.ok(r.ok, `o resgate foi recusado: ${r.code}`);
    await ate(() => ana.runtime.get(cid)?.projector.ds.members.get(ana.hex)?.state === 'active', 'a pessoa entra');
    assert.deepEqual(cortes, [], 'a réplica desligou o log de quem o estava servindo');
  });

  it('a que ficou parada no começo volta a andar quando o Uniduni reabre', async () => {
    // Só os dois primeiros registros chegam: é a conexão que caiu no pior ponto.
    const parada = await computador({
      nome: 'bia',
      bootstrap: testnet.bootstrap,
      aoAbrir: (c) => {
        c.core.download = () => void c.core.downloadRange!(0, 1).catch(() => {});
      },
    });
    pastas.push(parada.dir);
    abertos.push(parada);
    await parada.flush();
    const r = await parada.pedir('invite.redeem', { codeOrLink: await convite() });
    assert.ok(r.ok, `o resgate foi recusado: ${r.code}`);
    await ate(() => parada.runtime.get(cid)?.projector.interpretedSeq === 1, 'os dois primeiros registros');
    const ds = parada.runtime.get(cid)!.projector.ds;
    assert.deepEqual([ds.community.exists, ds.members.size], [true, 0], 'a premissa mudou: o host já é conhecido aqui');
    await parada.fechar();

    const reaberta = await computador({ nome: 'bia', bootstrap: testnet.bootstrap, dir: parada.dir });
    abertos.push(reaberta);
    await ate(() => reaberta.runtime.get(cid)?.projector.ds.members.get(reaberta.hex)?.state === 'active', 'a pessoa termina de entrar');
  });
});
