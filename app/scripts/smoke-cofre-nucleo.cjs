/**
 * O main do `smoke:cofre` (B22). Roda o código de cofre do main de verdade
 * (`dist/main/cofre.js`: o probe de A13(5)(6) e as respostas da IPC-M ao oráculo) com o
 * `safeStorage` real, sobe o `utilityProcess` REAL com o ambiente que o main compõe
 * (`dist/main/ambienteDoNucleo.js`) e fala IPC-R com ele como o renderer falaria.
 *
 * Cada execução é UM boot da instalação. O probe pode relançar este processo com outro
 * `--password-store` (é o comportamento do produto, e é medido): por isso as marcas vão para
 * o arquivo `--resultado`, e não só para o stdout de quem o lançou.
 *
 *   --acao=criar   aceita o modo inseguro se pedido e cria a identidade
 *   --acao=abrir   só abre e diz com que identidade, ou com que erro parou
 *   --mutacao=nome-do-backend  o oráculo responde `available` pelo NOME do backend (o que
 *                              L-2 proíbe): o smoke tem de reprovar o cenário afetado
 *   --mutacao=main-mudo        o main não responde `keystoreInfo` (§3.2 L-2, regra 1)
 */
const { app, safeStorage, utilityProcess, MessageChannelMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const arg = (nome) => {
  const a = process.argv.find((x) => x.startsWith(`--${nome}=`));
  return a === undefined ? '' : a.slice(nome.length + 3);
};
const RAIZ = path.resolve(__dirname, '..');
const RESULTADO = arg('resultado');
const ACAO = arg('acao');
const MUTACAO = arg('mutacao');
const cofre = require(path.join(RAIZ, 'dist/main/cofre.js'));
const { ambienteDoNucleo, argumentosDoNucleo } = require(path.join(RAIZ, 'dist/main/ambienteDoNucleo.js'));

function marca(chave, valor) {
  const linha = `${chave}=${typeof valor === 'string' ? valor : JSON.stringify(valor)}`;
  fs.appendFileSync(RESULTADO, `${linha}\n`);
  console.log(`SMOKE_COFRE:${linha}`);
}

/** O `safeStorage` que o oráculo enxerga — o real, ou o da mutação. */
const cofreDoOraculo = {
  encryptString: (t) => safeStorage.encryptString(t),
  decryptString: (b) => safeStorage.decryptString(b),
  getSelectedStorageBackend: () => safeStorage.getSelectedStorageBackend(),
  isEncryptionAvailable:
    MUTACAO === 'nome-do-backend'
      ? () => safeStorage.getSelectedStorageBackend() !== 'basic_text'
      : () => safeStorage.isEncryptionAvailable(),
};

app.whenReady().then(() => {
  marca('BOOT', app.commandLine.getSwitchValue('password-store') || '-');
  marca('PID', String(process.pid));
  // A13(6) — antes de subir o núcleo, como no main: quando relança, este boot acaba aqui.
  if (cofre.resolverBackendDeSenha()) return;
  marca('BACKEND', safeStorage.getSelectedStorageBackend());
  marca('CIFRA', String(safeStorage.isEncryptionAvailable()));

  const child = utilityProcess.fork(path.join(RAIZ, 'dist/utility/index.js'), argumentosDoNucleo(true), {
    serviceName: 'smoke-cofre-nucleo',
    env: ambienteDoNucleo(process.env, app.getPath('userData'), false),
    stdio: 'pipe',
  });
  // O processo relançado pelo probe NÃO herda o stdout de quem lançou o primeiro (medido no
  // Electron 43): o que o núcleo diz tem de virar marca aqui, ou se perde nos boots da cadeia.
  for (const fluxo of [child.stdout, child.stderr]) {
    fluxo?.on('data', (d) => {
      const texto = String(d);
      process.stdout.write(texto);
      if (texto.includes('keystore.upgraded')) marca('MIGROU', 'sim');
    });
  }
  const ipcM = new MessageChannelMain();
  const ipcR = new MessageChannelMain();
  child.postMessage({ kind: 'ipc-m-port' }, [ipcM.port2]);
  child.postMessage({ kind: 'ipc-r-port', epoch: 1 }, [ipcR.port1]);

  ipcM.port1.on('message', (e) => {
    const m = e.data;
    if (MUTACAO === 'main-mudo' && m.q === 'keystoreInfo') return;
    cofre.responderCofre(m, (r) => ipcM.port1.postMessage(r), cofreDoOraculo);
  });
  ipcM.port1.start();

  const pendentes = new Map();
  let proximo = 100;
  ipcR.port2.on('message', (e) => {
    const f = e.data;
    if (f.t !== 'res') return;
    const resolver = pendentes.get(f.id);
    if (resolver === undefined) return;
    pendentes.delete(f.id);
    resolver({ ok: f.ok, data: f.data, code: f.err?.code ?? null });
  });
  ipcR.port2.start();
  const pedir = (cmd, a = {}) =>
    new Promise((resolve) => {
      const id = ++proximo;
      pendentes.set(id, resolve);
      ipcR.port2.postMessage({ t: 'req', epoch: 1, id, cmd, arg: a });
      setTimeout(() => {
        if (pendentes.delete(id)) resolve({ ok: false, data: null, code: 'SMOKE_TIMEOUT' });
      }, 15_000).unref();
    });

  let fim = false;
  const encerrar = () => {
    if (fim) return;
    fim = true;
    const prazo = setTimeout(() => {
      marca('ENCERRAMENTO', 'forcado');
      child.kill();
      app.exit(0);
    }, 20_000);
    child.once('exit', () => {
      clearTimeout(prazo);
      marca('FIM', 'ok');
      app.exit(0);
    });
    child.postMessage({ kind: 'shutdown' });
  };

  child.on('exit', (codigo) => {
    if (fim) return;
    fim = true;
    marca('FIM', `nucleo-saiu-${codigo}`);
    app.exit(0);
  });

  child.on('message', async (m) => {
    if (m.e === 'blocked') {
      // Terminal (§3.3): o núcleo sai sozinho logo depois.
      marca('BLOQUEADO', m.code ?? '?');
      return;
    }
    if (m.e !== 'ready') return;
    const status = await pedir('core.status');
    marca('FASE', status.data?.phase ?? status.code);
    marca('MODO', status.data?.keystore ?? status.code);
    if (ACAO === 'criar') {
      const semAceite = await pedir('identity.create', { displayName: 'Cofre', avatarColor: 2 });
      marca('CRIAR_SEM_ACEITE', semAceite.ok ? 'criou' : semAceite.code);
      if (!semAceite.ok) {
        const aceite = await pedir('identity.acceptInsecureKeystore');
        marca('ACEITE', aceite.ok ? 'ok' : aceite.code);
        const criada = await pedir('identity.create', { displayName: 'Cofre', avatarColor: 2 });
        marca('CRIAR', criada.ok ? 'ok' : criada.code);
      }
    }
    const eu = await pedir('query.identity');
    marca('CHAVE', eu.data?.key ?? eu.code ?? 'nenhuma');
    encerrar();
  });
});
