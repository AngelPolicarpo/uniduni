// B21 (fechado em 2026-12-07) — a validação da IPC-R medida contra a composição REAL.
//
// O teste de contrato do frontend (`frontend/src/live/__testes__/contrato.test.ts`) envenena
// cada campo de cada comando que a UI usa e exige que a fronteira recuse o tipo errado
// (§15.1 regra 8). Ele roda sobre um esboço, então não vê duas coisas, e é delas que este
// arquivo cuida:
//
//   1. o VALOR de tipo certo fora da regra — faixa, normalização, tabela fechada — é recusado
//      por quem conhece a regra, a composição, com o `field` de §20.1;
//   2. nenhuma das duas recusas deixa efeito: nem identidade criada, nem perfil trocado, nem
//      arquivo gravado, nem preferência mexida, nem convite emitido.
//
// O rig é o boot completo de `bootCore`, com `manifest`/`view` em diretório temporário e
// `IdentityManager` real — o que §58.9 pedia para fechar "a outra metade".

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { IdentityManager } from '../src/l0/identity/index.ts';
import { FallbackKeystoreOracle, acceptInsecure } from '../src/l0/keystore/index.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import type { CoreRuntime } from '../src/composition/boot.ts';
import { bootCore } from '../src/composition/boot.ts';
import { silentLogger } from '../src/composition/logger.ts';
import { tempDir } from './helpers/composition.ts';
import { T0 } from './helpers/world.ts';

const DATA_KEY = Buffer.alloc(32, 41);
const VENENO = { veneno: true };

type Resposta = { ok: boolean; data: unknown; code: string | null; field: string | null };

async function rig(rotulo: string, opts: { readonly semIdentidade?: boolean } = {}) {
  const dir = tempDir(rotulo);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const view = openViewDb(path.join(dir, 'view.db'));
  const manager = new IdentityManager(dir, new FallbackKeystoreOracle(), manifest);
  if (!opts.semIdentidade) await manager.create('Dona Raiz', 3);
  acceptInsecure(dir, 'rig');
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const arquivosGravados: Buffer[] = [];
  const runtime: CoreRuntime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm: new Swarm(),
    dataKey: DATA_KEY,
    identity: () => manager.getKeyPair(),
    identityManager: manager,
    foldBuildId: `b21-${rotulo}`,
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    now: () => T0 + 1000,
    schedule: () => 0,
    cancel: () => {},
    logger: silentLogger(),
    saveFile: async ({ data }) => {
      arquivosGravados.push(data);
      return { ok: true };
    },
    // Um arquivo de backup "escolhido" que nunca devia ser lido: o import recusado pela
    // forma não chega a pedir arquivo nenhum.
    readFile: async () => {
      throw new Error('o import recusado não pode chegar a ler arquivo');
    },
    exit: () => {},
  });

  const pendentes = new Map<number, (r: Resposta) => void>();
  let proximoId = 7000;
  rendererSide.onMessage((raw) => {
    const f = raw as Record<string, unknown>;
    if (f['t'] !== 'res') return;
    const resolver = pendentes.get(f['id'] as number);
    if (resolver === undefined) return;
    pendentes.delete(f['id'] as number);
    const erro = f['err'] as { code?: string; field?: string } | undefined;
    resolver({ ok: f['ok'] as boolean, data: f['data'], code: erro?.code ?? null, field: erro?.field ?? null });
  });
  const vivo = setInterval(() => {}, 5);

  return {
    runtime,
    manager,
    arquivosGravados,
    async pedir(cmd: string, arg: unknown): Promise<Resposta> {
      const id = ++proximoId;
      return await new Promise<Resposta>((resolve) => {
        pendentes.set(id, resolve);
        rendererSide.postMessage({ t: 'req', epoch: 1, id, cmd, arg, authToken: 'ok' });
      });
    },
    async fechar() {
      clearInterval(vivo);
      if (runtime.phase !== 'stopped') await runtime.close().catch(() => {});
      try {
        view.close();
      } catch {}
      try {
        manifest.close();
      } catch {}
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    },
  };
}

type Rig = Awaited<ReturnType<typeof rig>>;

/** Recusa com o código e o campo esperados — e a mensagem diz qual caso falhou. */
async function recusa(r: Rig, cmd: string, arg: unknown, field: string | null, caso: string): Promise<void> {
  const res = await r.pedir(cmd, arg);
  assert.equal(res.ok, false, `${caso}: ${cmd} devia recusar e respondeu ${JSON.stringify(res.data)}`);
  assert.equal(res.code, 'E_VALIDATION', `${caso}: código`);
  if (field !== null) assert.equal(res.field, field, `${caso}: field (§20.1)`);
}

describe('B21 — tipo na fronteira, valor na composição, e nenhuma recusa deixa efeito', () => {
  it('identity.create: tipo errado e valor fora da regra recusam com field, e a identidade não nasce', async () => {
    const r = await rig('create', { semIdentidade: true });
    try {
      assert.equal(r.runtime.phase, 'awaiting-identity');
      await recusa(r, 'identity.create', { displayName: VENENO, avatarColor: 1 }, 'displayName', 'tipo do nome');
      await recusa(r, 'identity.create', { displayName: 'Ana', avatarColor: '3' }, 'avatarColor', 'cor como texto');
      await recusa(r, 'identity.create', { displayName: 'A', avatarColor: 1 }, 'displayName', 'nome de 1 code point (§8.6)');
      await recusa(r, 'identity.create', { displayName: 'Ana', avatarColor: 9999 }, 'avatarColor', 'cor fora da paleta');
      await recusa(r, 'identity.create', { displayName: 'Ana', avatarColor: 1.5 }, 'avatarColor', 'cor fracionária');
      assert.equal(r.runtime.phase, 'awaiting-identity', 'recusa não pode criar identidade');
      assert.equal(r.manager.record, null);

      // O caminho é alcançável: com a forma e o valor certos, a mesma chamada cria.
      const ok = await r.pedir('identity.create', { displayName: 'Ana', avatarColor: 1 });
      assert.ok(ok.ok, JSON.stringify(ok));
    } finally {
      await r.fechar();
    }
  });

  it('identity.update e identity.setPresence: recusa sem trocar perfil nem presença', async () => {
    const r = await rig('perfil');
    try {
      const antes = { ...r.manager.record };
      await recusa(r, 'identity.update', { displayName: VENENO }, 'displayName', 'tipo do nome');
      await recusa(r, 'identity.update', { avatarColor: '2' }, 'avatarColor', 'cor como texto');
      await recusa(r, 'identity.update', { displayName: 'x'.repeat(40) }, 'displayName', 'nome acima de 32 (§8.6)');
      await recusa(r, 'identity.update', { avatarColor: -1 }, 'avatarColor', 'cor negativa');
      await recusa(r, 'identity.setPresence', { presence: 5 }, 'presence', 'presença numérica');
      await recusa(r, 'identity.setPresence', { presence: 'ocupado' }, null, 'presença fora da tabela de §6.1');
      assert.deepEqual({ ...r.manager.record }, antes, 'recusa não pode mexer no perfil');

      assert.ok((await r.pedir('identity.setPresence', { presence: 'dnd' })).ok);
      assert.equal(r.manager.record?.presence, 'dnd');
    } finally {
      await r.fechar();
    }
  });

  it('identity.export e identity.import: recusa antes de gravar ou ler arquivo', async () => {
    const r = await rig('backup');
    try {
      await recusa(r, 'identity.export', { passphrase: 12345678 }, 'passphrase', 'senha numérica no export');
      await recusa(r, 'identity.export', { passphrase: '' }, 'passphrase', 'senha vazia no export');
      assert.equal(r.arquivosGravados.length, 0, 'export recusado não pode gravar arquivo');
      await recusa(r, 'identity.import', { passphrase: VENENO }, 'passphrase', 'senha objeto no import');
      await recusa(r, 'identity.import', { passphrase: '' }, 'passphrase', 'senha vazia no import');

      assert.ok((await r.pedir('identity.export', { passphrase: 'senha-boa-do-rig' })).ok);
      assert.equal(r.arquivosGravados.length, 1);
    } finally {
      await r.fechar();
    }
  });

  it('settings.setVolume e setParticipantVolume: recusa sem mexer na preferência', async () => {
    const r = await rig('volume');
    try {
      const criada = await r.pedir('community.create', { name: 'Volume', iconColor: 0 });
      assert.ok(criada.ok, JSON.stringify(criada));
      const communityId = (criada.data as { communityId: string }).communityId;
      const outro = 'ab'.repeat(32);
      const antes = (await r.pedir('query.preferences', {})).data;

      await recusa(r, 'settings.setVolume', { kind: 'input', value: '80' }, 'value', 'volume como texto');
      await recusa(r, 'settings.setVolume', { kind: 'input', value: 101 }, 'value', 'volume acima de 100');
      await recusa(
        r,
        'settings.setParticipantVolume',
        { communityId, identityKey: outro, volume: VENENO },
        'volume',
        'volume do par como objeto',
      );
      await recusa(
        r,
        'settings.setParticipantVolume',
        { communityId, identityKey: outro, volume: -5 },
        'volume',
        'volume do par negativo',
      );
      assert.deepEqual((await r.pedir('query.preferences', {})).data, antes, 'recusa não pode mexer na preferência');

      assert.ok((await r.pedir('settings.setVolume', { kind: 'input', value: 80 })).ok);
      assert.notDeepEqual((await r.pedir('query.preferences', {})).data, antes);
    } finally {
      await r.fechar();
    }
  });

  it('invite.create: maxUses de tipo errado é recusa — antes, o convite nascia sem limite', async () => {
    const r = await rig('convite');
    try {
      const criada = await r.pedir('community.create', { name: 'Convites', iconColor: 0 });
      assert.ok(criada.ok, JSON.stringify(criada));
      const communityId = (criada.data as { communityId: string }).communityId;
      const antes = (await r.pedir('query.invites', { communityId })).data;

      await recusa(r, 'invite.create', { communityId, maxUses: '5' }, 'maxUses', 'usos como texto');
      await recusa(r, 'invite.create', { communityId, expiresInDays: VENENO }, 'expiresInDays', 'validade como objeto');
      await recusa(r, 'invite.create', { communityId, label: 7 }, 'label', 'rótulo numérico');
      assert.deepEqual((await r.pedir('query.invites', { communityId })).data, antes, 'recusa não pode emitir convite');

      const ok = await r.pedir('invite.create', { communityId, maxUses: 5 });
      assert.ok(ok.ok, JSON.stringify(ok));
      assert.equal((ok.data as { maxUses?: number }).maxUses, 5);
    } finally {
      await r.fechar();
    }
  });

  it('voice.setSelf: booleano de tipo errado é recusa, não `{}` sem efeito', async () => {
    const r = await rig('voz');
    try {
      await recusa(r, 'voice.setSelf', { muted: 'sim' }, 'muted', 'mudo como texto');
      await recusa(r, 'voice.setSelf', { cameraOn: 1 }, 'cameraOn', 'câmera numérica');
    } finally {
      await r.fechar();
    }
  });
});
