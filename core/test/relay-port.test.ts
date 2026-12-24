// B27 — a ponte par→endereço que decide o que o TURN de §17.3 permite, e (B11) a sonda STUN
// de `diag.run` sobre a socket real.
//
// A porta relayada com mapeamento descoberto por STUN, que estes testes também cobriam, saiu
// com a emenda de 2026-12-06 (B52): o relay passou a ser pedido em loopback, levado pelo túnel
// da conexão que já atravessa, e o repasse entre alocações é interno — os testes dele estão em
// `relay-pelo-tunel.test.ts`.

import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { after, describe, it } from 'node:test';

import { sondarStun } from '../src/composition/sondaStun.ts';
import { MediaHost } from '../src/composition/media.ts';
import {
  BINDING_REQUEST,
  decode,
  encodeBindingSuccess,
  issueTurnCredential,
  type MediaAddr,
} from '../src/l2/communityHost/stunTurn.ts';
import { VoiceHostSessions, type VoiceStatePort } from '../src/l2/voiceCoordinator/index.ts';
import type { MediaSocketTap } from '../src/l0/swarm/ports.ts';
import { keypairFromSeed } from './helpers/world.ts';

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

function tapFalso(publico: { host: string; port: number } | null): MediaSocketTap {
  return {
    address: () => ({ host: '0.0.0.0', port: 1 }),
    publicAddress: () => publico,
    send: () => {},
    tap: () => () => {},
  };
}

function estadoComVoz(memberKeyHex: string): VoiceStatePort {
  return {
    community: { exists: true },
    channels: new Map([['ch-voz', { type: 1, speechMode: 0 }]]),
    members: new Map([[memberKeyHex, { state: 'active' as const, roleIds: ['r1'] }]]),
    roles: new Map([['r1', { permissions: [9] }]]), // 9 = `voice_speak` (§9.1)
  };
}

describe('§17.3 — rosterAddresses une as duas pernas da ponte (B27)', () => {
  it('o IP do transporte entra; o de quem não está no roster, não', () => {
    const membro = keypairFromSeed('ponte-membro');
    const membroHex = membro.publicKey.toString('hex');
    const voice = new VoiceHostSessions({
      hostSecretKey: Buffer.alloc(64, 1),
      hostTurnSecret: Buffer.alloc(32, 2),
      ttlMs: 300_000,
      isVoiceChannelType: (t) => t === 1,
      sessionIdFactory: () => 'sess-ponte',
    });
    const entrou = voice.join({ state: estadoComVoz(membroHex), channelId: 'ch-voz', memberKeyHex: membroHex });
    assert.ok(entrou.ok);

    const host = new MediaHost(tapFalso({ host: '203.0.113.9', port: 3478 }), 'comunidade', {
      stunDeTerceiros: [],
      enderecos: { ipDoPar: (k) => (k === membroHex ? '198.51.100.5' : null) },
    });
    fechar.push(() => host.close());
    host.registrar({ communityId: 'c1', voice, turnSecret: Buffer.alloc(32, 2) });

    // Perna (1): o IP que o transporte observou, para quem ESTÁ no roster.
    assert.deepEqual([...host.ipsDaSessao('sess-ponte')], ['198.51.100.5']);
    // Sessão que não é de nenhuma comunidade registrada aqui não permite ninguém.
    assert.deepEqual([...host.ipsDaSessao('sess-de-outro')], []);

    // O host anuncia só o `stun:` no endereço público. O `turn:` não sai daqui desde a emenda
    // de 2026-12-06: o relay é pedido em loopback, numa entrada que o núcleo de cada renderer
    // compõe (`CoreRuntime.entradaDeTurn`).
    const servers = host.iceServers();
    assert.deepEqual(servers.map((s) => s.urls), ['stun:203.0.113.9:3478']);
  });

  it('`voiceJoin` costura a credencial no `turn:` e deixa o `stun:` sem ela', () => {
    const membro = keypairFromSeed('ponte-cred');
    const membroHex = membro.publicKey.toString('hex');
    const turnSecret = Buffer.alloc(32, 7);
    const voice = new VoiceHostSessions({
      hostSecretKey: Buffer.alloc(64, 1),
      hostTurnSecret: turnSecret,
      ttlMs: 300_000,
      isVoiceChannelType: (t) => t === 1,
      sessionIdFactory: () => 'sess-cred',
      iceServers: () => [{ urls: 'stun:203.0.113.9:3478' }, { urls: 'turn:203.0.113.9:3478?transport=udp' }],
    });
    const r = voice.join({ state: estadoComVoz(membroHex), channelId: 'ch-voz', memberKeyHex: membroHex });
    assert.ok(r.ok);

    // Sem esta costura o `turn:` chegava sem credencial, o Allocate levava 401 e a lista
    // anunciava um caminho que não abre — pior do que não anunciar.
    assert.equal(r.iceServers[0]!.username, undefined, 'o STUN do host não pede credencial (§17.3)');
    assert.equal(r.iceServers[1]!.username, r.turnCredential.username);
    assert.equal(r.iceServers[1]!.credential, r.turnCredential.password);

    // E a credencial é a de §17.3, amarrada ao par e à sessão.
    const esperada = issueTurnCredential(turnSecret, 'sess-cred', membro.publicKey, Number(r.turnCredential.username.split(':').at(-1)));
    assert.equal(r.turnCredential.password, esperada.password);
  });
});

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
