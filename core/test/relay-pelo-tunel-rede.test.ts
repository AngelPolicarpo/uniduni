// §17.3 (emenda de 2026-12-06, B52) — o relay pelo túnel com núcleos REAIS: `bootCore`,
// Hyperswarm na DHT local, o datagrama cifrado do `secret-stream` e a entrada `turn:` que o
// próprio núcleo compõe na resposta de `voice.join` e de `dm.callJoin`.
//
// `relay-pelo-tunel.test.ts` mede as peças com conexões de mentira. Aqui o que se afirma é
// a montagem: que a entrada chega ao renderer, que o túnel anda pela conexão que a
// replicação já abriu, e que o repasse fecha nos dois casos do produto — comunidade (as duas
// alocações no host) e conversa direta (cada lado servindo, e o par relayado que fecha é o
// que mora no mesmo núcleo).
//
// O cliente TURN é escrito à mão: a prova com `RTCPeerConnection` forçado a relay é o smoke.

import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

import createTestnet from 'hyperdht/testnet.js';

import { COMMUNITY_ID, mundoDoKaraoke, subirNoDoKaraoke, type NoDoKaraoke } from './helpers/karaoke.ts';
import { clienteTurn, socketsAbertos } from './helpers/turnCliente.ts';
import { TURN_DATA, decode, parseChannelData, type TurnCredential } from '../src/l2/communityHost/stunTurn.ts';

const mundo = mundoDoKaraoke();

type Ice = { urls: string; username?: string; credential?: string; terceiro?: boolean };

/** As entradas de relay em loopback de uma lista, na ordem. */
function entradasDeRelay(lista: readonly Ice[]): Array<{ porta: number; cred: TurnCredential; ice: Ice }> {
  return lista.flatMap((ice) => {
    const m = /^turn:127\.0\.0\.1:(\d+)\?transport=udp$/.exec(ice.urls);
    if (m === null || ice.username === undefined || ice.credential === undefined) return [];
    return [{ porta: Number(m[1]), cred: { username: ice.username, password: ice.credential }, ice }];
  });
}

async function ate(cond: () => boolean, msg: string, ms = 60_000): Promise<void> {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`${msg} (esperou ${ms} ms)`);
}

/** Aloca nos dois, permite cada um ao outro e passa um datagrama em cada sentido. */
async function relayarEntre(
  a: Awaited<ReturnType<typeof clienteTurn>>,
  b: Awaited<ReturnType<typeof clienteTurn>>,
  rotulo: string,
): Promise<void> {
  const aa = await a.alocar();
  const ab = await b.alocar();
  assert.equal(aa.type, 0x0103, `${rotulo}: Allocate do primeiro voltou ${aa.errorCode}`);
  assert.equal(ab.type, 0x0103, `${rotulo}: Allocate do segundo voltou ${ab.errorCode}`);
  const ra = aa.xorRelayed!;
  const rb = ab.xorRelayed!;
  assert.equal((await a.permitir(rb)).type, 0x0108, `${rotulo}: permissão do primeiro`);
  assert.equal((await b.permitir(ra)).type, 0x0108, `${rotulo}: permissão do segundo`);

  a.enviarPara(rb, Buffer.from(`${rotulo}: ida`));
  const chegou = decode(await b.c.aguardar((d) => decode(d)?.type === TURN_DATA, 5_000))!;
  assert.equal(chegou.data?.toString(), `${rotulo}: ida`);

  assert.equal((await a.canal(0x4001, rb)).type, 0x0109, `${rotulo}: ChannelBind`);
  b.enviarPara(ra, Buffer.from(`${rotulo}: volta`));
  const voltou = await a.c.aguardar((d) => parseChannelData(d) !== null, 5_000);
  assert.equal(parseChannelData(voltou)?.data.toString(), `${rotulo}: volta`);
}

describe('B52 — o relay pelo túnel com dois núcleos reais na DHT local', { timeout: 240_000 }, () => {
  let testnet: Awaited<ReturnType<typeof createTestnet>> | null = null;
  const nos: NoDoKaraoke[] = [];

  after(async () => {
    for (const f of socketsAbertos.splice(0)) f();
    for (const n of nos) await n.fechar().catch(() => {});
    await testnet?.destroy();
  });

  it('comunidade: o host pela porta local, o membro pelo túnel, e o repasse nos dois sentidos', async () => {
    testnet = await createTestnet(3);
    const bootstrap = testnet.bootstrap;
    const host = await subirNoDoKaraoke({
      rotulo: 'host-relay',
      bootstrap,
      identity: mundo.fundador,
      hosted: true,
      genesisBlocks: mundo.blocks,
    });
    nos.push(host);
    const ana = await subirNoDoKaraoke({ rotulo: 'ana-relay', bootstrap, identity: mundo.ana, hosted: false });
    nos.push(ana);
    await ate(
      () => ana.runtime.hostStatus?.statusOf(COMMUNITY_ID) === 'online' && ana.transport.channelCount() === 1,
      'a Ana não ficou online',
    );

    const arg = { communityId: COMMUNITY_ID, channelId: mundo.canalDeVoz };
    const doHost = (await host.ipc.request('voice.join', arg)) as { iceServers: Ice[] };
    const daAna = (await ana.ipc.request('voice.join', arg)) as { iceServers: Ice[] };

    // A entrada vem composta pelo núcleo de cada um, sem a marca de terceiro (fase 1 de §99.13).
    const [eh] = entradasDeRelay(doHost.iceServers);
    const [ea] = entradasDeRelay(daAna.iceServers);
    assert.ok(eh !== undefined, `o host não recebeu entrada de relay: ${JSON.stringify(doHost.iceServers)}`);
    assert.ok(ea !== undefined, `a Ana não recebeu entrada de relay: ${JSON.stringify(daAna.iceServers)}`);
    assert.equal(eh.ice.terceiro, false);
    assert.equal(ea.ice.terceiro, false);
    // Nenhum `turn:` no endereço público: o anúncio que quebrou chamada em 2026-08-28 saiu.
    assert.deepEqual(
      daAna.iceServers.filter((s) => s.urls.startsWith('turn:') && !s.urls.startsWith('turn:127.0.0.1:')),
      [],
    );

    await relayarEntre(await clienteTurn(eh.porta, eh.cred), await clienteTurn(ea.porta, ea.cred), 'comunidade');

  });

  it('conversa direta: duas entradas de cada lado, e o par que fecha mora no mesmo núcleo', async () => {
    assert.ok(testnet !== null, 'o caso da comunidade sobe a rede');
    const bootstrap = testnet.bootstrap;
    const ana = nos.find((n) => n.rotulo === 'ana-relay')!;
    const bia = await subirNoDoKaraoke({ rotulo: 'bia-relay', bootstrap, identity: mundo.bia, hosted: false });
    nos.push(bia);
    await ate(
      () => bia.runtime.hostStatus?.statusOf(COMMUNITY_ID) === 'online' && bia.transport.channelCount() === 1,
      'a Bia não ficou online',
    );
    // A Ana sai da voz da comunidade: "voz é uma só" (§15.4).
    await ana.ipc.request('voice.leave', {});

    const biaHex = mundo.bia.publicKey.toString('hex');
    const aberta = (await ana.ipc.request('dm.open', { peerKey: biaHex })) as { conversationId: string };
    const id = aberta.conversationId;
    await ate(() => bia.runtime.dm?.dm.conversa(id) != null, 'o pedido de conversa não chegou à Bia');
    await bia.ipc.request('dm.accept', { conversationId: id });
    await ate(() => ana.runtime.dm?.dm.conversa(id)?.peer_core_key != null, 'a Ana não vinculou o core da Bia');

    const estados: Array<{ on: boolean; iceServers?: Ice[] }> = [];
    ana.ipc.subscribe('dm.callState', (d) => estados.push(d as { on: boolean; iceServers?: Ice[] }));
    const toques: Array<{ on: boolean; iceServers?: Ice[] }> = [];
    bia.ipc.subscribe('dm.callState', (d) => toques.push(d as { on: boolean; iceServers?: Ice[] }));

    const jAna = (await ana.ipc.request('dm.callJoin', { conversationId: id })) as { iceServers: Ice[] };
    // Ninguém do outro lado ainda: só a entrada do próprio núcleo.
    assert.equal(entradasDeRelay(jAna.iceServers).length, 1);
    // A Bia atende depois de a chamada tocar, como na tela: é o toque que traz a oferta da Ana.
    await ate(() => toques.some((e) => e.on), 'a chamada não tocou na Bia');
    assert.equal(entradasDeRelay(toques.find((e) => e.on)!.iceServers ?? []).length, 0, 'o toque não abre porta de relay');
    const jBia = (await bia.ipc.request('dm.callJoin', { conversationId: id })) as { iceServers: Ice[] };
    await ate(() => estados.some((e) => e.on && entradasDeRelay(e.iceServers ?? []).length === 2), 'a Ana não recebeu a lista com o relay da Bia');

    const daBia = entradasDeRelay(jBia.iceServers);
    const daAna = entradasDeRelay(estados.findLast((e) => e.on)!.iceServers!);
    assert.equal(daBia.length, 2, `a Bia devia ter as duas entradas: ${JSON.stringify(jBia.iceServers)}`);
    assert.equal(daAna.length, 2);

    // A primeira de cada lista é a do próprio núcleo; a segunda, a do núcleo do par pelo túnel.
    // No núcleo da Bia: a Bia pela porta local, a Ana pelo túnel.
    await relayarEntre(
      await clienteTurn(daBia[0]!.porta, daBia[0]!.cred),
      await clienteTurn(daAna[1]!.porta, daAna[1]!.cred),
      'dm no núcleo da Bia',
    );
    // E o espelho, no núcleo da Ana.
    await relayarEntre(
      await clienteTurn(daAna[0]!.porta, daAna[0]!.cred),
      await clienteTurn(daBia[1]!.porta, daBia[1]!.cred),
      'dm no núcleo da Ana',
    );
  });
});
