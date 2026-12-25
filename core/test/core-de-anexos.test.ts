/**
 * §13.1 (emenda de 2026-12-25) — em qual core de anexos esta instalação escreve.
 *
 * O que se afirma: um core só continua em uso enquanto o começo dele está neste computador.
 * Quando os blocos se perderam, os anexos novos vão para outra chave, porque quem baixou o bloco
 * 0 antigo não aceita outro bloco 0 na mesma. `hypercore` de verdade, em disco, sem rede.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb, type ViewDb } from '../src/l0/view/index.ts';
import { aeadSealPacked, memberBlobsKeyPairFor } from '../src/composition/community.ts';
import { abrirCoreDeAnexos, novaSementeDeAnexos } from '../src/composition/coreDeAnexos.ts';
import { attachmentBlobIdJson, blobCorePorts, type BlobsWriterMedido } from '../src/composition/ports.ts';
import { tempDir } from './helpers/composition.ts';
import { keypairFromSeed } from './helpers/world.ts';

const DATA_KEY = Buffer.alloc(32, 13);
const CID = Buffer.alloc(32, 0xc1).toString('hex');
const EU = keypairFromSeed('dona-dos-anexos');
const DERIVADA = memberBlobsKeyPairFor(EU, CID);

describe('§13.1 — o core de anexos que se perdeu não é reaberto com a mesma chave', () => {
  let dir: string;
  let manifest: ManifestDb;
  let view: ViewDb;
  let abertos: BlobsWriterMedido[];

  beforeEach(() => {
    dir = tempDir('core-de-anexos');
    manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    view = openViewDb(path.join(dir, 'view.db'));
    abertos = [];
  });
  afterEach(async () => {
    for (const w of abertos) await w.close().catch(() => {});
    view.close();
    manifest.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  });

  const abrir = async (o: { logVazio?: boolean } = {}): Promise<BlobsWriterMedido> => {
    for (const w of abertos.splice(0)) await w.close();
    const writer = await abrirCoreDeAnexos({
      communityId: CID,
      manifest,
      view,
      dataKey: DATA_KEY,
      identidade: EU,
      logVazio: o.logVazio ?? false,
      openWriter: (seed) => blobCorePorts(path.join(dir, 'cores')).openWriter(seed),
    });
    assert.ok(writer !== null);
    abertos.push(writer);
    return writer;
  };
  const guardar = (seed: Buffer, coreKey: Buffer): void =>
    manifest.setMemberBlobsCore({ communityId: CID, coreKey, secretSeedEnc: aeadSealPacked(seed, DATA_KEY) });
  const guardada = (): Buffer => Buffer.from(manifest.getMemberBlobsCore(CID)!.coreKey);
  let n = 0;
  /** Um anexo como o projector o grava, a partir do log. */
  const noLog = (core: Buffer, blockOffset: number, blockLength: number, o: { hash?: number; dono?: Buffer } = {}): void => {
    view
      .prepare(
        'INSERT INTO attachments(community_id, message_id, owner_key, blobs_core_key, blob_id, name, size_bytes, kind, hash) VALUES (?,?,?,?,?,?,?,?,?)',
      )
      .run(CID, `m${n++}`, o.dono ?? EU.publicKey, core, attachmentBlobIdJson({ byteOffset: 0, blockOffset, blockLength, byteLength: 10 }), 'a.bin', 10, 0, Buffer.alloc(32, o.hash ?? n));
  };

  it('restaurou o backup: sem semente e sem log, nasce outro core, e é ele que volta depois', async () => {
    const primeiro = await abrir({ logVazio: true });
    const chave = Buffer.from(primeiro.key);
    assert.equal(chave.equals(DERIVADA.publicKey), false, 'a chave derivada pode já ter blocos por aí');
    assert.ok(guardada().equals(chave));
    await primeiro.appendBlocks([Buffer.from('novo')]);
    noLog(chave, 0, 1);

    const depois = await abrir();
    assert.ok(depois.key.equals(chave));
    assert.equal(depois.length, 1);
  });

  it('o core tem o que o log diz: continua nele, com a mesma foto em duas mensagens', async () => {
    guardar(DERIVADA.seed, DERIVADA.publicKey);
    await (await abrir()).appendBlocks([Buffer.from('a'), Buffer.from('b'), Buffer.from('c')]);
    noLog(DERIVADA.publicKey, 0, 2, { hash: 1 });
    noLog(DERIVADA.publicKey, 0, 2, { hash: 1 });
    noLog(DERIVADA.publicKey, 2, 1, { hash: 2 });
    assert.ok((await abrir()).key.equals(DERIVADA.publicKey));
  });

  it('a pasta do core se perdeu: troca, e a limpeza de envios não alcança o core novo', async () => {
    guardar(DERIVADA.seed, DERIVADA.publicKey);
    noLog(DERIVADA.publicKey, 0, 2);
    manifest.raw
      .prepare("INSERT INTO local_blob_staging(ticket_id, path, bytes_written, state, community_id, blob_ranges) VALUES ('t', '/x', 0, 'done', ?, ?)")
      .run(CID, JSON.stringify({ blockOffset: 0, blockLength: 2 }));
    const novo = await abrir();
    assert.equal(novo.key.equals(DERIVADA.publicKey), false);
    assert.ok(guardada().equals(novo.key));
    const faixa = manifest.raw.prepare("SELECT blob_ranges AS r FROM local_blob_staging WHERE ticket_id = 't'").get() as { r: unknown };
    assert.equal(faixa.r, null, 'a faixa era do core que ficou para trás');
  });

  it('o core já recomeçou do zero numa versão anterior: dois anexos no mesmo bloco, troca', async () => {
    guardar(DERIVADA.seed, DERIVADA.publicKey);
    await (await abrir()).appendBlocks([Buffer.from('a'), Buffer.from('b')]);
    noLog(DERIVADA.publicKey, 0, 2, { hash: 1 });
    noLog(DERIVADA.publicKey, 0, 2, { hash: 2 });
    assert.equal((await abrir()).key.equals(DERIVADA.publicKey), false);
  });

  it('outra pessoa citando a chave com uma faixa inventada não força troca nenhuma', async () => {
    guardar(DERIVADA.seed, DERIVADA.publicKey);
    noLog(DERIVADA.publicKey, 0, 9_999, { dono: keypairFromSeed('outra').publicKey });
    assert.ok((await abrir()).key.equals(DERIVADA.publicKey));
  });

  it('semente ilegível: volta ao core em que a comunidade nasceu, se ele não tinha sido trocado', async () => {
    const ilegivel = Buffer.alloc(72, 7);
    manifest.setMemberBlobsCore({ communityId: CID, coreKey: DERIVADA.publicKey, secretSeedEnc: ilegivel });
    assert.ok((await abrir()).key.equals(DERIVADA.publicKey));

    const trocada = novaSementeDeAnexos({ manifest, dataKey: DATA_KEY, communityId: CID }).publicKey;
    manifest.setMemberBlobsCore({ communityId: CID, coreKey: trocada, secretSeedEnc: ilegivel });
    const outro = await abrir();
    assert.equal(outro.key.equals(DERIVADA.publicKey), false);
    assert.equal(outro.key.equals(trocada), false);
  });
});
