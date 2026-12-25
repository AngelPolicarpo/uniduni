/**
 * §31.13 e §31.14 × §5.5 (emenda de 2026-12-25) — a conversa direta de quem restaurou o backup.
 *
 * O backup leva a identidade e não leva as conversas. A chave do log e a do core de anexos são
 * derivadas (§31.3), então o computador novo reabre os **mesmos** cores, vazios, enquanto o par
 * tem os antigos: escrever antes de saber disso repete índices que ele já tem. O que se afirma,
 * com dois núcleos de produto, o backup de verdade e o transporte real:
 * - com o par fora, nada se escreve, nem depois de reiniciar; no contato o histórico volta e a
 *   escrita segue dele, sem bifurcar;
 * - o anexo novo cai depois dos antigos, e o par o baixa, tendo ou não baixado os de antes;
 * - com um par que não mostra o que tem dos meus anexos (é o que a 1.8.0 faz depois de reiniciar),
 *   o texto segue e o anexo é recusado antes da caixa de arquivo;
 * - a conversa com quem nunca falou comigo só espera o contato, e nasce inteira.
 *
 * A ordem entre a marca, o `dm.hello` e a escrita, com a queda no meio de cada passo, está em
 * `direct-messages.test.ts`, com cores em memória.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import Database from 'better-sqlite3';
import createTestnet from 'hyperdht/testnet.js';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { HyperswarmBackend } from '../src/l0/swarm/hyperswarm.ts';
import { IdentityManager } from '../src/l0/identity/index.ts';
import { FallbackKeystoreOracle, acceptInsecure } from '../src/l0/keystore/index.ts';
import { BlobManager, type BlobsReaderPort, type BlobsWriterPort } from '../src/l2/blobs/index.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { bootCore } from '../src/composition/boot.ts';
import { silentLogger } from '../src/composition/logger.ts';
import { startCommunityTransport } from '../src/composition/transport.ts';
import { tempDir } from './helpers/composition.ts';

const pastas: string[] = [];
/** Cada núcleo é um banco e um diretório de cores: sem apagar, cada execução encheria o disco. */
function pasta(nome: string): string {
  const dir = tempDir(nome);
  pastas.push(dir);
  return dir;
}
after(() => {
  for (const d of pastas) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
});

const DATA_KEY = Buffer.alloc(32, 47);
const FRASE = 'frase secreta 123';

type Resposta = { readonly ok: boolean; readonly code: string | null; readonly data: Record<string, unknown> };
type Bootstrap = ReadonlyArray<{ readonly host: string; readonly port: number }>;
type Anexo = { readonly blobsCoreKey: string; readonly blobId: { readonly blockOffset: number }; readonly hash: string; readonly name: string };

async function ate(cond: () => boolean, rotulo: string, ms = 40_000): Promise<void> {
  const limite = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > limite) assert.fail(`esperando: ${rotulo}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}

/** Um computador: diretório, identidade (nova, do backup ou a que já estava aqui) e o núcleo. */
async function computador(o: { nome: string; bootstrap: Bootstrap; backup?: Buffer; dir?: string; corLivre?: number }) {
  const dir = o.dir ?? pasta(`dm-restauracao-${o.nome}`);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const view = openViewDb(path.join(dir, 'view.db'));
  const manager = new IdentityManager(dir, new FallbackKeystoreOracle(), manifest);
  acceptInsecure(dir, 'rig');
  if (o.dir !== undefined) assert.equal(await manager.load(), true, 'a identidade reabre');
  else if (o.backup === undefined) await manager.create(o.nome, 3, undefined, DATA_KEY);
  if (o.corLivre !== undefined) manager.updateProfile({ avatarRgb: o.corLivre });
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const swarm = new Swarm();
  let bundle = o.backup ?? null;
  let arquivo = '';
  let caixas = 0;
  const runtime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm,
    dataKey: DATA_KEY,
    identity: () => manager.getKeyPair(),
    identityManager: manager,
    identityProfile: () => {
      const r = manager.record;
      return r === null ? null : { displayName: r.displayName, avatarColor: r.avatarColor };
    },
    foldBuildId: 'dm-restauracao',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    schedule: () => 0,
    cancel: () => {},
    logger: silentLogger(),
    saveFile: async ({ data }) => {
      bundle = data;
      return { ok: true };
    },
    readFile: async () => bundle,
    pickFile: () => {
      caixas++;
      return { path: arquivo, sizeBytes: fs.statSync(arquivo).size };
    },
  });
  const pendentes = new Map<number, (r: Resposta) => void>();
  let id = 0;
  rendererSide.onMessage((raw) => {
    const f = raw as unknown as { t: string; id: number; ok: boolean; data?: unknown; err?: { code?: string } };
    if (f.t !== 'res') return;
    pendentes.get(f.id)?.({ ok: f.ok, code: f.err?.code ?? null, data: (f.data ?? {}) as Record<string, unknown> });
    pendentes.delete(f.id);
  });
  const pedir = async (cmd: string, arg: unknown): Promise<Resposta> =>
    await new Promise((resolve) => {
      const n = ++id;
      pendentes.set(n, resolve);
      rendererSide.postMessage({ t: 'req', epoch: 1, id: n, cmd, arg, authToken: 'ok' });
    });
  if (o.backup !== undefined) assert.equal((await pedir('identity.import', { passphrase: FRASE })).ok, true);
  const chaves = manager.getKeyPair()!;
  const backend = new HyperswarmBackend({ bootstrap: o.bootstrap, keyPair: chaves });
  swarm.attachBackend(backend);
  // Sem esperar o `flush`: com o par fora do ar, ele só volta quando a tentativa de conexão desiste.
  const transport = startCommunityTransport({ runtime, swarm });

  const conversa = (cid: string) => manifest.getDmConversation(cid);
  return {
    dir,
    manifest,
    view,
    runtime,
    pedir,
    chave: chaves.publicKey,
    conversa,
    caixas: () => caixas,
    textos: (cid: string): string[] => runtime.dm!.queries.messages({ conversationId: cid }).messages.map((m) => m.content ?? ''),
    escrever: async (cid: string, content: string, extra: Record<string, unknown> = {}): Promise<string | null> =>
      (await pedir('dm.send', { conversationId: cid, content, ...extra })).code,
    /** O caminho da tela: caixa de arquivo, preparo e mensagem. Devolve o anexo, ou o código. */
    async anexar(cid: string, nome: string, bytes: number): Promise<Anexo | string> {
      arquivo = path.join(dir, nome);
      fs.writeFileSync(arquivo, Buffer.alloc(200_000, bytes));
      const pego = await pedir('file.pickForAttachment', { communityId: cid });
      if (!pego.ok) return pego.code!;
      const pronto = await pedir('blob.stage', { ticketId: pego.data['ticketId'] });
      if (!pronto.ok) return pronto.code!;
      const code = await this.escrever(cid, nome, { attachment: pronto.data });
      return code ?? (pronto.data as unknown as Anexo);
    },
    async baixar(cid: string, a: Anexo): Promise<string> {
      await ate(() => this.textos(cid).includes(a.name), `a mensagem do anexo ${a.name}`);
      await pedir('blob.download', { communityId: cid, blobsCoreKey: a.blobsCoreKey, blobId: a.blobId });
      const estado = (): string => String(runtime.blobs.getDownloadState(a.blobsCoreKey, a.hash.slice(0, 32)));
      const limite = Date.now() + 10_000;
      while (Date.now() < limite && !['downloaded', 'corrupt', 'unavailable'].includes(estado())) {
        await new Promise((r) => setTimeout(r, 40));
      }
      return estado();
    },
    backup: async (): Promise<Buffer> => {
      assert.equal((await pedir('identity.export', { passphrase: FRASE })).ok, true);
      return bundle!;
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
type Computador = Awaited<ReturnType<typeof computador>>;

describe('§31.13/§31.14 — restaurar o backup e voltar à conversa', { timeout: 300_000, concurrency: true }, () => {
  let rede: Awaited<ReturnType<typeof createTestnet>>;
  const abertos = new Set<Computador>();
  const abrir = async (o: Omit<Parameters<typeof computador>[0], 'bootstrap'>): Promise<Computador> => {
    const c = await computador({ ...o, bootstrap: rede.bootstrap });
    abertos.add(c);
    return c;
  };
  const fechar = async (c: Computador): Promise<void> => {
    abertos.delete(c);
    await c.fechar();
  };
  before(async () => {
    rede = await createTestnet(3);
  });
  after(async () => {
    await Promise.all([...abertos].map(fechar));
    await rede.destroy();
  });

  /** Rui e Ana conversam, Rui manda um anexo e perde o computador. */
  async function antesDaPerda(baixou: boolean): Promise<{ cid: string; backup: Buffer; ana: Computador; antigo: Anexo }> {
    const [rui, ana] = await Promise.all([abrir({ nome: 'rui' }), abrir({ nome: 'ana' })]);
    const cid = (await rui.pedir('dm.open', { peerKey: ana.chave.toString('hex') })).data['conversationId'] as string;
    assert.equal(await rui.escrever(cid, 'r1'), null);
    await ate(() => ana.conversa(cid)?.state === 'pending-in', 'o pedido chega');
    assert.equal((await ana.pedir('dm.accept', { conversationId: cid })).ok, true);
    assert.equal(await ana.escrever(cid, 'a1'), null);
    const antigo = (await rui.anexar(cid, 'antigo.bin', 1)) as Anexo;
    assert.equal(antigo.blobId.blockOffset, 0);
    if (baixou) assert.equal(await ana.baixar(cid, antigo), 'downloaded');
    else await ate(() => ana.textos(cid).includes('antigo.bin'), 'a mensagem do anexo antigo');
    await ate(() => rui.textos(cid).includes('a1'), 'a resposta chega');
    const backup = await rui.backup();
    await fechar(rui);
    return { cid, backup, ana, antigo };
  }

  it('com o par fora nada se escreve; no contato o histórico volta e a escrita segue dele', async () => {
    const { cid, backup, ana } = await antesDaPerda(true);
    await fechar(ana);

    let rui = await abrir({ nome: 'rui', backup });
    assert.equal((await rui.pedir('dm.open', { peerKey: ana.chave.toString('hex') })).data['conversationId'], cid);
    assert.equal(await rui.escrever(cid, 'cedo'), 'E_DM_FORKED');
    assert.equal(await rui.anexar(cid, 'cedo.bin', 2), 'E_DM_FORKED');
    assert.equal(rui.caixas(), 0, 'pediu o arquivo para recusar depois');
    await fechar(rui);
    rui = await abrir({ nome: 'rui', dir: rui.dir });
    assert.equal(await rui.escrever(cid, 'cedo'), 'E_DM_FORKED', 'reiniciar no meio da espera liberou a escrita');

    const ana2 = await abrir({ nome: 'ana', dir: ana.dir });
    await ate(() => rui.runtime.dm!.dm.sync(cid) !== 'desynced', 'a espera termina no contato');
    await ate(() => ['r1', 'a1', 'antigo.bin'].every((t) => rui.textos(cid).includes(t)), 'o histórico volta');
    assert.equal(await rui.escrever(cid, 'r2'), null);
    assert.equal(await ana2.escrever(cid, 'a2'), null);
    await ate(() => ana2.textos(cid).includes('r2') && rui.textos(cid).includes('a2'), 'os dois lados recebem');

    await ate(() => rui.conversa(cid)?.blobs_unconfirmed_at === null, 'os anexos são conferidos');
    const novo = (await rui.anexar(cid, 'novo.bin', 3)) as Anexo;
    assert.equal(novo.blobId.blockOffset, 4, 'o anexo novo caiu num bloco que o par já tem');
    assert.equal(await ana2.baixar(cid, novo), 'downloaded');
    assert.deepEqual([rui.conversa(cid)?.forked_at, ana2.conversa(cid)?.forked_at], [null, null]);
    assert.deepEqual(ana2.textos(cid).filter((t) => t.startsWith('cedo')), []);
  });

  it('o anexo que o par nunca baixou não divide o lugar com o novo', async () => {
    const { cid, backup, ana, antigo } = await antesDaPerda(false);
    const rui = await abrir({ nome: 'rui', backup });
    await rui.pedir('dm.open', { peerKey: ana.chave.toString('hex') });
    await ate(() => rui.conversa(cid)?.blobs_unconfirmed_at === null, 'os anexos são conferidos');
    const novo = (await rui.anexar(cid, 'novo.bin', 3)) as Anexo;
    // Na mesma faixa, os dois teriam o mesmo `blobId`, e o download de um acharia o outro.
    assert.equal(novo.blobId.blockOffset, antigo.blobId.blockOffset + 4);
    assert.equal(await ana.baixar(cid, novo), 'downloaded');
  });

  it('o par que não mostra o que tem dos meus anexos: o texto segue, e o anexo espera', async () => {
    const { cid, backup, ana } = await antesDaPerda(true);
    await fechar(ana);
    const ana2 = await abrir({ nome: 'ana', dir: ana.dir });
    // Até a 1.8.0 a cópia só abre quando a pessoa baixa alguma coisa.
    const copia = ana2.runtime.blobs.abrirCopia.bind(ana2.runtime.blobs);
    ana2.runtime.blobs.abrirCopia = async () => {};
    const rui = await abrir({ nome: 'rui', backup });
    await rui.pedir('dm.open', { peerKey: ana.chave.toString('hex') });
    await ate(() => rui.textos(cid).includes('antigo.bin'), 'o histórico volta');
    assert.equal(await rui.escrever(cid, 'r2'), null);
    await ate(() => ana2.textos(cid).includes('r2'), 'o texto chega');
    await new Promise((r) => setTimeout(r, 1_500));
    assert.equal(await rui.anexar(cid, 'cedo.bin', 2), 'E_DM_FORKED');
    assert.equal(rui.caixas(), 0);

    await copia(Buffer.from((await anexoAntigo(ana2, cid)).blobsCoreKey, 'hex'), cid);
    await ate(() => rui.conversa(cid)?.blobs_unconfirmed_at === null, 'a cópia aberta libera o anexo');
    const novo = (await rui.anexar(cid, 'novo.bin', 3)) as Anexo;
    assert.equal(novo.blobId.blockOffset, 4);
    assert.equal(await ana2.baixar(cid, novo), 'downloaded');
  });

  it('a conversa com quem nunca falou comigo nasce no contato, com a cor livre', async () => {
    const dono = await abrir({ nome: 'rui', corLivre: 0x12_34_56 });
    const backup = await dono.backup();
    await fechar(dono);
    const [rui, bia] = await Promise.all([abrir({ nome: 'rui', backup }), abrir({ nome: 'bia' })]);
    const cid = (await rui.pedir('dm.open', { peerKey: bia.chave.toString('hex') })).data['conversationId'] as string;
    await ate(() => rui.runtime.dm!.dm.sync(cid) !== 'desynced', 'a espera termina no contato');
    assert.equal(await rui.escrever(cid, 'oi'), null);
    await ate(() => bia.textos(cid).includes('oi'), 'a primeira mensagem chega');
    const visto = (): unknown =>
      bia.view.prepare('SELECT display_name AS nome, avatar_rgb AS cor, invalid FROM dm_participants WHERE identity_key = ?').get(rui.chave);
    await ate(() => (visto() as { cor: number | null }).cor !== null, 'a cor livre chega');
    assert.deepEqual(visto(), { nome: 'rui', cor: 0x12_34_56, invalid: 0 });
    // Sem anexo meu no log, não há o que conferir com o par.
    await ate(() => rui.conversa(cid)?.blobs_unconfirmed_at === null, 'os anexos são liberados sem cópia nenhuma');
  });
});

describe('§5.5/§31.12 (emenda de 2026-12-25) — a marca de identidade restaurada', () => {
  it('o import a grava antes de a identidade existir, só para a chave dele, e o wipe a apaga', async () => {
    const origem = pasta('dm-marca-origem');
    const dir = pasta('dm-marca');
    const primeiro = new ManifestDb(path.join(origem, 'manifest.db'));
    const dona = new IdentityManager(origem, new FallbackKeystoreOracle(), primeiro);
    await dona.create('Dona', 1);
    assert.equal(primeiro.identidadeRestaurada(dona.publicKeyHex!), false, 'criar não é restaurar');
    const backup = await dona.exportBundle(FRASE, []);

    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    const oraculo = new FallbackKeystoreOracle();
    const embrulhar = oraculo.wrapDataKey.bind(oraculo);
    let marcadaAntes = false;
    oraculo.wrapDataKey = async (k) => {
      marcadaAntes = manifest.identidadeRestaurada(dona.publicKeyHex!) && manifest.metaGet('identity_public_key') === null;
      return await embrulhar(k);
    };
    const nova = new IdentityManager(dir, oraculo, manifest);
    await nova.importBundle(backup, FRASE);
    assert.equal(marcadaAntes, true, 'uma queda no import deixaria uma identidade restaurada sem a marca');
    assert.equal(manifest.identidadeRestaurada('0'.repeat(64)), false);
    nova.wipe();
    assert.equal(manifest.metaGet('identity_restored_key'), null);
    primeiro.close();
    manifest.close();
  });

  it('as colunas entram num banco da 1.8.0, e a atualização de estado não mexe nelas', () => {
    const arquivo = path.join(pasta('dm-marca-migracao'), 'manifest.db');
    new ManifestDb(arquivo).close();
    const cru = new Database(arquivo);
    for (const c of ['log_unconfirmed_at', 'blobs_unconfirmed_at']) cru.exec(`ALTER TABLE dm_conversations DROP COLUMN ${c}`);
    cru.close();
    const m = new ManifestDb(arquivo);
    const linha = { conversationId: 'a'.repeat(64), peerKey: Buffer.alloc(32, 1), selfCoreKey: Buffer.alloc(32, 2), createdAt: 1, selfHighWater: 0 };
    const marcas = () => {
      const r = m.getDmConversation(linha.conversationId)!;
      return [r.log_unconfirmed_at, r.blobs_unconfirmed_at, r.self_high_water];
    };
    m.upsertDmConversation({ ...linha, state: 'pending-out', unconfirmedAt: 7 });
    m.upsertDmConversation({ ...linha, state: 'accepted' });
    assert.deepEqual(marcas(), [7, 7, 0]);
    m.confirmarDm(linha.conversationId, 3);
    assert.deepEqual(marcas(), [null, 7, 3]);
    m.confirmarAnexosDm(linha.conversationId);
    m.upsertDmConversation({ ...linha, state: 'blocked', selfHighWater: 3, unconfirmedAt: 9 });
    assert.deepEqual(marcas(), [null, null, 3], 'só a criação da linha marca');
    m.close();
  });
});

describe('§31.14 (emenda de 2026-12-25) — o `BlobManager` por baixo da conferência', () => {
  function manager(o: { openReader?: () => Promise<BlobsReaderPort | null>; recusa?: string | null } = {}) {
    const dir = pasta('dm-restauracao-blobs');
    const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
    const blobs = new BlobManager({
      manifest,
      swarm: new Swarm(),
      dataDir: path.join(dir, 'blobs'),
      ...(o.openReader !== undefined ? { openReader: o.openReader } : {}),
      recusaDeAnexo: async () => o.recusa ?? null,
    });
    return { dir, blobs, fechar: () => manifest.close() };
  }
  function escritor(inicio: number, pares?: number[]) {
    const e = { blocos: inicio, podado: null as [number, number] | null };
    const port: BlobsWriterPort = {
      key: Buffer.alloc(32, 5),
      get length() {
        return e.blocos;
      },
      replicate: () => {},
      appendBlocks: async (c) => {
        e.blocos += c.length;
        return e.blocos - c.length;
      },
      clearRange: async (a, b) => {
        e.podado = [a, b];
      },
      ...(pares !== undefined ? { remoteLengths: () => pares } : {}),
      close: async () => {},
    };
    return { e, port };
  }

  it('só alcança os pares quando algum disse o que tem, e o meu core chegou ao maior', () => {
    for (const [meus, pares, esperado] of [
      [4, undefined, false],
      [4, [], false],
      [4, [4], true],
      [4, [2, 5], false],
      [0, [0], true],
    ] as const) {
      const m = manager();
      m.blobs.attachLocalCore('conversa', escritor(meus, pares === undefined ? undefined : [...pares]).port, { escopo: 'dm' });
      assert.equal(m.blobs.alcancaOsPares('conversa'), esperado, JSON.stringify([meus, pares]));
      m.fechar();
    }
    const sem = manager();
    assert.equal(sem.blobs.alcancaOsPares('conversa'), false, 'sem core aberto não há o que conferir');
    sem.fechar();
  });

  it('pular ocupa os índices que faltam, não guarda nada neles, e não encolhe nem repete', async () => {
    const m = manager();
    const { e, port } = escritor(2);
    m.blobs.attachLocalCore('conversa', port, { escopo: 'dm' });
    // O contato e quem vai anexar conferem ao mesmo tempo.
    await Promise.all([m.blobs.pularAte('conversa', 9_000), m.blobs.pularAte('conversa', 9_000)]);
    assert.deepEqual([e.blocos, e.podado], [9_000, [2, 8_999]]);
    e.podado = null;
    assert.equal(await m.blobs.pularAte('conversa', 10), true);
    assert.deepEqual([e.blocos, e.podado], [9_000, null]);
    // Solto no meio (o núcleo fechando), nada foi pulado: dar por feito deixaria o próximo anexo
    // cair no lugar do antigo na abertura seguinte.
    await m.blobs.detachLocalCore('conversa');
    assert.equal(await m.blobs.pularAte('conversa', 9_500), false);
    assert.equal(e.blocos, 9_000);
    m.fechar();
  });

  it('a recusa também vale para o ticket que já existia, e ele continua utilizável', async () => {
    const o: { recusa: string | null } = { recusa: 'E_DM_FORKED' };
    const m = manager(o);
    const { e, port } = escritor(0);
    m.blobs.attachLocalCore('conversa', port, { escopo: 'dm' });
    const arquivo = path.join(m.dir, 'nota.txt');
    fs.writeFileSync(arquivo, 'conteúdo');
    const { ticketId } = m.blobs.createTicketForMain('conversa', arquivo, fs.statSync(arquivo).size);
    await assert.rejects(m.blobs.stage(ticketId), (err: { code?: string }) => err.code === 'E_DM_FORKED');
    assert.equal(e.blocos, 0);
    o.recusa = null;
    assert.equal((await m.blobs.stage(ticketId)).blobId.blockOffset, 0);
    m.fechar();
  });

  it('a cópia que abre no contato e a do download são a mesma abertura, e fechar espera por ela', async () => {
    let aberturas = 0;
    let fechadas = 0;
    let soltar!: () => void;
    const portao = new Promise<void>((r) => (soltar = r));
    const chave = Buffer.alloc(32, 8);
    const m = manager({
      openReader: async () => {
        // O hypercore recusa o segundo `open` do mesmo diretório, e a porta responde `null`.
        if (++aberturas > 1) return null;
        await portao;
        return {
          key: chave,
          replicate: () => {},
          downloadRange: async () => {},
          getBlock: async () => null,
          close: async () => {
            fechadas++;
          },
        };
      },
    });
    const todas = [1, 2, 3].map(() => m.blobs.abrirCopia(chave, 'conversa'));
    const fim = m.blobs.close();
    soltar();
    await Promise.all([...todas, fim]);
    assert.deepEqual([aberturas, fechadas], [1, 1]);
    m.fechar();
  });
});

async function anexoAntigo(c: Computador, cid: string): Promise<{ blobsCoreKey: string }> {
  const r = c.view.prepare('SELECT blobs_core_key AS k FROM dm_attachments WHERE conversation_id = ?').get(cid) as { k: Buffer };
  return { blobsCoreKey: Buffer.from(r.k).toString('hex') };
}
