// §31.13 — a saída de `desynced`, com dois núcleos de produto na DHT de verdade (B57, §103.1).
//
// `direct-messages.test.ts` prova a política com cores de memória: a ordem entre recompor e
// appendar, e o que cada desfecho faz com a marca. O que ele não pode provar é o que o
// `hypercore` faz quando o core próprio reabre mais curto e encontra o par — e é disso que a
// saída depende. `ACHADO-G14-01` mediu em `hypercore@11.35.2`, num harness; o núcleo usa o
// 11.35.1, e o resultado do gate vale para a versão que ele registrou, não em geral. Aqui a
// medida é a do produto: `bootCore`, o canal `p2p-dm/1`, o transporte real.
//
// A perda local é a de §31.13: o core próprio reabre mais curto, o `view.db` volta a uma cópia
// antiga, e o `manifest.db` — que é `FULL` e guarda o `self_high_water` antes de cada append —
// não volta. O core curto é feito como o G14 o fez: armazenamento novo, a mesma chave, o mesmo
// prefixo byte a byte. Copiar o diretório não serve: o `hypercore-storage` amarra o
// armazenamento ao inode (`device-file`) e recusa abrir a cópia — é a proteção dele contra
// duas cópias escrevendo o mesmo core, e uma queda de energia não muda o inode.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import createTestnet from 'hyperdht/testnet.js';

import {
  comprimentosDosPares,
  deriveDmCoreKeyPair,
  type CoreHandle,
} from '../src/l0/corestore/index.ts';
import { Loja } from '../src/l0/corestore/loja.ts';
import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { HyperswarmBackend } from '../src/l0/swarm/hyperswarm.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { bootCore, type CoreRuntime } from '../src/composition/boot.ts';
import { startCommunityTransport } from '../src/composition/transport.ts';
import { recomporDoPar } from '../src/composition/dmRuntime.ts';
import { dmConversationKey } from '../src/l1/dmCodec/index.ts';
import { tempDir } from './helpers/composition.ts';
import { T0, keypairFromSeed } from './helpers/world.ts';

const DATA_KEY = Buffer.alloc(32, 5);

type Bootstrap = ReadonlyArray<{ readonly host: string; readonly port: number }>;

type No = {
  readonly runtime: CoreRuntime;
  request(cmd: string, arg: unknown): Promise<{ ok: boolean; code: string | null }>;
  fechar(): Promise<void>;
};

/** Um nó de produto sobre um diretório que sobrevive ao fechamento — é o que deixa reiniciar. */
async function no(opts: {
  readonly dir: string;
  readonly bootstrap: Bootstrap;
  readonly identity: { publicKey: Buffer; secretKey: Buffer };
  readonly displayName: string;
}): Promise<No> {
  const manifest = new ManifestDb(path.join(opts.dir, 'manifest.db'));
  const view = openViewDb(path.join(opts.dir, 'view.db'));
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const backend = new HyperswarmBackend({ bootstrap: opts.bootstrap, keyPair: opts.identity });
  const swarm = new Swarm({ backend });
  const runtime = await bootCore({
    dataDir: opts.dir,
    manifest,
    view,
    swarm,
    dataKey: DATA_KEY,
    identity: () => opts.identity,
    identityProfile: () => ({ displayName: opts.displayName, avatarColor: 3 }),
    foldBuildId: 'dm-desynced',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    logger: undefined,
    now: Date.now,
    schedule: () => 0,
    cancel: () => {},
  });
  // O boot devolve o controle antes de abrir todas as conversas.
  for (const row of manifest.listDmConversations()) await runtime.dm!.dm.garante(row.conversation_id);
  const transport = startCommunityTransport({ runtime, swarm });
  let proximo = 0;
  return {
    runtime,
    async request(cmd, arg) {
      const id = ++proximo;
      const resposta = new Promise<{ ok: boolean; code: string | null }>((resolve) => {
        rendererSide.onMessage((frame) => {
          if (frame.t === 'res' && frame.id === id) resolve({ ok: frame.ok, code: frame.err?.code ?? null });
        });
      });
      rendererSide.postMessage({ t: 'req', epoch: 1, id, cmd, arg, authToken: 'ok' });
      return await resposta;
    },
    async fechar() {
      await transport.stop();
      await runtime.close();
      view.close();
      manifest.close();
      await backend.destroy();
    },
  };
}

async function ate(cond: () => boolean, msg: string, timeoutMs = 30_000): Promise<void> {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`${msg} (esperou ${timeoutMs} ms)`);
}

function conteudos(n: No, conversationId: string): string[] {
  return n.runtime.dm!.queries.messages({ conversationId }).messages.map((m) => m.content ?? '');
}

/** O `view.db` e o que o SQLite deixa ao lado dele. */
function arquivosDaView(dir: string): string[] {
  return fs.readdirSync(dir).filter((f) => f.startsWith('view.db'));
}

/** Um core que só responde o que `recomporDoPar` lê: o comprimento e o que os pares disseram. */
function coreFalso(o: { length: number; pares?: () => number[] }): CoreHandle & { length: number } {
  const c = {
    key: Buffer.alloc(32),
    length: o.length,
    get: () => Promise.resolve(null),
    onAppend: () => () => {},
    close: () => Promise.resolve(),
    ...(o.pares === undefined ? {} : { remoteLengths: o.pares }),
  };
  return c;
}

describe('§31.13 — o que a saída de `desynced` conclui do que o par disse (B57, §103.1)', () => {
  const rapido = { esperaMs: 300, passoMs: 10, parado: () => false };

  it('a árvore voltou ao que o par tem, e isso cobre a marca: `restaurado`', async () => {
    const core = coreFalso({ length: 3, pares: () => [8] });
    setTimeout(() => (core.length = 8), 30); // a atualização assinada chega depois do `sync`
    assert.deepEqual(await recomporDoPar({ ...rapido, core, alvo: 8 }), { resultado: 'restaurado' });
  });

  it('o par tem menos do que a marca, e a árvore chegou ao que ele tem: `inexistente`', async () => {
    const core = coreFalso({ length: 5, pares: () => [5] });
    // Concluído o contato, não há o que esperar: a resposta vem antes do prazo.
    const t0 = performance.now();
    assert.deepEqual(await recomporDoPar({ ...rapido, esperaMs: 60_000, core, alvo: 6 }), { resultado: 'inexistente' });
    assert.ok(performance.now() - t0 < 1_000, 'esperou o prazo inteiro depois do contato');
    // O par atrás de mim também não tem o que falta: ninguém tem.
    const adiante = coreFalso({ length: 5, pares: () => [3] });
    assert.deepEqual(await recomporDoPar({ ...rapido, core: adiante, alvo: 6 }), { resultado: 'inexistente' });
  });

  it('o par disse ter mais do que chegou: `indisponivel`, NUNCA `inexistente`', async () => {
    // Concluir `inexistente` aqui baixaria a marca para 3 e o próximo append iria para o índice
    // 3, que o par tem com outro conteúdo: o fork de `ACHADO-G14-02`.
    const core = coreFalso({ length: 3, pares: () => [8] });
    assert.deepEqual(await recomporDoPar({ ...rapido, core, alvo: 8 }), { resultado: 'indisponivel' });
  });

  it('com mais de um par, vale o que tem mais', async () => {
    const core = coreFalso({ length: 5, pares: () => [5, 8] });
    assert.deepEqual(await recomporDoPar({ ...rapido, core, alvo: 6 }), { resultado: 'indisponivel' });
  });

  it('sem par nenhum no prazo, ou sem como perguntar: `indisponivel`', async () => {
    assert.deepEqual(
      await recomporDoPar({ ...rapido, core: coreFalso({ length: 3, pares: () => [] }), alvo: 4 }),
      { resultado: 'indisponivel' },
    );
    assert.deepEqual(await recomporDoPar({ ...rapido, core: coreFalso({ length: 3 }), alvo: 4 }), {
      resultado: 'indisponivel',
    });
  });

  it('o par que só chega depois de um tempo ainda conta, dentro do prazo', async () => {
    let pares: number[] = [];
    setTimeout(() => (pares = [4]), 50);
    const core = coreFalso({ length: 4, pares: () => pares });
    assert.deepEqual(await recomporDoPar({ ...rapido, core, alvo: 4 }), { resultado: 'restaurado' });
  });

  it('fechando o núcleo, para de esperar', async () => {
    const t0 = performance.now();
    const r = await recomporDoPar({
      core: coreFalso({ length: 3, pares: () => [] }),
      alvo: 4,
      parado: () => true,
      esperaMs: 60_000,
      passoMs: 10,
    });
    assert.deepEqual(r, { resultado: 'indisponivel' });
    assert.ok(performance.now() - t0 < 1_000, 'esperou o prazo inteiro com o núcleo fechando');
  });
});

describe('§31.13 — `remoteLengths`: só conta quem já disse o que tem (B57, §103.1)', () => {
  const par = (o: Partial<{ remoteSynced: boolean; remoteFork: number; remoteLength: number }>) => ({
    remoteSynced: true,
    remoteFork: 0,
    remoteLength: 8,
    ...o,
  });

  it('o par cujo canal abriu e que ainda não mandou `sync` não conta', () => {
    // Ele está na lista do replicator com `remoteLength` zero. Contá-lo seria ler "o par não
    // tem nada" de quem não disse nada, e a saída concluiria `inexistente`.
    assert.deepEqual(comprimentosDosPares({ closed: false, fork: 0, peers: [par({ remoteSynced: false, remoteLength: 0 })] }), []);
    assert.deepEqual(comprimentosDosPares({ closed: false, fork: 0, peers: [par({}), par({ remoteLength: 5 })] }), [8, 5]);
  });

  it('o par em outra fork não se compara, e o core fechado não tem par', () => {
    assert.deepEqual(comprimentosDosPares({ closed: false, fork: 0, peers: [par({ remoteFork: 1 })] }), []);
    assert.deepEqual(comprimentosDosPares({ closed: true, fork: 0, peers: [par({})] }), []);
  });
});

describe('§31.13 — a saída de `desynced` na DHT real (B57, §103.1)', { timeout: 300_000 }, () => {
  const ana = keypairFromSeed('ana-dm-desynced');
  const bea = keypairFromSeed('bea-dm-desynced');
  const conversationId = dmConversationKey(ana.publicKey, bea.publicKey)!.toString('hex');

  const dirAna = tempDir('desynced-ana');
  const dirBea = tempDir('desynced-bea');
  const copia = tempDir('desynced-copia');
  const registros = path.join(dirAna, 'cores', 'dm', 'registros');

  let testnet: Awaited<ReturnType<typeof createTestnet>> | null = null;
  let nA: No | null = null;
  let nB: No | null = null;

  const abrirAna = async (): Promise<No> =>
    (nA = await no({ dir: dirAna, bootstrap: testnet!.bootstrap, identity: ana, displayName: 'Ana' }));
  const abrirBea = async (): Promise<No> =>
    (nB = await no({ dir: dirBea, bootstrap: testnet!.bootstrap, identity: bea, displayName: 'Bea' }));
  const fecharAna = async (): Promise<void> => {
    await nA?.fechar();
    nA = null;
  };
  const fecharBea = async (): Promise<void> => {
    await nB?.fechar();
    nB = null;
  };

  after(async () => {
    await fecharAna();
    await fecharBea();
    await testnet?.destroy();
    for (const d of [dirAna, dirBea, copia]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  });

  it('o core encurtado volta pelo par, as mensagens perdidas reaparecem e a escrita seguinte não bifurca', async () => {
    testnet = await createTestnet(3);
    let b = await abrirBea();
    let a = await abrirAna();

    assert.equal((await a.runtime.dm!.dm.abrir(bea.publicKey)).ok, true);
    await a.runtime.dm!.escrever(conversationId, 'dm.message', { content: 'm1' });
    await ate(() => b.runtime.dm!.dm.conversa(conversationId)?.state === 'pending-in', 'o pedido não chegou a Bea');
    assert.equal((await b.runtime.dm!.dm.aceitar(conversationId)).ok, true);
    await ate(() => conteudos(b, conversationId).includes('m1'), 'm1 não chegou a Bea');

    // A cópia antiga: o prefixo do core próprio e a projeção de Ana como estavam depois de m1.
    const antes = a.runtime.dm!.dm.coreDe(conversationId)!;
    const prefixo: Uint8Array[] = [];
    for (let i = 0; i < antes.length; i++) prefixo.push((await antes.get(i))!);
    await fecharAna();
    for (const f of arquivosDaView(dirAna)) fs.copyFileSync(path.join(dirAna, f), path.join(copia, f));

    a = await abrirAna();
    await a.runtime.dm!.escrever(conversationId, 'dm.message', { content: 'm2' });
    await a.runtime.dm!.escrever(conversationId, 'dm.message', { content: 'm3' });
    await ate(() => conteudos(b, conversationId).includes('m3'), 'm3 não chegou a Bea');
    const comprimento = a.runtime.dm!.dm.coreDe(conversationId)!.length;
    const marca = a.runtime.dm!.dm.conversa(conversationId)!.self_high_water;
    assert.equal(marca, comprimento);

    // A perda: o disco de Ana volta à cópia; o manifesto, não.
    await fecharAna();
    await fecharBea();
    const loja = new Loja(registros, 'mensagens');
    try {
      const par = deriveDmCoreKeyPair(ana.secretKey.subarray(0, 32), Buffer.from(conversationId, 'hex'));
      await loja.apaga(par.publicKey);
      const curto = await loja.abre({ key: par.publicKey, par, dono: conversationId + '/self' });
      await curto.append(prefixo);
      await curto.close();
    } finally { await loja.close(); }
    for (const f of arquivosDaView(dirAna)) fs.rmSync(path.join(dirAna, f));
    for (const f of arquivosDaView(copia)) fs.copyFileSync(path.join(copia, f), path.join(dirAna, f));

    a = await abrirAna();
    const proprio = a.runtime.dm!.dm.coreDe(conversationId)!;
    assert.ok(proprio.length < marca, `o core não reabriu encurtado (${proprio.length} de ${marca})`);
    assert.equal(a.runtime.dm!.dm.sync(conversationId), 'desynced');
    assert.deepEqual(conteudos(a, conversationId).filter((c) => c !== ''), ['m1'], 'a projeção não voltou à cópia');
    await assert.rejects(
      a.runtime.dm!.escrever(conversationId, 'dm.message', { content: 'cedo demais' }),
      (e: { code?: string }) => e.code === 'E_DM_FORKED',
    );

    // Sem o par não há de onde recompor, e a conversa espera.
    await new Promise((r) => setTimeout(r, 1_000));
    assert.equal(a.runtime.dm!.dm.sync(conversationId), 'desynced');

    let conflitos = 0;
    proprio.onConflict?.(() => conflitos++);
    b = await abrirBea();
    b.runtime.dm!.dm.coreDoPar(conversationId)?.onConflict?.(() => conflitos++);

    await ate(() => a.runtime.dm!.dm.sync(conversationId) !== 'desynced', 'Ana não saiu de `desynced` no contato com Bea', 60_000);
    assert.ok(proprio.length >= marca, `a árvore não voltou (${proprio.length} de ${marca})`);
    assert.equal(a.runtime.dm!.dm.conversa(conversationId)!.self_high_water, marca, '`restaurado` não mexe na marca');

    // Os blocos vêm depois da árvore, e a projeção os pega.
    await ate(
      () => ['m2', 'm3'].every((c) => conteudos(a, conversationId).includes(c)),
      `as mensagens perdidas não reapareceram para Ana: ${JSON.stringify(conteudos(a, conversationId))}`,
    );

    await a.runtime.dm!.escrever(conversationId, 'dm.message', { content: 'm4' });
    await ate(() => conteudos(b, conversationId).includes('m4'), 'm4 não chegou a Bea');
    assert.equal(proprio.length, marca + 1, 'm4 não entrou logo depois do que Bea tinha');
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(conflitos, 0, 'a escrita depois da recomposição bifurcou');
    assert.notEqual(a.runtime.dm!.dm.sync(conversationId), 'forked');
  });

  it('o append que não chegou a existir (`ACHADO-G14-05`): a marca desce no contato e a escrita segue', async () => {
    // O `SIGKILL` entre gravar a marca e appendar: a marca sobe, o bloco nunca existe, e
    // ninguém o tem — nem Bea.
    await fecharAna();
    await fecharBea();
    const manifesto = new ManifestDb(path.join(dirAna, 'manifest.db'));
    const comprimento = manifesto.getDmConversation(conversationId)!.self_high_water;
    manifesto.raiseDmSelfHighWater(conversationId, comprimento + 1);
    manifesto.close();

    const a = await abrirAna();
    const proprio = a.runtime.dm!.dm.coreDe(conversationId)!;
    assert.equal(proprio.length, comprimento);
    assert.equal(a.runtime.dm!.dm.sync(conversationId), 'desynced');

    let conflitos = 0;
    proprio.onConflict?.(() => conflitos++);
    const b = await abrirBea();
    b.runtime.dm!.dm.coreDoPar(conversationId)?.onConflict?.(() => conflitos++);

    await ate(() => a.runtime.dm!.dm.sync(conversationId) !== 'desynced', 'Ana não saiu de `desynced` no contato com Bea', 60_000);
    assert.equal(
      a.runtime.dm!.dm.conversa(conversationId)!.self_high_water,
      comprimento,
      'a marca especulativa não desceu para o que o core tem',
    );

    await a.runtime.dm!.escrever(conversationId, 'dm.message', { content: 'm5' });
    await ate(() => conteudos(b, conversationId).includes('m5'), 'm5 não chegou a Bea');
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(conflitos, 0);
  });
  it('na conversa esquecida e retomada, a recomposição não pede de volta o que foi esquecido (§31.19)', async () => {
    let a = nA!;
    let b = nB!;
    const esqueceu = await a.request('dm.forget', { conversationId });
    assert.equal(esqueceu.ok, true, `dm.forget recusou: ${String(esqueceu.code)}`);
    const esquecidoAte = a.runtime.dm!.dm.conversa(conversationId)!.forgotten_self_length!;
    assert.ok(esquecidoAte > 1);

    // Bea escreve de novo, por uma conexão nova: para Ana é um pedido (§31.9, B78).
    await fecharBea();
    b = await abrirBea();
    await b.runtime.dm!.escrever(conversationId, 'dm.message', { content: 'voltei' });
    await ate(() => a.runtime.dm!.dm.conversa(conversationId)?.state === 'pending-in', 'o recontato de Bea não chegou');
    assert.equal((await a.runtime.dm!.dm.aceitar(conversationId)).ok, true);
    await ate(() => a.runtime.dm!.dm.sync(conversationId) !== 'desynced', 'a conversa retomada ainda não recompôs o registro');
    await a.runtime.dm!.escrever(conversationId, 'dm.message', { content: 'm6' });
    await ate(() => conteudos(b, conversationId).includes('m6'), 'm6 não chegou a Bea');

    // O append que não landou, de novo, agora numa conversa retomada.
    await fecharAna();
    await fecharBea();
    const manifesto = new ManifestDb(path.join(dirAna, 'manifest.db'));
    const comprimento = manifesto.getDmConversation(conversationId)!.self_high_water;
    manifesto.raiseDmSelfHighWater(conversationId, comprimento + 1);
    manifesto.close();

    a = await abrirAna();
    assert.equal(a.runtime.dm!.dm.sync(conversationId), 'desynced');
    b = await abrirBea();
    await ate(() => a.runtime.dm!.dm.sync(conversationId) !== 'desynced', 'Ana não saiu de `desynced` na conversa retomada', 60_000);

    // Bea tem o core de Ana inteiro. Pedir os blocos a partir do zero os traria de volta ao
    // disco de quem mandou esquecê-los; o pedido parte da marca de esquecimento.
    await a.runtime.dm!.escrever(conversationId, 'dm.message', { content: 'm7' });
    await ate(() => conteudos(b, conversationId).includes('m7'), 'm7 não chegou a Bea');
    await new Promise((r) => setTimeout(r, 1_500));
    const proprio = a.runtime.dm!.dm.coreDe(conversationId)!;
    // O bloco zero identifica o registro (dm.hello). Só os seguintes carregam conteúdo.
    assert.ok(await proprio.get(0));
    for (let i = 1; i < esquecidoAte; i++) {
      assert.equal(await proprio.get(i), null, `o bloco ${i}, esquecido, voltou ao disco`);
    }
    assert.ok(!conteudos(a, conversationId).includes('m1'), 'a conversa esquecida voltou à tela');
  });
});
