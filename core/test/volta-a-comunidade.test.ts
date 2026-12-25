// §12.4 (emenda de 2026-12-25) — quem saiu, ou foi expulso, volta com um convite novo.
//
// O `fold` sempre permitiu (§6.3, R-9). O que não deixava era o candidato: o `member.join` saía
// com `authorSeq` 1, número que a pessoa já tinha usado ao entrar da primeira vez, e o host
// respondia `E_DUPLICATE`. Atrás dele havia mais dois: a comunidade esquecida nunca fechava o
// log em disco, e reabri-la esbarrava na trava do próprio processo; e a réplica, ao reler o
// histórico, tomava a saída antiga por uma remoção nova.
//
// Dois ou mais nós numa `hyperdht/testnet`, com os laços de §22.1 ligados.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import createTestnet from 'hyperdht/testnet.js';

import { resolveConfig } from '../src/l0/config/index.ts';
import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { decodeEnvelope, decodeOp } from '../src/l1/opCodec/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { HyperswarmBackend } from '../src/l0/swarm/hyperswarm.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { bootCore, type CoreRuntime } from '../src/composition/boot.ts';
import { startCommunityTransport } from '../src/composition/transport.ts';
import { tempDir } from './helpers/composition.ts';
import { keypairFromSeed } from './helpers/world.ts';

const DATA_KEY = Buffer.alloc(32, 11);

type Resposta = { readonly ok: boolean; readonly data: Record<string, unknown>; readonly code: string | null };
type No = {
  readonly hex: string;
  readonly dir: string;
  readonly runtime: CoreRuntime;
  readonly manifest: ManifestDb;
  flush(): Promise<void>;
  pedir(cmd: string, arg: unknown): Promise<Resposta>;
  mensagens(communityId: string): string[];
  close(): Promise<void>;
};

let proximoId = 1;

type Bootstrap = ReadonlyArray<{ readonly host: string; readonly port: number }>;

async function no(rotulo: string, bootstrap: Bootstrap): Promise<No> {
  const identity = keypairFromSeed(rotulo);
  const dir = tempDir(`volta-${rotulo}`);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const view = openViewDb(path.join(dir, 'view.db'));
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const swarm = new Swarm({ backend: new HyperswarmBackend({ bootstrap, keyPair: identity }) });
  const runtime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm,
    dataKey: DATA_KEY,
    // Lotes de dois registros: a saída antiga cai num lote e a entrada nova em outro, como numa
    // comunidade em que muita coisa aconteceu no meio.
    config: { ...resolveConfig(), projectorBatch: 2 },
    identity: () => identity,
    identityProfile: () => ({ displayName: rotulo, avatarColor: 2 }),
    foldBuildId: 'volta',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    now: () => Date.now(),
    schedule: (fn: () => void, ms: number) => setTimeout(fn, ms),
    cancel: (h: unknown) => clearTimeout(h as NodeJS.Timeout),
  });
  const transport = startCommunityTransport({ runtime, swarm });
  await transport.flush();
  const pendentes = new Map<number, (r: Resposta) => void>();
  rendererSide.onMessage((frame) => {
    if (frame.t !== 'res') return;
    pendentes.get(frame.id)?.({ ok: frame.ok, data: (frame.data ?? {}) as Record<string, unknown>, code: frame.err?.code ?? null });
    pendentes.delete(frame.id);
  });
  return {
    hex: identity.publicKey.toString('hex'),
    dir,
    runtime,
    manifest,
    flush: () => transport.flush(),
    pedir: (cmd, arg) =>
      new Promise((resolve) => {
        const id = proximoId++;
        pendentes.set(id, resolve);
        rendererSide.postMessage({ t: 'req', epoch: 1, id, cmd, arg, authToken: 'ok' });
      }),
    mensagens: (communityId) =>
      (view.prepare('SELECT content FROM messages WHERE community_id = ? ORDER BY seq').all(communityId) as Array<{ content: string }>).map((r) => r.content),
    async close() {
      await transport.stop().catch(() => {});
      await runtime.close().catch(() => {});
      view.close();
      manifest.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

async function ate(cond: () => boolean, msg: string, timeoutMs = 30_000): Promise<void> {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`${msg} (esperou ${timeoutMs} ms)`);
}

/**
 * Uma comunidade com host próprio por caso. Não é só isolamento: o teto de §12.6 é de 30 pedidos
 * de convite por minuto e por rede, aqui todos os nós têm o mesmo endereço, e cada entrada gasta
 * quatro. Com um host só, a última volta do arquivo seria ignorada por ele.
 */
async function cenario(rotulo: string, bootstrap: Bootstrap, abertos: No[]) {
  const host = await no(`dona-${rotulo}`, bootstrap);
  abertos.push(host);
  const criada = await host.pedir('community.create', { name: 'Raiz', iconColor: 1 });
  assert.ok(criada.ok, JSON.stringify(criada));
  const cid = String(criada.data['communityId']);
  const canal = String(criada.data['defaultChannelId']);

  const noHost = (n: No) => host.runtime.get(cid)!.projector.ds.members.get(n.hex);
  const linha = (n: No) => n.manifest.getCommunity(cid) as { left_at: number | null; removed_reason: string | null } | null;
  async function convite(): Promise<string> {
    const r = await host.pedir('invite.create', { communityId: cid, maxUses: 5 });
    assert.ok(r.ok, JSON.stringify(r));
    await host.flush();
    return String(r.data['code']);
  }
  async function resgatar(n: No): Promise<void> {
    const r = await n.pedir('invite.redeem', { codeOrLink: await convite() });
    assert.ok(r.ok, `o resgate foi recusado: ${r.code}`);
  }
  async function falar(n: No, content: string): Promise<void> {
    const r = await n.pedir('message.send', { communityId: cid, channelId: canal, content, mentions: [], clientRef: content });
    assert.ok(r.ok, JSON.stringify(r));
  }

  const n = await no(rotulo, bootstrap);
  abertos.push(n);
  await resgatar(n);
  await ate(() => n.runtime.get(cid)?.projector.ds.members.get(n.hex)?.state === 'active', 'a pessoa não entrou');
  await falar(n, 'antes');
  await ate(() => host.mensagens(cid).includes('antes'), 'a primeira mensagem não chegou');

  return {
    host,
    cid,
    membro: n,
    noHost,
    linha,
    convite,
    resgatar,
    async sair(): Promise<void> {
      assert.ok((await n.pedir('community.leave', { communityId: cid })).ok);
      await ate(() => noHost(n)?.state === 'left' && n.runtime.get(cid) === undefined, 'a saída não terminou');
    },
    /** Registros entre a saída e a volta — o bastante para separar as duas em lotes diferentes. */
    async historia(): Promise<void> {
      for (let i = 0; i < 6; i++) await falar(host, `no meio ${i}`);
      await ate(() => host.mensagens(cid).includes('no meio 5'), 'o host não gravou a história do meio');
    },
    /** Entrou de verdade: escreve, recebe, tem a história inteira, e a comunidade não some depois. */
    async confereAVolta(quem: No): Promise<void> {
      const entrada = host.runtime.get(cid)!.projector.interpretedSeq;
      await ate(() => (quem.runtime.get(cid)?.projector.interpretedSeq ?? -1) >= entrada, 'a réplica de quem voltou não alcançou o log');
      await falar(quem, 'depois');
      await ate(() => host.mensagens(cid).includes('depois'), 'a mensagem de quem voltou não chegou ao host');
      await falar(host, 'resposta');
      await ate(() => quem.mensagens(cid).includes('resposta'), 'quem voltou não recebe mais o log');
      // O host projeta o próprio log em separado: a resposta pode aparecer antes para quem voltou.
      await ate(() => host.mensagens(cid).includes('resposta'), 'o host não projetou a própria resposta');
      assert.deepEqual(quem.mensagens(cid), host.mensagens(cid));
      assert.equal(noHost(quem)?.state, 'active');
      assert.equal(linha(quem)?.left_at, null, 'a saída antiga, relida do histórico, fechou a comunidade');
      assert.equal(linha(quem)?.removed_reason, null);
    },
  };
}

describe('§12.4 — voltar a uma comunidade com um convite novo', { timeout: 120_000, concurrency: true }, () => {
  let testnet: Awaited<ReturnType<typeof createTestnet>>;
  const abertos: No[] = [];

  before(async () => {
    testnet = await createTestnet(3);
    await new Promise((r) => setTimeout(r, 1_000));
  });

  after(async () => {
    await Promise.all(abertos.map((n) => n.close()));
    await testnet.destroy();
  });

  it('saiu e voltou, com a cópia ainda no computador', async () => {
    const c = await cenario('ana', testnet.bootstrap, abertos);
    await c.sair();
    await c.historia();
    await c.resgatar(c.membro);
    await c.confereAVolta(c.membro);
  });

  it('saiu, excluiu a cópia e voltou', async () => {
    const c = await cenario('bia', testnet.bootstrap, abertos);
    await c.sair();
    await c.historia();
    const r = await c.membro.pedir('community.forget', { communityId: c.cid });
    assert.ok(r.ok, JSON.stringify(r));
    // Excluir é soltar e apagar: a pasta some, e nenhum arquivo dela continua aberto.
    const pasta = path.join(c.membro.dir, 'cores', c.cid);
    assert.equal(fs.existsSync(pasta), false, 'a pasta do log continuou no disco');
    if (process.platform === 'linux') {
      const presos = fs.readdirSync('/proc/self/fd').filter((fd) => {
        try {
          return fs.readlinkSync(`/proc/self/fd/${fd}`).startsWith(pasta);
        } catch {
          return false;
        }
      });
      assert.deepEqual(presos, [], 'a cópia excluída continuou com arquivos abertos');
    }
    await c.resgatar(c.membro);
    await c.confereAVolta(c.membro);
  });

  it('foi expulsa e voltou, com a comunidade ainda aberta em modo histórico', async () => {
    const c = await cenario('caio', testnet.bootstrap, abertos);
    const r = await c.host.pedir('mod.kick', { communityId: c.cid, targetKey: c.membro.hex });
    assert.ok(r.ok, JSON.stringify(r));
    await ate(() => c.linha(c.membro)?.removed_reason != null, 'a expulsão não chegou');
    assert.notEqual(c.membro.runtime.get(c.cid), undefined, 'a premissa do teste mudou: a removida não fica mais aberta');
    await c.historia();
    await c.resgatar(c.membro);
    await c.confereAVolta(c.membro);
  });

  it('perdeu o computador sem sair: outro convite traz a comunidade sem repetir a entrada', async () => {
    const c = await cenario('duda', testnet.bootstrap, abertos);
    const cargo = await c.host.pedir('role.create', { communityId: c.cid, name: 'Ajudante', color: 1, mentionable: false, permissions: [] });
    assert.ok(cargo.ok, JSON.stringify(cargo));
    const base = [...c.noHost(c.membro)!.roleIds];
    const posto = await c.host.pedir('member.setRoles', { communityId: c.cid, targetKey: c.membro.hex, roleIds: [...base, String(cargo.data['roleId'])] });
    assert.ok(posto.ok, JSON.stringify(posto));
    await ate(() => c.noHost(c.membro)?.roleIds.size === base.length + 1, 'o cargo não foi dado');
    abertos.splice(abertos.indexOf(c.membro), 1);
    await c.membro.close();
    await c.historia();

    // Mesma identidade, computador vazio.
    const n = await no('duda', testnet.bootstrap);
    abertos.push(n);
    const code = await c.convite();
    const previa = await n.pedir('invite.resolve', { codeOrLink: code });
    assert.equal(previa.data['status'], 'already-member', JSON.stringify(previa));
    // Um host de antes desta emenda aplicaria a entrada repetida. O número 1, já usado, é o que
    // faz esse host recusá-la.
    const convites = c.host.runtime.get(c.cid)!.host!.invites;
    const original = convites.redeem.bind(convites);
    const numeros: number[] = [];
    convites.redeem = async (req) => {
      numeros.push(decodeOp(decodeEnvelope(Buffer.from(req.envelope))!.op)!.authorSeq);
      return await original(req);
    };
    const r = await n.pedir('invite.redeem', { codeOrLink: code });
    assert.ok(r.ok, `o resgate foi recusado: ${r.code}`);
    assert.deepEqual(numeros, [1]);
    await c.confereAVolta(n);
    assert.equal(c.noHost(n)?.roleIds.size, base.length + 1, 'a entrada repetida devolveu a pessoa ao cargo base');
  });
});
