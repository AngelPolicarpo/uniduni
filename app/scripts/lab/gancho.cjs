/**
 * Carregado antes do app (`electron -r`), no lugar do que é do sistema e não existe no laboratório.
 *
 * **As caixas** não têm como ser clicadas por dentro da página: aqui elas respondem sozinhas, e o que
 * disseram fica anotado para o ensaio conferir. `LAB_CAIXAS` é a pasta: `caixas.jsonl` guarda o que
 * apareceu, e `respostas.json` pode dizer `{"recusa": true}` ou `{"abrir": "/caminho"}`.
 *
 * **O chaveiro** é um de faz de conta, que cifra sem proteger. Com `LAB_SEM_CHAVEIRO=1` ele falta, como
 * num computador sem nenhum.
 *
 * **A página** recebe a parte do laboratório (`pagina.js`) antes da primeira linha do app.
 *
 * **O núcleo**, com `LAB_RASTRO=1`, anota cada tentativa de ligação (`rastro.cjs`).
 *
 * **O relógio**, com `LAB_RELOGIO`, está errado por tantos milissegundos, no app inteiro.
 */
const fs = require('node:fs');
const path = require('node:path');
const { app, dialog, safeStorage, session, shell, utilityProcess } = require('electron');

const { LAB_RASTRO, LAB_RELOGIO, LAB_CAIXAS } = process.env;
const erra = require('./relogio.cjs');
if (LAB_RELOGIO !== undefined) erra(Number(LAB_RELOGIO));
if (LAB_RASTRO === '1' || LAB_RELOGIO !== undefined) {
  const { fork } = utilityProcess;
  // O `-r` não vale para ele.
  utilityProcess.fork = (nucleo, args, o) => fork.call(utilityProcess, path.join(__dirname, 'antes-do-nucleo.cjs'), args, {
    ...o, env: { ...o.env, LAB_NUCLEO: nucleo, LAB_CAIXAS, ...(LAB_RASTRO === undefined ? {} : { LAB_RASTRO }), ...(LAB_RELOGIO === undefined ? {} : { LAB_RELOGIO }) },
  });
}

if (process.env.LAB_SEM_CHAVEIRO === '1') {
  // O app procuraria um chaveiro reabrindo a si mesmo, e o laboratório o perderia de vista. A procura já foi feita.
  const dados = app.commandLine.getSwitchValue('user-data-dir');
  fs.writeFileSync(path.join(dados, 'keystore-backend-probe'), JSON.stringify({ tentados: [], esgotadoEm: Date.now() }));
} else {
  const MARCA = Buffer.from('chaveiro-do-laboratorio:');
  const vira = (b) => Buffer.from(b.map((x) => x ^ 0x5a));
  safeStorage.isEncryptionAvailable = () => true;
  safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
  safeStorage.encryptString = (t) => Buffer.concat([MARCA, vira(Buffer.from(t, 'utf8'))]);
  safeStorage.decryptString = (b) => {
    if (!Buffer.from(b).subarray(0, MARCA.length).equals(MARCA)) throw new Error('não foi cifrado por este chaveiro');
    return vira(Buffer.from(b).subarray(MARCA.length)).toString('utf8');
  };
}

const pasta = LAB_CAIXAS;
const anota = (caixa) => fs.appendFileSync(path.join(pasta, 'caixas.jsonl'), `${JSON.stringify(caixa)}\n`);
const respostas = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(pasta, 'respostas.json'), 'utf8'));
  } catch {
    return {};
  }
};
/** As caixas recebem `(opcoes)` ou `(janela, opcoes)`. */
const opcoes = (args) => args[args.length - 1] ?? {};

if (pasta !== undefined) {
  // A captura de tela do laboratório é sintética. Exercite a porta e o
  // gerador de áudio reais sem abrir o servidor de som da sessão.
  const captura = require('../../dist/main/audioLinux.js');
  captura.temPipeWire = () => true;
  captura.AudioLinux.prototype.abrir = (porta) => {
    const blocos = Array.from({ length: 5 }, (_, i) => {
      const pcm = new Int16Array(2 * 480);
      for (let n = 0; n < 480; n++) {
        pcm[2 * n] = pcm[2 * n + 1] = 0.36 * 32767 * Math.sin(2 * Math.PI * 660 * (i * 480 + n) / 48000);
      }
      return new Uint8Array(pcm.buffer);
    });
    let atual = 0;
    porta.postMessage('pronto');
    const timer = setInterval(() => porta.postMessage(blocos[atual++ % blocos.length]), 10);
    porta.on('close', () => clearInterval(timer));
    porta.start();
  };
  const daPagina = path.join(pasta, 'pagina.cjs');
  const hora = LAB_RELOGIO === undefined ? '' : `(${erra})(${Number(LAB_RELOGIO)});`;
  fs.writeFileSync(daPagina, `require('electron').contextBridge.executeInMainWorld({ func: () => {\n${hora}\n${fs.readFileSync(path.join(__dirname, 'pagina.js'), 'utf8')}\n} });`);
  // Registrado antes do app: o `ready` dele vem depois do nosso.
  void app.whenReady().then(() => session.defaultSession.registerPreloadScript({ type: 'frame', filePath: daPagina }));
  dialog.showMessageBox = async (...args) => {
    const { message, detail, buttons = ['OK'], cancelId = 0 } = opcoes(args);
    const response = respostas().recusa === true ? cancelId : buttons.length - 1;
    anota({ tipo: 'pergunta', message, detail, buttons, response });
    return { response, checkboxChecked: false };
  };
  dialog.showErrorBox = (titulo, texto) => anota({ tipo: 'erro', titulo, texto });
  dialog.showSaveDialog = async (...args) => {
    const r = respostas();
    const filePath = path.join(pasta, path.basename(opcoes(args).defaultPath ?? 'arquivo'));
    anota({ tipo: 'salvar', filePath, recusa: r.recusa === true });
    return r.recusa === true ? { canceled: true, filePath: '' } : { canceled: false, filePath };
  };
  dialog.showOpenDialog = async (...args) => {
    const { abrir } = respostas();
    anota({ tipo: 'abrir', titulo: opcoes(args).title, abrir });
    return abrir === undefined ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [abrir] };
  };
  shell.openPath = async (p) => {
    anota({ tipo: 'abriu', p });
    return '';
  };
  shell.showItemInFolder = (p) => anota({ tipo: 'mostrou', p });
  shell.openExternal = async (url) => anota({ tipo: 'link', url });
}
