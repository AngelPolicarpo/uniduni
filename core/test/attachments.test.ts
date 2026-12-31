import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ManifestDb } from '../src/l0/manifest/index.ts';
import { BlobManager } from '../src/l2/blobs/index.ts';
import { tempDir } from './helpers/composition.ts';

const COMUNIDADE = 'ab'.repeat(32);

describe('§58.4 fechamento do BlobManager — `close()` não devolve com core em voo', () => {
  it('espera o `detachLocalCore` disparado de contexto síncrono', async () => {
    const dir = tempDir('blobs-fechamento');
    try {
      const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
      const blobs = new BlobManager({ manifest, dataDir: path.join(dir, 'blobs') });

      let fechado = false;
      blobs.attachLocalCore(COMUNIDADE, {
        key: Buffer.alloc(32, 7),
        replicate: () => {},
        appendBlocks: async () => 0,
        // Fechar leva tempo: é o que o RocksDB faz de verdade por baixo do writer.
        close: async () => {
          await new Promise((r) => setTimeout(r, 30));
          fechado = true;
        },
      });

      // Exatamente o que o `stop()` da comunidade faz: dispara e não espera.
      void blobs.detachLocalCore(COMUNIDADE);
      assert.equal(fechado, false, 'o fechamento ainda não terminou — é essa a janela do defeito');

      await blobs.close();
      assert.equal(fechado, true, '`close()` devolveu antes de o core fechar');
      manifest.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });
});
