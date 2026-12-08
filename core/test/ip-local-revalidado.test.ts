// O IP local que o hyperdht recusou por um travamento volta a ser testado (emenda de 2026-12-08).
//
// O `hyperdht` (6.33) só anuncia um IP local a quem disca depois de testá-lo: manda 1 byte de
// uma socket para ela mesma e espera 500 ms. A resposta fica guardada **para sempre** no nó.
// Se o event loop para mais de 500 ms nesse intervalo — o boot do núcleo, com SQLite e `fold`,
// é exatamente isso —, o timer vence antes da leitura, e todo IP local fica recusado pela
// sessão inteira. Sem IP local no anúncio, não há atalho de LAN: dois nós na mesma rede
// dependem do caminho pelo endereço que a DHT viu, que atrás de um NAT sem hairpin não fecha.
//
// Foi assim que a suíte quebrava o primeiro contato da conversa direta (`dm-desynced`,
// `dm-dht`): Bea subia, Ana subia logo depois no mesmo processo, e o boot de Ana parava o
// loop durante a validação de Bea. Medido: todos os IPs de Bea recusados, os de Ana aceitos.
//
// Aqui o travamento é reproduzido sem depender de carga: durante o `listen` do servidor, o
// autoenvio de 1 byte é descartado, que é o que o loop parado produz do ponto de vista da
// validação. Depois o autoenvio volta, vigiado. O cliente só disca depois da primeira
// varredura, e o handshake dele é o que leva o servidor a testar de novo — ou não.

import assert from 'node:assert/strict';
import os from 'node:os';
import { createRequire } from 'node:module';
import { after, describe, it } from 'node:test';

import createTestnet from 'hyperdht/testnet.js';

import { esquecerIpsLocaisRecusados, HyperswarmBackend, REVALIDAR_IP_LOCAL_MS } from '../src/l0/swarm/hyperswarm.ts';
import { keypairFromSeed } from './helpers/world.ts';

const require = createRequire(import.meta.url);

type SocketUdx = {
  trySend(buffer: Uint8Array, port: number, host?: string, ttl?: number): unknown;
  address(): { port: number } | null;
  close(): Promise<void>;
};

/** O protótipo das sockets do `udx-native` que o hyperdht deste processo usa. */
function prototipoDaSocket(): SocketUdx {
  const UDX = require('udx-native') as new () => { createSocket(): SocketUdx };
  const s = new UDX().createSocket();
  const proto = Object.getPrototypeOf(s) as SocketUdx;
  void s.close();
  return proto;
}

const temIpLocal = Object.values(os.networkInterfaces())
  .flat()
  .some((i) => i !== undefined && i.family === 'IPv4' && !i.internal);

const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('emenda de 2026-12-08 — o IP local recusado num travamento volta a ser testado', () => {
  it('a varredura tira só as recusas, e só se ninguém trocou a entrada no meio', async () => {
    const recusa = Promise.resolve(false);
    const aceite = Promise.resolve(true);
    const falhou = Promise.reject(new Error('socket'));
    falhou.catch(() => {});
    const trocada = Promise.resolve(false);
    const cache = new Map<string, Promise<boolean>>([
      ['10.0.0.1', recusa],
      ['10.0.0.2', aceite],
      ['10.0.0.3', falhou],
      ['10.0.0.4', trocada],
    ]);
    esquecerIpsLocaisRecusados(cache);
    // Um teste novo começou para o .4 antes de a recusa velha ser lida: o novo fica.
    const novo = Promise.resolve(true);
    cache.set('10.0.0.4', novo);
    await esperar(0);
    assert.deepEqual([...cache.keys()].sort(), ['10.0.0.2', '10.0.0.4']);
    assert.equal(cache.get('10.0.0.4'), novo);
    // Sem o cache (outra versão do hyperdht), nada a fazer e nada quebra.
    esquecerIpsLocaisRecusados(undefined);
    esquecerIpsLocaisRecusados({});
  });

  let testnet: Awaited<ReturnType<typeof createTestnet>> | null = null;
  const nos: HyperswarmBackend[] = [];
  after(async () => {
    for (const n of nos) await n.destroy();
    await testnet?.destroy();
  });

  it(
    'o servidor que validou os IPs locais com o loop parado testa de novo no handshake seguinte, e a conexão chega',
    { skip: !temIpLocal && 'sem IPv4 de rede nesta máquina: não medido' },
    async () => {
      testnet = await createTestnet(3);
      const proto = prototipoDaSocket();
      const trySendOriginal = proto.trySend;
      let descartar = true;
      let descartados = 0;
      let testesDepois = 0;
      // O autoenvio da validação: 1 byte para a própria porta. Nenhum quadro da DHT tem 1 byte.
      proto.trySend = function (this: SocketUdx, buffer, port, host, ttl) {
        if (buffer.byteLength === 1 && port === this.address()?.port) {
          if (descartar) {
            descartados++;
            return true;
          }
          testesDepois++;
        }
        return trySendOriginal.call(this, buffer, port, host, ttl);
      };

      try {
        const bea = keypairFromSeed('bea-ip-local');
        const ana = keypairFromSeed('ana-ip-local');
        const criadoEm = Date.now();
        const servidor = new HyperswarmBackend({ bootstrap: testnet.bootstrap, keyPair: bea });
        nos.push(servidor);
        servidor.listenSelf();
        const limite = Date.now() + 20_000;
        while (descartados === 0 && Date.now() < limite) await esperar(50);
        assert.ok(descartados > 0, 'o servidor não chegou a validar os IPs locais');
        // Os 500 ms da validação vencem sem resposta: os IPs ficam recusados.
        await esperar(900);
        descartar = false;

        // A primeira varredura passa antes de alguém discar.
        await esperar(Math.max(0, criadoEm + REVALIDAR_IP_LOCAL_MS + 1_000 - Date.now()));
        assert.equal(testesDepois, 0, 'o servidor testou de novo sem handshake nenhum');

        const chegou = new Promise<void>((resolve) => {
          servidor.onConnection((conn) => {
            if (conn.remotePublicKeyHex === ana.publicKey.toString('hex')) resolve();
          });
        });
        const cliente = new HyperswarmBackend({ bootstrap: testnet.bootstrap, keyPair: ana });
        nos.push(cliente);
        // Quem disca escreve na hora, como os transportes do produto: é a escrita sem resposta
        // que faz uma meia-conexão vencer e o hyperswarm tentar de novo.
        cliente.onConnection((conn) => {
          (conn.stream as unknown as { write(b: Buffer): unknown }).write(Buffer.from('oi'));
        });
        cliente.joinPeer(bea.publicKey.toString('hex'));

        let prazo: NodeJS.Timeout | undefined;
        const venceu = new Promise<'venceu'>((resolve) => {
          prazo = setTimeout(() => resolve('venceu'), 30_000);
        });
        const r = await Promise.race([chegou.then(() => 'chegou' as const), venceu]);
        clearTimeout(prazo);
        // Contrafactual: com a recusa guardada para sempre, o handshake respondia sem IP local
        // nenhum e sem testá-los de novo — `testesDepois` ficava em zero pela sessão inteira.
        assert.ok(testesDepois > 0, 'o handshake depois da varredura não levou o servidor a testar os IPs locais de novo');
        assert.equal(r, 'chegou', 'a conexão não chegou ao servidor em 30 s');
      } finally {
        proto.trySend = trySendOriginal;
      }
    },
  );
});
