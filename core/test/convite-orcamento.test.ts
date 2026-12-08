// §12.6 + §12.4 (emenda de 2026-12-07) — a vaga pré-membro é de quem está no fluxo do convite.
//
// O orçamento de §12.6 (`PREMEMBER_CONN_BUDGET`, oito por tópico de convite) contava canais
// abertos, e o candidato mantinha o seu aberto do preview até fechar o app. Oito pessoas que
// olharam o convite e não entraram trancavam o convite: a nona recebia uma prévia
// `rate-limited` que a tela não conhecia e quebrava, e a décima, "não foi possível falar com
// quem hospeda" — com o host ali. Este arquivo mede, pela DHT local e com núcleos de produto:
//
//   1. a prévia respondida devolve a vaga (orçamento 1, dois candidatos seguidos);
//   2. orçamento cheio é `E_RATE_LIMITED` com o prazo, não queda de transporte, e a vaga que
//      volta atende — inclusive o resgate, que reabre o canal na conexão que já existe;
//   3. o resgate cuja resposta se perdeu conclui num segundo resgate, sem op nova;
//   4. colar de novo o código já resgatado responde "já está nessa comunidade" daqui, sem
//      host nenhum — antes eram 24 s de "inalcançável".
//
// O segurador da vaga é um `hyperswarm` cru que abre o canal `p2p-admission/1` e não pede
// nada: é o candidato de versão anterior, que guardava o canal do preview.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import createTestnet from 'hyperdht/testnet.js';
import Hyperswarm from 'hyperswarm';
import Protomux from 'protomux';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { DEFAULT_SWARM_BUDGET, Swarm } from '../src/l0/swarm/index.ts';
import { HyperswarmBackend } from '../src/l0/swarm/hyperswarm.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { RPC_PROTOCOL_ID } from '../src/l3/rpcServer/index.ts';
import { deriveInviteKeypair, deriveInviteTopicHex, parseCodeOrLink } from '../src/l2/invites/index.ts';
import { bootCore, type CoreRuntime } from '../src/composition/boot.ts';
import { ORCAMENTO_RETRY_MS } from '../src/composition/admission.ts';
import { startCommunityTransport, type CommunityTransport } from '../src/composition/transport.ts';
import { tempDir } from './helpers/composition.ts';
import { T0, keypairFromSeed } from './helpers/world.ts';

const DATA_KEY = Buffer.alloc(32, 13);
type Bootstrap = ReadonlyArray<{ readonly host: string; readonly port: number }>;
type Resposta = { ok: boolean; data: unknown; code: string | null; retryAfterMs: number | null };

type No = {
  readonly runtime: CoreRuntime;
  readonly transport: CommunityTransport;
  request(cmd: string, arg: unknown): Promise<Resposta>;
  close(): Promise<void>;
};

async function no(opts: {
  readonly rotulo: string;
  readonly bootstrap: Bootstrap;
  readonly identity: { publicKey: Buffer; secretKey: Buffer };
  readonly displayName: string;
  readonly orcamento?: number;
}): Promise<No> {
  const dir = tempDir(opts.rotulo);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const view = openViewDb(path.join(dir, 'view.db'));
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const backend = new HyperswarmBackend({ bootstrap: opts.bootstrap, keyPair: opts.identity });
  const swarm = new Swarm({
    backend,
    ...(opts.orcamento !== undefined ? { budget: { ...DEFAULT_SWARM_BUDGET, preMemberBudget: opts.orcamento } } : {}),
  });
  const runtime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm,
    dataKey: DATA_KEY,
    identity: () => opts.identity,
    identityProfile: () => ({ displayName: opts.displayName, avatarColor: 2 }),
    foldBuildId: 'convite-orcamento',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    now: () => T0 + 5_000,
    schedule: () => 0,
    cancel: () => {},
  });
  const transport = startCommunityTransport({ runtime, swarm });
  await transport.flush();

  let proximo = 9000;
  const pendentes = new Map<number, (r: Resposta) => void>();
  rendererSide.onMessage((frame) => {
    if (frame.t !== 'res') return;
    const resolver = pendentes.get(frame.id);
    if (resolver === undefined) return;
    pendentes.delete(frame.id);
    const err = frame.err as { code?: string; retryAfterMs?: number } | undefined;
    resolver({ ok: frame.ok, data: frame.data, code: err?.code ?? null, retryAfterMs: err?.retryAfterMs ?? null });
  });

  return {
    runtime,
    transport,
    request(cmd, arg) {
      const id = proximo++;
      return new Promise<Resposta>((resolve) => {
        pendentes.set(id, resolve);
        rendererSide.postMessage({ t: 'req', epoch: 1, id, cmd, arg, authToken: 'ok' });
      });
    },
    async close() {
      await transport.stop();
      await runtime.close();
      view.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

/** O candidato de versão anterior: abre o canal pré-membro e o segura, sem pedir nada. */
function segurador(bootstrap: Bootstrap, topicHex: string, rotulo: string): { readonly aberto: Promise<void>; fechar(): Promise<void> } {
  const swarm = new Hyperswarm({ bootstrap: [...bootstrap], keyPair: keypairFromSeed(rotulo) });
  const aberto = new Promise<void>((resolve) => {
    swarm.on('connection', (stream) => {
      const canal = Protomux.from(stream).createChannel({
        protocol: RPC_PROTOCOL_ID.admission,
        id: Buffer.from(topicHex, 'hex'),
        onopen: () => resolve(),
      });
      canal?.open();
    });
  });
  swarm.join(Buffer.from(topicHex, 'hex'), { server: false, client: true });
  return { aberto, fechar: () => swarm.destroy() };
}

async function ate(cond: () => boolean, msg: string, timeoutMs = 20_000): Promise<void> {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`${msg} (esperou ${timeoutMs} ms)`);
}

const status = (r: Resposta): string | undefined => (r.data as { status?: string } | null)?.status;

describe('§12.6 (emenda de 2026-12-07) — a vaga pré-membro é de quem está no fluxo do convite', { timeout: 240_000 }, () => {
  let testnet: Awaited<ReturnType<typeof createTestnet>> | null = null;
  const abertos: No[] = [];
  let host: No;
  let code = '';
  let communityId = '';
  let topicHex = '';
  let quemResgatou: No;

  after(async () => {
    for (const n of abertos.reverse()) await n.close().catch(() => {});
    await testnet?.destroy();
  });

  it('a prévia respondida devolve a vaga: com orçamento 1, um candidato depois do outro vê o convite', async () => {
    testnet = await createTestnet(3);
    await new Promise((r) => setTimeout(r, 1_000));
    host = await no({ rotulo: 'host-orc', bootstrap: testnet.bootstrap, identity: keypairFromSeed('host-orc'), displayName: 'Dona', orcamento: 1 });
    abertos.push(host);
    const criada = await host.request('community.create', { name: 'Raiz', iconEmoji: '🌱', iconColor: 3 });
    assert.ok(criada.ok, JSON.stringify(criada));
    communityId = (criada.data as { communityId: string }).communityId;
    const convite = await host.request('invite.create', { communityId, maxUses: 50 });
    assert.ok(convite.ok, JSON.stringify(convite));
    code = (convite.data as { code: string }).code;
    await host.transport.flush();
    const parsed = parseCodeOrLink(code) as { secret: Buffer };
    topicHex = deriveInviteTopicHex(deriveInviteKeypair(parsed.secret).publicKey);

    // Contrafactual: o candidato 1 segurava a única vaga até fechar o app, e o 2 caía fora.
    for (const i of [1, 2]) {
      const c = await no({ rotulo: `cand-orc-${i}`, bootstrap: testnet.bootstrap, identity: keypairFromSeed(`cand-orc-${i}`), displayName: `C${i}` });
      abertos.push(c);
      const r = await c.request('invite.resolve', { codeOrLink: code });
      assert.ok(r.ok, `candidato ${i}: ${JSON.stringify(r)}`);
      assert.equal(status(r), 'ok', `candidato ${i} viu ${status(r)}`);
    }
  });

  it('orçamento cheio é `E_RATE_LIMITED` com o prazo, e a vaga que volta atende a prévia e o resgate', async () => {
    const seg = segurador(testnet!.bootstrap, topicHex, 'segurador-orc');
    try {
      await seg.aberto;
      const c3 = await no({ rotulo: 'cand-orc-3', bootstrap: testnet!.bootstrap, identity: keypairFromSeed('cand-orc-3'), displayName: 'C3' });
      abertos.push(c3);
      quemResgatou = c3;
      const t0 = Date.now();
      const cheio = await c3.request('invite.resolve', { codeOrLink: code });
      // §20.3 regra 4 — taxa não se parece com host fora do ar. Antes: a porta fechava o
      // canal, o candidato esperava as rodadas de §12.3 e via "inalcançável".
      assert.equal(cheio.ok, false, `o orçamento cheio respondeu ${JSON.stringify(cheio)}`);
      assert.equal(cheio.code, 'E_RATE_LIMITED');
      assert.equal(cheio.retryAfterMs, ORCAMENTO_RETRY_MS);
      assert.ok(Date.now() - t0 < 8_000, `a recusa levou ${Date.now() - t0} ms — esperou o prazo de canal`);
    } finally {
      await seg.fechar();
    }

    // A vaga volta quando o segurador sai. A recusa não fica guardada: pedir de novo pergunta.
    const c3 = quemResgatou;
    let previa: Resposta | null = null;
    for (let tentativa = 0; tentativa < 40; tentativa++) {
      previa = await c3.request('invite.resolve', { codeOrLink: code });
      if (previa.ok) break;
      assert.equal(previa.code, 'E_RATE_LIMITED', `recusa inesperada: ${JSON.stringify(previa)}`);
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.ok(previa?.ok, `a vaga não voltou: ${JSON.stringify(previa)}`);
    assert.equal(status(previa!), 'ok');

    // O canal fechou com a prévia; o resgate o reabre na conexão que já existe.
    const red = await c3.request('invite.redeem', { codeOrLink: code });
    assert.ok(red.ok, `invite.redeem: ${JSON.stringify(red)}`);
    assert.equal((red.data as { communityId: string }).communityId, communityId);
    assert.notEqual(c3.runtime.get(communityId), undefined);
  });

  it('o resgate cuja resposta se perdeu conclui num segundo resgate, sem op nova (§12.4)', async () => {
    const identidade = keypairFromSeed('cand-orc-4');
    const c4 = await no({ rotulo: 'cand-orc-4', bootstrap: testnet!.bootstrap, identity: identidade, displayName: 'C4' });
    abertos.push(c4);
    const aberta = host.runtime.get(communityId)!;
    const convites = aberta.host!.invites;
    const original = convites.redeem.bind(convites);
    let perder = true;
    convites.redeem = async (req) => {
      const r = await original(req);
      if (perder) {
        perder = false;
        // O `member.join` foi aplicado; a resposta é que não chega.
        throw new Error('a resposta se perdeu');
      }
      return r;
    };
    try {
      assert.equal(status(await c4.request('invite.resolve', { codeOrLink: code })), 'ok');
      const perdido = await c4.request('invite.redeem', { codeOrLink: code });
      assert.equal(perdido.ok, false);
      assert.equal(c4.runtime.get(communityId), undefined);
      const hex = identidade.publicKey.toString('hex');
      await ate(() => aberta.projector.ds.members.get(hex)?.state === 'active', 'o member.join não foi aplicado no host');
      const tamanho = aberta.core.length;

      // O app reabre: sessão nova, mesma identidade, comunidade nenhuma aqui.
      await c4.close();
      abertos.splice(abertos.indexOf(c4), 1);
      const c4b = await no({ rotulo: 'cand-orc-4b', bootstrap: testnet!.bootstrap, identity: identidade, displayName: 'C4' });
      abertos.push(c4b);
      const previa = await c4b.request('invite.resolve', { codeOrLink: code });
      assert.equal(status(previa), 'already-member', JSON.stringify(previa));
      // Contrafactual: R-9 recusava o par (convite, autor) já usado — `E_INVITE_INVALID` —, e
      // a pessoa ficava membro no log e sem a comunidade na máquina.
      const red = await c4b.request('invite.redeem', { codeOrLink: code });
      assert.ok(red.ok, `o segundo resgate recusou: ${JSON.stringify(red)}`);
      assert.notEqual(c4b.runtime.get(communityId), undefined, 'a comunidade não abriu');
      assert.equal(aberta.core.length, tamanho, 'o segundo resgate escreveu outro registro');
    } finally {
      convites.redeem = original;
    }
  });

  it('colar de novo o código já resgatado responde "já está nessa comunidade" daqui, mesmo sem o host', async () => {
    const c3 = quemResgatou;
    const local = c3.runtime.get(communityId)!;
    await ate(() => local.projector.ds.invites.size > 0, 'a réplica não trouxe o convite');
    await host.close();
    abertos.splice(abertos.indexOf(host), 1);

    const t0 = Date.now();
    const r = await c3.request('invite.resolve', { codeOrLink: code });
    // Contrafactual: o host deixa de anunciar o tópico do convite que não aceita mais nada, e
    // ninguém responde nele — eram 24 s de procura e um "inalcançável".
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(status(r), 'already-member');
    assert.equal((r.data as { community: { id: string } }).community.id, communityId);
    assert.ok(Date.now() - t0 < 2_000, `a resposta levou ${Date.now() - t0} ms`);
  });
});
