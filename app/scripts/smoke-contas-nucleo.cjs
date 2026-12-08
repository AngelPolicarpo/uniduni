/**
 * O main de mentira do `smoke:contas`, parte B (§3.6, emenda de 2026-12-08). Sobe o
 * `utilityProcess` REAL, conta por conta, com os argumentos e o ambiente que o main compõe
 * (`dist/main/ambienteDoNucleo.js`), responde a IPC-M como o main responde — inclusive
 * `accounts.otherIdentities`, a partir de uma lista que o próprio smoke controla — e aplica
 * à saída de cada núcleo a MESMA decisão pura do main (`decidirAoSairNucleo`, em
 * `dist/main/contas.js`). Sem janela e sem caixa nativa: o token de §15.3 é pedido na IPC-M,
 * que é o trecho depois da caixa.
 *
 *   rodado por `smoke-contas.mjs`, nunca à mão
 */
const { app, utilityProcess, MessageChannelMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const arg = (nome) => {
  const a = process.argv.find((x) => x.startsWith(`--${nome}=`));
  return a === undefined ? '' : a.slice(nome.length + 3);
};
const RAIZ = path.resolve(__dirname, '..');
const DATA_DIR = arg('data-dir');
const UTILITY = path.join(RAIZ, 'dist/utility/index.js');
const { ambienteDoNucleo, argumentosDoNucleo } = require(path.join(RAIZ, 'dist/main/ambienteDoNucleo.js'));
const contas = require(path.join(RAIZ, 'dist/main/contas.js'));

const ID_B = '0123456789abcdef';
const FRASE = 'frase secreta do smoke';
const t0 = Date.now();
const marcas = {};
function marca(nome, ok, detalhe = '') {
  marcas[nome] = ok ? 'OK' : 'FALHOU';
  console.log(`SMOKE_CONTAS:${nome}=${marcas[nome]}${detalhe ? ` (${detalhe})` : ''}`);
}

/** Uma conta aberta: o núcleo real e as duas portas, com o main de mentira atrás. */
function abrir(conta, estado) {
  const args = conta === undefined ? argumentosDoNucleo(false) : argumentosDoNucleo(false, conta);
  const env = ambienteDoNucleo(process.env, DATA_DIR, false);
  // Rede local morta: o smoke não sai para a DHT pública por causa de uma identidade de teste.
  env.P2P_BOOTSTRAP = '127.0.0.1:9';
  const child = utilityProcess.fork(UTILITY, args, { serviceName: 'smoke-contas-nucleo', env, stdio: 'pipe' });
  for (const fluxo of [child.stdout, child.stderr]) fluxo?.on('data', (d) => process.stdout.write(String(d)));
  const ipcM = new MessageChannelMain();
  const ipcR = new MessageChannelMain();
  child.postMessage({ kind: 'ipc-m-port' }, [ipcM.port2]);
  child.postMessage({ kind: 'ipc-r-port', epoch: 1 }, [ipcR.port1]);

  const mensagens = [];
  const esperas = [];
  const conferirEsperas = () => {
    for (const w of [...esperas]) {
      const achada = mensagens.find((m, i) => i >= w.desde && w.filtro(m));
      if (achada !== undefined) {
        esperas.splice(esperas.indexOf(w), 1);
        w.resolve(achada);
      }
    }
  };
  child.on('message', (m) => {
    mensagens.push(m);
    conferirEsperas();
  });
  let codigoDeSaida;
  const saida = new Promise((resolve) => {
    child.on('exit', (c) => {
      codigoDeSaida = c;
      mensagens.push({ e: '__exit', code: c });
      conferirEsperas();
      resolve(c);
    });
  });
  const esperar = (filtro, ms = 20_000, desde = 0) =>
    new Promise((resolve) => {
      const w = { filtro, resolve, desde };
      esperas.push(w);
      conferirEsperas();
      setTimeout(() => {
        const i = esperas.indexOf(w);
        if (i >= 0) {
          esperas.splice(i, 1);
          resolve(null);
        }
      }, ms).unref();
    });

  const tokens = new Map();
  let proximoToken = 9000;
  ipcM.port1.on('message', (e) => {
    const m = e.data;
    if (m.q === 'keystoreInfo' && m.id !== undefined) {
      ipcM.port1.postMessage({ a: 'keystoreInfo', id: m.id, available: true, backend: 'smoke' });
    } else if (m.q === 'wrapDataKey' && m.id !== undefined) {
      ipcM.port1.postMessage({ a: 'wrapDataKey', id: m.id, wrappedB64: m.dataKeyB64 });
    } else if (m.q === 'unwrapDataKey' && m.id !== undefined) {
      ipcM.port1.postMessage({ a: 'unwrapDataKey', id: m.id, dataKeyB64: m.wrappedB64 });
    } else if (m.q === 'file.save' && m.id !== undefined) {
      estado.backup = m.dataB64;
      ipcM.port1.postMessage({ id: m.id, ok: true, data: null });
    } else if (m.q === 'file.read' && m.id !== undefined) {
      ipcM.port1.postMessage(
        estado.backup === null ? { id: m.id, ok: false, code: 'E_CANCELLED' } : { id: m.id, ok: true, data: estado.backup },
      );
    } else if (m.q === 'accounts.otherIdentities' && m.id !== undefined) {
      estado.perguntasDeOutras++;
      ipcM.port1.postMessage({ id: m.id, ok: true, data: { publicKeys: estado.outras } });
    } else if (m.a === 'issueToken') {
      const r = tokens.get(m.id);
      tokens.delete(m.id);
      r?.(m.ok === true ? m.token : null);
    }
  });
  ipcM.port1.start();

  const pendentes = new Map();
  let proximo = 100;
  ipcR.port2.on('message', (e) => {
    const f = e.data;
    if (f.t !== 'res') return;
    const r = pendentes.get(f.id);
    if (r === undefined) return;
    pendentes.delete(f.id);
    r({ ok: f.ok, data: f.data, code: f.err?.code ?? null });
  });
  ipcR.port2.start();

  const pedir = (cmd, a = {}, authToken) =>
    new Promise((resolve) => {
      const id = ++proximo;
      pendentes.set(id, resolve);
      ipcR.port2.postMessage({ t: 'req', epoch: 1, id, cmd, arg: a, ...(authToken ? { authToken } : {}) });
      setTimeout(() => {
        if (pendentes.delete(id)) resolve({ ok: false, data: null, code: 'SMOKE_TIMEOUT' });
      }, 20_000).unref();
    });
  const token = (cmd) =>
    new Promise((resolve) => {
      const id = ++proximoToken;
      tokens.set(id, resolve);
      ipcM.port1.postMessage({ kind: 'issueToken', cmd, id });
    });
  const fechar = async () => {
    if (codigoDeSaida !== undefined) return codigoDeSaida;
    child.postMessage({ kind: 'shutdown' });
    const prazo = setTimeout(() => child.kill(), 15_000);
    const c = await saida;
    clearTimeout(prazo);
    return c;
  };
  return { mensagens, esperar, pedir, token, fechar, saida };
}

async function principal() {
  const estado = { backup: null, outras: [], perguntasDeOutras: 0 };
  const dirPadrao = contas.diretorioDaConta(DATA_DIR, 'padrao');
  const dirB = contas.diretorioDaConta(DATA_DIR, ID_B);

  // B1 — sem `--conta`, o núcleo abre `padrao`, em `<raiz>/p2p`, e diz que ela está vazia.
  const a = abrir(undefined, estado);
  const prontoA = await a.esperar((m) => m.e === 'ready' || m.e === 'blocked' || m.e === '__exit');
  marca(
    'SEM_ARGUMENTO_ABRE_PADRAO',
    prontoA?.e === 'ready' && prontoA.conta === 'padrao' && prontoA.contaVazia === true && prontoA.identidade === null &&
      fs.existsSync(path.join(dirPadrao, 'manifest.db')),
    JSON.stringify({ e: prontoA?.e, conta: prontoA?.conta, vazia: prontoA?.contaVazia }),
  );
  if (prontoA?.e !== 'ready') return;

  // B2 — criar avisa o main com o resumo (`account.identity`), e é o resumo da identidade real.
  const n0 = a.mensagens.length;
  const criada = await a.pedir('identity.create', { displayName: 'Ana', avatarColor: 3 });
  const aviso = await a.esperar((m) => m.e === 'account.identity', 10_000, n0);
  const eu = await a.pedir('query.identity');
  const chaveA = eu.data?.key;
  marca(
    'CRIAR_AVISA_O_MAIN',
    criada.ok === true && typeof chaveA === 'string' && aviso?.resumo?.publicKey === chaveA && aviso.resumo.displayName === 'Ana',
    `criar=${criada.ok ? 'ok' : criada.code} aviso=${aviso?.resumo?.publicKey?.slice(0, 8) ?? '-'}`,
  );

  // B3 — o backup sai com token da IPC-M, pela caixa de salvar do main.
  const tExport = await a.token('identity.export');
  const exportado = await a.pedir('identity.export', { passphrase: FRASE }, tExport);
  marca('EXPORTA', exportado.ok === true && typeof estado.backup === 'string' && estado.backup.length > 0, exportado.code ?? '');
  const codA = await a.fechar();
  marca('A_SAI_LIMPA', codA === 0, `código ${codA}`);

  // B4 — a conta nova abre no próprio diretório, vazia; os bancos das duas são distintos.
  const b = abrir(ID_B, estado);
  const prontoB = await b.esperar((m) => m.e === 'ready' || m.e === 'blocked' || m.e === '__exit');
  marca(
    'CONTA_NOVA_ISOLADA',
    prontoB?.e === 'ready' && prontoB.conta === ID_B && prontoB.contaVazia === true && prontoB.identidade === null &&
      fs.existsSync(path.join(dirB, 'manifest.db')) && fs.existsSync(path.join(dirB, 'LOCK')) &&
      fs.existsSync(path.join(dirPadrao, 'manifest.db')) && dirB !== dirPadrao,
    JSON.stringify({ e: prontoB?.e, conta: prontoB?.conta }),
  );
  if (prontoB?.e !== 'ready') return;

  // B5 — o backup da conta A, importado na B com o registro dizendo que A existe, é recusado
  // antes de gravar qualquer coisa.
  estado.outras = [chaveA];
  const n1 = b.mensagens.length;
  const tImport1 = await b.token('identity.import');
  const recusado = await b.pedir('identity.import', { passphrase: FRASE }, tImport1);
  const euB = await b.pedir('query.identity');
  const avisoIndevido = b.mensagens.slice(n1).some((m) => m.e === 'account.identity');
  marca(
    'DUPLICATA_RECUSADA',
    recusado.ok === false && recusado.code === 'E_IDENTITY_IN_OTHER_ACCOUNT' && euB.data?.key === undefined && !avisoIndevido &&
      estado.perguntasDeOutras >= 1,
    `import=${recusado.ok ? 'importou' : recusado.code} chave=${euB.data?.key?.slice(0, 8) ?? 'nenhuma'}`,
  );

  // B6 — mutação: com o registro vazio, o MESMO import passa. É a prova de que quem recusa é a
  // lista do main, e não outro defeito qualquer do caminho.
  estado.outras = [];
  const n2 = b.mensagens.length;
  const tImport2 = await b.token('identity.import');
  const importado = await b.pedir('identity.import', { passphrase: FRASE }, tImport2);
  const avisoImport = await b.esperar((m) => m.e === 'account.identity', 10_000, n2);
  marca(
    'MUTACAO_SEM_LISTA_IMPORTA',
    importado.ok === true && avisoImport?.resumo?.publicKey === chaveA,
    importado.ok ? 'importou' : importado.code,
  );

  // B7 — o wipe da B avisa `null`, o núcleo sai, e a decisão do main remove a B — só ela.
  const n3 = b.mensagens.length;
  const tWipe = await b.token('identity.wipe');
  const wipe = await b.pedir('identity.wipe', {}, tWipe);
  const avisoWipe = await b.esperar((m) => m.e === 'account.identity' && m.resumo === null, 10_000, n3);
  const codB = await Promise.race([b.saida, new Promise((r) => setTimeout(() => r('prazo'), 15_000))]);
  const decisao = contas.decidirAoSairNucleo({
    codigo: typeof codB === 'number' ? codB : null,
    conta: ID_B,
    wipeConcluido: avisoWipe !== null,
    descartarVazia: false,
    identidadeNula: false,
  });
  const apagou = decisao.removerConta === ID_B && contas.apagarDiretorioDaConta(DATA_DIR, ID_B);
  marca(
    'WIPE_REMOVE_SO_A_CONTA',
    wipe.ok === true && avisoWipe !== null && apagou && !fs.existsSync(dirB) && fs.existsSync(path.join(dirPadrao, 'manifest.db')),
    `wipe=${wipe.ok ? 'ok' : wipe.code} saída=${codB} remover=${decisao.removerConta}`,
  );

  // B8 — `--conta` fora da regra é recusa de abertura, nunca uma conta por fallback.
  const x = abrir('../x', estado);
  const bloqueio = await x.esperar((m) => m.e === 'blocked' || m.e === 'ready' || m.e === '__exit');
  await Promise.race([x.saida, new Promise((r) => setTimeout(r, 10_000))]);
  marca(
    'CONTA_INVALIDA_BLOQUEIA',
    bloqueio?.e === 'blocked' && bloqueio.code === 'E_VALIDATION' && !fs.existsSync(path.join(DATA_DIR, 'x')),
    JSON.stringify({ e: bloqueio?.e, code: bloqueio?.code }),
  );
  if (bloqueio?.e === 'ready') await x.fechar();

  // B9 — a conta A, reaberta, tem a mesma identidade: o wipe da B não a tocou.
  const a2 = abrir('padrao', estado);
  const prontoA2 = await a2.esperar((m) => m.e === 'ready' || m.e === 'blocked' || m.e === '__exit');
  marca(
    'A_INTEGRA_DEPOIS_DO_WIPE_DA_B',
    prontoA2?.e === 'ready' && prontoA2.identidade?.publicKey === chaveA && prontoA2.contaVazia === false,
    prontoA2?.identidade?.publicKey?.slice(0, 8) ?? JSON.stringify({ e: prontoA2?.e }),
  );
  if (prontoA2?.e === 'ready') await a2.fechar();
}

app.whenReady().then(async () => {
  try {
    await principal();
  } catch (err) {
    marca('EXCECAO', false, String(err?.stack ?? err));
  }
  const veredito = Object.keys(marcas).length > 0 && Object.values(marcas).every((v) => v === 'OK') ? 'PASSA' : 'REPROVA';
  console.log(`SMOKE_CONTAS:VEREDITO=${veredito}`);
  app.exit(veredito === 'PASSA' ? 0 : 1);
});
