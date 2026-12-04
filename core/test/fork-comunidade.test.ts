/**
 * §18.9 (emenda de 2026-12-02, B70) — o fork do log de uma comunidade, pelo `bootCore` real e
 * contra o `hypercore` de verdade.
 *
 * O outro computador é simulado pelo que ele de fato é para o hypercore: um core escrito com o
 * MESMO par de chaves do log (a semente sai do `manifest`, como sairia de um backup restaurado
 * em outra máquina — L-4), com blocos diferentes. Um leitor que já tem esse ramo encontra o
 * core do host, e o hypercore acha duas assinaturas válidas para o mesmo comprimento.
 *
 * O que se afirma:
 * - o conflito marca a comunidade (`forked`), persiste a marca e avisa a tela;
 * - a escrita para — no cliente e na admissão do host — com o código retentável;
 * - a marca sobrevive a reiniciar;
 * - "Continuar hospedando aqui" (`community.keepCopy`) devolve a escrita e não congela de
 *   novo quando o outro ramo reaparece;
 * - "Excluir esta cópia" (`community.forget`) vale para a réplica bifurcada.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import Database from 'better-sqlite3';
import Hypercore from 'hypercore';
import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import {
  deriveCommunityKeyPairs,
  openCore,
  openWritableCore,
  type CoreHandle,
} from '../src/l0/corestore/index.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { bootCore, type CommunityRow, type CoreRuntime } from '../src/composition/boot.ts';
import { manifestCommunitySeedPort } from '../src/composition/ports.ts';
import { tempDir } from './helpers/composition.ts';
import { keypairFromSeed } from './helpers/world.ts';

type Fluxo = NodeJS.ReadWriteStream & { destroy(): void; on(ev: 'error', f: () => void): unknown };
type Resposta = { ok: boolean; data?: unknown; err?: { code: string } };

const DATA_KEY = Buffer.alloc(32, 71);

function ligar(x: CoreHandle, y: CoreHandle): () => void {
  const criar = (Hypercore as unknown as { createProtocolStream(i: boolean): Fluxo }).createProtocolStream;
  const a = criar(true);
  const b = criar(false);
  a.on('error', () => {});
  b.on('error', () => {});
  a.pipe(b).pipe(a);
  x.replicate?.(a);
  y.replicate?.(b);
  return () => {
    a.destroy();
    b.destroy();
  };
}

async function ate(cond: () => boolean, rotulo: string, ms = 20_000): Promise<void> {
  const limite = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > limite) assert.fail(`esperando: ${rotulo}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** O leitor só produz a prova do seu ramo com os blocos (e os nós da árvore) em mãos. */
async function todosOsBlocos(core: CoreHandle, n: number, rotulo: string, ms = 20_000): Promise<void> {
  const limite = Date.now() + ms;
  for (let i = 0; i < n; i++) {
    while ((await core.get(i)) === null) {
      if (Date.now() > limite) assert.fail(`esperando: ${rotulo} (bloco ${i})`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}

async function bootar(dir: string, manifest: ManifestDb, view: ReturnType<typeof openViewDb>) {
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const identity = keypairFromSeed('fork-host');
  const runtime: CoreRuntime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm: new Swarm(),
    dataKey: DATA_KEY,
    identity: () => identity,
    identityProfile: () => ({ displayName: 'Host', avatarColor: 3 }),
    foldBuildId: 'fork-70',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    projectionWaitMs: 20_000,
    now: () => Date.now(),
    schedule: () => 0,
    cancel: () => {},
  });
  const pendentes = new Map<number, (f: Resposta) => void>();
  const eventos: Array<{ topic: string; data: Record<string, unknown> }> = [];
  const topicoDaSub = new Map<number, string>();
  const topicoDoPedido = new Map<number, string>();
  let id = 1;
  rendererSide.onMessage((raw) => {
    const f = raw as Record<string, unknown>;
    if (f['t'] === 'res') {
      pendentes.get(f['id'] as number)?.(f as unknown as Resposta);
      pendentes.delete(f['id'] as number);
    } else if (f['t'] === 'subOk') {
      topicoDaSub.set(f['subId'] as number, topicoDoPedido.get(f['id'] as number) ?? '?');
    } else if (f['t'] === 'ev') {
      eventos.push({
        topic: (f['topic'] as string) ?? topicoDaSub.get(f['subId'] as number) ?? '?',
        data: f['data'] as Record<string, unknown>,
      });
    }
  });
  const request = (cmd: string, arg: unknown) =>
    new Promise<Resposta>((resolve) => {
      const i = id++;
      pendentes.set(i, resolve);
      rendererSide.postMessage({ t: 'req', epoch: 1, id: i, cmd, arg, authToken: 'ok' });
    });
  for (const topic of ['community.forked', 'host.statusChanged']) {
    const i = id++;
    topicoDoPedido.set(i, topic);
    rendererSide.postMessage({ t: 'sub', epoch: 1, id: i, topic });
  }
  return { runtime, request, eventos };
}

async function rig() {
  const dir = tempDir('fork-comunidade');
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const view = openViewDb(path.join(dir, 'view.db'));
  const vivo = setInterval(() => {}, 5);
  let atual = await bootar(dir, manifest, view);
  const criar = await atual.request('community.create', { name: 'Forquilha', iconColor: 1 });
  assert.equal(criar.ok, true, JSON.stringify(criar));
  const { communityId, defaultChannelId } = criar.data as { communityId: string; defaultChannelId: string };

  // O "outro computador": o mesmo par de chaves do log, um ramo próprio, e um leitor que o tem.
  const seed = manifestCommunitySeedPort(manifest, DATA_KEY)(communityId)!;
  const logKp = deriveCommunityKeyPairs(seed).log;
  const outro = await openWritableCore(path.join(dir, 'outro'), logKp);
  for (let i = 0; i < 9; i++) await outro.append([Buffer.from(`ramo-do-outro-${i}`)]);
  const leitor = await openCore(path.join(dir, 'leitor'), logKp.publicKey);
  const d = ligar(outro, leitor);
  leitor.download?.();
  await ate(() => leitor.length === 9, 'o leitor ter o ramo do outro computador');
  await todosOsBlocos(leitor, 9, 'os blocos do ramo do outro computador');
  d();

  return {
    dir,
    manifest,
    communityId,
    defaultChannelId,
    get runtime() {
      return atual.runtime;
    },
    get eventos() {
      return atual.eventos;
    },
    request: (cmd: string, arg: unknown) => atual.request(cmd, arg),
    /** O leitor com o outro ramo encontra o core do host. */
    encontrarOutroRamo(): () => void {
      return ligar(atual.runtime.get(communityId)!.core, leitor);
    },
    linha: () => manifest.getCommunity(communityId) as CommunityRow,
    async reiniciar(): Promise<void> {
      await atual.runtime.close();
      atual = await bootar(dir, manifest, view);
    },
    async cleanup(): Promise<void> {
      clearInterval(vivo);
      await atual.runtime.close();
      for (const c of [outro, leitor]) await c.close().catch(() => {});
      view.close();
      manifest.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

const enviar = (r: Awaited<ReturnType<typeof rig>>, content: string) =>
  r.request('message.send', {
    communityId: r.communityId,
    channelId: r.defaultChannelId,
    content,
    mentions: [],
    clientRef: content,
  });

describe('§18.9 — o fork do log da comunidade (B70)', { timeout: 90_000 }, () => {
  it('o conflito marca, persiste, avisa e para a escrita — no cliente e na admissão do host', async () => {
    const r = await rig();
    try {
      assert.equal((await enviar(r, 'antes')).ok, true, 'a escrita funciona antes do fork');

      const desligar = r.encontrarOutroRamo();
      await ate(() => r.runtime.client.isForked(r.communityId), 'a comunidade ficar bifurcada');
      desligar();

      assert.equal(typeof r.linha().forked_at, 'number', 'a marca vai ao manifest');
      assert.equal(r.runtime.hostStatus?.statusOf(r.communityId), 'forked');
      await ate(() => r.eventos.some((e) => e.topic === 'community.forked'), 'o evento community.forked');
      await ate(
        () => r.eventos.some((e) => e.topic === 'host.statusChanged' && e.data['status'] === 'forked'),
        'o host.statusChanged forked',
      );

      const recusa = await enviar(r, 'depois');
      assert.equal(recusa.ok, false);
      assert.equal(recusa.err?.code, 'E_COMMUNITY_FORKED');
      // O caminho ⏱ também, e ANTES de reservar `authorSeq`: a recusa do host queimaria o número
      // (§7.5). Aqui o host é este nó e recusaria com o mesmo código; o que distingue a trava
      // do cliente é a sequência intacta.
      const ds = r.runtime.get(r.communityId)!.projector.ds as unknown as { categories: Map<string, unknown> };
      const sequencias = (): unknown[] => {
        const leitura = new Database(path.join(r.dir, 'manifest.db'), { readonly: true });
        try {
          return leitura.prepare('SELECT * FROM local_author_seq WHERE community_id = ? ORDER BY sequence_scope').all(r.communityId);
        } finally {
          leitura.close();
        }
      };
      const antesDaSincrona = sequencias();
      const sincrona = await r.request('channel.create', {
        communityId: r.communityId,
        categoryId: [...ds.categories.keys()][0],
        name: 'bifurcado',
        type: 0,
      });
      assert.equal(sincrona.err?.code, 'E_COMMUNITY_FORKED');
      assert.deepEqual(sequencias(), antesDaSincrona, 'a recusa não consome `authorSeq`');

      // A admissão do host recusa o que chega de membros, com o código que a fila retenta.
      const admissao = r.runtime.get(r.communityId)!.host!.admission;
      const antes = r.runtime.get(r.communityId)!.core.length;
      assert.deepEqual(await admissao.submit(new Uint8Array(8)), { ok: false, code: 'E_COMMUNITY_FORKED' });
      assert.equal(r.runtime.get(r.communityId)!.core.length, antes, 'nada entra no log bifurcado');
    } finally {
      await r.cleanup();
    }
  });

  it('a marca sobrevive a reiniciar, e "continuar hospedando aqui" devolve a escrita sem congelar de novo', async () => {
    const r = await rig();
    try {
      const desligar = r.encontrarOutroRamo();
      await ate(() => r.runtime.client.isForked(r.communityId), 'a comunidade ficar bifurcada');
      desligar();

      await r.reiniciar();
      assert.equal(r.runtime.client.isForked(r.communityId), true, 'reabrir não esquece o fork');
      assert.equal((await enviar(r, 'no boot')).err?.code, 'E_COMMUNITY_FORKED');

      const manter = await r.request('community.keepCopy', { communityId: r.communityId });
      assert.equal(manter.ok, true, JSON.stringify(manter));
      assert.equal(r.linha().forked_at, null);
      assert.equal(typeof r.linha().fork_kept_at, 'number', 'a escolha do host é gravada');
      assert.equal(r.runtime.client.isForked(r.communityId), false);
      await ate(
        () => r.eventos.some((e) => e.topic === 'host.statusChanged' && e.data['status'] !== 'forked'),
        'a tela saber que a escolha foi feita',
      );
      assert.equal((await enviar(r, 'mantida')).ok, true, 'a escrita volta');
      await r.runtime.get(r.communityId)!.outbox!.flush();

      // O outro ramo reaparece: o conflito acontece, e a cópia mantida segue.
      const conflitos: number[] = [];
      r.runtime.get(r.communityId)!.core.onConflict?.((ev) => conflitos.push(ev.length));
      const de2 = r.encontrarOutroRamo();
      await ate(() => conflitos.length > 0, 'o conflito voltar com o outro ramo');
      de2();
      assert.equal(r.runtime.client.isForked(r.communityId), false, 'a cópia mantida não congela de novo');
      assert.equal(r.linha().forked_at, null);
      assert.equal((await enviar(r, 'segue')).ok, true);
    } finally {
      await r.cleanup();
    }
  });

  it('"excluir esta cópia" vale para a réplica bifurcada', async () => {
    const r = await rig();
    try {
      const naoBifurcada = await r.request('community.forget', { communityId: r.communityId });
      assert.equal(naoBifurcada.err?.code, 'E_VALIDATION', 'sem fork, a comunidade ativa não é esquecível');

      const desligar = r.encontrarOutroRamo();
      await ate(() => r.runtime.client.isForked(r.communityId), 'a comunidade ficar bifurcada');
      desligar();

      const excluir = await r.request('community.forget', { communityId: r.communityId });
      assert.equal(excluir.ok, true, JSON.stringify(excluir));
      assert.equal(r.manifest.getCommunity(r.communityId), null);
      assert.equal(r.runtime.get(r.communityId), undefined);
    } finally {
      await r.cleanup();
    }
  });
});

describe('§18.9/§31.13 — as marcas no manifest de uma instalação anterior (B70)', () => {
  it('as colunas entram sem bump de versão, e as três transições gravam o que dizem', () => {
    const dir = tempDir('fork-manifest');
    const arquivo = path.join(dir, 'manifest.db');
    try {
      // Um banco de antes desta emenda: as colunas não existem.
      new ManifestDb(arquivo).close();
      const cru = new Database(arquivo);
      cru.exec('ALTER TABLE communities DROP COLUMN forked_at');
      cru.exec('ALTER TABLE communities DROP COLUMN fork_kept_at');
      cru.exec('ALTER TABLE dm_conversations DROP COLUMN forked_at');
      cru.close();

      const m = new ManifestDb(arquivo);
      try {
        const cid = 'c'.repeat(64);
        m.upsertCommunity({ communityId: cid, coreKey: Buffer.alloc(32, 1), blobsKey: Buffer.alloc(32, 2), isHost: true, joinedAt: 1 });
        const linha = () => m.getCommunity(cid) as CommunityRow;
        assert.equal(linha().forked_at, null);
        m.marcarBifurcada(cid, 10);
        assert.equal(linha().forked_at, 10);
        // Reabrir o upsert (o que `community.create`/`redeem` fazem) não apaga a marca.
        m.upsertCommunity({ communityId: cid, coreKey: Buffer.alloc(32, 1), blobsKey: Buffer.alloc(32, 2), isHost: true, joinedAt: 1 });
        assert.equal(linha().forked_at, 10);
        m.marcarCopiaMantida(cid, 20);
        assert.deepEqual([linha().forked_at, linha().fork_kept_at], [null, 20]);

        const cols = (cru2: Database.Database) =>
          (cru2.pragma('table_info(dm_conversations)') as Array<{ name: string }>).map((c) => c.name);
        const leitura = new Database(arquivo, { readonly: true });
        assert.ok(cols(leitura).includes('forked_at'));
        leitura.close();
      } finally {
        m.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });
});
