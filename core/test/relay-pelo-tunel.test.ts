// §17.3 (emenda de 2026-12-06, B52) — o relay pedido em loopback e levado pela conexão que
// já atravessa.
//
// Três peças, cada uma medida sozinha e depois as três juntas:
//
//   1. a porta de loopback (`turnLocal.ts`) — as duas respostas que são dela, e só elas;
//   2. o túnel (`tunelDeMidia.ts`) — o quadro, os dois sentidos, a conexão que cai;
//   3. o `MediaHost` com dois núcleos — o renderer do host pela porta local, o do membro
//      pelo túnel, TURN de verdade sobre UDP de loopback, e o repasse entre as duas
//      alocações entregue por dentro.
//
// O que daqui NÃO se conclui: que a mídia do Chromium atravessa. Este arquivo fala TURN com
// um cliente escrito à mão; a prova com `RTCPeerConnection` real, forçada a relay, é o smoke.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { after, describe, it } from 'node:test';

import { cliente, clienteTurn, REALM, socketsAbertos } from './helpers/turnCliente.ts';
import { abrirPortaDeTurnLocal, type PortaDeTurnLocal } from '../src/composition/turnLocal.ts';
import { criarTunelDeMidia, enquadrar, type TunelDeMidia } from '../src/composition/tunelDeMidia.ts';
import {
  BINDING_REQUEST,
  TURN_ALLOCATE,
  TURN_DATA,
  decode,
  encodeBindingRequest,
  encodeTurnRequest,
  issueTurnCredential,
  parseChannelData,
  randomTxId,
  type TurnCredential,
} from '../src/l2/relay/stunTurn.ts';
import type { MediaSocketTap, SwarmConnection } from '../src/l0/swarm/ports.ts';
import { keypairFromSeed } from './helpers/world.ts';

const fechar: Array<() => void> = [];
after(() => {
  for (const f of fechar.splice(0)) f();
  for (const f of socketsAbertos.splice(0)) f();
});

const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// ─── Conexões de mentira com o canal de datagrama ──────────────────────────────────────

type SwarmDeTeste = {
  onConexao(l: (conn: SwarmConnection) => void): () => void;
  entregar(conn: SwarmConnection): void;
};

function swarmDeTeste(): SwarmDeTeste {
  const ouvintes = new Set<(conn: SwarmConnection) => void>();
  return {
    onConexao: (l) => {
      ouvintes.add(l);
      return () => ouvintes.delete(l);
    },
    entregar: (conn) => {
      for (const l of ouvintes) l(conn);
    },
  };
}

/**
 * Um par de conexões ligadas: o que uma ponta manda pelo datagrama chega à outra no próximo
 * giro, como pela rede. `derrubar` fecha as duas, como a conexão que cai.
 */
function ligar(a: { chave: string; swarm: SwarmDeTeste }, b: { chave: string; swarm: SwarmDeTeste }): { derrubar(): void } {
  const fazer = (remota: string) => {
    const stream = new EventEmitter();
    const ouvintes = new Set<(d: Uint8Array) => void>();
    return { remota, stream, ouvintes };
  };
  const ladoA = fazer(b.chave);
  const ladoB = fazer(a.chave);
  const conn = (eu: ReturnType<typeof fazer>, outro: ReturnType<typeof fazer>): SwarmConnection =>
    ({
      remotePublicKeyHex: eu.remota,
      stream: eu.stream as unknown as SwarmConnection['stream'],
      topicsHex: [],
      datagramas: {
        enviar: (d: Uint8Array) => {
          const copia = Buffer.from(d);
          setImmediate(() => {
            for (const o of outro.ouvintes) o(copia);
          });
        },
        aoReceber: (o: (d: Uint8Array) => void) => {
          eu.ouvintes.add(o);
          return () => eu.ouvintes.delete(o);
        },
      },
      close: () => {},
    }) as SwarmConnection;
  a.swarm.entregar(conn(ladoA, ladoB));
  b.swarm.entregar(conn(ladoB, ladoA));
  return {
    derrubar: () => {
      ladoA.stream.emit('close');
      ladoB.stream.emit('close');
    },
  };
}

// ─── 1. A porta de loopback ────────────────────────────────────────────────────────────

describe('§17.3 (emenda de 2026-12-06) — a porta de TURN em loopback', () => {
  it('Binding é respondido AQUI com erro: o endereço virtual de quem serve não pode virar `srflx`', async () => {
    const encaminhados: Uint8Array[] = [];
    const porta = await abrirPortaDeTurnLocal({ encaminhar: (_c, d) => (encaminhados.push(d), true) });
    fechar.push(() => porta.close());
    const c = await cliente(porta.porta);
    const r = await c.pedir(encodeBindingRequest());
    assert.equal(r.errorCode, 400);
    assert.equal(r.xorMapped, undefined);
    assert.equal(encaminhados.length, 0, 'o Binding não vai a quem serve');
  });

  it('com o caminho interrompido, a volta repete o pedido antes do prazo', async () => {
    let voltou = false;
    let vezes = 0;
    let recebido!: () => void;
    const chegou = new Promise<void>((resolve) => { recebido = resolve; });
    const porta = await abrirPortaDeTurnLocal({
      prazoDeRespostaMs: 1500,
      encaminhar: (id, dados) => {
        vezes++;
        recebido();
        if (voltou) porta.responder(id, dados);
        return voltou;
      },
    });
    fechar.push(() => porta.close());
    const c = await cliente(porta.porta);
    const resposta = c.pedir(encodeTurnRequest(TURN_ALLOCATE, randomTxId(), []), 2_000);
    await chegou;
    voltou = true;
    porta.voltou();
    assert.equal((await resposta).type, TURN_ALLOCATE);
    assert.equal(vezes, 2);
  });

  it('encaminhado e sem resposta, é recusado no prazo — e só uma vez, por mais retransmissões que venham', async () => {
    const porta = await abrirPortaDeTurnLocal({ encaminhar: () => true, prazoDeRespostaMs: 150 });
    fechar.push(() => porta.close());
    const c = await cliente(porta.porta);
    const pedido = encodeTurnRequest(TURN_ALLOCATE, randomTxId(), []);
    const r = c.pedir(pedido, 1_000);
    await esperar(50);
    c.enviar(pedido); // a retransmissão do Chromium, mesmo `txId`
    assert.equal((await r).errorCode, 508);
    await esperar(250);
    assert.equal(c.recebidos.length, 1, 'a retransmissão não rearma o prazo nem gera segunda recusa');
  });

  it('a resposta de quem serve desarma o prazo e volta ao MESMO socket que perguntou', async () => {
    let p: PortaDeTurnLocal | null = null;
    const porta = await abrirPortaDeTurnLocal({
      prazoDeRespostaMs: 150,
      encaminhar: (cliente, d) => {
        // Quem serve "responde" ecoando: o que importa é o caminho de volta.
        setImmediate(() => p?.responder(cliente, d));
        return true;
      },
    });
    p = porta;
    fechar.push(() => porta.close());
    const um = await cliente(porta.porta);
    const outro = await cliente(porta.porta);
    const r1 = await um.pedir(encodeTurnRequest(TURN_ALLOCATE, randomTxId(), []));
    const r2 = await outro.pedir(encodeTurnRequest(TURN_ALLOCATE, randomTxId(), []));
    assert.equal(r1.type, TURN_ALLOCATE);
    assert.equal(r2.type, TURN_ALLOCATE);
    await esperar(250);
    assert.equal(um.recebidos.length, 1, 'sem 508 depois da resposta');
    assert.equal(outro.recebidos.length, 1);
  });

  it('cada socket do renderer tem um índice estável, e dois sockets têm dois', async () => {
    const vistos: number[] = [];
    const porta = await abrirPortaDeTurnLocal({ encaminhar: (c) => (vistos.push(c), true) });
    fechar.push(() => porta.close());
    const um = await cliente(porta.porta);
    const outro = await cliente(porta.porta);
    // Um por vez: dois sockets não têm ordem de chegada entre si.
    for (const c of [um, um, outro]) {
      c.enviar(encodeTurnRequest(TURN_ALLOCATE, randomTxId(), []));
      await esperar(30);
    }
    assert.equal(vistos.length, 3);
    assert.equal(vistos[0], vistos[1]);
    assert.notEqual(vistos[0], vistos[2]);
  });
});

// ─── 2. O túnel ────────────────────────────────────────────────────────────────────────

describe('§17.3 (emenda de 2026-12-06) — o túnel pelo datagrama da conexão', () => {
  const A = 'a'.repeat(64);
  const B = 'b'.repeat(64);

  function dois(): { ta: TunelDeMidia; tb: TunelDeMidia; sa: SwarmDeTeste; sb: SwarmDeTeste } {
    const sa = swarmDeTeste();
    const sb = swarmDeTeste();
    const ta = criarTunelDeMidia(sa);
    const tb = criarTunelDeMidia(sb);
    fechar.push(() => ta.close(), () => tb.close());
    return { ta, tb, sa, sb };
  }

  it('sem conexão com a chave, não há caminho: `false`, e quem chama recusa na hora', () => {
    const { tb } = dois();
    assert.equal(tb.paraQuemServe(A, 1, Buffer.from('x')), false);
    assert.equal(tb.conectado(A), false);
  });

  it('leva o datagrama nos dois sentidos, com a chave que o Noise autenticou e o índice do cliente', async () => {
    const { ta, tb, sa, sb } = dois();
    ligar({ chave: A, swarm: sa }, { chave: B, swarm: sb });
    const emA: Array<[string, number, string]> = [];
    const emB: Array<[string, number, string]> = [];
    ta.aoChegarDeQuemUsa((k, c, d) => emA.push([k, c, Buffer.from(d).toString()]));
    tb.aoChegarDeQuemServe((k, c, d) => emB.push([k, c, Buffer.from(d).toString()]));
    assert.equal(tb.paraQuemServe(A, 513, Buffer.from('pedido')), true);
    await esperar(10);
    assert.deepEqual(emA, [[B, 513, 'pedido']]);
    assert.equal(ta.paraQuemUsa(B, 513, Buffer.from('resposta')), true);
    await esperar(10);
    assert.deepEqual(emB, [[A, 513, 'resposta']]);
  });

  it('quadro de tipo desconhecido, ou curto demais, é descartado em silêncio', async () => {
    const { ta, sa } = dois();
    const chegou: unknown[] = [];
    ta.aoChegarDeQuemUsa((...a) => chegou.push(a));
    ta.aoChegarDeQuemServe((...a) => chegou.push(a));
    // Uma conexão em que se escreve à mão o que a outra ponta "mandou".
    let entregar: ((d: Uint8Array) => void) | null = null;
    sa.entregar({
      remotePublicKeyHex: B,
      stream: new EventEmitter() as unknown as SwarmConnection['stream'],
      topicsHex: [],
      datagramas: { enviar: () => {}, aoReceber: (o) => ((entregar = o), () => {}) },
      close: () => {},
    } as SwarmConnection);
    entregar!(enquadrar(0x99, 1, Buffer.from('?')));
    entregar!(Buffer.from([0x54, 0]));
    assert.deepEqual(chegou, []);
  });

  it('a conexão que cai solta o próprio ouvinte uma vez só, e o túnel não a guarda (emenda de 2026-12-07)', () => {
    const { ta, sa } = dois();
    const soltos: number[] = [];
    const conexoes: EventEmitter[] = [];
    for (let i = 0; i < 3; i++) {
      const stream = new EventEmitter();
      conexoes.push(stream);
      sa.entregar({
        remotePublicKeyHex: B,
        stream: stream as unknown as SwarmConnection['stream'],
        topicsHex: [],
        datagramas: { enviar: () => {}, aoReceber: () => () => void soltos.push(i) },
        close: () => {},
      } as SwarmConnection);
    }
    for (const c of conexoes.slice(0, 2)) c.emit('close');
    assert.deepEqual(soltos, [0, 1]);
    // Contrafactual: os `off` das conexões que caíram ficavam numa lista que só crescia, e o
    // `close` os chamava de novo — `[0, 1, 0, 1, 2]` —, com os streams mortos presos até lá.
    ta.close();
    assert.deepEqual(soltos, [0, 1, 2]);
  });

  it('a conexão que cai leva o caminho; com outra viva para a mesma chave, o caminho fica', async () => {
    const { ta, tb, sa, sb } = dois();
    const velha = ligar({ chave: A, swarm: sa }, { chave: B, swarm: sb });
    const nova = ligar({ chave: A, swarm: sa }, { chave: B, swarm: sb });
    velha.derrubar();
    assert.equal(tb.conectado(A), true);
    const emA: number[] = [];
    ta.aoChegarDeQuemUsa((_k, c) => emA.push(c));
    tb.paraQuemServe(A, 7, Buffer.from('x'));
    await esperar(10);
    assert.deepEqual(emA, [7]);
    nova.derrubar();
    assert.equal(tb.conectado(A), false);
  });
});
