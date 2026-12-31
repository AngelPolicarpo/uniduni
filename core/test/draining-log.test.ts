import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { IdentityManager } from '../src/l0/identity/index.ts';
import { FallbackKeystoreOracle, acceptInsecure } from '../src/l0/keystore/index.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import type { CoreRuntime } from '../src/composition/boot.ts';
import { bootCore } from '../src/composition/boot.ts';
import { tempDir } from './helpers/composition.ts';
import { NdjsonLogger, serieId } from '../src/composition/logger.ts';
import { T0 } from './helpers/world.ts';

const DATA_KEY = Buffer.alloc(32, 99);

type Frame = Record<string, unknown>;
type Resposta = { ok: boolean; data: unknown; code: string | null };

function cabo(rendererSide: MemoryIpcPort) {
  const pendentes = new Map<number, (r: Resposta) => void>();
  const assinaturas = new Map<number, Frame[]>();
  let proximoId = 5000;
  rendererSide.onMessage((raw) => {
    const frame = raw as Frame;
    if (frame['t'] === 'res') {
      const resolver = pendentes.get(frame['id'] as number);
      if (resolver !== undefined) {
        pendentes.delete(frame['id'] as number);
        const erro = frame['err'] as { code?: string } | undefined;
        resolver({ ok: frame['ok'] as boolean, data: frame['data'], code: erro?.code ?? null });
      }
      return;
    }
    if (frame['t'] === 'ev') assinaturas.get(frame['subId'] as number)?.push(frame['data'] as Frame);
  });
  return {
    async request(cmd: string, arg: unknown): Promise<Resposta> {
      const id = ++proximoId;
      return await new Promise<Resposta>((resolve) => {
        pendentes.set(id, resolve);
        rendererSide.postMessage({ t: 'req', epoch: 1, id, cmd, arg, authToken: 'ok' });
      });
    },
    assinar(topic: string): Frame[] {
      const id = ++proximoId;
      const lista: Frame[] = [];
      rendererSide.postMessage({ t: 'sub', epoch: 1, id, topic });
      rendererSide.onMessage((raw) => {
        const f = raw as Frame;
        if (f['t'] === 'subOk' && f['id'] === id) assinaturas.set(f['subId'] as number, lista);
      });
      return lista;
    },
  };
}

async function rig(rotulo: string) {
  const dir = tempDir(rotulo);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const view = openViewDb(path.join(dir, 'view.db'));
  const manager = new IdentityManager(dir, new FallbackKeystoreOracle(), manifest);
  await manager.create('Dona Raiz', 3);
  acceptInsecure(dir, 'rig');
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const runtime: CoreRuntime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm: new Swarm(),
    dataKey: DATA_KEY,
    identity: () => manager.getKeyPair(),
    identityManager: manager,
    foldBuildId: `shell-56c-${rotulo}`,
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    now: () => T0 + 1000,
    schedule: () => 0,
    cancel: () => {},
    // logger ausente → o default de produto grava `<dataDir>/logs` — é o que este rig testa.
  });
  const vivo = setInterval(() => {}, 5);
  const limpo = { valor: false };
  return {
    runtime,
    manager,
    manifest,
    view,
    dir,
    io: cabo(rendererSide),
    async fechar() {
      clearInterval(vivo);
      if (limpo.valor) return;
      limpo.valor = true;
      if (runtime.phase !== 'stopped') await runtime.close().catch(() => {});
      try {
        view.close();
      } catch {}
      try {
        manifest.close();
      } catch {}
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

describe('fechamento e reconstrução', () => {
  it('a projeção refeita conserva as mensagens e a saída termina com a fila entregue', async () => {
    const r = await rig('dreno');
    try {
      const criada = await r.io.request('community.create', { name: 'Dreno', iconColor: 1 });
      const { communityId, defaultChannelId: channelId } = criada.data as { communityId: string; defaultChannelId: string };
      const envio = await r.io.request('message.send', { communityId, channelId, content: 'guardada' });
      assert.ok(envio.ok);
      const pagina = async () => (await r.io.request('query.messages', { communityId, channelId })).data as { messages: { id: string; content: string }[] };
      const antes = await pagina();
      assert.equal(antes.messages[0]?.content, 'guardada');
      assert.ok((await r.io.request('core.reproject', { communityId })).ok);
      assert.deepEqual((await pagina()).messages, antes.messages);
      const fim = await r.io.request('core.shutdown', {});
      assert.ok(fim.ok);
      assert.equal((fim.data as { pendingOps: number }).pendingOps, 0);
      assert.equal(r.runtime.phase, 'stopped');
    } finally { await r.fechar(); }
  });
});
describe('§56.8 produtores NDJSON e metrics.flush (§24.1, §24.2, §22.1)', () => {
  it('o log diário nasce com allowlist estrutural e sem conteúdo de usuário; diag serve os gauges', async () => {
    const r = await rig('ndjson');
    try {
      const criada = await r.io.request('community.create', { name: 'Logzinho', iconColor: 1 });
      assert.ok(criada.ok, JSON.stringify(criada));
      const cid = (criada.data as Record<string, unknown>)['communityId'] as string;
      const canal = (criada.data as Record<string, unknown>)['defaultChannelId'] as string;

      const enviada = await r.io.request('message.send', { communityId: cid, channelId: canal, content: 'SEGREDO-DO-CORPO', mentions: [] });
      assert.ok(enviada.ok, JSON.stringify(enviada));
      r.runtime.logger.info('teste', 'gravada', { opId: (enviada.data as { opId: string }).opId });
      await r.runtime.loops!.runNow('metrics.flush');
      r.runtime.logger.close();
      const arquivos = fs.readdirSync(path.join(r.dir, 'logs')).filter((f) => f.endsWith('.ndjson'));
      assert.equal(arquivos.length, 1);
      assert.match(arquivos[0]!, /^core-\d{4}-\d{2}-\d{2}\.ndjson$/);
      const linhas = fs
        .readFileSync(path.join(r.dir, 'logs', arquivos[0]!), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      assert.ok(linhas.length > 0);

      // Allowlist ESTRUTURAL: nenhum campo fora da lista de §24.1 em linha nenhuma.
      const permitidos = new Set(['ts', 'level', 'scope', 'msg', 'communityId', 'channelId', 'opId', 'kind', 'seq', 'durMs', 'code', 'epoch']);
      for (const l of linhas) {
        for (const k of Object.keys(l)) {
          assert.ok(permitidos.has(k), `campo ${k} fora da allowlist`);
        }
        assert.equal(typeof l['ts'], 'number');
        assert.equal(typeof l['level'], 'string');
        assert.equal(typeof l['scope'], 'string');
        assert.equal(typeof l['msg'], 'string');
      }

      // Redação de §24.2: nome de comunidade e conteúdo de mensagem nunca aparecem.
      const bruto = linhas.map((l) => JSON.stringify(l)).join('\n');
      assert.ok(!bruto.includes('Logzinho'), 'displayName/nome vazou no log');
      assert.ok(!bruto.includes('SEGREDO-DO-CORPO'), 'conteúdo vazou no log');
      assert.ok(linhas.some((l) => l['scope'] === 'teste' && l['msg'] === 'gravada'));

      // §24.3 — o registro central é o que diag.snapshot serve.
      const snap = (await r.io.request('diag.snapshot', {})).data as { gauges: Record<string, number> };
      assert.equal(typeof snap.gauges['swarm.peers'], 'number');
      const serie = `outbox.depth.${serieId(cid)}`;
      assert.equal(typeof snap.gauges[serie], 'number');
      assert.equal(snap.gauges[serie], 0); // fila reconciliada antes do flush
    } finally {
      await r.fechar();
    }
  });

  it('debug fica desligado no canal prod e liga no dev (§24.1)', () => {
    const dir = tempDir('logger-niveis');
    try {
      const agora = Date.UTC(2026, 7, 23, 12);
      const prod = new NdjsonLogger({ dir, now: () => agora });
      prod.debug('x', 'some');
      prod.info('x', 'fica');
      prod.close();
      const dev = new NdjsonLogger({ dir, now: () => agora, buildChannel: 'dev' });
      dev.debug('x', 'liga');
      dev.close();
      const linhas = fs.readFileSync(path.join(dir, 'core-2026-08-23.ndjson'), 'utf8').trim().split('\n');
      const msgs = linhas.map((l) => (JSON.parse(l) as Record<string, unknown>)['msg']);
      assert.deepEqual(msgs, ['fica', 'liga']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });
});
