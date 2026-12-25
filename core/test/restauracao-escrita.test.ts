/**
 * §5.5 × §11.4 — quem restaura a identidade volta a escrever na comunidade que hospeda, sem
 * reiniciar o app.
 *
 * O backup leva a semente da comunidade e não leva o log: ele volta dos membros, depois de a
 * comunidade já estar aberta. O que se afirma, pelo `bootCore` real e contra o `hypercore` de
 * verdade:
 * - enquanto o log não chegou, o host recusa com código retentável e não escreve nada;
 * - chegado o log, estrutura e mensagem funcionam na mesma sessão;
 * - o que foi escrito continua o log do membro, sem bifurcar, e o `fold` aplica tudo;
 * - com o log de um membro que parou antes dos outros, o host espera por quem falta, inclusive
 *   depois de reiniciar, e a mensagem escrita na espera não se perde.
 *
 * Os membros entram pela admissão do host e são réplicas de leitura do mesmo core, ligadas por
 * um stream com a chave de cada um — sem DHT.
 *
 * Os casos do `HostAdmission` sozinho cobrem o que o cenário inteiro não consegue parar no
 * meio: o log pela metade, e o log que anda dentro da janela do grupo.
 *
 * O core de anexos também volta vazio, e a comunidade restaurada já abre com outro: qual e por
 * quê está em `core-de-anexos.test.ts`.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import Hypercore from 'hypercore';
import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { IdentityManager } from '../src/l0/identity/index.ts';
import { FallbackKeystoreOracle, acceptInsecure } from '../src/l0/keystore/index.ts';
import { openCore, type CoreHandle } from '../src/l0/corestore/index.ts';
import { decodeHostRecord } from '../src/l1/opCodec/index.ts';
import type { DecisionState } from '../src/l1/fold/index.ts';
import { HostAdmission } from '../src/l2/communityHost/index.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { bootCore, type CoreRuntime } from '../src/composition/boot.ts';
import { silentLogger } from '../src/composition/logger.ts';
import { admissionSubmitPort, hostRecordSigner, wireHostRpc } from '../src/composition/ports.ts';
import { RpcServer } from '../src/l3/rpcServer/index.ts';
import { RpcClient } from '../src/l3/rpcClient/index.ts';
import { deriveInviteKeypair } from '../src/l2/invites/index.ts';
import { rpcPair, tempDir } from './helpers/composition.ts';
import { T0, genesis, joinProof, keypairFromSeed, makeRecord, type Keypair } from './helpers/world.ts';

type Fluxo = NodeJS.ReadWriteStream & { destroy(): void; on(ev: 'error', f: () => void): unknown };
type Resposta = { ok: boolean; data?: unknown; err?: { code: string } };

const DATA_KEY = Buffer.alloc(32, 91);
const FRASE = 'frase secreta 123';

/** Liga `x` ao core de um membro. O stream leva a chave dele, como a conexão do swarm leva. */
function ligar(x: CoreHandle, y: CoreHandle, chaveDeY?: Keypair): () => void {
  const criar = (Hypercore as unknown as { createProtocolStream(i: boolean, o?: { keyPair?: Keypair }): Fluxo })
    .createProtocolStream;
  const a = criar(true);
  const b = criar(false, chaveDeY === undefined ? {} : { keyPair: chaveDeY });
  a.on('error', () => {});
  b.on('error', () => {});
  a.pipe(b).pipe(a);
  x.replicate?.(a);
  y.replicate?.(b);
  return () => {
    a.destroy();
    b.destroy();
  };
}

async function ate(cond: () => boolean | Promise<boolean>, rotulo: string, ms = 20_000): Promise<void> {
  const limite = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > limite) assert.fail(`esperando: ${rotulo}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function temTudo(core: CoreHandle, n: number): Promise<boolean> {
  for (let i = 0; i < n; i++) if ((await core.get(i)) === null) return false;
  return core.length >= n;
}

/** Um computador: diretório, bancos, identidade e o núcleo inteiro. */
async function computador(rotulo: string, backup: Buffer | null, dirExistente?: string) {
  const dir = dirExistente ?? tempDir(`restauracao-${rotulo}`);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const view = openViewDb(path.join(dir, 'view.db'));
  const manager = new IdentityManager(dir, new FallbackKeystoreOracle(), manifest);
  if (dirExistente !== undefined) assert.equal(await manager.load(), true, 'a identidade reabre');
  else if (backup === null) await manager.create('Dona Raiz', 3);
  acceptInsecure(dir, 'rig');
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  let bundle = backup;
  const swarm = new Swarm();
  const relogio = { adianto: 0 };
  const runtime: CoreRuntime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm,
    now: () => Date.now() + relogio.adianto,
    dataKey: DATA_KEY,
    identity: () => manager.getKeyPair(),
    identityManager: manager,
    foldBuildId: 'restauracao-escrita',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    projectionWaitMs: 10_000,
    schedule: () => 0,
    cancel: () => {},
    logger: silentLogger(),
    saveFile: async ({ data }) => {
      bundle = data;
      return { ok: true };
    },
    readFile: async () => bundle,
  });
  const vivo = setInterval(() => {}, 5);
  const pendentes = new Map<number, (f: Resposta) => void>();
  let id = 1;
  rendererSide.onMessage((raw) => {
    const f = raw as Record<string, unknown>;
    if (f['t'] !== 'res') return;
    pendentes.get(f['id'] as number)?.(f as unknown as Resposta);
    pendentes.delete(f['id'] as number);
  });
  return {
    dir,
    manager,
    manifest,
    view,
    swarm,
    runtime,
    /** Anda o relógio e dá o giro que o laço de `outbox.flush` daria — o rig não tem laços. */
    passar(ms: number) {
      relogio.adianto += ms;
      runtime.girarConfirmacoes();
    },
    get bundle() {
      return bundle;
    },
    pedir: (cmd: string, arg: unknown) =>
      new Promise<Resposta>((resolve) => {
        const i = id++;
        pendentes.set(i, resolve);
        rendererSide.postMessage({ t: 'req', epoch: 1, id: i, cmd, arg, authToken: 'ok' });
      }),
    async fechar(manter = false) {
      clearInterval(vivo);
      await runtime.close().catch(() => {});
      view.close();
      manifest.close();
      if (!manter) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

type Computador = Awaited<ReturnType<typeof computador>>;

/** Uma pessoa que entrou na comunidade: a chave dela e a réplica que ela tem do log. */
type Membro = { readonly chave: Keypair; readonly hex: string; readonly core: CoreHandle; readonly dir: string };

/**
 * A comunidade criada, com história e dois membros; o computador do host se perde. A Bia parou
 * de receber antes: a última mensagem do host só chegou à Ana.
 */
async function perdido() {
  const antigo = await computador('antigo', null);
  try {
    const criada = await antigo.pedir('community.create', { name: 'Raiz', iconColor: 1 });
    assert.equal(criada.ok, true, JSON.stringify(criada));
    const { communityId, defaultChannelId } = criada.data as { communityId: string; defaultChannelId: string };
    const aberta = antigo.runtime.get(communityId)!;
    const categoryId = [...aberta.projector.ds.categories.keys()][0]!;
    assert.equal((await criarCanal(antigo, communityId, categoryId, 'antes')).ok, true, 'o host original escreve');
    assert.equal((await antigo.pedir('invite.create', { communityId, maxUses: 5 })).ok, true);
    const convite = deriveInviteKeypair(antigo.manifest.listInviteSecrets(communityId)[0]!.secret);

    const entrar = async (nome: string): Promise<Membro> => {
      const chave = keypairFromSeed(`restauracao-${nome}`);
      const registro = makeRecord(chave, {
        kind: 'member.join',
        author: chave,
        authorSeq: 1,
        communityId: aberta.core.key,
        ts: Date.now(),
        payload: {
          invitePublicKey: convite.publicKey,
          joinProof: joinProof(aberta.core.key, convite, chave.publicKey),
          displayName: nome,
          avatarColor: 1,
          blobsCoreKey: keypairFromSeed(`blobs-${nome}`).publicKey,
        },
      });
      const r = await aberta.host!.admission.submit(decodeHostRecord(registro)!.envelope);
      assert.equal(r.ok, true, JSON.stringify(r));
      const dir = tempDir(`restauracao-${nome}`);
      const core = await openCore(dir, aberta.core.key);
      core.download?.();
      return { chave, hex: chave.publicKey.toString('hex'), core, dir };
    };
    const receber = async (m: Membro): Promise<void> => {
      const desligar = ligar(aberta.core, m.core);
      await ate(() => temTudo(m.core, aberta.core.length), 'o membro ter o log inteiro');
      desligar();
    };

    const ana = await entrar('ana');
    const bia = await entrar('bia');
    assert.equal((await falar(antigo, communityId, defaultChannelId, 'para todos')).ok, true);
    await receber(bia);
    assert.equal((await falar(antigo, communityId, defaultChannelId, 'só a ana viu')).ok, true);
    await receber(ana);

    const exp = await antigo.pedir('identity.export', { passphrase: FRASE });
    assert.equal(exp.ok, true, JSON.stringify(exp));
    const anexosDoHost = Buffer.from(antigo.runtime.blobs.localCoreKey(communityId)!);
    return { communityId, defaultChannelId, categoryId, ana, bia, anexosDoHost, comprimento: aberta.core.length, backup: antigo.bundle! };
  } finally {
    await antigo.fechar();
  }
}

const criarCanal = (c: Computador, communityId: string, categoryId: string, name: string) =>
  c.pedir('channel.create', { communityId, categoryId, type: 0, name });

/** Manda a mensagem e dá o giro da fila que o laço de `outbox.flush` daria. */
async function falar(c: Computador, communityId: string, channelId: string, content: string): Promise<Resposta> {
  const r = await c.pedir('message.send', { communityId, channelId, content, mentions: [], clientRef: content });
  await c.runtime.get(communityId)!.outbox!.flush();
  return r;
}

const mensagens = (c: Computador, communityId: string): string[] =>
  (c.view.prepare('SELECT content FROM messages WHERE community_id = ? ORDER BY seq').all(communityId) as Array<{
    content: string;
  }>).map((m) => m.content);

async function restaurar(backup: Buffer): Promise<Computador> {
  const novo = await computador('novo', backup);
  const imp = await novo.pedir('identity.import', { passphrase: FRASE });
  assert.equal(imp.ok, true, JSON.stringify(imp));
  return novo;
}

async function descartar(...membros: readonly Membro[]): Promise<void> {
  for (const m of membros) {
    await m.core.close();
    fs.rmSync(m.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
}

describe('§5.5 × §11.4 — escrever depois de restaurar o backup, na mesma sessão', { timeout: 90_000 }, () => {
  it('sem o log, recusa e não escreve; com o log de volta, estrutura e mensagem funcionam', async () => {
    const p = await perdido();
    const novo = await restaurar(p.backup);
    const cabos: Array<() => void> = [];
    try {
      const aberta = novo.runtime.get(p.communityId)!;
      assert.equal(aberta.isHost, true);
      assert.equal(aberta.core.length, 0, 'o backup não leva o log');
      assert.equal(novo.runtime.hostStatus!.statusOf(p.communityId), 'connecting');
      const anexos = novo.runtime.blobs.localCoreKey(p.communityId);
      assert.ok(anexos !== null, 'dá para anexar sem reiniciar');
      assert.equal(anexos.equals(p.anexosDoHost), false, 'e não no core cujos blocos os membros já têm');

      // O pior caso: um membro reenvia a op de gênese, que todos têm no log e que é válida na
      // posição 0. Aceitá-la num log vazio escreveria por cima da história que os membros guardam.
      const genese = decodeHostRecord((await p.ana.core.get(0))!)!.envelope;
      const cedo = await aberta.host!.admission.submit(genese);
      assert.deepEqual(cedo, { ok: false, code: 'E_HOST_UNAVAILABLE' });
      assert.equal(aberta.core.length, 0, 'nada pode ser escrito num log que ainda não voltou');

      // O que o transporte faz ao anexar um par autorizado: replicar e pedir o log inteiro.
      aberta.core.download?.();
      for (const m of [p.ana, p.bia]) cabos.push(ligar(aberta.core, m.core, m.chave));
      await ate(() => aberta.projector.interpretedSeq === p.comprimento - 1, 'o log voltar');
      await ate(() => (novo.passar(0), !novo.runtime.logPorConfirmar(p.communityId)), 'os dois membros serem ouvidos');
      assert.equal(novo.runtime.hostStatus!.statusOf(p.communityId), 'online');

      const canal = await criarCanal(novo, p.communityId, p.categoryId, 'depois');
      assert.equal(canal.ok, true, JSON.stringify(canal));
      assert.equal((canal.data as { seq: number }).seq, p.comprimento, 'a escrita continua o log de onde ele parou');
      assert.equal((await falar(novo, p.communityId, p.defaultChannelId, 'voltei')).ok, true);
      await ate(() => aberta.projector.interpretedSeq === p.comprimento + 1, 'a mensagem entrar no log');
      assert.deepEqual(mensagens(novo, p.communityId), ['para todos', 'só a ana viu', 'voltei']);

      await ate(() => temTudo(p.ana.core, p.comprimento + 2), 'a ana receber o que foi escrito');
      assert.equal(novo.runtime.client.isForked(p.communityId), false);
    } finally {
      for (const desligar of cabos) desligar();
      await novo.fechar();
      await descartar(p.ana, p.bia);
    }
  });

  it('com o log de quem parou antes, espera por quem falta, e o que foi escrito na espera não se perde', async () => {
    const p = await perdido();
    let novo = await restaurar(p.backup);
    const cabos: Array<() => void> = [];
    try {
      const cid = p.communityId;
      const ouvirABia = async (): Promise<void> => {
        const { core, projector } = novo.runtime.get(cid)!;
        core.download?.();
        cabos.push(ligar(core, p.bia.core, p.bia.chave));
        await ate(() => (core.remotePeers?.() ?? []).some((x) => x.keyHex === p.bia.hex), 'a bia dizer o que tem');
        await ate(() => projector.interpretedSeq === p.comprimento - 2, 'chegar o log da bia');
        novo.passar(0);
      };
      const recusa = async (): Promise<void> => {
        assert.equal(novo.runtime.hostStatus!.statusOf(cid), 'connecting');
        assert.deepEqual(novo.swarm.listPeers(), [p.ana.hex], 'chama pela chave só quem falta ouvir');
        const canal = await criarCanal(novo, cid, p.categoryId, 'cedo');
        assert.equal(canal.err?.code, 'E_HOST_UNAVAILABLE');
        assert.equal(novo.runtime.get(cid)!.core.length, p.comprimento - 1, 'nada foi escrito');
      };
      await ouvirABia();
      await recusa();

      // O boot seguinte já acha um log aqui, e nada nele diz que falta o fim.
      const dir = novo.dir;
      await novo.fechar(true);
      novo = await computador('novo', p.backup, dir);
      await ouvirABia();
      await recusa();
      // O host já usou o número seguinte deste canal na mensagem que só a ana tem.
      assert.equal((await falar(novo, cid, p.defaultChannelId, 'escrita na espera')).ok, true);

      const aberta = novo.runtime.get(cid)!;
      cabos.push(ligar(aberta.core, p.ana.core, p.ana.chave));
      await ate(() => (novo.passar(0), !novo.runtime.logPorConfirmar(cid)), 'a ana ser ouvida');
      assert.equal(aberta.core.length, p.comprimento, 'o fim do log voltou antes de qualquer escrita');
      assert.equal(novo.runtime.hostStatus!.statusOf(cid), 'online');
      assert.deepEqual(novo.swarm.listPeers(), [], 'ninguém mais é chamado');

      await ate(async () => {
        novo.passar(1_000);
        await aberta.outbox!.flush();
        return mensagens(novo, cid).length === 3;
      }, 'a mensagem da espera sair da fila');
      assert.deepEqual(mensagens(novo, cid), ['para todos', 'só a ana viu', 'escrita na espera']);
      await ate(() => temTudo(p.ana.core, p.comprimento + 1), 'a ana receber');
      assert.equal(novo.runtime.client.isForked(cid), false);
    } finally {
      for (const desligar of cabos) desligar();
      await novo.fechar();
      await descartar(p.ana, p.bia);
    }
  });

  it('quem falta não volta: passado o prazo, a comunidade volta a escrever', async () => {
    const p = await perdido();
    const novo = await restaurar(p.backup);
    const cabos: Array<() => void> = [];
    try {
      const { core, projector } = novo.runtime.get(p.communityId)!;
      core.download?.();
      cabos.push(ligar(core, p.bia.core, p.bia.chave));
      await ate(() => projector.interpretedSeq === p.comprimento - 2, 'chegar o log da bia');
      await ate(() => (core.remotePeers?.() ?? []).some((x) => x.keyHex === p.bia.hex), 'a bia dizer o que tem');
      novo.passar(0);
      novo.passar(novo.runtime.config.hostRestoreWaitMs - 5_000);
      assert.equal(novo.runtime.logPorConfirmar(p.communityId), true);
      novo.passar(5_000);
      assert.equal(novo.runtime.logPorConfirmar(p.communityId), false);
      assert.equal((await criarCanal(novo, p.communityId, p.categoryId, 'depois')).ok, true);
    } finally {
      for (const desligar of cabos) desligar();
      await novo.fechar();
      await descartar(p.ana, p.bia);
    }
  });

  it('§18.9 — escolher ficar com esta cópia também encerra a espera', async () => {
    const p = await perdido();
    const novo = await restaurar(p.backup);
    const cabos: Array<() => void> = [];
    try {
      const { core, projector } = novo.runtime.get(p.communityId)!;
      core.download?.();
      cabos.push(ligar(core, p.bia.core, p.bia.chave));
      await ate(() => projector.interpretedSeq === p.comprimento - 2, 'chegar o log da bia');
      // Outro computador com a mesma identidade escreveu enquanto este esperava.
      novo.manifest.marcarBifurcada(p.communityId, Date.now());
      novo.runtime.client.markForked(p.communityId);
      assert.equal(novo.runtime.logPorConfirmar(p.communityId), true);
      assert.equal((await novo.pedir('community.keepCopy', { communityId: p.communityId })).ok, true);
      assert.equal(novo.runtime.hostStatus!.statusOf(p.communityId), 'online');
      assert.equal((await criarCanal(novo, p.communityId, p.categoryId, 'depois')).ok, true);
    } finally {
      for (const desligar of cabos) desligar();
      await novo.fechar();
      await descartar(p.ana, p.bia);
    }
  });
});

describe('§11.4 — a admissão decide na cabeça do log, ou não decide', () => {
  const INDISPONIVEL = { ok: false, code: 'E_HOST_UNAVAILABLE' } as const;

  /** Um host cujo log cresce por fora da admissão, como cresce por replicação. */
  function rig(opts: { readonly groupWindowMs?: number } = {}) {
    const g = genesis();
    const inicial = g.world.state;
    let comprimento = g.world.seq;
    let projetado: DecisionState = inicial;
    const escritos: Uint8Array[] = [];
    const admission = new HostAdmission({
      core: {
        get length() {
          return comprimento;
        },
        append: async (blocos) => {
          escritos.push(...blocos);
          comprimento += blocos.length;
        },
      },
      state: inicial,
      projetado: () => projetado,
      now: () => T0 + 1_000,
      groupWindowMs: opts.groupWindowMs ?? 0,
      makeHostRecord: hostRecordSigner(g.world.core.secretKey),
    });
    const envelope = (authorSeq: number, channelId = g.channelId): Buffer =>
      decodeHostRecord(
        makeRecord(g.world.core, {
          kind: 'message.send',
          author: g.founder,
          authorSeq,
          hostTs: T0 + 1_000,
          payload: { channelId, content: `m-${authorSeq}`, mentions: [] },
        }),
      )!.envelope;
    return {
      admission,
      escritos,
      envelope,
      cabeca: inicial.interpretedSeq,
      /** O par anunciou `n` blocos a mais; ainda não foram interpretados. */
      anunciar: (n: number) => {
        comprimento += n;
      },
      /** O projector alcançou a cabeça. */
      projetar: () => {
        projetado = { ...inicial, interpretedSeq: comprimento - 1 };
      },
    };
  }

  it('com blocos anunciados e ainda não interpretados, recusa; alcançada a cabeça, numera a partir dela', async () => {
    const r = rig();
    r.anunciar(3);
    assert.deepEqual(await r.admission.submit(r.envelope(1)), INDISPONIVEL);
    // Um canal criado nos blocos que faltam: `E_CHANNEL_NOT_FOUND` seria terminal, e a fila de
    // quem escreveu descartaria a mensagem como se o canal tivesse sido excluído (§11.7).
    assert.deepEqual(await r.admission.submit(r.envelope(1, 'canal-que-ainda-nao-chegou')), INDISPONIVEL);
    assert.equal(r.escritos.length, 0);

    r.projetar();
    const aceita = await r.admission.submit(r.envelope(1));
    assert.equal(aceita.ok && aceita.seq, r.cabeca + 4);
    // A seguinte usa o estado da própria admissão: o projector ainda não viu a escrita acima.
    const seguinte = await r.admission.submit(r.envelope(2));
    assert.equal(seguinte.ok && seguinte.seq, r.cabeca + 5);
  });

  it('uma recusa não prende a admissão no estado de antes de o log andar', async () => {
    const r = rig();
    assert.equal((await r.admission.submit(new Uint8Array(8))).ok, false);
    r.anunciar(2);
    r.projetar();
    const aceita = await r.admission.submit(r.envelope(1));
    assert.equal(aceita.ok && aceita.seq, r.cabeca + 3);
  });

  it('se o log anda dentro da janela do grupo, nada é escrito e quem mandou tenta de novo', async () => {
    const r = rig({ groupWindowMs: 30 });
    const vivo = setInterval(() => {}, 5);
    try {
      const pendente = r.admission.submit(r.envelope(1));
      await new Promise((ok) => setTimeout(ok, 5));
      r.anunciar(1);
      assert.deepEqual(await pendente, INDISPONIVEL);
      assert.equal(r.escritos.length, 0);
      r.projetar();
      const denovo = await r.admission.submit(r.envelope(1));
      assert.equal(denovo.ok && denovo.seq, r.cabeca + 2);
    } finally {
      clearInterval(vivo);
    }
  });

  it('§11.9 — o log que termina de voltar no meio do lote não deixa o segundo item passar na frente', async () => {
    // Recusa o primeiro e aceitaria o segundo: é o log terminando de voltar entre os dois.
    const submissor = () => {
      let n = 0;
      return {
        submit: async () => (n++ === 0 ? INDISPONIVEL : ({ ok: true, seq: 9, hostTs: T0 } as const)),
        vezes: () => n,
      };
    };
    const local = submissor();
    const lote = [Buffer.from('a'), Buffer.from('b'), Buffer.from('c')];
    assert.deepEqual(await admissionSubmitPort(local)(lote), [
      INDISPONIVEL,
      { ok: false, code: 'E_NOT_ATTEMPTED' },
      { ok: false, code: 'E_NOT_ATTEMPTED' },
    ]);
    assert.equal(local.vezes(), 1);

    const remoto = submissor();
    const [ladoHost, ladoMembro] = rpcPair();
    const server = new RpcServer({ protocol: 'community', transport: ladoHost });
    wireHostRpc(server, {
      admission: remoto,
      hello: { hostVersion: 'x', opVersion: 1, coreLength: 0, memberCount: 2, capabilities: [] },
    });
    const cliente = new RpcClient({ protocol: 'community', transport: ladoMembro, role: 'member' });
    const corpo = Buffer.from(JSON.stringify({ envelopes: lote.map((e) => e.toString('base64')) }), 'utf8');
    const resposta = await cliente.call('submitOps', new Uint8Array(corpo));
    assert.ok(resposta.ok);
    assert.deepEqual(JSON.parse(Buffer.from(resposta.body).toString('utf8')), [
      { index: 0, ...INDISPONIVEL },
      { index: 1, ok: false, code: 'E_NOT_ATTEMPTED' },
      { index: 2, ok: false, code: 'E_NOT_ATTEMPTED' },
    ]);
    assert.equal(remoto.vezes(), 1);
  });
});
