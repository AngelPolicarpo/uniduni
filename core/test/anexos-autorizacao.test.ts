import hypercoreCrypto from 'hypercore-crypto';
// §13.4 → §14.3(1) (emenda de 2026-12-07) — o core de blobs só entra no mux de quem pode lê-lo.
//
// §13.4 dizia que "a autorização continua sendo a de §14.3(1), canal a canal", e o manager
// ligava todo core conhecido a toda conexão, antes de qualquer pergunta. A chave do core de
// blobs está no log (o `member.join` a publica), o log fica com quem saiu ou foi banido, e os
// anexos não são cifrados: quem tivesse a chave baixava os anexos novos de qualquer membro com
// quem tivesse uma conexão. Aqui o manager é medido sozinho, com cores e muxes de mentira — a
// pergunta "este par pode ler este escopo?" é da composição, e o que se prende é que o manager
// a faz, core a core, na entrada e na revogação.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import fs from 'node:fs';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { BlobManager, type BlobsReaderPort, type BlobsWriterPort } from '../src/l2/blobs/index.ts';
import { tempDir } from './helpers/composition.ts';

type Contado = { readonly ligados: object[]; readonly desligados: object[] };

function escritor(byte: number): BlobsWriterPort & Contado {
  const ligados: object[] = [];
  const desligados: object[] = [];
  return {
    key: Buffer.alloc(32, byte),
    ligados,
    desligados,
    replicate: (mux) => void ligados.push(mux as object),
    unreplicate: (mux) => void desligados.push(mux as object),
    appendBlocks: async () => 0,
    close: async () => {},
  };
}

function leitor(byte: number): BlobsReaderPort & Contado {
  const ligados: object[] = [];
  const desligados: object[] = [];
  return {
    key: Buffer.alloc(32, byte),
    ligados,
    desligados,
    replicate: (mux) => void ligados.push(mux as object),
    unreplicate: (mux) => void desligados.push(mux as object),
    downloadRange: () => new Promise<void>(() => {}),
    getBlock: async () => null,
    close: async () => {},
  };
}

const dirs: string[] = [];
const manifests: ManifestDb[] = [];
after(() => {
  for (const m of manifests) m.close();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
});

function manager(openReader?: (k: Buffer) => BlobsReaderPort | null): BlobManager {
  const dir = tempDir('anexos-autorizacao');
  dirs.push(dir);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  manifests.push(manifest);
  return new BlobManager({
    manifest,
    dataDir: path.join(dir, 'cache'),
    downloadTimeoutMs: 50,
    ...(openReader !== undefined ? { openReader } : {}),
  });
}

describe('§13.4 → §14.3(1) (emenda de 2026-12-07) — a quem cada core de blobs é servido', () => {
  it('o mux recebe só os cores cujo escopo o par dele pode ler', () => {
    const blobs = manager();
    const daComunidade = escritor(1);
    const daConversa = escritor(2);
    blobs.attachLocalCore('comunidade-a', daComunidade);
    blobs.attachLocalCore('conversa-b', daConversa);

    const doMembro = {};
    const doPar = {};
    const deEstranho = {};
    blobs.serveMux(doMembro, (escopo) => escopo === 'comunidade-a');
    blobs.serveMux(doPar, (escopo) => escopo === 'conversa-b');
    blobs.serveMux(deEstranho, () => false);

    assert.deepEqual(daComunidade.ligados, [], 'sem pedido não há transferência');
    for (const mux of [doMembro, doPar, deEstranho]) {
      for (const c of [daComunidade, daConversa]) blobs.serve(hypercoreCrypto.discoveryKey(c.key), mux);
    }
    assert.deepEqual(daComunidade.ligados, [doMembro]);
    assert.deepEqual(daConversa.ligados, [doPar]);
  });

  it('o core que chega depois entra só nos muxes vivos que o autorizam', () => {
    const blobs = manager();
    const doMembro = {};
    const deEstranho = {};
    blobs.serveMux(doMembro, (escopo) => escopo === 'comunidade-a');
    blobs.serveMux(deEstranho, () => false);
    const tardio = escritor(3);
    for (const mux of [doMembro, deEstranho]) blobs.serve(hypercoreCrypto.discoveryKey(tardio.key), mux);
    blobs.attachLocalCore('comunidade-a', tardio);
    assert.deepEqual(tardio.ligados, [doMembro]);
  });

  it('a revogação tira o core do mux na hora, e a volta da autorização o devolve', () => {
    const blobs = manager();
    const core = escritor(4);
    blobs.attachLocalCore('comunidade-a', core);
    let membro = true;
    const mux = {};
    blobs.serveMux(mux, (escopo) => escopo === 'comunidade-a' && membro);
    blobs.serve(hypercoreCrypto.discoveryKey(core.key), mux);
    assert.deepEqual(core.ligados, [mux]);

    // Ban: o lote projetado pede a reconferência. Contrafactual: a conexão de quem foi banido
    // continuava recebendo os blocos enquanto vivesse.
    membro = false;
    blobs.reavaliar('comunidade-a');
    assert.deepEqual(core.desligados, [mux]);

    // Outro escopo não mexe neste core.
    membro = true;
    blobs.reavaliar('outra-comunidade');
    assert.equal(core.ligados.length, 1);
    blobs.reavaliar('comunidade-a');
    assert.deepEqual(core.ligados, [mux, mux]);
  });

  it('o leitor de um download herda o escopo do download; sem escopo, não entra em mux nenhum', async () => {
    const comEscopo = leitor(5);
    const semEscopo = leitor(6);
    const leitores = new Map([
      [comEscopo.key.toString('hex'), comEscopo],
      [semEscopo.key.toString('hex'), semEscopo],
    ]);
    const blobs = manager((k) => leitores.get(k.toString('hex')) ?? null);
    const doMembro = {};
    blobs.serveMux(doMembro, (escopo) => escopo === 'comunidade-a');

    const pedido = (r: BlobsReaderPort, communityId?: string): Promise<unknown> =>
      blobs
        .download({
          blobsCoreKey: r.key,
          blobIdHex: 'ab'.repeat(16),
          declaredSize: 10,
          hash: Buffer.alloc(32, 7),
          name: 'a.pdf',
          blobId: { byteOffset: 0, blockOffset: 0, blockLength: 1, byteLength: 10 },
          ...(communityId !== undefined ? { communityId } : {}),
        })
        .catch(() => undefined);

    // O download em si não termina (o leitor de mentira não tem blocos); o que se mede é a
    // entrada do leitor no mux, que acontece antes de pedir a faixa.
    void pedido(comEscopo, 'comunidade-a');
    void pedido(semEscopo);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(comEscopo.ligados, [doMembro]);
    // Contrafactual: o leitor entrava com escopo `null` e era servido a toda conexão.
    assert.deepEqual(semEscopo.ligados, []);
  });
});
