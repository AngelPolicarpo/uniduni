// §17.2 — STUN de terceiros: "configurável, com aviso".
//
// É a ÚNICA exceção nominal ao princípio de §25.4, e existe por causa da L-11: com o host
// atrás de NAT restrito, o STUN dele não é alcançável de fora, nenhum dos dois lados
// descobre endereço público, e a chamada entre provedores diferentes não fecha (§80).
//
// O que este arquivo trava: o default é LIGADO (emenda de 2026-08-25), o formato é validado
// em vez de corrigido, e a ordem das três origens da emenda de 2026-12-01 (B29) — ambiente,
// depois a chave da aba Rede, depois o default — vale no runtime de verdade: a chave muda a
// lista do `MediaHost` vivo e o diagnóstico deixa de contatar o terceiro. E, de §25.5 (U-21,
// B81), o que acende o indicador de configuração de rede fora do default.

import assert from 'node:assert/strict';
import path from 'node:path';
import { afterEach, describe, it, mock } from 'node:test';
import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';

import { resolveConfig } from '../src/l0/config/index.ts';
import { ManifestDb } from '../src/l0/manifest/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import type { MediaSocketTap } from '../src/l0/swarm/ports.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { bootCore } from '../src/composition/boot.ts';
import { consultados, redeForaDoPadrao, stunDeTerceiros } from '../src/composition/stunDeTerceiros.ts';
import { tempDir } from './helpers/composition.ts';
import { keypairFromSeed } from './helpers/world.ts';

const ORIGINAL = process.env['P2P_STUN_SERVERS'];

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env['P2P_STUN_SERVERS'];
  else process.env['P2P_STUN_SERVERS'] = ORIGINAL;
});

describe('§17.2 — STUN de terceiros', () => {
  it('vem LIGADO por padrão (emenda de 2026-08-25 sobre §17.2)', () => {
    delete process.env['P2P_STUN_SERVERS'];
    const lista = resolveConfig().stunServers;
    assert.equal(lista.length, 1);
    assert.match(lista[0]!, /^stun:/);
  });

  it('`P2P_STUN_SERVERS=""` DESLIGA — opt-out explícito vence o default', () => {
    // A distinção é entre "não definida" e "definida e vazia": confundi-las tornaria o
    // padrão indesligável, e um padrão que não se desliga não é padrão, é imposição.
    process.env['P2P_STUN_SERVERS'] = '';
    assert.deepEqual(resolveConfig().stunServers, []);
  });

  it('lixo na variável também desliga, em vez de cair no default calado', () => {
    process.env['P2P_STUN_SERVERS'] = 'http://nada,turn:relay.example:3478';
    assert.deepEqual(resolveConfig().stunServers, []);
  });

  it('aceita lista separada por vírgula', () => {
    process.env['P2P_STUN_SERVERS'] = 'stun:a.example:3478, stun:b.example:3478';
    assert.deepEqual(resolveConfig().stunServers, ['stun:a.example:3478', 'stun:b.example:3478']);
  });

  it('descarta o que não é STUN em vez de consertar — inclusive TURN de terceiro', () => {
    // §17.3: "não há TURN de terceiro e não haverá". Um `turn:` aqui não é engano de
    // digitação a corrigir: é uma coisa que a arquitetura recusa.
    process.env['P2P_STUN_SERVERS'] = 'turn:relay.example:3478,http://x,stun:ok.example:3478';
    assert.deepEqual(resolveConfig().stunServers, ['stun:ok.example:3478']);
  });

  it('override programático vale quando não há env', () => {
    delete process.env['P2P_STUN_SERVERS'];
    assert.deepEqual(resolveConfig({ stunServers: ['stun:x.example:3478'] }).stunServers, [
      'stun:x.example:3478',
    ]);
  });
});

/** Preferências de mentira: o mapa É o `local_device_pref`. */
function prefs(m: Record<string, string> = {}): (k: string) => string | null {
  return (k) => m[k] ?? null;
}

describe('§17.2 (emenda de 2026-12-01, B29) — as três origens, nesta ordem', () => {
  it('sem ambiente e sem escolha: o default, ligado', () => {
    delete process.env['P2P_STUN_SERVERS'];
    const e = stunDeTerceiros(prefs());
    assert.equal(e.source, 'default');
    assert.equal(e.enabled, true);
    assert.deepEqual(e.servers, resolveConfig().stunServers);
  });

  it('a chave da tela desliga: nada é consultado, e a lista continua nomeada para a tela', () => {
    delete process.env['P2P_STUN_SERVERS'];
    const e = stunDeTerceiros(prefs({ thirdPartyStun: '0' }));
    assert.deepEqual(e, { enabled: false, servers: resolveConfig().stunServers, source: 'user' });
    assert.deepEqual(consultados(e), []);
  });

  it('a chave religada volta ao servidor do default — ela não escolhe servidor (§25.5)', () => {
    delete process.env['P2P_STUN_SERVERS'];
    const e = stunDeTerceiros(prefs({ thirdPartyStun: '1' }));
    assert.equal(e.source, 'user');
    assert.deepEqual(e.servers, resolveConfig().stunServers);
  });

  it('o ambiente vence a chave nos dois sentidos', () => {
    process.env['P2P_STUN_SERVERS'] = '';
    assert.deepEqual(stunDeTerceiros(prefs({ thirdPartyStun: '1' })), { enabled: false, servers: [], source: 'env' });
    process.env['P2P_STUN_SERVERS'] = 'stun:meu.example:3478';
    assert.deepEqual(stunDeTerceiros(prefs({ thirdPartyStun: '0' })), {
      enabled: true,
      servers: ['stun:meu.example:3478'],
      source: 'env',
    });
  });
});

describe('§25.5 (U-21, B81) — o que acende o indicador de rede fora do default', () => {
  it('nada definido: nada aceso', () => {
    delete process.env['P2P_STUN_SERVERS'];
    assert.deepEqual(redeForaDoPadrao([]), []);
  });

  it('`P2P_STUN_SERVERS` diferente do default acende, inclusive vazia', () => {
    process.env['P2P_STUN_SERVERS'] = '';
    assert.deepEqual(redeForaDoPadrao([]), ['P2P_STUN_SERVERS']);
    process.env['P2P_STUN_SERVERS'] = 'stun:outro.example:3478';
    assert.deepEqual(redeForaDoPadrao([]), ['P2P_STUN_SERVERS']);
  });

  it('`P2P_STUN_SERVERS` IGUAL ao default não acende — o valor efetivo é o mesmo', () => {
    delete process.env['P2P_STUN_SERVERS'];
    process.env['P2P_STUN_SERVERS'] = resolveConfig().stunServers.join(',');
    assert.deepEqual(redeForaDoPadrao([]), []);
  });

  it('o que o shell declara entra, na ordem de §25.5, sem repetir', () => {
    process.env['P2P_STUN_SERVERS'] = '';
    assert.deepEqual(redeForaDoPadrao(['P2P_DATA_DIR', 'P2P_BOOTSTRAP', 'P2P_DATA_DIR']), [
      'P2P_BOOTSTRAP',
      'P2P_STUN_SERVERS',
      'P2P_DATA_DIR',
    ]);
  });
});

/**
 * Um swarm com socket de mídia de mentira: é o que faz `garantirMediaHost` e a sonda de
 * `diag.run` existirem sem DHT. Cada datagrama enviado fica registrado com o destino — é
 * assim que se vê QUEM foi contatado.
 */
class SwarmComSocket extends Swarm {
  readonly enviados: Array<{ host: string; port: number }> = [];
  readonly #tap: MediaSocketTap = {
    address: () => ({ host: '0.0.0.0', port: 1 }),
    publicAddress: () => ({ host: '203.0.113.9', port: 49737 }),
    send: (_d, a) => {
      this.enviados.push({ host: a.host, port: a.port });
    },
    tap: () => () => {},
  };
  override get backend(): never {
    return { mediaSocket: () => this.#tap } as never;
  }
}

async function runtimeComSocket(rotulo: string, redeDoShell?: readonly string[]) {
  const dir = tempDir(rotulo);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const swarm = new SwarmComSocket();
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const identity = keypairFromSeed(`${rotulo}-eu`);
  const runtime = await bootCore({
    dataDir: dir,
    manifest,
    view: openViewDb(path.join(dir, 'view.db')),
    swarm,
    dataKey: Buffer.alloc(32, 29),
    identity: () => identity,
    foldBuildId: 'stun-terceiros-29',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    schedule: () => 0,
    cancel: () => {},
    ...(redeDoShell !== undefined ? { redeForaDoPadrao: redeDoShell } : {}),
  });
  const pendentes = new Map<number, (r: { ok: boolean; data: unknown; code: string | null }) => void>();
  let proximo = 1;
  rendererSide.onMessage((raw) => {
    const f = raw as Record<string, unknown>;
    if (f['t'] !== 'res') return;
    const r = pendentes.get(f['id'] as number);
    if (r === undefined) return;
    pendentes.delete(f['id'] as number);
    r({ ok: f['ok'] as boolean, data: f['data'], code: (f['err'] as { code?: string } | undefined)?.code ?? null });
  });
  const request = (cmd: string, arg: unknown) =>
    new Promise<{ ok: boolean; data: unknown; code: string | null }>((resolve) => {
      const id = proximo++;
      pendentes.set(id, resolve);
      rendererSide.postMessage({ t: 'req', epoch: 1, id, cmd, arg, authToken: 'ok' });
    });
  return { runtime, swarm, request, fechar: async () => await runtime.close() };
}

type Rede = {
  thirdPartyStun: { enabled: boolean; servers: string[]; source: string };
  nonDefault: string[];
};

describe('§17.2/§15.4 (emenda de 2026-12-01) — a chave da aba Rede no runtime de verdade', () => {
  it('desligar tira o terceiro do MESMO MediaHost, sem reiniciar; religar devolve', async () => {
    delete process.env['P2P_STUN_SERVERS'];
    const r = await runtimeComSocket('stun-chave');
    try {
      const media = r.runtime.garantirMediaHost();
      assert.ok(media !== null);
      const terceiros = () => media.iceServers().filter((s) => s.terceiro === true).map((s) => s.urls);
      assert.deepEqual(terceiros(), resolveConfig().stunServers, 'default: o terceiro entra');

      const off = await r.request('settings.setThirdPartyStun', { enabled: false });
      assert.equal(off.ok, true);
      assert.deepEqual(terceiros(), [], 'desligado: a próxima chamada não recebe o terceiro');
      assert.equal(media.usaStunDeTerceiros, false);
      assert.ok(media.iceServers().some((s) => s.urls.startsWith('stun:203.0.113.9')), 'o do host continua');

      const prefs = (await r.request('query.preferences', {})).data as { network: Rede };
      assert.deepEqual(prefs.network.thirdPartyStun, { enabled: false, servers: resolveConfig().stunServers, source: 'user' });

      await r.request('settings.setThirdPartyStun', { enabled: true });
      assert.deepEqual(terceiros(), resolveConfig().stunServers);
      assert.equal((await r.request('settings.setThirdPartyStun', { enabled: 'sim' })).code, 'E_VALIDATION');
    } finally {
      await r.fechar();
    }
  });

  it('desligado, o diagnóstico também não contata o terceiro — senão a chave mentiria', async () => {
    delete process.env['P2P_STUN_SERVERS'];
    // O padrão é um nome, e quem vai à socket é o IP dele (emenda de 2026-12-24).
    const resolver = mock.method(dns, 'lookup', async () => ({ address: '198.51.100.7', family: 4 }));
    syncBuiltinESMExports();
    const r = await runtimeComSocket('stun-diag');
    try {
      const terceiro = resolveConfig().stunServers[0]!;
      const hostDoTerceiro = /^stuns?:([^:]+)/.exec(terceiro)![1]!;
      await r.request('settings.setThirdPartyStun', { enabled: false });
      const desligado = await r.request('diag.run', {});
      assert.equal(desligado.ok, true);
      assert.equal((desligado.data as { stunReachable: boolean }).stunReachable, false);
      assert.deepEqual(r.swarm.enviados.filter((e) => e.host === '198.51.100.7'), [], 'nenhum Binding saiu para o terceiro');
      assert.equal(resolver.mock.callCount(), 0, 'nem o nome dele foi consultado');

      await r.request('settings.setThirdPartyStun', { enabled: true });
      await r.request('diag.run', {});
      assert.equal(resolver.mock.calls[0]?.arguments[0], hostDoTerceiro);
      assert.ok(r.swarm.enviados.some((e) => e.host === '198.51.100.7'), 'ligado, a sonda pergunta a ele');
    } finally {
      resolver.mock.restore();
      syncBuiltinESMExports();
      await r.fechar();
    }
  });

  it('com `P2P_STUN_SERVERS` definida, a origem é o ambiente e ele acende o indicador', async () => {
    process.env['P2P_STUN_SERVERS'] = 'stun:meu.example:3478';
    const r = await runtimeComSocket('stun-ambiente', ['P2P_DATA_DIR']);
    try {
      await r.request('settings.setThirdPartyStun', { enabled: false });
      const prefs = (await r.request('query.preferences', {})).data as { network: Rede };
      assert.deepEqual(prefs.network.thirdPartyStun, { enabled: true, servers: ['stun:meu.example:3478'], source: 'env' });
      assert.deepEqual(prefs.network.nonDefault, ['P2P_STUN_SERVERS', 'P2P_DATA_DIR']);
      const media = r.runtime.garantirMediaHost()!;
      assert.deepEqual(
        media.iceServers().filter((s) => s.terceiro === true).map((s) => s.urls),
        ['stun:meu.example:3478'],
        'a chave gravou, mas o ambiente vence enquanto existir',
      );
    } finally {
      await r.fechar();
    }
  });
});
