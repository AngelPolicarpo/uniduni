/**
 * O main de mentira do `smoke:rede` (§17.2 guarda 2, §25.5/U-21). Sobe o utility REAL do
 * produto com o ambiente e os argumentos compostos pelas MESMAS funções do main
 * (`dist/main/ambienteDoNucleo.js`) e pergunta `query.preferences` pela IPC-R, como o
 * renderer pergunta.
 *
 * O que só um Electron de verdade revela: variável de ambiente VAZIA não atravessa o
 * `utilityProcess.fork`. `P2P_STUN_SERVERS=""` — o desligamento explícito do STUN de
 * terceiro — chegava ao núcleo como "não definida" e ligava o default. O cenário
 * `MUTACAO` sobe o filho com o ambiente cru, sem a composição do main, e precisa continuar
 * mostrando o defeito: é a prova de que o cenário `DESLIGADO` mede alguma coisa.
 *
 *   xvfb-run -a npm run smoke:rede     (ou com DISPLAY já apontado)
 */
const fs = require('node:fs');
const path = require('node:path');
const { app, utilityProcess, MessageChannelMain } = require('electron');

const arg = (nome) => (process.argv.find((a) => a.startsWith(`--${nome}=`)) ?? '').split('=').slice(1).join('=');
const UTILITY = arg('utility');
const AMBIENTE = arg('ambiente');
const TMP = arg('tmp');
const { ambienteDoNucleo, argumentosDoNucleo } = require(AMBIENTE);
const t0 = Date.now();
const log = (m) => console.log(`[smoke-rede ${String(Date.now() - t0).padStart(5)}ms] ${m}`);

/** O ambiente do operador não pode contaminar a medida. */
function base(extra) {
  const env = { ...process.env };
  delete env.P2P_STUN_SERVERS;
  delete env.P2P_BOOTSTRAP;
  delete env.P2P_DATA_DIR;
  delete env.P2P_REMOVED_RETENTION_DAYS;
  delete env.P2P_SWARM_MAX_CONNECTIONS;
  return { ...env, ...extra };
}

/**
 * Um núcleo, uma pergunta. Resolve com `network` de `query.preferences`, ou `null`. O núcleo sai pelo mesmo pedido que o
 * app faz ao fechar: é na saída que as últimas linhas do log vão para o arquivo.
 */
function medir(nome, { env, args }) {
  return new Promise((resolve) => {
    const child = utilityProcess.fork(UTILITY, args, { serviceName: `smoke-rede-${nome}`, env });
    const ipcM = new MessageChannelMain();
    const ipcR = new MessageChannelMain();
    child.postMessage({ kind: 'ipc-m-port' }, [ipcM.port2]);
    child.postMessage({ kind: 'ipc-r-port', epoch: 1 }, [ipcR.port1]);
    let feito = false;
    const terminar = (v) => {
      if (feito) return;
      feito = true;
      clearTimeout(prazo);
      const matar = setTimeout(() => child.kill(), 9_000);
      child.once('exit', (codigo) => {
        clearTimeout(matar);
        if (codigo !== 0) log(`${nome}: o núcleo saiu com ${codigo}`);
        resolve(codigo === 0 ? v : null);
      });
      child.postMessage({ kind: 'shutdown' });
    };
    const prazo = setTimeout(() => terminar(null), 40_000);
    ipcM.port1.on('message', (e) => {
      const m = e.data;
      if (m.q === 'keystoreInfo') ipcM.port1.postMessage({ a: 'keystoreInfo', id: m.id, available: true, backend: 'smoke' });
      else if (m.q === 'wrapDataKey') ipcM.port1.postMessage({ a: 'wrapDataKey', id: m.id, wrappedB64: m.dataKeyB64 });
      else if (m.q === 'unwrapDataKey') ipcM.port1.postMessage({ a: 'unwrapDataKey', id: m.id, dataKeyB64: m.wrappedB64 });
    });
    ipcR.port2.on('message', (e) => {
      const f = e.data;
      if (f.t === 'res' && f.id === 1) terminar(f.ok ? f.data.network : null);
    });
    child.on('message', (m) => {
      if (m.e === 'ready') ipcR.port2.postMessage({ t: 'req', epoch: 1, id: 1, cmd: 'query.preferences', arg: {} });
      if (m.e === 'blocked') {
        log(`${nome}: núcleo bloqueado (${m.code})`);
        terminar(null);
      }
    });
    ipcM.port1.start();
    ipcR.port2.start();
  });
}

function dir(nome) {
  const d = path.join(TMP, nome);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

function marca(nome, ok, rede) {
  console.log(`SMOKE_REDE:${nome}=${ok ? 'OK' : 'FALHOU'} ${JSON.stringify(rede)}`);
  return ok;
}

app.whenReady().then(async () => {
  const resultados = [];

  // 1. Nada definido: o default ligado, nada aceso.
  let r = await medir('padrao', { env: ambienteDoNucleo(base({}), dir('padrao'), true), args: argumentosDoNucleo(false) });
  resultados.push(
    marca('PADRAO', r !== null && r.thirdPartyStun.enabled === true && r.thirdPartyStun.source === 'default' && r.nonDefault.length === 0, r),
  );

  // 2. `P2P_STUN_SERVERS=""` pelo caminho do main: desligado, origem ambiente, indicador aceso.
  r = await medir('desligado', {
    env: ambienteDoNucleo(base({ P2P_STUN_SERVERS: '' }), dir('desligado'), true),
    args: argumentosDoNucleo(false),
  });
  resultados.push(
    marca(
      'DESLIGADO',
      r !== null &&
        r.thirdPartyStun.enabled === false &&
        r.thirdPartyStun.source === 'env' &&
        JSON.stringify(r.nonDefault) === JSON.stringify(['P2P_STUN_SERVERS']),
      r,
    ),
  );

  // 3. Mutação: o mesmo pedido SEM a composição do main. Tem de continuar mostrando o
  //    defeito — a variável vazia some no caminho e o default liga.
  r = await medir('mutacao', { env: { ...base({ P2P_STUN_SERVERS: '' }), P2P_DATA_DIR: dir('mutacao') }, args: [] });
  resultados.push(marca('MUTACAO', r !== null && r.thirdPartyStun.enabled === true && r.thirdPartyStun.source === 'default', r));

  // 4. Raiz movida por `--user-data-dir` e bootstrap explícito: as duas chaves do shell.
  r = await medir('shell', {
    env: ambienteDoNucleo(base({ P2P_BOOTSTRAP: '127.0.0.1:49737' }), dir('shell'), true),
    args: argumentosDoNucleo(true),
  });
  resultados.push(marca('SHELL', r !== null && JSON.stringify(r.nonDefault) === JSON.stringify(['P2P_BOOTSTRAP', 'P2P_DATA_DIR']), r));

  // 5. §27.2 (B82) — o `config.json` em `userData`, lido pelo utility real: o valor fora da
  //    faixa é clampado, a chave só-ambiente é ignorada sem repetir o valor (o STUN segue no
  //    default) e o ilegível do ambiente usa o default. Cada um vira `config.invalid`, na
  //    aba Rede e no log do núcleo.
  const raizConfig = dir('config');
  fs.writeFileSync(
    path.join(raizConfig, 'config.json'),
    JSON.stringify({ P2P_SWARM_MAX_CONNECTIONS: 99999, P2P_STUN_SERVERS: 'stun:arquivo.example:3478' }),
  );
  r = await medir('config', {
    env: ambienteDoNucleo(base({ P2P_REMOVED_RETENTION_DAYS: 'abc' }), raizConfig, true),
    args: argumentosDoNucleo(false),
  });
  const invalidas = r?.invalidConfig ?? [];
  const achou = (k, src, used) => invalidas.some((i) => i.key === k && i.source === src && i.used.startsWith(used));
  const logs = path.join(raizConfig, 'p2p', 'logs');
  const textoDoLog = fs.existsSync(logs) ? fs.readdirSync(logs).map((f) => fs.readFileSync(path.join(logs, f), 'utf8')).join('') : '';
  resultados.push(
    marca(
      'CONFIG',
      r !== null &&
        invalidas.length === 3 &&
        achou('P2P_SWARM_MAX_CONNECTIONS', 'file', '512') &&
        achou('P2P_STUN_SERVERS', 'file', 'ignorada') &&
        achou('P2P_REMOVED_RETENTION_DAYS', 'env', '7') &&
        !JSON.stringify(invalidas).includes('arquivo.example') &&
        r.thirdPartyStun.source === 'default' &&
        textoDoLog.includes('"msg":"config.invalid"') &&
        textoDoLog.includes('"key":"P2P_SWARM_MAX_CONNECTIONS"'),
      r,
    ),
  );

  const veredito = resultados.every(Boolean) ? 'PASSA' : 'REPROVA';
  console.log(`SMOKE_REDE:VEREDITO=${veredito}`);
  app.exit(veredito === 'PASSA' ? 0 : 1);
});
