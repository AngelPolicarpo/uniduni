const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { moldura } = require('../dist/main/janela.js');

test('o encaixe do Windows usa os controles de sistema e cabe em meia tela com escala de 150%', () => {
  const win = moldura('win32');
  assert.equal(win.frame, true);
  assert.equal(win.transparent, false);
  assert.equal(win.thickFrame && win.resizable && win.maximizable, true);
  assert.equal(win.titleBarStyle, 'hidden');
  assert.equal(win.titleBarOverlay.height, 28);
  assert.ok(win.minWidth <= Math.floor(1366 / 1.5 / 2));
  assert.ok(win.minHeight <= 320);
  assert.deepEqual(moldura('linux'), { frame: false, transparent: true, minWidth: 800, minHeight: 600 });
});

// Mesmo controlador do main. Apenas a janela, o painel e o Electron são substituídos.
function ambiente(platform = 'win32', executarComPrazo = async () => 'b true') {
  const icones = [], avisos = [];
  let saindo = false;
  const janela = Object.assign(new EventEmitter(), {
    visivel: true, minimizada: false,
    isVisible() { return this.visivel; },
    isMinimized() { return this.minimizada; },
    isDestroyed() { return false; },
    minimize() { this.minimizada = true; this.emit('minimize'); },
    restore() { this.minimizada = false; this.emit('restore'); },
    hide() { this.visivel = false; this.emit('hide'); },
    show() { this.visivel = true; this.emit('show'); },
    focus() {},
    webContents: Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      send: (canal, dado) => avisos.push([canal, dado]),
    }),
  });
  const electron = {
    app: { quit: () => { saindo = true; }, commandLine: { getSwitchValue: () => '' } },
    dialog: { showMessageBox: async () => ({ response: 0 }) },
    nativeImage: { createFromPath: () => ({ isEmpty: () => false, resize: () => ({}) }) },
    Menu: { buildFromTemplate: itens => itens },
    Tray: class extends EventEmitter {
      constructor() { super(); icones.push(this); }
      setToolTip() {}
      setContextMenu(menu) { this.menu = menu; }
      destroy() { this.destruido = true; }
      isDestroyed() { return !!this.destruido; }
    },
  };
  const mod = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/main/bandeja.js'), 'utf8'), {
    exports: mod, process: { platform },
    require: id => id === 'electron' ? electron : { executarComPrazo },
  });
  const bandeja = new mod.Bandeja(janela, 'uniduni.png', () => saindo);
  function interceptaX() {
    let interceptou = false;
    janela.emit('close', { preventDefault() { interceptou = true; } });
    return interceptou;
  }
  return { bandeja, janela, icones, avisos, interceptaX, painelDisponivel: mod.painelDisponivel };
}

test('o X só oculta por escolha, o ícone restaura e Sair continua encerrando', async () => {
  const { janela, bandeja, icones, avisos, interceptaX } = ambiente();
  assert.equal(interceptaX(), false);
  await bandeja.ocultar();
  assert.equal(janela.visivel, false);
  icones[0].emit('click');
  assert.equal(janela.visivel, true);
  assert.deepEqual(avisos, [['window-visible', false], ['window-visible', true]]);
  bandeja.aoFechar = true;
  assert.equal(interceptaX(), true);
  assert.equal(janela.visivel, false);
  assert.equal(icones.length, 1);
  icones[0].menu.find(item => item.label === 'Abrir Uniduni').click();
  assert.equal(janela.visivel, true);
  icones[0].menu.find(item => item.label === 'Sair do Uniduni').click();
  assert.equal(interceptaX(), false);
  janela.emit('closed');
  assert.equal(icones[0].isDestroyed(), true);
});

test('não retém o encerramento da sessão do Windows', () => {
  const { janela, bandeja, interceptaX } = ambiente();
  bandeja.aoFechar = true;
  janela.emit('query-session-end');
  assert.equal(interceptaX(), false);
});

test('Linux sem painel pode minimizar e não perde a janela', async () => {
  const { bandeja, janela, icones, painelDisponivel } = ambiente('linux', async () => 'b false');
  assert.equal(await painelDisponivel(async cmd => {
    if (cmd === 'busctl') throw new Error('comando ausente');
    return '(<true>,)';
  }), true);
  await bandeja.ocultar();
  assert.equal(icones.length, 0);
  assert.equal(janela.minimizada, true);
  bandeja.abrir();
  assert.equal(janela.minimizada, false);
  assert.equal(janela.visivel, true);
});

test('abrir pelo atalho cancela uma ida à bandeja ainda pendente', async () => {
  const { bandeja, janela, icones } = ambiente('linux');
  const pedido = bandeja.ocultar();
  bandeja.abrir();
  await pedido;
  assert.equal(janela.visivel, true);
  assert.equal(icones.length, 0);
});
