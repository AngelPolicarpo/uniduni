// Valores padrão, limites, precedência e registro das opções do núcleo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  DEFAULT_CONFIG,
  VARIAVEIS,
  lerArquivoDeConfig,
  resolveConfig,
  type ConfigResolvida,
} from '../src/l0/config/index.ts';
import { NdjsonLogger } from '../src/composition/logger.ts';
import { tempDir } from './helpers/composition.ts';
import { T0 } from './helpers/world.ts';

const semAmbiente = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...extra });

// ─── 1. O registro ─────────────────────────────────────────────────────────────────────

describe('§27.2 — o registro resolve, clampa e nomeia o que ajustou', () => {
  it('sem ambiente nem arquivo: os defaults da tabela, nada em `invalid`', () => {
    const c = resolveConfig({}, { env: semAmbiente(), arquivo: null });
    assert.deepEqual(c.invalid, []);
    assert.equal(c.turnRateKbps, 512);
    assert.equal(c.drainBudgetMs, 5_000);
    assert.equal(c.logLevel, 'info');
    assert.deepEqual(c.inviteRatePerPeer, { max: 30, janelaMs: 60_000 });
    assert.ok(Object.isFrozen(c));
  });

  it('todo default está dentro da própria faixa, e cada campo tem uma variável só', () => {
    const campos = new Set<string>();
    for (const [nome, v] of Object.entries(VARIAVEIS)) {
      if (v.tipo === 'shell') continue;
      assert.ok(!campos.has(v.campo), `${nome}: campo repetido`);
      campos.add(v.campo);
      if (v.tipo === 'int') assert.ok(v.padrao >= v.min && v.padrao <= v.max, `${nome}: default fora da faixa`);
    }
  });

  it('fora da faixa é CLAMPADO para o limite mais próximo, com o pedido e o usado', () => {
    const c = resolveConfig({}, {
      env: semAmbiente({ P2P_TURN_RATE_KBPS: '99999', P2P_IPC_STALE_MS: '0', P2P_DRAIN_BUDGET_MS: '60000' }),
    });
    assert.equal(c.turnRateKbps, 4_096);
    assert.equal(c.ipcStaleMs, 500);
    // A faixa termina em 7 000 porque o main encerra o processo em 8 s (§3.3).
    assert.equal(c.drainBudgetMs, 7_000);
    assert.deepEqual(
      c.invalid.find((i) => i.key === 'P2P_TURN_RATE_KBPS'),
      { key: 'P2P_TURN_RATE_KBPS', given: '99999', used: '4096', source: 'env' },
    );
    assert.equal(c.invalid.length, 3);
  });

  it('ilegível usa o DEFAULT — inclusive o `NaN` que passava adiante', () => {
    const c = resolveConfig({}, {
      env: semAmbiente({ P2P_TURN_RATE_KBPS: 'abc', P2P_IPC_STALE_MS: '1.5', P2P_LOG_LEVEL: 'verboso' }),
    });
    assert.equal(c.turnRateKbps, 512);
    assert.equal(c.ipcStaleMs, 3_000);
    assert.equal(c.logLevel, 'info');
    assert.equal(c.invalid.length, 3);
    assert.ok(c.invalid.every((i) => i.source === 'env'));
  });

  it('opção e taxa nas formas da tabela', () => {
    const c = resolveConfig({}, {
      env: semAmbiente({ P2P_LOG_LEVEL: 'TRACE', P2P_INVITE_RATE_PER_PEER: '20 / 30 s', P2P_INVITE_RATE_PER_SUBNET: '5000/60' }),
    });
    assert.equal(c.logLevel, 'trace');
    assert.deepEqual(c.inviteRatePerPeer, { max: 20, janelaMs: 30_000 });
    assert.deepEqual(c.inviteRatePerSubnet, { max: 1_000, janelaMs: 60_000 });
    assert.deepEqual(c.invalid.map((i) => [i.key, i.used]), [['P2P_INVITE_RATE_PER_SUBNET', '1000/60']]);
  });

  it('§24.1 — o canal dev liga `debug` só quando ninguém escolheu o nível', () => {
    assert.equal(resolveConfig({}, { env: semAmbiente({ P2P_BUILD_CHANNEL: 'dev' }) }).logLevel, 'debug');
    assert.equal(resolveConfig({}, { env: semAmbiente({ P2P_BUILD_CHANNEL: 'dev', P2P_LOG_LEVEL: 'warn' }) }).logLevel, 'warn');
  });

  it('precedência: ambiente > `config.json` > override > default', () => {
    const arquivo = { texto: JSON.stringify({ P2P_TURN_RATE_KBPS: 100, P2P_IPC_SUB_WINDOW: 40 }) };
    const c = resolveConfig({ turnRateKbps: 300, ipcSubWindow: 30, ipcStaleMs: 3200 }, {
      env: semAmbiente({ P2P_TURN_RATE_KBPS: '200' }),
      arquivo,
    });
    assert.equal(c.turnRateKbps, 200, 'o ambiente vence o arquivo');
    assert.equal(c.ipcSubWindow, 40, 'o arquivo vence o override');
    assert.equal(c.ipcStaleMs, 3200, 'o override vence o default');
    assert.deepEqual(c.invalid, []);
  });

  it('ilegível no ambiente NÃO reativa o arquivo: um erro de digitação não ressuscita valor esquecido', () => {
    const c = resolveConfig({}, {
      env: semAmbiente({ P2P_TURN_RATE_KBPS: 'quinhentos' }),
      arquivo: { texto: JSON.stringify({ P2P_TURN_RATE_KBPS: 100 }) },
    });
    assert.equal(c.turnRateKbps, 512);
    assert.equal(c.invalid[0]?.source, 'env');
  });

  it('`config.json` aceita número ou texto, e o clamp vale igual', () => {
    const c = resolveConfig({}, {
      env: semAmbiente(),
      arquivo: { texto: JSON.stringify({ P2P_TURN_RATE_KBPS: '64', P2P_IPC_SUB_WINDOW: 1 }) },
    });
    assert.equal(c.turnRateKbps, 64);
    assert.equal(c.ipcSubWindow, 16);
    assert.deepEqual(c.invalid, [{ key: 'P2P_IPC_SUB_WINDOW', given: '1', used: '16', source: 'file' }]);
  });

  it('§25.5 — as chaves só-ambiente não vêm do arquivo, e o valor delas não é repetido', () => {
    const c = resolveConfig({}, {
      env: semAmbiente(),
      arquivo: {
        texto: JSON.stringify({
          P2P_STUN_SERVERS: 'stun:evil.example:3478',
          P2P_DATA_DIR: '/home/alguem/pasta',
          P2P_BUILD_CHANNEL: 'dev',
          P2P_INVENTADA: '/outro/caminho',
        }),
      },
    });
    assert.deepEqual(c.stunServers, DEFAULT_CONFIG.stunServers);
    assert.equal(c.p2pBuildChannel, 'prod', 'um arquivo não liga o canal dev');
    assert.equal(c.invalid.length, 4);
    // §24.2 — o valor pode ser caminho de arquivo do usuário: nem log nem tela o repetem.
    assert.ok(c.invalid.every((i) => i.given === '(omitido)' && i.source === 'file'));
    assert.ok(!JSON.stringify(c.invalid).includes('/home/alguem'));
  });

  it('arquivo malformado, que não é objeto ou ilegível é ignorado inteiro, com uma entrada só', () => {
    for (const [arquivo, given] of [
      [{ texto: '{ P2P_TURN_RATE_KBPS: 1' }, 'JSON inválido'],
      [{ texto: '[1, 2]' }, 'não é um objeto JSON'],
      [{ erro: 'EACCES' }, 'não foi possível ler (EACCES)'],
    ] as const) {
      const c = resolveConfig({}, { env: semAmbiente(), arquivo });
      assert.deepEqual(c.invalid, [{ key: 'config.json', given, used: 'arquivo ignorado', source: 'file' }]);
      assert.equal(c.turnRateKbps, 512);
    }
  });

  it('`lerArquivoDeConfig`: ausente é `null`, presente é o texto', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2p-config-'));
    try {
      assert.equal(lerArquivoDeConfig(path.join(dir, 'config.json')), null);
      fs.writeFileSync(path.join(dir, 'config.json'), '{"P2P_LOG_LEVEL":"warn"}');
      assert.deepEqual(lerArquivoDeConfig(path.join(dir, 'config.json')), { texto: '{"P2P_LOG_LEVEL":"warn"}' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('§17.2 guarda 2 — `P2P_STUN_SERVERS=""` continua sendo o desligamento explícito', () => {
    assert.deepEqual(resolveConfig({}, { env: semAmbiente({ P2P_STUN_SERVERS: '' }) }).stunServers, []);
  });
});

// ─── 2. O log ──────────────────────────────────────────────────────────────────────────

describe('§24.2/§27.2 — `config.invalid` no log, e só no escopo `config`', () => {
  it('o nível configurado filtra, e os campos de configuração só passam no escopo dela', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2p-log-'));
    try {
      const log = new NdjsonLogger({ dir, now: () => T0, level: 'warn' });
      log.info('rede', 'some');
      log.warn('config', 'config.invalid', { key: 'P2P_X', given: '9', used: '1', source: 'env' });
      log.warn('rede', 'vaza?', { key: 'P2P_X', given: 'segredo' });
      log.close();
      const linhas = fs
        .readFileSync(path.join(dir, fs.readdirSync(dir)[0]!), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      assert.equal(linhas.length, 2, '`info` abaixo de `warn` não entra');
      assert.equal(linhas[0]?.['key'], 'P2P_X');
      assert.equal(linhas[0]?.['used'], '1');
      assert.equal(linhas[1]?.['key'], undefined, 'fora do escopo `config` o campo não existe');
      assert.equal(linhas[1]?.['given'], undefined);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
