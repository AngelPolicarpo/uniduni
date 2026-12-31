import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { after, describe, it } from 'node:test';

import { sondarStun } from '../src/composition/sondaStun.ts';
import {
  BINDING_REQUEST,
  decode,
  encodeBindingSuccess,
  type MediaAddr,
} from '../src/l2/relay/stunTurn.ts';

const fechar: Array<() => void> = [];
after(() => {
  for (const f of fechar) f();
});

/**
 * Respondedor STUN de verdade: devolve Binding Success com XOR-MAPPED-ADDRESS = origem
 * observada. `mentir` troca o endereço devolvido, para separar "descobriu" de "adivinhou".
 */
async function stunFalso(mentir?: MediaAddr): Promise<{ url: string; addr: MediaAddr; close(): void }> {
  const s = dgram.createSocket('udp4');
  await new Promise<void>((r) => s.bind(0, '127.0.0.1', r));
  s.on('message', (data, rinfo) => {
    const dec = decode(data);
    if (dec === null || dec.type !== BINDING_REQUEST) return;
    const visto = mentir ?? { host: rinfo.address, port: rinfo.port };
    const resp = encodeBindingSuccess(dec.txId, visto);
    if (resp !== null) s.send(resp, rinfo.port, rinfo.address);
  });
  const { port } = s.address();
  const close = (): void => {
    try {
      s.close();
    } catch {
      /* já fechada */
    }
  };
  fechar.push(close);
  return { url: `stun:127.0.0.1:${port}`, addr: { host: '127.0.0.1', port }, close };
}

// ─── A ponte par→endereço, nas duas pernas (§17.3) ──────────────────────────────────────

// ─── B11: a sonda STUN de `diag.run` vai pela socket de §17.3 ───────────────────────────

/** Torneira de mentira sobre uma socket real, com a semântica de encadeamento de §17.3. */
async function tapFalsoReal(): Promise<{
  tap: { send(d: Uint8Array, a: MediaAddr): void; tap(h: (d: Buffer, a: { host: string; port: number }) => boolean): () => void };
  naoConsumidos: Buffer[];
  close(): void;
}> {
  const s = dgram.createSocket('udp4');
  await new Promise<void>((r) => s.bind(0, '127.0.0.1', r));
  const naoConsumidos: Buffer[] = [];
  let handler: ((d: Buffer, a: { host: string; port: number }) => boolean) | null = null;
  s.on('message', (data, rinfo) => {
    if (handler?.(data, { host: rinfo.address, port: rinfo.port }) === true) return;
    naoConsumidos.push(data);
  });
  const close = (): void => {
    try {
      s.close();
    } catch {
      /* já fechada */
    }
  };
  fechar.push(close);
  return {
    tap: {
      send: (d, a) => s.send(Buffer.from(d), a.port, a.host),
      tap: (h) => {
        handler = h;
        return () => {
          handler = null;
        };
      },
    },
    naoConsumidos,
    close,
  };
}

describe('§15.4 `diag.run` — `stunReachable` medido na socket real (B11)', () => {
  it('resposta do STUN pela socket de §17.3 é `true`, e o datagrama é consumido', async () => {
    const stun = await stunFalso();
    const t = await tapFalsoReal();

    assert.equal(await sondarStun(t.tap, [stun.url]), true);
    // O Binding Success da sonda não pode seguir para o `MediaServer` nem para o DHT: nem
    // um nem outro tem tratamento para ele, e seria consumido em silêncio.
    assert.deepEqual(t.naoConsumidos, []);
    t.close();
  });

  it('servidor dado por nome, como o padrão, é resolvido antes: a socket do UDX só aceita IP', async () => {
    const stun = await stunFalso();
    const t = await tapFalsoReal();
    const destinos: string[] = [];
    const tap = { tap: t.tap.tap.bind(t.tap), send: (d: Uint8Array, a: MediaAddr) => (destinos.push(a.host), t.tap.send(d, a)) };
    assert.equal(await sondarStun(tap, [`stun:localhost:${stun.addr.port}`]), true);
    assert.deepEqual(destinos, ['127.0.0.1']);
    assert.equal(await sondarStun(tap, ['stun:nao-existe.invalid:3478'], 3_000), false);
    assert.equal(destinos.length, 1);
    t.close();
  });

  it('sem terceiro configurado é `false` sem mandar nada — `P2P_STUN_SERVERS=""` é opt-out', async () => {
    const t = await tapFalsoReal();
    assert.equal(await sondarStun(t.tap, []), false);
    t.close();
  });

  it('ninguém responde no prazo → `false`, e a torneira volta ao que era', async () => {
    const t = await tapFalsoReal();
    assert.equal(await sondarStun(t.tap, ['stun:127.0.0.1:9'], 200), false);
    // A sonda não pode deixar o próprio classificador instalado: a socket é compartilhada.
    const stun = await stunFalso();
    t.tap.send(new Uint8Array([1, 2, 3]), stun.addr);
    t.close();
  });
});
