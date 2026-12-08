// §14.3(1)/§18.1 (emenda de 2026-12-07) — tirar um core do mux, com hypercore e protomux reais.
//
// `replicate(mux)` existia sem volta. O ban fechava o canal RPC (`p2p-community/1`) e, quando
// a conexão sobrevivia — outra comunidade em comum, ou um par que é só outro membro e nunca
// teve canal RPC —, o hypercore continuava servindo bloco novo ao banido. `unreplicate` é a
// volta: fecha o canal do core naquele mux e desfaz o registro que deixaria o par reabri-lo.
// O mesmo cabo serve o log (transporte) e os cores de blobs (portas de §13).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import Protomux from 'protomux';

import { createCore, deriveCommunityKeyPairs, openCore } from '../src/l0/corestore/index.ts';
import { tempDir } from './helpers/composition.ts';
import { dmKeypair, parDeStreamsNoise } from './helpers/dmRede.ts';

const dirs: string[] = [];
after(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
});

async function ate(cond: () => boolean, msg: string, limiteMs = 5_000): Promise<void> {
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`${msg} (esperou ${limiteMs} ms)`);
}

describe('§14.3(1) (emenda de 2026-12-07) — `unreplicate` tira o core do mux', () => {
  it('o bloco escrito depois da revogação não chega; `replicate` religa na mesma conexão', async () => {
    const dir = tempDir('revogacao');
    dirs.push(dir);
    const pares = deriveCommunityKeyPairs(Buffer.alloc(32, 77));
    const quemTem = await createCore(path.join(dir, 'host'), pares.log);
    const quemLe = await openCore(path.join(dir, 'banido'), pares.log.publicKey);
    const [sa, sb] = parDeStreamsNoise(dmKeypair('host-revogacao'), dmKeypair('banido-revogacao'));
    const muxHost = Protomux.from(sa);
    const muxBanido = Protomux.from(sb);
    quemTem.replicate!(muxHost);
    quemLe.replicate!(muxBanido);
    quemLe.download!();

    await quemTem.append([Buffer.from('antes do ban')]);
    await ate(() => quemLe.length >= 1, 'o primeiro bloco não chegou');

    quemTem.unreplicate!(muxHost);
    await quemTem.append([Buffer.from('depois do ban')]);
    await new Promise((r) => setTimeout(r, 500));
    // Contrafactual: sem `unreplicate`, o segundo bloco chega em milissegundos.
    assert.equal(quemLe.length, 1, 'o bloco escrito depois da revogação chegou');

    // A conexão continua de pé, e a autorização que volta (unban) religa sem conexão nova.
    quemTem.replicate!(muxHost);
    await ate(() => quemLe.length >= 2, 'o core não voltou a replicar depois de religado');

    sa.destroy();
    sb.destroy();
    await quemTem.close();
    await quemLe.close();
  });
});
