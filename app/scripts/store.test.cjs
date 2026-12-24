const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { validateConfiguration } = require('app-builder-lib/out/util/config/config');
const { DebugLogger } = require('builder-util');
const config = require('../electron-store.cjs');

test('o pacote x64 da Store não publica no GitHub nem substitui os alvos usuais', async () => {
  await validateConfiguration(config, new DebugLogger(false));
  assert.equal(config.publish, null);
  assert.equal(config.appx.electronUpdaterAware, false);
  assert.deepEqual(config.win.target, [{ target: 'appx', arch: ['x64'] }]);
  const base = require('../electron-builder.json');
  assert.equal(base.publish.provider, 'github');
  assert.deepEqual(base.win.target.map(t => t.target), ['nsis', 'portable']);
  assert.notEqual(config.directories.output, base.directories.output);
});

test('com identidade AppX nem o timer nem IPC podem acionar o atualizador NSIS', async () => {
  const handlers = new Map();
  const electron = {
    app: { isPackaged: true, getVersion: () => '1.6.0' },
    ipcMain: { handle: (ch, fn) => {
      assert.ok(!handlers.has(ch));
      handlers.set(ch, fn);
    } },
  };
  const mod = {};
  const codigo = fs.readFileSync(path.join(__dirname, '../dist/main/atualizacao.js'), 'utf8');
  vm.runInNewContext(codigo, {
    exports: mod,
    process: { windowsStore: true, env: { P2P_FORCE_UPDATE_CHECK: '1' } },
    require(id) {
      if (id === 'electron') return electron;
      assert.equal(id, 'electron-updater');
      return { get autoUpdater() { assert.fail('acessou o atualizador do GitHub'); } };
    },
    setTimeout() { assert.fail('agendou consulta ao GitHub'); },
  });
  mod.inicializarAtualizacao({}, () => assert.fail('pediu encerramento'));
  assert.equal(handlers.get('getAppVersion')(), '1.6.0');
  assert.equal(handlers.get('getUpdateStatus')().status, 'store');
  assert.equal((await handlers.get('checkForUpdates')()).status, 'store');
  await assert.rejects(handlers.get('downloadUpdate')(), /Microsoft Store/);
  assert.throws(handlers.get('applyUpdate'), /Nenhuma atualização/);
});
