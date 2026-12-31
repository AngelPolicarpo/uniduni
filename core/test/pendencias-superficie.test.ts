import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { BLOB_CHUNK_BYTES, BlobManager, hashForBlobContent, type BlobEvent, type BlobsReaderPort } from '../src/l2/blobs/index.ts';
import { attachmentBlobIdJson } from '../src/composition/ports.ts';
import { tempDir } from './helpers/composition.ts';

function escritor(blobs: BlobManager, letra: string): void {
  let n = 0;
  blobs.attachLocalCore(letra.repeat(64), {
    key: Buffer.alloc(32, 9),
    replicate() {},
    async appendBlocks(blocos) { const inicio = n; n += blocos.length; return inicio; },
    close: async () => {},
  });
}
describe('§49.3 blob.stage — sem cota (emenda de 2026-09-04, §13.8)', () => {
  it('grava um anexo maior que a antiga cota de 5 GiB sem recusar', async () => {
    const dir = tempDir('quota-49');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    const arquivo = path.join(dir, 'relatorio.pdf');
    fs.writeFileSync(arquivo, Buffer.alloc(2048, 3));
    const blobs = new BlobManager({
      manifest,
      dataDir: path.join(dir, 'cache'),
    });
    escritor(blobs, 'a');
    try {
      // O ticket declara 6 GiB — acima de `ATTACHMENT_QUOTA_PER_MEMBER`, que não existe mais.
      // Antes de `opVersion = 3` isto era `E_QUOTA_EXCEEDED` antes de qualquer escrita.
      const grande = blobs.createTicketForMain('a'.repeat(64), arquivo, 6 * 1024 ** 3);
      assert.equal(grande.sizeBytes, 6 * 1024 ** 3);
      const staged = await blobs.stage(grande.ticketId);
      assert.equal(staged.sizeBytes, 2048, 'o tamanho gravado é o do arquivo real');
    } finally {
      manifest.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });

  it('arquivo de muitos lotes: hash incremental == hash em lote, e as fatias saem em ordem', async () => {
    // §13.2 passo 5 depois da emenda de 2026-09-04: o staging não junta mais o arquivo
    // inteiro na memória. Este arquivo cruza `STAGE_BATCH_BLOCKS` (64 fatias) três vezes, que
    // é onde um `appendBlocks` em lote erraria o `blockOffset` ou a ordem.
    const dir = tempDir('lotes-49');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    const conteudo = crypto.randomBytes(200 * BLOB_CHUNK_BYTES + 7);
    const arquivo = path.join(dir, 'grande.bin');
    fs.writeFileSync(arquivo, conteudo);
    const blobs = new BlobManager({ manifest, dataDir: path.join(dir, 'cache') });
    const chave = Buffer.alloc(32, 9);
    const blocos: Buffer[] = [];
    blobs.attachLocalCore('c'.repeat(64), {
      key: chave,
      replicate: () => {},
      async appendBlocks(chunks) {
        const off = blocos.length;
        for (const c of chunks) blocos.push(Buffer.from(c));
        return off;
      },
      close: async () => {},
    });
    try {
      const t = blobs.createTicketForMain('c'.repeat(64), arquivo, conteudo.byteLength);
      const staged = await blobs.stage(t.ticketId);
      assert.deepEqual(staged.hash, hashForBlobContent(conteudo), 'o hash incremental divergiu do em lote');
      assert.equal(staged.blobId.blockOffset, 0);
      assert.equal(staged.blobId.blockLength, 201);
      assert.equal(staged.blobId.byteLength, conteudo.byteLength);
      assert.equal(blocos.length, 201);
      assert.deepEqual(Buffer.concat(blocos), conteudo, 'as fatias chegaram fora de ordem');
    } finally {
      manifest.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });

  it('dois arquivos ao mesmo tempo no mesmo core: a faixa de cada `blobId` devolve só os bytes dele', async () => {
    // O anexo do canal e o da thread, guardados juntos. Como no hypercore, o comprimento só avança
    // quando o append termina: sem a fila, os dois começavam no mesmo bloco e se intercalavam.
    const dir = tempDir('juntos-49');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    let agora = 1_000_000;
    const blobs = new BlobManager({ manifest, dataDir: path.join(dir, 'cache'), clock: () => agora });
    const escopo = 'd'.repeat(64);
    const blocos: Buffer[] = [];
    blobs.attachLocalCore(escopo, {
      key: Buffer.alloc(32, 9),
      replicate: () => {},
      async appendBlocks(chunks) {
        const off = blocos.length;
        await new Promise((r) => setImmediate(r));
        // Disco lento: a vez do terceiro chega com o ticket dele vencido, e ele o usou a tempo.
        agora += 10 * 60_000;
        for (const c of chunks) blocos.push(Buffer.from(c));
        return off;
      },
      close: async () => {},
    });
    try {
      const conteudos = [130, 1, 70].map((n) => crypto.randomBytes(n * BLOB_CHUNK_BYTES + 7));
      const guardados = await Promise.all(
        conteudos.map((conteudo, i) => {
          const arquivo = path.join(dir, `${i}.bin`);
          fs.writeFileSync(arquivo, conteudo);
          return blobs.stage(blobs.createTicketForMain(escopo, arquivo, conteudo.byteLength).ticketId);
        }),
      );
      for (const [i, { blobId, hash }] of guardados.entries()) {
        const faixa = Buffer.concat(blocos.slice(blobId.blockOffset, blobId.blockOffset + blobId.blockLength));
        assert.deepEqual(hashForBlobContent(faixa), hash, `o arquivo ${i} chegaria corrompido a quem baixa`);
      }
    } finally {
      manifest.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });

  it('o arquivo que falha não trava o seguinte', async () => {
    const dir = tempDir('falha-49');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    const blobs = new BlobManager({ manifest, dataDir: path.join(dir, 'cache') });
    const arquivo = path.join(dir, 'a.bin');
    fs.writeFileSync(arquivo, Buffer.alloc(16, 1));
    escritor(blobs, 'e');
    try {
      const sumido = blobs.createTicketForMain('e'.repeat(64), path.join(dir, 'nao-existe.bin'), 16);
      const bom = blobs.createTicketForMain('e'.repeat(64), arquivo, 16);
      const [a, b] = await Promise.allSettled([blobs.stage(sumido.ticketId), blobs.stage(bom.ticketId)]);
      assert.equal(a.status, 'rejected');
      assert.equal(b.status, 'fulfilled');
    } finally {
      manifest.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });

  it('o teto que sobra é o de representação, não o de produto', () => {
    const dir = tempDir('teto-49');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    const arquivo = path.join(dir, 'grande.bin');
    fs.writeFileSync(arquivo, Buffer.alloc(16, 1));
    const blobs = new BlobManager({ manifest, dataDir: path.join(dir, 'cache') });
    try {
      // 2^53−1 passa; acima disso `sizeBytes` deixa de fazer round-trip como `u64`/`number`.
      assert.ok(blobs.createTicketForMain('a'.repeat(64), arquivo, Number.MAX_SAFE_INTEGER));
      assert.throws(
        () => blobs.createTicketForMain('a'.repeat(64), arquivo, Number.MAX_SAFE_INTEGER + 2),
        (e: { code?: string }) => e.code === 'E_ATTACHMENT_TOO_LARGE',
      );
    } finally {
      manifest.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });
});

describe('§49.6 resolver de anexos sem `communityId` (§15.4)', () => {
  it('a consulta por `(blobs_core_key, blob_id)` usa índice, não varredura', () => {
    const dir = tempDir('idx-49');
    const view = openViewDb(path.join(dir, 'view.db'));
    try {
      const plano = view
        .prepare(
          'EXPLAIN QUERY PLAN SELECT name, size_bytes, hash, blob_id FROM attachments WHERE blobs_core_key = ? AND blob_id = ?',
        )
        .all(Buffer.alloc(32, 1), attachmentBlobIdJson({ byteOffset: 0, blockOffset: 0, blockLength: 1, byteLength: 10 })) as Array<{ detail: string }>;
      const detalhe = plano.map((p) => p.detail).join(' | ');
      assert.match(detalhe, /idx_attachments_ref/, `o plano não usou o índice: ${detalhe}`);
      assert.doesNotMatch(detalhe, /SCAN attachments/, `varredura completa da tabela: ${detalhe}`);
    } finally {
      view.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    }
  });
});
describe('§13.2 blob.stage — a retomada não pode furar a TTL nem o uso único (2026-09-05)', () => {
  function rigStage(clock: () => number) {
    const dir = tempDir('stage-ttl');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    const arquivo = path.join(dir, 'relatorio.pdf');
    fs.writeFileSync(arquivo, Buffer.alloc(4096, 7));
    const blobs = new BlobManager({
      manifest,
      dataDir: path.join(dir, 'cache'),
      clock,
      ttlMs: 15 * 60_000,
    });
    escritor(blobs, 'b');
    return {
      blobs,
      arquivo,
      cleanup() {
        manifest.close();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
      },
    };
  }

  it('ticket vencido é recusado mesmo com a linha de staging viva', async () => {
    let t = 1_000_000;
    const r = rigStage(() => t);
    try {
      const ticket = r.blobs.createTicketForMain('a'.repeat(64), r.arquivo, 4096);
      t += 15 * 60_000 + 1;
      // A linha de staging tem janela órfã de 24 h e sobrevive; a TTL do ticket é de 15 min.
      // O `catch` blanket que existia aqui reconstruía o ticket da linha e seguia em frente,
      // tornando a TTL inócua sempre que a linha estivesse viva.
      await assert.rejects(
        r.blobs.stage(ticket.ticketId),
        (e: { code?: string }) => e.code === 'E_TICKET_INVALID',
      );
      // E a segunda tentativa também: apagar o vencido do mapa fazia a próxima parecer
      // "ticket de outro processo" e cair no caminho de retomada.
      await assert.rejects(
        r.blobs.stage(ticket.ticketId),
        (e: { code?: string }) => e.code === 'E_TICKET_INVALID',
      );
    } finally {
      r.cleanup();
    }
  });

  it('dois `stage` concorrentes do mesmo ticket: um grava, o outro é recusado', async () => {
    const r = rigStage(() => 1_000_000);
    try {
      const ticket = r.blobs.createTicketForMain('b'.repeat(64), r.arquivo, 4096);
      const [a, b] = await Promise.allSettled([
        r.blobs.stage(ticket.ticketId),
        r.blobs.stage(ticket.ticketId),
      ]);
      const ok = [a, b].filter((x) => x.status === 'fulfilled');
      const nao = [a, b].filter((x) => x.status === 'rejected');
      // Antes, os dois passavam a guarda `state === 'done'` (que só é gravada no fim) e
      // appendavam o arquivo inteiro no core; o segundo `markDone` sobrescrevia
      // `blobRanges` e os blocos do primeiro viravam lixo que nenhum GC sabe podar.
      assert.equal(ok.length, 1);
      assert.equal(nao.length, 1);
    } finally {
      r.cleanup();
    }
  });
});
