import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { IpcClient, IpcServer, MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
// ─── IPC-R — o unsub fala o subId do SERVIDOR (§15.1) ──────────────────────────────────

describe('IPC-R — unsubscribe com subId do servidor, não o local', () => {
  it('depois de um respawn de epoch, desinscrever apaga a entrada CERTA', async () => {
    const [coreSide, rendererSide] = MemoryIpcPort.createPair();
    // Núcleo original…
    let server = new IpcServer({
      epoch: 1,
      port: coreSide,
      tokenVerifier: { consume: () => false },
      identityStatus: { isLoaded: true },
    });
    const ipc = new IpcClient();
    ipc.attach(rendererSide);
    const primeira = ipc.waitForHello(1_000);
    server.sendHello('m', 1);
    await primeira;

    const recebidas: unknown[] = [];
    ipc.subscribe('voz', (d) => recebidas.push(d));
    await new Promise((r) => setTimeout(r, 0));

    // …reinicia: epoch novo no MESMO cabo, contadores do servidor do zero. O cliente
    // mantém os seus — é daqui que os dois mundos divergem.
    server = new IpcServer({
      epoch: 2,
      port: coreSide,
      tokenVerifier: { consume: () => false },
      identityStatus: { isLoaded: true },
    });
    const segunda = ipc.waitForHello(1_000);
    server.sendHello('m', 2);
    await segunda;
    // (o servidor antigo descarta tudo que chega com epoch 2, inclusive esta resposta)

    const localId = ipc.subscribe('voz', (d) => recebidas.push(d));
    await new Promise((r) => setTimeout(r, 0));
    server.emit('voz', { n: 1 });
    await new Promise((r) => setTimeout(r, 0));
    // A assinatura antiga pertencia ao servidor de epoch 1, que está inerte — só a nova
    // (localId 2, subId do servidor 1) recebe.
    assert.equal(recebidas.length, 1, 'a assinatura nova está viva');

    ipc.unsubscribe(localId);
    await new Promise((r) => setTimeout(r, 0));
    server.emit('voz', { n: 2 });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(
      recebidas.length,
      1,
      'a desinscrita não recebe mais — antes, o unsub com o localId apagava a entrada errada',
    );
  });

  it('unsub pedido antes do `subOk` sai quando o subId existir', async () => {
    const [coreSide, rendererSide] = MemoryIpcPort.createPair();
    const server = new IpcServer({
      epoch: 1,
      port: coreSide,
      tokenVerifier: { consume: () => false },
      identityStatus: { isLoaded: true },
    });
    const ipc = new IpcClient();
    ipc.attach(rendererSide);
    const hello = ipc.waitForHello(1_000);
    server.sendHello('m', 1);
    await hello;

    const recebidas: unknown[] = [];
    const localId = ipc.subscribe('voz', (d) => recebidas.push(d));
    // Sem esperar o `subOk` circular: o unsub entra na fila do pendente.
    ipc.unsubscribe(localId);
    await new Promise((r) => setTimeout(r, 0));
    server.emit('voz', { n: 1 });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(recebidas.length, 0, 'desinscrita não recebe nada');
  });
});
