
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { type CoreHandle } from '../src/l0/corestore/index.ts';
import { BlobManager } from '../src/l2/blobs/index.ts';
import { IpcClient, IpcServer, MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { DmProjector } from '../src/l1/dmProjector/index.ts';
import {
  VigiaDeEspaco,
  falhaDeArmazenamento,
  semEspacoDeclarado,
  type EstadoDoEspaco,
} from '../src/composition/espacoEmDisco.ts';
import { tempDir } from './helpers/composition.ts';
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

describe('B65 — o anexo que não cabe e o que morre no meio', () => {
  async function rigAnexo(a: { cabe: boolean; falharNoLote?: number; tamanho: number }) {
    const dir = tempDir('disco-anexo');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    const perguntas: number[] = [];
    const blobs = new BlobManager({
      manifest,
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
    const ticket = blobs.createTicketForMain(COMUNIDADE, arquivo, a.tamanho);
    return {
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
      await assert.rejects(r.blobs.stage(r.ticket.ticketId), { code: 'E_STORAGE_FULL' });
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
      await assert.rejects(r.blobs.stage(r.ticket.ticketId));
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
