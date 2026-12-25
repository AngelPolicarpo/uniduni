/**
 * B65 (emenda de 2026-12-01) — disco cheio durante a escrita.
 *
 * O que motivou: com o volume cheio de verdade (tmpfs) o RocksDB sob o `hypercore` guarda o
 * erro de "sem espaço" e recusa toda escrita seguinte **mesmo com o espaço de volta**; só
 * reabrir o core solta. O host que encheu o disco uma vez recusava a comunidade inteira até
 * alguém reiniciar o app, e a réplica do membro parava sem aviso.
 *
 * Aqui o disco não enche: o `statfs` é injetado e a falha do armazenamento é a forma exata
 * que o rocksdb-native produz (`Batch was not applied` com a causa do SO). O que se mede é o
 * contrato: o código certo (§11.4 passo 5), o estado nomeado (`CoreStatus.storage`,
 * `core.storage`), o reinício pedido uma vez (§15.2) e os blocos do anexo interrompido
 * achados pela poda.
 *
 * Verificado por mutação, cada uma derrubando ao menos um caso: tirar o ramo `E_INTERNAL` do
 * vigia; medir a volta contra a folga sozinha, sem o livre da falha; tirar a reconferência
 * depois do `await` (dois cliques, dois reinícios); `cabe` sem a folga; não reconhecer o
 * `Batch was not applied` sem errno; o host, a gênese ou a fronteira IPC ignorarem o
 * classificador; o transporte não escutar o erro da conexão; o `outbox.flush` engolir o erro;
 * tirar o produtor de `outbox.changed`; o `stage` sem pré-checagem; a faixa não registrada a
 * cada lote; a poda soltar a linha sem o `clear` confirmar; e os dois projetores sem
 * `onFailure`.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { openWritableCore, type CoreHandle } from '../src/l0/corestore/index.ts';
import { Projector } from '../src/l1/projector/index.ts';
import { BlobManager } from '../src/l2/blobs/index.ts';
import { IpcClient, IpcServer, MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { registerCoreCommands } from '../src/l3/ipcRenderer/commands.ts';
import type { Diagnostics } from '../src/l2/diagnostics/index.ts';
import type { SearchService } from '../src/l2/search/index.ts';
import { bootCore, type CoreRuntime } from '../src/composition/boot.ts';
import { createCommunity } from '../src/composition/community.ts';
import { HostStatusTracker } from '../src/composition/hostStatus.ts';
import { startCommunityTransport } from '../src/composition/transport.ts';
import { createCore } from '../src/l0/corestore/index.ts';
import type { SwarmBackendPort, SwarmConnection } from '../src/l0/swarm/ports.ts';
import { DmProjector } from '../src/l1/dmProjector/index.ts';
import { parDeStreamsNoise } from './helpers/dmRede.ts';
import {
  VigiaDeEspaco,
  falhaDeArmazenamento,
  semEspacoDeclarado,
  type EstadoDoEspaco,
} from '../src/composition/espacoEmDisco.ts';
import { blobAttachmentPort, tempDir } from './helpers/composition.ts';
import { keypairFromSeed } from './helpers/world.ts';

const MiB = 1024 * 1024;
const FOLGA = 64 * MiB;

/** A forma exata do erro do rocksdb-native com o volume cheio (medida no tmpfs). */
function erroDoRocks(causa = 'While appending to file: /x/db/000010.log: No space left on device'): Error {
  return new Error('Batch was not applied', { cause: new Error(causa) });
}

/** Relógio manual para a cadência do vigia. */
function relogio() {
  const fila: Array<{ fn: () => void; ms: number }> = [];
  return {
    agendar: (fn: () => void, ms: number) => {
      const h = { fn, ms };
      fila.push(h);
      return h;
    },
    cancelar: (h: unknown) => {
      const i = fila.indexOf(h as { fn: () => void; ms: number });
      if (i >= 0) fila.splice(i, 1);
    },
    pendentes: () => fila.length,
    async disparar(): Promise<void> {
      const h = fila.shift();
      assert.ok(h !== undefined, 'nada agendado');
      h.fn();
      for (let i = 0; i < 5; i++) await Promise.resolve();
      await new Promise((r) => setImmediate(r));
    },
  };
}

function vigia(livre: { bytes: number | null }) {
  const r = relogio();
  const transicoes: EstadoDoEspaco[] = [];
  let reinicios = 0;
  const v = new VigiaDeEspaco({
    dir: '/qualquer',
    folgaBytes: FOLGA,
    cadenciaMs: 5_000,
    livre: async () => livre.bytes,
    agendar: r.agendar,
    cancelar: r.cancelar,
    aoMudar: (e) => transicoes.push(e),
    aoRecuperar: () => {
      reinicios++;
    },
  });
  return { v, r, transicoes, reinicios: () => reinicios };
}

describe('B65 — o vigia do disco classifica a falha', () => {
  it('reconhece o erro do armazenamento pela forma que o rocksdb-native produz, e o errno/SQLITE_FULL por si', () => {
    assert.equal(falhaDeArmazenamento(erroDoRocks()), true);
    assert.equal(semEspacoDeclarado(erroDoRocks()), true, 'a causa do SO diz "No space left on device"');
    assert.equal(semEspacoDeclarado(erroDoRocks('While appending to file: x.log: Acesso negado')), false);
    assert.equal(falhaDeArmazenamento(erroDoRocks('While appending to file: x.log: Acesso negado')), true);
    assert.equal(semEspacoDeclarado(Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' })), true);
    assert.equal(semEspacoDeclarado(Object.assign(new Error('x'), { code: 'ENOSPC' })), true);
    assert.equal(semEspacoDeclarado(new AggregateError([Object.assign(new Error('x'), { code: 'EDQUOT' })], 'agg')), true);
    assert.equal(falhaDeArmazenamento(new Error('outra coisa')), false);
    assert.equal(falhaDeArmazenamento(Object.assign(new Error('x'), { code: 'E_VALIDATION' })), false);
  });

  it('falta de espaço vira E_STORAGE_FULL e põe o núcleo em `full`, uma transição só', async () => {
    const { v, transicoes } = vigia({ bytes: 0 });
    assert.equal(await v.classificar(Object.assign(new Error('x'), { code: 'SQLITE_FULL' })), 'E_STORAGE_FULL');
    assert.equal(await v.classificar(erroDoRocks()), 'E_STORAGE_FULL');
    assert.equal(v.estado, 'full');
    assert.deepEqual(transicoes, ['full']);
  });

  it('falha do armazenamento SEM texto de espaço decide pelo statfs: abaixo da folga é disco cheio, acima é E_INTERNAL', async () => {
    const semTexto = erroDoRocks('While appending to file: x.log: Não há espaço suficiente no disco.');
    const baixo = vigia({ bytes: FOLGA - 1 });
    assert.equal(await baixo.v.classificar(semTexto), 'E_STORAGE_FULL');
    assert.equal(baixo.v.estado, 'full');

    const alto = vigia({ bytes: 10 * FOLGA });
    assert.equal(await alto.v.classificar(semTexto), 'E_INTERNAL');
    assert.equal(alto.v.estado, 'ok', 'erro de I/O que não é espaço não acende a faixa');
    assert.deepEqual(alto.transicoes, []);

    const semResposta = vigia({ bytes: null });
    assert.equal(await semResposta.v.classificar(semTexto), 'E_INTERNAL');
  });

  it('o que não é falha de armazenamento volta `null` e não muda nada', async () => {
    const { v, transicoes } = vigia({ bytes: 0 });
    assert.equal(await v.classificar(new Error('bug')), null);
    assert.equal(await v.classificar(Object.assign(new Error('x'), { code: 'E_PERMISSION_DENIED' })), null);
    assert.equal(v.estado, 'ok');
    assert.deepEqual(transicoes, []);
  });
});

describe('B65 — o vigia do disco pede o reinício quando a folga volta', () => {
  it('confere na cadência e só reinicia com a folga INTEIRA além do que havia na falha', async () => {
    const livre = { bytes: 30 * MiB as number | null };
    const { v, r, transicoes, reinicios } = vigia(livre);
    await v.classificar(erroDoRocks()); // falhou com 30 MiB livres (pré-alocação do WAL)
    assert.equal(r.pendentes(), 1);

    // 70 MiB passa da folga, mas não de 30 + 64: reiniciar agora só repetiria a falha.
    livre.bytes = 70 * MiB;
    await r.disparar();
    assert.equal(v.estado, 'full');
    assert.equal(reinicios(), 0);
    assert.equal(r.pendentes(), 1, 'segue conferindo');

    livre.bytes = 94 * MiB;
    await r.disparar();
    assert.equal(v.estado, 'recovering');
    assert.equal(reinicios(), 1);
    assert.deepEqual(transicoes, ['full', 'recovering']);
    assert.equal(r.pendentes(), 0, 'depois de pedir o reinício não confere mais');
  });

  it('"Tentar agora" confere já; dois cliques juntos pedem UM reinício', async () => {
    const livre = { bytes: 0 as number | null };
    const { v, r, reinicios } = vigia(livre);
    await v.classificar(erroDoRocks());
    assert.equal(await v.conferirAgora(), 'full');
    assert.equal(r.pendentes(), 1, 'o botão não empilha conferências');

    livre.bytes = 10 * FOLGA;
    const [a, b] = await Promise.all([v.conferirAgora(), v.conferirAgora()]);
    assert.equal(a, 'recovering');
    assert.equal(b, 'recovering');
    assert.equal(reinicios(), 1);
    // Uma falha nova depois do pedido não reabre o episódio.
    await v.classificar(erroDoRocks());
    assert.equal(v.estado, 'recovering');
  });

  it('`ok` responde o botão sem conferir nada; `fechar` para a cadência', async () => {
    const { v, r } = vigia({ bytes: 0 });
    assert.equal(await v.conferirAgora(), 'ok');
    await v.classificar(erroDoRocks());
    assert.equal(r.pendentes(), 1);
    v.fechar();
    assert.equal(r.pendentes(), 0);
  });

  it('`cabe` desconta a folga', async () => {
    const livre = { bytes: 100 * MiB as number | null };
    const { v } = vigia(livre);
    assert.equal(await v.cabe(36 * MiB), true);
    assert.equal(await v.cabe(36 * MiB + 1), false);
    livre.bytes = null;
    assert.equal(await v.cabe(10 * FOLGA), true, 'sem resposta do SO, quem decide é a escrita');
  });
});

describe('B65 — a fronteira IPC-R não deixa vazar código fora do catálogo', () => {
  it('SQLITE_FULL vira E_STORAGE_FULL; código do catálogo e erro alheio seguem como vinham', async () => {
    const { v } = vigia({ bytes: 0 });
    const [coreSide, rendererSide] = MemoryIpcPort.createPair();
    const server = new IpcServer({
      epoch: 1,
      port: coreSide,
      tokenVerifier: { consume: () => true },
      identityStatus: { isLoaded: true },
      classificarFalha: (err) => v.classificar(err),
    });
    server.register('t.sqlite', 'open', () => {
      throw Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' });
    });
    server.register('t.rocks', 'open', () => {
      throw erroDoRocks();
    });
    server.register('t.nomeado', 'open', () => {
      throw Object.assign(new Error('Disco cheio ao gravar o anexo'), { code: 'E_STORAGE_FULL' });
    });
    server.register('t.validacao', 'open', () => {
      throw Object.assign(new Error('campo'), { code: 'E_VALIDATION', field: 'name' });
    });
    server.register('t.bug', 'open', () => {
      throw new Error('bug');
    });
    const ipc = new IpcClient();
    ipc.attach(rendererSide);
    const hello = ipc.waitForHello(1_000);
    server.sendHello('disco', 2);
    await hello;

    const erro = async (cmd: string) => {
      try {
        await ipc.request(cmd, {});
        return { code: 'sem-erro', message: '' };
      } catch (e) {
        return { code: (e as { code: string }).code, message: (e as Error).message };
      }
    };
    assert.deepEqual(await erro('t.sqlite'), { code: 'E_STORAGE_FULL', message: 'disk is full' });
    assert.equal((await erro('t.rocks')).code, 'E_STORAGE_FULL');
    assert.equal((await erro('t.nomeado')).code, 'E_STORAGE_FULL');
    assert.equal((await erro('t.validacao')).code, 'E_VALIDATION');
    assert.equal((await erro('t.bug')).code, 'E_INTERNAL');
    assert.equal(v.estado, 'full');
  });
});

describe('B65 — a projeção que falha não vira rejeição solta', () => {
  it('o lote disparado pelo `append` que lança chega ao `onFailure`', async () => {
    const dir = tempDir('disco-projetor');
    const view = openViewDb(path.join(dir, 'view.db'));
    let disparar: (() => void) | null = null;
    const core = {
      key: Buffer.alloc(32, 7),
      length: 3,
      onAppend(cb: () => void) {
        disparar = cb;
        return () => {};
      },
      async get() {
        throw Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' });
      },
    } as unknown as CoreHandle;
    const falhas: unknown[] = [];
    const p = new Projector(view, core, { foldBuildId: 'disco', onFailure: (err) => falhas.push(err) });
    p.start();
    assert.ok(disparar !== null);
    (disparar as () => void)();
    for (let i = 0; i < 20 && falhas.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(falhas.length, 1);
    p.stop();
    view.close();
  });
});

describe('B65 — a projeção da conversa direta também', () => {
  it('o lote do core de DM que lança chega ao `onFailure`', async () => {
    const dir = tempDir('disco-dm');
    const view = openViewDb(path.join(dir, 'view.db'));
    let disparar: (() => void) | null = null;
    const core = {
      key: Buffer.alloc(32, 8),
      length: 2,
      onAppend(cb: () => void) {
        disparar = cb;
        return () => {};
      },
    } as unknown as CoreHandle;
    const falhas: unknown[] = [];
    const p = new DmProjector(
      view,
      { lo: core, hi: null },
      {
        conversationId: 'cd'.repeat(32),
        conversationKey: Buffer.alloc(32, 1),
        loKey: Buffer.alloc(32, 2),
        hiKey: Buffer.alloc(32, 3),
        contentKey: Buffer.alloc(32, 4),
      } as never,
      { foldBuildId: 'disco', onFailure: (err) => falhas.push(err) },
    );
    p.start();
    assert.ok(disparar !== null);
    (disparar as () => void)();
    for (let i = 0; i < 20 && falhas.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(falhas.length, 1);
    p.stop();
    view.close();
  });
});

describe('B65 (emenda de 2026-12-25) — a fila que sai quando o host volta', () => {
  it('a rodada agendada que não grava chega a quem classifica', async () => {
    const cheio = Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' });
    const agendados: Array<() => void> = [];
    const falhas: unknown[] = [];
    const t = new HostStatusTracker({
      manifest: { getLastHostSeenAt: () => null, setLastHostSeenAt: () => {} } as never,
      emit: () => {},
      now: () => 1_000,
      schedule: (fn) => agendados.push(fn),
      cancel: () => {},
      outboxOf: () => ({ reconcile: () => {}, flush: async () => await Promise.reject(cheio) }) as never,
      stateFor: () => null,
      replicationStateOf: () => null,
      selfKeyHex: () => null,
      aoFalharEscrita: (err) => falhas.push(err),
    });
    t.ensure('c1', { isHost: false });
    t.channelAttached('c1');
    t.channelDown('c1');
    t.markSeen('c1');
    assert.equal(agendados.length, 1);
    agendados[0]!();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(falhas, [cheio]);
  });
});

describe('B65 — o anexo que não cabe e o que morre no meio', () => {
  async function rigAnexo(a: { cabe: boolean; falharNoLote?: number; tamanho: number }) {
    const dir = tempDir('disco-anexo');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    const perguntas: number[] = [];
    const blobs = new BlobManager({
      manifest,
      swarm: new Swarm(),
      dataDir: path.join(dir, 'blobs'),
      cabeNoDisco: async (bytes) => {
        perguntas.push(bytes);
        return a.cabe;
      },
    });
    const COMUNIDADE = 'ab'.repeat(32);
    const CHAVE = Buffer.alloc(32, 9);
    let lotes = 0;
    let gravados = 0;
    const limpos: Array<[number, number]> = [];
    const travado = { valor: true };
    blobs.attachLocalCore(COMUNIDADE, {
      key: CHAVE,
      replicate: () => {},
      async appendBlocks(chunks) {
        lotes++;
        if (a.falharNoLote !== undefined && lotes === a.falharNoLote) throw erroDoRocks();
        const off = gravados;
        gravados += chunks.length;
        return off;
      },
      async clearRange(inicio, fim) {
        // Com o armazenamento travado o `clear` também falha — a poda espera o núcleo reaberto.
        if (travado.valor) throw erroDoRocks();
        limpos.push([inicio, fim]);
      },
      close: async () => {},
    });
    const arquivo = path.join(dir, 'grande.bin');
    fs.writeFileSync(arquivo, Buffer.alloc(a.tamanho, 3));
    const anexos = blobAttachmentPort({
      blobs,
      blobsCoreKeyOf: () => CHAVE,
      pickFile: () => ({ path: arquivo, sizeBytes: a.tamanho }),
      resolveAttachment: () => null,
      onReveal: () => {},
    });
    const [coreSide, rendererSide] = MemoryIpcPort.createPair();
    const server = new IpcServer({ epoch: 1, port: coreSide, tokenVerifier: { consume: () => true }, identityStatus: { isLoaded: true } });
    registerCoreCommands(server, {
      diagnostics: undefined as unknown as Diagnostics,
      search: undefined as unknown as SearchService,
      attachments: anexos,
    });
    const ipc = new IpcClient();
    ipc.attach(rendererSide);
    const hello = ipc.waitForHello(1_000);
    server.sendHello('disco', 2);
    await hello;
    const ticket = (await ipc.request('file.pickForAttachment', { communityId: COMUNIDADE })) as { ticketId: string };
    return {
      ipc,
      blobs,
      ticket,
      perguntas,
      lotes: () => lotes,
      limpos,
      travado,
      cleanup() {
        manifest.close();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
      },
    };
  }

  it('o anexo que não cabe com a folga é recusado ANTES do primeiro bloco, pelas duas cópias', async () => {
    const r = await rigAnexo({ cabe: false, tamanho: 200 * 1024 });
    try {
      await assert.rejects(r.ipc.request('blob.stage', { ticketId: r.ticket.ticketId }), { code: 'E_STORAGE_FULL' });
      assert.equal(r.lotes(), 0, 'nenhum bloco gravado');
      assert.deepEqual(r.perguntas, [2 * 200 * 1024], 'os blocos no core e a cópia do store local');
      assert.equal(r.blobs.staging.get(r.ticket.ticketId)?.state, 'failed');
    } finally {
      r.cleanup();
    }
  });

  it('o stage que morre no meio deixa a faixa gravada, e a poda só a solta quando o `clear` confirma', async () => {
    // 65 fatias de 64 KiB: um lote de 64 e o segundo, de 1, falha.
    const r = await rigAnexo({ cabe: true, falharNoLote: 2, tamanho: 65 * 64 * 1024 });
    try {
      await assert.rejects(r.ipc.request('blob.stage', { ticketId: r.ticket.ticketId }));
      const linha = r.blobs.staging.get(r.ticket.ticketId);
      assert.equal(linha?.state, 'failed');
      assert.deepEqual(linha?.blobRanges, { blockOffset: 0, blockLength: 64 });

      // Armazenamento ainda travado: o `clear` falha e a linha fica, para a próxima poda.
      assert.equal(await r.blobs.limparStagingAbandonado(), 0);
      assert.notEqual(r.blobs.staging.get(r.ticket.ticketId), null);

      // Núcleo reaberto: o `clear` confirma e a linha sai.
      r.travado.valor = false;
      assert.equal(await r.blobs.limparStagingAbandonado(), 1);
      assert.deepEqual(r.limpos, [[0, 63]]);
      assert.equal(r.blobs.staging.get(r.ticket.ticketId), null);
    } finally {
      r.cleanup();
    }
  });
});

describe('B65 — o host com disco cheio, pelo `bootCore` real', () => {
  async function rigHost() {
    const dir = tempDir('disco-host');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    const view = openViewDb(path.join(dir, 'view.db'));
    const [coreSide, rendererSide] = MemoryIpcPort.createPair();
    const identity = keypairFromSeed('disco-eu');
    const falhar = { valor: false, erro: erroDoRocks() as Error };
    const livre = { bytes: 0 as number | null };
    let reinicios = 0;
    const runtime: CoreRuntime = await bootCore({
      dataDir: dir,
      manifest,
      view,
      swarm: new Swarm(),
      dataKey: Buffer.alloc(32, 53),
      identity: () => identity,
      identityProfile: () => ({ displayName: 'Host', avatarColor: 3 }),
      foldBuildId: 'disco-65',
      ipcPort: coreSide,
      epoch: 1,
      tokenVerifier: { consume: () => true },
      hostTurnSecret: () => Buffer.alloc(32, 7),
      projectionWaitMs: 20_000,
      now: () => Date.now(),
      schedule: () => 0,
      cancel: () => {},
      vigiaDeEspaco: { livre: async () => livre.bytes, agendar: () => 0, cancelar: () => {} },
      reiniciar: () => {
        reinicios++;
      },
      // O core real, com o `append` que falha como o RocksDB falha com o volume cheio.
      openCore: async ({ communityId, keyPair }) => {
        const real = await openWritableCore(path.join(dir, 'cores', communityId), keyPair!);
        return new Proxy(real, {
          get(alvo, prop) {
            if (prop === 'append' && falhar.valor) {
              return async () => {
                throw falhar.erro;
              };
            }
            const v = Reflect.get(alvo, prop, alvo) as unknown;
            return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(alvo) : v;
          },
        }) as CoreHandle;
      },
    });
    const vivo = setInterval(() => {}, 5);

    const pendentes = new Map<number, (f: Record<string, unknown>) => void>();
    const eventos: Array<{ topic: string; data: Record<string, unknown> }> = [];
    const topicoDaSub = new Map<number, string>();
    const topicoDoPedido = new Map<number, string>();
    let id = 1;
    rendererSide.onMessage((raw) => {
      const f = raw as Record<string, unknown>;
      if (f['t'] === 'res') {
        pendentes.get(f['id'] as number)?.(f);
        pendentes.delete(f['id'] as number);
      } else if (f['t'] === 'subOk') {
        topicoDaSub.set(f['subId'] as number, topicoDoPedido.get(f['id'] as number) ?? '?');
      } else if (f['t'] === 'ev') {
        eventos.push({ topic: (f['topic'] as string) ?? topicoDaSub.get(f['subId'] as number) ?? '?', data: f['data'] as Record<string, unknown> });
      }
    });
    const request = (cmd: string, arg: unknown) =>
      new Promise<Record<string, unknown>>((resolve) => {
        const i = id++;
        pendentes.set(i, resolve);
        rendererSide.postMessage({ t: 'req', epoch: 1, id: i, cmd, arg, authToken: 'ok' });
      });
    const assinar = (topic: string) => {
      const i = id++;
      topicoDoPedido.set(i, topic);
      rendererSide.postMessage({ t: 'sub', epoch: 1, id: i, topic });
    };
    for (const t of ['core.storage', 'outbox.changed']) assinar(t);

    const criar = await request('community.create', { name: 'Disco', iconColor: 1 });
    assert.equal(criar['ok'], true, JSON.stringify(criar));
    const { communityId, defaultChannelId } = criar['data'] as { communityId: string; defaultChannelId: string };
    return {
      runtime,
      manifest,
      view,
      dir,
      identity,
      request,
      eventos,
      falhar,
      livre,
      communityId,
      defaultChannelId,
      reinicios: () => reinicios,
      async cleanup() {
        clearInterval(vivo);
        await runtime.close();
        view.close();
        manifest.close();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
      },
    };
  }

  it('a escrita do host com o log travado é E_STORAGE_FULL nomeado, a fila guarda, a tela sabe, e o espaço de volta pede o reinício', async () => {
    const r = await rigHost();
    try {
      const c = r.runtime.get(r.communityId)!;
      r.falhar.valor = true;
      const env = await r.request('message.send', {
        communityId: r.communityId,
        channelId: r.defaultChannelId,
        content: 'com o disco cheio',
        mentions: [],
        clientRef: 'ref-cheio',
      });
      assert.equal(env['ok'], true, 'enfileirar no manifest ainda cabe');
      const antes = c.core.length;
      await c.outbox!.flush();
      for (let i = 0; i < 20 && r.runtime.espaco?.estado !== 'full'; i++) await new Promise((res) => setTimeout(res, 5));

      assert.equal(c.core.length, antes, 'nada entrou no log');
      const fila = (await r.request('query.outbox', { communityId: r.communityId }))['data'] as {
        items: Array<{ clientRef?: string; state: string; lastError?: string }>;
      };
      const item = fila.items.find((i) => i.clientRef === 'ref-cheio');
      assert.equal(item?.state, 'queued', '§11.9 — infraestrutura: fica na fila');
      assert.equal(item?.lastError, 'E_STORAGE_FULL');

      const status = (await r.request('core.status', {}))['data'] as { storage: string };
      assert.equal(status.storage, 'full');
      assert.ok(r.eventos.some((e) => e.data['state'] === 'full'), 'core.storage{full}');
      assert.ok(
        r.eventos.some((e) => e.data['communityId'] === r.communityId && typeof e.data['queued'] === 'number'),
        'outbox.changed leva a retentativa até a tela',
      );

      // Ainda sem espaço: o botão não reinicia.
      const cedo = (await r.request('core.storageCheck', {}))['data'] as { state: string };
      assert.equal(cedo.state, 'full');
      assert.equal(r.reinicios(), 0);

      r.livre.bytes = 10 * FOLGA;
      const tarde = (await r.request('core.storageCheck', {}))['data'] as { state: string };
      assert.equal(tarde.state, 'recovering');
      assert.equal(r.reinicios(), 1);
      assert.ok(r.eventos.some((e) => e.data['state'] === 'recovering'));
    } finally {
      await r.cleanup();
    }
  });

  it('falha de I/O que não é espaço é E_INTERNAL, sem faixa e sem reinício', async () => {
    const r = await rigHost();
    try {
      const c = r.runtime.get(r.communityId)!;
      r.livre.bytes = 10 * FOLGA;
      r.falhar.erro = erroDoRocks('While appending to file: x.log: Input/output error');
      r.falhar.valor = true;
      await r.request('message.send', {
        communityId: r.communityId,
        channelId: r.defaultChannelId,
        content: 'disco ruim, não cheio',
        mentions: [],
        clientRef: 'ref-io',
      });
      await c.outbox!.flush();
      const fila = (await r.request('query.outbox', { communityId: r.communityId }))['data'] as {
        items: Array<{ clientRef?: string; lastError?: string }>;
      };
      assert.equal(fila.items.find((i) => i.clientRef === 'ref-io')?.lastError, 'E_INTERNAL');
      assert.equal(r.runtime.espaco?.estado, 'ok');
      assert.equal(r.reinicios(), 0);
    } finally {
      await r.cleanup();
    }
  });

  it('a fila que não consegue gravar no `manifest.db` acende a faixa em vez de morrer calada no laço', async () => {
    const r = await rigHost();
    try {
      const env = await r.request('message.send', {
        communityId: r.communityId,
        channelId: r.defaultChannelId,
        content: 'enfileirada antes de encher',
        mentions: [],
        clientRef: 'ref-fila',
      });
      assert.equal(env['ok'], true);
      const original = r.manifest.setState.bind(r.manifest);
      r.manifest.setState = (() => {
        throw Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' });
      }) as typeof r.manifest.setState;
      await r.runtime.loops!.runNow('outbox.flush');
      r.manifest.setState = original;
      for (let i = 0; i < 20 && r.runtime.espaco?.estado !== 'full'; i++) await new Promise((res) => setTimeout(res, 5));
      assert.equal(r.runtime.espaco?.estado, 'full');
    } finally {
      await r.cleanup();
    }
  });

  it('abrir a conversa com mensagem por projetar acende a faixa, e não derruba o núcleo', async () => {
    // Emenda de 2026-12-25. Medido com o volume cheio de verdade e dois núcleos: cada abertura da
    // conversa era uma rejeição solta, que no app é uma queda, e a quarta em 60 s o fecha.
    const r = await rigHost();
    const soltas: unknown[] = [];
    const ouvir = (err: unknown): void => void soltas.push(err);
    process.on('unhandledRejection', ouvir);
    try {
      const aberta = await r.request('dm.open', { peerKey: keypairFromSeed('disco-par').publicKey.toString('hex') });
      const { conversationId } = aberta['data'] as { conversationId: string };
      await r.request('dm.activate', { conversationId: null });
      const original = r.view.transaction.bind(r.view);
      // O envio projeta pelo gancho do `append`, que já tratava a falha. Com um erro que não é de
      // espaço, ele deixa o registro por projetar sem acender a faixa: o que sobra é a abertura.
      let erro: Error = new Error('outra coisa');
      r.view.transaction = (() => {
        throw erro;
      }) as typeof r.view.transaction;
      const estado = (): string | undefined => r.runtime.espaco?.estado;
      assert.equal((await r.request('dm.send', { conversationId, content: 'oi' }))['ok'], true);
      await new Promise((res) => setTimeout(res, 50));
      assert.equal(estado(), 'ok', 'a premissa mudou: a faixa já estava acesa antes de abrir');
      erro = Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' });
      assert.equal((await r.request('dm.activate', { conversationId }))['ok'], true);
      for (let i = 0; i < 40 && estado() !== 'full'; i++) await new Promise((res) => setTimeout(res, 5));
      r.view.transaction = original;
      assert.deepEqual(soltas, []);
      assert.equal(estado(), 'full');
    } finally {
      process.off('unhandledRejection', ouvir);
      await r.cleanup();
    }
  });

  it('a gênese que não grava por falta de espaço é E_STORAGE_FULL; por outra causa, E_INTERNAL', async () => {
    const r = await rigHost();
    try {
      const falhando = (erro: Error) => async (p: string, kp: { publicKey: Buffer; secretKey: Buffer }) => {
        const real = await createCore(p, kp);
        return new Proxy(real, {
          get(alvo, prop) {
            if (prop === 'append') {
              return async () => {
                throw erro;
              };
            }
            const v = Reflect.get(alvo, prop, alvo) as unknown;
            return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(alvo) : v;
          },
        });
      };
      const base = {
        runtime: r.runtime,
        manifest: r.manifest,
        dataKey: Buffer.alloc(32, 53),
        coresDir: path.join(r.dir, 'cores-genese'),
        selfKey: () => r.identity,
        now: () => Date.now(),
        classificarFalha: (err: unknown) => r.runtime.espaco!.classificar(err),
      };
      r.livre.bytes = 10 * FOLGA;
      const io = await createCommunity(
        { ...base, createCoreImpl: falhando(erroDoRocks('While appending to file: x.log: Input/output error')) } as never,
        { name: 'Gênese', iconColor: 1 },
      );
      assert.deepEqual(io, { ok: false, code: 'E_INTERNAL' });
      r.livre.bytes = 0;
      const cheio = await createCommunity({ ...base, createCoreImpl: falhando(erroDoRocks()) } as never, { name: 'Gênese', iconColor: 1 });
      assert.deepEqual(cheio, { ok: false, code: 'E_STORAGE_FULL' });
      assert.equal(r.runtime.espaco?.estado, 'full');
    } finally {
      await r.cleanup();
    }
  });

  it('a réplica que não grava derruba a conexão com o erro do armazenamento, e é o transporte quem avisa', async () => {
    const r = await rigHost();
    try {
      let entregar: ((c: SwarmConnection) => void) | null = null;
      const backend: SwarmBackendPort = {
        join: () => {},
        leave: () => {},
        flush: async () => {},
        onConnection(l) {
          entregar = l;
          return () => {};
        },
        connectionCount: () => 0,
        destroy: async () => {},
      };
      const swarm = new Swarm({ backend });
      const transporte = startCommunityTransport({ runtime: r.runtime, swarm });
      // Um stream de protocolo de verdade: o transporte monta o `Protomux` e o core de blobs
      // local replica nele, como numa conexão do swarm.
      const [stream, par] = parDeStreamsNoise(r.identity, keypairFromSeed('disco-par'));
      stream.on('error', () => {});
      par.on('error', () => {});
      (entregar as unknown as (c: SwarmConnection) => void)({
        remotePublicKeyHex: 'ee'.repeat(32),
        stream: stream as never,
        topicsHex: [],
        close: () => stream.destroy(),
      });
      // É assim que o replicador do hypercore reage à escrita que o armazenamento recusou.
      stream.destroy(erroDoRocks());
      for (let i = 0; i < 20 && r.runtime.espaco?.estado !== 'full'; i++) await new Promise((res) => setTimeout(res, 5));
      assert.equal(r.runtime.espaco?.estado, 'full');
      await transporte.stop();
    } finally {
      await r.cleanup();
    }
  });
});
