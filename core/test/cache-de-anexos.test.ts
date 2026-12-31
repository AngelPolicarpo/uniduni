import assert from 'node:assert/strict';
import path from 'node:path';
import { it } from 'node:test';
import { ManifestDb } from '../src/l0/manifest/index.ts';
import { DownloadCache } from '../src/l2/blobs/index.ts';

it('uma conta copiada só consulta arquivos da própria pasta, inclusive com bancos antigos', () => {
  const manifest = new ManifestDb(':memory:');
  try {
    const origem = path.resolve('conta-antiga', 'arquivos');
    const destino = path.resolve('conta-nova', 'arquivos');
    const antes = new DownloadCache(manifest, { dataDir: origem });
    const agora = new DownloadCache(manifest, { dataDir: destino });
    const blobsCoreKey = Buffer.alloc(32, 0xab);
    const blobIdHex = '1'.repeat(32);
    const escopo = 'cd'.repeat(32);
    const relativo = path.join('cd'.repeat(8), 'abababab111111111111', 'a foto.png');
    antes.upsert({ blobsCoreKey, blobIdHex, escopo, state: 'downloaded', path: path.join(origem, relativo) });
    const gravado = () => (manifest.raw.prepare('SELECT path FROM local_blob_cache').get() as { path: string | null }).path;
    const substituir = manifest.raw.prepare('UPDATE local_blob_cache SET path = ?');
    const arquivo = () => agora.get(blobsCoreKey, blobIdHex)?.path;
    assert.equal(gravado(), relativo);
    assert.equal(arquivo(), path.join(destino, relativo));
    for (const antigo of [path.join(origem, relativo), path.win32.join('D:/antiga', relativo), path.posix.join('/antiga', relativo)]) {
      substituir.run(antigo);
      assert.equal(arquivo(), path.join(destino, relativo));
      agora.setState(blobsCoreKey, blobIdHex, 'downloaded');
      assert.equal(gravado(), relativo);
    }
    for (const invalido of ['../fora.txt', '../../fora.txt', relativo.replace('cdcd', 'eded'), relativo.replace('abab', '1212'), relativo.replace('a foto.png', '..')]) {
      substituir.run(invalido);
      assert.equal(arquivo(), null, invalido);
    }
    substituir.run(relativo);
    agora.setState(blobsCoreKey, blobIdHex, 'cancelled', { path: null });
    assert.equal(gravado(), null);
  } finally { manifest.close(); }
});
