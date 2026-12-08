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
import { MediaHost, type RosterDeSessao } from '../src/composition/media.ts';
import { comRelayPeloTunel } from '../src/composition/boot.ts';
import type { MediaDispatcher } from '../src/l3/ipcRenderer/media.ts';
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
} from '../src/l2/communityHost/stunTurn.ts';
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

  it('sem caminho, o pedido é recusado com 508 NA HORA — um TURN calado segura a coleta por minuto e meio', async () => {
    const porta = await abrirPortaDeTurnLocal({ encaminhar: () => false });
    fechar.push(() => porta.close());
    const c = await cliente(porta.porta);
    const antes = Date.now();
    const r = await c.pedir(encodeTurnRequest(TURN_ALLOCATE, randomTxId(), []), 500);
    assert.equal(r.errorCode, 508);
    assert.ok(Date.now() - antes < 500);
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
    const caidas: string[] = [];
    ta.aoCair((k) => caidas.push(k));
    const velha = ligar({ chave: A, swarm: sa }, { chave: B, swarm: sb });
    const nova = ligar({ chave: A, swarm: sa }, { chave: B, swarm: sb });
    velha.derrubar();
    assert.deepEqual(caidas, [], 'a nova continua de pé');
    assert.equal(tb.conectado(A), true);
    const emA: number[] = [];
    ta.aoChegarDeQuemUsa((_k, c) => emA.push(c));
    tb.paraQuemServe(A, 7, Buffer.from('x'));
    await esperar(10);
    assert.deepEqual(emA, [7]);
    nova.derrubar();
    assert.deepEqual(caidas, [B]);
    assert.equal(tb.conectado(A), false);
  });
});

// ─── 3. Dois núcleos, o relay de ponta a ponta ─────────────────────────────────────────

function tapSemRede(): MediaSocketTap {
  // O host aqui não tem endereço público nenhum — é o caso (a) de §99, e o relay tem de
  // funcionar do mesmo jeito: ele não depende mais da internet alcançar este nó.
  return {
    address: () => ({ host: '0.0.0.0', port: 1 }),
    publicAddress: () => null,
    send: () => {
      throw new Error('o relay pelo túnel não pode sair pela socket da DHT');
    },
    tap: () => () => {},
  };
}

function rosterDe(sessoes: Record<string, string[]>): RosterDeSessao {
  return { participantKeys: (id) => new Set(sessoes[id] ?? []) };
}

describe('§17.3 (emenda de 2026-12-06) — host e membro relayando pelo túnel, sem rede', () => {
  const host = keypairFromSeed('relay-host');
  const membro = keypairFromSeed('relay-membro');
  const terceiro = keypairFromSeed('relay-terceiro');
  const H = host.publicKey.toString('hex');
  const M = membro.publicKey.toString('hex');
  const T = terceiro.publicKey.toString('hex');
  const segredo = Buffer.alloc(32, 9);
  const cred = (sessao: string, chave: Buffer): TurnCredential =>
    issueTurnCredential(segredo, sessao, chave, Date.now() + 5 * 60_000);

  async function montar() {
    const swarmDoHost = swarmDeTeste();
    const swarmDoMembro = swarmDeTeste();
    const tunelDoHost = criarTunelDeMidia(swarmDoHost);
    const tunelDoMembro = criarTunelDeMidia(swarmDoMembro);
    const media = new MediaHost(tapSemRede(), REALM, {
      stunDeTerceiros: [],
      tunel: tunelDoHost,
      chaveLocal: () => H,
    });
    media.registrar({
      communityId: 'c1',
      voice: rosterDe({ 's-1': [H, M], 's-2': [H, T] }),
      turnSecret: segredo,
    });
    const conexao = ligar({ chave: H, swarm: swarmDoHost }, { chave: M, swarm: swarmDoMembro });
    // O lado de quem usa, como o `CoreRuntime` do membro monta.
    const portaDoMembro = await abrirPortaDeTurnLocal({
      encaminhar: (c, d) => tunelDoMembro.paraQuemServe(H, c, d),
    });
    tunelDoMembro.aoChegarDeQuemServe((k, c, d) => {
      if (k === H) portaDoMembro.responder(c, d);
    });
    const portaDoHost = await media.entradaLocal();
    fechar.push(
      () => media.close(),
      () => portaDoMembro.close(),
      () => tunelDoHost.close(),
      () => tunelDoMembro.close(),
    );
    return { media, conexao, portaDoHost, portaDoMembro: portaDoMembro.porta };
  }

  it('as duas alocações moram no host, e o repasse entre elas é entregue por dentro', async () => {
    const m = await montar();
    const doHost = await clienteTurn(m.portaDoHost, cred('s-1', host.publicKey));
    const doMembro = await clienteTurn(m.portaDoMembro, cred('s-1', membro.publicKey));

    const ah = await doHost.alocar();
    const am = await doMembro.alocar();
    assert.equal(ah.type, 0x0103, `Allocate do host: ${ah.errorCode}`);
    assert.equal(am.type, 0x0103, `Allocate do membro pelo túnel: ${am.errorCode}`);
    const relayDoHost = ah.xorRelayed!;
    const relayDoMembro = am.xorRelayed!;
    // Um IP por sessão, fora de qualquer rede roteável.
    assert.equal(relayDoHost.host, relayDoMembro.host);
    assert.match(relayDoHost.host, /^198\.19\./);
    assert.ok([...m.media.ipsDaSessao('s-1')].includes(relayDoHost.host), 'o IP relayado é da sessão');
    // Porta da faixa dinâmica: o Chromium descarta, sem erro, candidato remoto em porta
    // abaixo de 1024 — e com `198.19.0.1:3` o par relayado nunca chegava a ser formado.
    for (const r of [relayDoHost, relayDoMembro]) assert.ok(r.port >= 49_152 && r.port <= 65_535, `porta relayada ${r.port}`);

    assert.equal((await doHost.permitir(relayDoMembro)).type, 0x0108);
    assert.equal((await doMembro.permitir(relayDoHost)).type, 0x0108);

    // Host → membro: Send indication no host, Data indication no membro, pelo túnel.
    doHost.enviarPara(relayDoMembro, Buffer.from('voz-do-host'));
    const noMembro = decode(
      await doMembro.c.aguardar((d) => decode(d)?.type === TURN_DATA),
    )!;
    assert.equal(noMembro.data?.toString(), 'voz-do-host');
    assert.deepEqual(noMembro.xorPeer, relayDoHost);

    // Membro → host, agora por canal: o caminho do áudio depois do ChannelBind.
    assert.equal((await doHost.canal(0x4000, relayDoMembro)).type, 0x0109);
    doMembro.enviarPara(relayDoHost, Buffer.from('voz-do-membro'));
    const noHost = await doHost.c.aguardar((d) => parseChannelData(d) !== null);
    assert.deepEqual(parseChannelData(noHost), { channel: 0x4000, data: Buffer.from('voz-do-membro') });
  });

  it('a credencial tem de ser de quem chega: a do membro pela porta local, ou a do host pelo túnel, é 401', async () => {
    const m = await montar();
    const intrusoLocal = await clienteTurn(m.portaDoHost, cred('s-1', membro.publicKey));
    assert.equal((await intrusoLocal.alocar()).errorCode, 401, 'a porta local é só do renderer do host');
    const intrusoNoTunel = await clienteTurn(m.portaDoMembro, cred('s-1', host.publicKey));
    assert.equal((await intrusoNoTunel.alocar()).errorCode, 401, 'pelo túnel, a credencial é a da chave que o Noise autenticou');
  });

  it('duas chamadas nunca dividem o IP relayado, e a permissão não atravessa de uma para a outra', async () => {
    const m = await montar();
    const naUm = await clienteTurn(m.portaDoHost, cred('s-1', host.publicKey));
    const naDois = await clienteTurn(m.portaDoHost, cred('s-2', host.publicKey));
    const a1 = await naUm.alocar();
    const a2 = await naDois.alocar();
    assert.equal(a1.type, 0x0103);
    assert.equal(a2.type, 0x0103);
    assert.notEqual(a1.xorRelayed!.host, a2.xorRelayed!.host);
    assert.equal((await naUm.permitir(a2.xorRelayed!)).errorCode, 403);
  });

  it('a conexão que cai: o pedido seguinte é recusado na hora, e a alocação do membro sai do host', async () => {
    const m = await montar();
    const doMembro = await clienteTurn(m.portaDoMembro, cred('s-1', membro.publicKey));
    assert.equal((await doMembro.alocar()).type, 0x0103);
    m.conexao.derrubar();
    const antes = Date.now();
    const r = await doMembro.c.pedir(encodeTurnRequest(TURN_ALLOCATE, randomTxId(), []), 500);
    assert.equal(r.errorCode, 508);
    assert.ok(Date.now() - antes < 500);
    assert.equal(m.media.revogar(M), 0, 'a alocação já tinha saído com a conexão');
  });

  it('Binding pela porta local é erro na hora — o host não vira `srflx` de endereço virtual', async () => {
    const m = await montar();
    const c = await cliente(m.portaDoHost);
    const r = await c.pedir(encodeBindingRequest());
    assert.equal(r.errorCode, 400);
    assert.equal(r.type & 0x3eef, BINDING_REQUEST);
  });

  it('`iceServers()` não anuncia `turn:` nenhum, e o relay se diz servível sem endereço público', async () => {
    const m = await montar();
    assert.deepEqual(m.media.iceServers(), []);
    assert.equal(m.media.servindoRelay, true);
  });
});

// ─── 4. A entrada na resposta de `voice.join` e na renovação ───────────────────────────

describe('§17.3 (emenda de 2026-12-06) — o despachante acrescenta a entrada de relay', () => {
  const credDe = (n: number): TurnCredential => ({ username: `s:${n}`, password: `p${n}` });
  function despachante(): MediaDispatcher {
    let n = 0;
    return {
      voiceJoin: async () => ({ ok: true, sessionId: 's', iceServers: [{ urls: 'stun:1.2.3.4:5' }], turnCredential: credDe(++n) }),
      refreshSession: async () => ({ ok: true, sessionId: 's', iceServers: [{ urls: 'stun:1.2.3.4:5' }], turnCredential: credDe(++n) }),
      currentSessionId: () => 's',
    } as unknown as MediaDispatcher;
  }
  const entrada = async (servidor: string, c: TurnCredential) => ({
    urls: `turn:127.0.0.1:9?transport=udp#${servidor}`,
    username: c.username,
    credential: c.password,
    terceiro: false,
  });

  it('`voiceJoin` e `refreshSession` voltam com a entrada, cada uma com a SUA credencial', async () => {
    let servidor = 'zero';
    const d = comRelayPeloTunel(despachante(), { servidor: () => servidor, entrada });
    servidor = 'host';
    const j = (await d.voiceJoin({ communityId: 'c', channelId: 'v' })) as unknown as { iceServers: Array<{ urls: string; username?: string }> };
    assert.deepEqual(j.iceServers.map((s) => s.urls), ['stun:1.2.3.4:5', 'turn:127.0.0.1:9?transport=udp#host']);
    assert.equal(j.iceServers[1]!.username, 's:1');
    // A renovação de §26.2: sem ela a entrada vencia com a credencial no meio da chamada.
    const r = (await d.refreshSession()) as unknown as { iceServers: Array<{ username?: string }> };
    assert.equal(r.iceServers[1]!.username, 's:2');
    // O resto do despachante passa intacto.
    assert.equal(d.currentSessionId(), 's');
  });

  it('sem entrada possível, a lista segue sem ela — nunca uma entrada quebrada', async () => {
    const d = comRelayPeloTunel(despachante(), { servidor: () => 'h', entrada: async () => null });
    const j = (await d.voiceJoin({ communityId: 'c', channelId: 'v' })) as unknown as { iceServers: unknown[] };
    assert.equal(j.iceServers.length, 1);
    const falha = comRelayPeloTunel(despachante(), {
      servidor: () => 'h',
      entrada: async () => {
        throw new Error('porta não abriu');
      },
    });
    const k = (await falha.voiceJoin({ communityId: 'c', channelId: 'v' })) as unknown as { ok: boolean; iceServers: unknown[] };
    assert.equal(k.ok, true);
    assert.equal(k.iceServers.length, 1);
  });
});
