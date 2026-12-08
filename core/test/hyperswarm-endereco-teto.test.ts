// Duas propriedades do cabo de L0 que só o `hyperswarm` real revela (emenda de 2026-12-07).
//
// 1. **O endereço do par.** `remoteAddress` era lido de `info.peer.address`, que o hyperswarm 4
//    não tem: o campo nunca foi preenchido em produção, as duas metades por /24 do rate limit
//    (§12.6, §31.18) nunca valeram, e a suíte não via porque os cabos de teste entregam o
//    endereço à mão. Vem do stream UDX (`rawStream.remoteHost`).
// 2. **O teto escondido.** Sem `maxPeers`, o hyperswarm limita a 64 conexões e DIVIDE o teto
//    pelos pares explícitos de `joinPeer` (fator 2/3/4 para 1/2–3/≥4) — e cada conversa direta
//    com alguém offline é um par explícito. Com quatro conversas, um membro conectado a 16
//    pares de uma comunidade movimentada não conectava mais a ninguém: nem ao host de uma
//    comunidade nova. O teto de §14.3 é o produto que decide (B46); o da biblioteca sai.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, describe, it } from 'node:test';

import createTestnet from 'hyperdht/testnet.js';
import Hyperswarm from 'hyperswarm';

import { enderecoDoPar, HyperswarmBackend } from '../src/l0/swarm/hyperswarm.ts';
import type { SwarmConnection } from '../src/l0/swarm/ports.ts';
import { prefixoDeRede, PreMemberRateLimiter } from '../src/l2/invites/index.ts';

const topico = (hex: string) => ({ topicHex: hex, kind: 'community-log' as const, communityId: null });

describe('o endereço do par vem do stream, e é ele que conta a /24 (emenda de 2026-12-07)', () => {
  it('`rawStream.remoteHost` primeiro; IPv4 mapeado vira IPv4; o `PeerInfo` só como reserva', () => {
    assert.equal(enderecoDoPar({ rawStream: { remoteHost: '203.0.113.7' } }, {}), '203.0.113.7');
    assert.equal(enderecoDoPar({ rawStream: { remoteHost: '::ffff:203.0.113.7' } }, {}), '203.0.113.7');
    assert.equal(enderecoDoPar({ rawStream: { remoteHost: '2001:db8::1' } }, {}), '2001:db8::1');
    assert.equal(enderecoDoPar({ rawStream: null }, { peer: { address: '198.51.100.2' } }), '198.51.100.2');
    assert.equal(enderecoDoPar({}, {}), undefined);
  });

  it('a /24 é a dos três primeiros octetos; o resto conta inteiro', () => {
    assert.equal(prefixoDeRede('203.0.113.7'), '203.0.113');
    assert.equal(prefixoDeRede('::ffff:203.0.113.7'), '203.0.113');
    assert.equal(prefixoDeRede('2001:db8::1'), '2001:db8::1');
  });

  it('com endereço, a metade por rede morde quem troca de chave na mesma /24', () => {
    const limiter = new PreMemberRateLimiter({ perPeerMax: 100, perPeerWindowMs: 60_000, perSubnetMax: 3, perSubnetWindowMs: 60_000 });
    const t = 1_000;
    // Quatro chaves diferentes, a mesma rede: a quarta para na /24.
    const vereditos = [1, 2, 3, 4].map((i) => limiter.check(`par-${i}`, `198.51.100.${i}`, t).allowed);
    assert.deepEqual(vereditos, [true, true, true, false]);
    // Contrafactual: sem endereço (o que chegava em produção), a metade por rede não existia.
    const cego = new PreMemberRateLimiter({ perPeerMax: 100, perPeerWindowMs: 60_000, perSubnetMax: 3, perSubnetWindowMs: 60_000 });
    assert.deepEqual([1, 2, 3, 4].map((i) => cego.check(`par-${i}`, undefined, t).allowed), [true, true, true, true]);
  });
});

describe('o cabo de L0 contra o hyperswarm real', { timeout: 120_000 }, () => {
  let testnet: Awaited<ReturnType<typeof createTestnet>> | null = null;
  const destruir: Array<() => Promise<void>> = [];
  after(async () => {
    for (const d of destruir.reverse()) await d().catch(() => {});
    await testnet?.destroy();
  });

  it('a conexão real chega com o endereço do par preenchido', async () => {
    testnet ??= await createTestnet(3);
    const servidor = new Hyperswarm({ bootstrap: testnet.bootstrap });
    servidor.on('connection', (c) => c.on('error', () => {}));
    destruir.push(() => servidor.destroy());
    const t = crypto.randomBytes(32);
    await servidor.join(t, { server: true, client: false }).flushed();

    const backend = new HyperswarmBackend({ bootstrap: testnet.bootstrap });
    destruir.push(() => backend.destroy());
    const chegou = new Promise<SwarmConnection>((resolve) => backend.onConnection(resolve));
    backend.join(t.toString('hex'), topico(t.toString('hex')), { server: false, client: true });
    const conn = await chegou;
    // Contrafactual: `undefined`, sempre. O IP é o que o holepunch escolheu nesta máquina —
    // o loopback ou outra interface —, então se confere a forma, não o valor.
    assert.equal(typeof conn.remoteAddress, 'string', 'a conexão real chegou sem endereço');
    assert.match(conn.remoteAddress!, /^(\d{1,3}\.){3}\d{1,3}$|:/);
  });

  it('quatro conversas com quem está offline não impedem a 17ª conexão', async () => {
    testnet ??= await createTestnet(3);
    const outros = crypto.randomBytes(32);
    const anuncios: Promise<void>[] = [];
    for (let i = 0; i < 18; i++) {
      const s = new Hyperswarm({ bootstrap: testnet.bootstrap });
      s.on('connection', (c) => c.on('error', () => {}));
      destruir.push(() => s.destroy());
      anuncios.push(s.join(outros, { server: true, client: false }).flushed());
    }
    await Promise.all(anuncios);
    const host = new Hyperswarm({ bootstrap: testnet.bootstrap });
    host.on('connection', (c) => c.on('error', () => {}));
    destruir.push(() => host.destroy());
    const doHost = crypto.randomBytes(32);
    await host.join(doHost, { server: true, client: false }).flushed();

    const membro = new HyperswarmBackend({ bootstrap: testnet.bootstrap });
    destruir.push(() => membro.destroy());
    let comOHost = false;
    membro.onConnection((c) => {
      c.stream.on('error', () => {});
      if (c.remotePublicKeyHex === host.keyPair.publicKey.toString('hex')) comOHost = true;
    });
    // Conversas diretas com quem está offline: pares explícitos sem conexão nenhuma.
    for (let i = 0; i < 4; i++) membro.joinPeer(crypto.randomBytes(32).toString('hex'));
    membro.join(outros.toString('hex'), topico(outros.toString('hex')), { server: false, client: true });
    // Sem `flush()`: ele espera as tentativas aos pares explícitos, que não existem, falharem.
    const limite = Date.now() + 30_000;
    while (membro.connectionCount() < 18 && Date.now() < limite) await new Promise((r) => setTimeout(r, 100));
    // Contrafactual: com o teto da biblioteca, 64 / 4 = 16, e parava aí.
    assert.equal(membro.connectionCount(), 18, `o membro parou em ${membro.connectionCount()} conexões`);

    membro.join(doHost.toString('hex'), topico(doHost.toString('hex')), { server: false, client: true });
    const ateHost = Date.now() + 15_000;
    while (!comOHost && Date.now() < ateHost) await new Promise((r) => setTimeout(r, 100));
    assert.ok(comOHost, 'o membro não conectou ao host da comunidade nova');
  });
});
