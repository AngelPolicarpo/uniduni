/**
 * Smoke do cofre (§3.2 L-2, emenda de 2026-09-05; ADR A13(5)(6); B22) — a migração entre
 * os modos do cofre com um chaveiro de verdade que aparece e some entre boots.
 *
 * A regra é do núcleo (`conciliarModoKeystore`) e tem teste de unidade com oráculo de
 * mentira. O que nenhuma suíte alcança é o caminho inteiro: o `safeStorage` real decidindo o
 * modo, o código de cofre do main (`main/cofre.ts`: o probe de backend e as respostas da
 * IPC-M) e o `utilityProcess` real reembrulhando — ou recusando reembrulhar — a Data Key no
 * `manifest.db` de uma instalação que sobrevive a vários boots.
 *
 *   npm run smoke:cofre
 *
 * Exige `npm run build` em `app/` e o build do `core/`, `dbus-daemon` e
 * `gnome-keyring-daemon` (no Ubuntu: `sudo apt install gnome-keyring dbus-bin`). Sem eles,
 * sai com 2 e diz NÃO MEDIDO — nunca aprovado. O Windows (DPAPI) não tem chaveiro que suma:
 * ali o modo é sempre `secure`, e este smoke não se aplica.
 *
 * Nada toca no chaveiro de quem roda. O D-Bus é próprio e **sem ativação de serviço**: o
 * sistema traz `org.freedesktop.secrets.service`, e num barramento comum o libsecret
 * acordaria um gnome-keyring trancado que fica esperando senha numa caixa que não existe —
 * foi assim que a primeira tentativa desta bancada travou. Aqui o chaveiro só existe quando
 * o smoke o sobe, destrancado, e some quando o smoke o derruba.
 *
 * Duas instalações, porque o Linux tem dois caminhos até o chaveiro:
 *
 *   desktop  — sessão GNOME: o Electron reconhece o ambiente e escolhe o libsecret sozinho.
 *              Sem chaveiro → inseguro e aceite; chaveiro aparece → migra para `secure` com a
 *              mesma identidade (`keystore.upgraded`); some → `E_KEYSTORE_MODE_CHANGED` sem
 *              apagar nada; volta → abre. E o main mudo → `E_KEYSTORE_UNAVAILABLE` (regra 1).
 *   headless — sem ambiente reconhecido (WSL2, SSH, contêiner): só o probe de A13(5) chega
 *              ao chaveiro, relançando com `--password-store`. Mede a cadeia de candidatos, o
 *              esgotamento datado, o backend aprovado reaplicado no boot seguinte e as mesmas
 *              duas migrações.
 *
 * Mutação embutida: o oráculo que responde `available` pelo NOME do backend (L-2 manda
 * decidir por `isEncryptionAvailable()`). Na sessão GNOME sem chaveiro o nome é
 * `gnome_libsecret`, e o núcleo teria de parar com outro erro que não o nomeado.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..');
const ELECTRON = path.join(RAIZ, 'node_modules/electron/cli.js');
const NUCLEO = path.join(AQUI, 'smoke-cofre-nucleo.cjs');
const exigidos = [
  path.join(RAIZ, 'dist/main/cofre.js'),
  path.join(RAIZ, 'dist/main/ambienteDoNucleo.js'),
  path.join(RAIZ, 'dist/utility/index.js'),
];

if (process.platform !== 'linux') {
  console.error('NÃO MEDIDO — smoke:cofre é do Linux: no Windows o DPAPI não some entre boots.');
  process.exit(2);
}
for (const f of exigidos) {
  if (!fs.existsSync(f)) {
    console.error(`${f} não encontrado — rode \`npm run build\` em app/ (e o build do core) antes.`);
    process.exit(2);
  }
}
function achar(nome) {
  for (const dir of (process.env.PATH ?? '').split(':')) {
    const p = path.join(dir, nome);
    if (dir !== '' && fs.existsSync(p)) return p;
  }
  return null;
}
const BIN = { 'dbus-daemon': achar('dbus-daemon'), 'gnome-keyring-daemon': achar('gnome-keyring-daemon') };
const faltam = Object.entries(BIN).filter(([, p]) => p === null).map(([n]) => n);
if (faltam.length > 0) {
  console.error(`NÃO MEDIDO — falta: ${faltam.join(', ')}. No Ubuntu: sudo apt install gnome-keyring dbus-bin`);
  process.exit(2);
}

// O `better-sqlite3` do núcleo, compilado para o Node: é por ele que se lê o que ficou no disco.
const Database = createRequire(path.resolve(RAIZ, '../core/package.json'))('better-sqlite3');

// ---------------------------------------------------------------------------------------
// A bancada: runtime, dados e configuração próprios; barramento sem ativação.
// ---------------------------------------------------------------------------------------

const RT = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-cofre-'));
fs.chmodSync(RT, 0o700);
for (const d of ['data', 'cfg', 'home']) fs.mkdirSync(path.join(RT, d));
const CONF = path.join(RT, 'bus.conf');
fs.writeFileSync(
  CONF,
  [
    '<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"',
    ' "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">',
    '<busconfig>',
    '  <type>session</type>',
    `  <listen>unix:path=${path.join(RT, 'bus')}</listen>`,
    '  <auth>EXTERNAL</auth>',
    '  <policy context="default">',
    '    <allow send_destination="*" eavesdrop="true"/>',
    '    <allow eavesdrop="true"/>',
    '    <allow own="*"/>',
    '  </policy>',
    '</busconfig>',
    '',
  ].join('\n'),
);

const envBase = {
  ...process.env,
  XDG_RUNTIME_DIR: RT,
  XDG_DATA_HOME: path.join(RT, 'data'),
  XDG_CONFIG_HOME: path.join(RT, 'cfg'),
  HOME: path.join(RT, 'home'),
  DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(RT, 'bus')}`,
};
for (const v of ['XDG_CURRENT_DESKTOP', 'DESKTOP_SESSION', 'GNOME_DESKTOP_SESSION_ID', 'KDE_FULL_SESSION', 'GNOME_KEYRING_CONTROL']) {
  delete envBase[v];
}

const vivos = new Set();
function matar(filho) {
  try {
    filho.kill('SIGKILL');
  } catch {
    /* já morreu */
  }
}
process.on('exit', () => {
  for (const f of vivos) matar(f);
});
async function esperar(oQue, cond, ms = 10_000) {
  const ate = Date.now() + ms;
  while (Date.now() < ate) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${oQue} não aconteceu em ${ms} ms (bancada em ${RT})`);
}
function aguardarSaida(filho, ms) {
  return new Promise((resolve) => {
    if (filho.exitCode !== null || filho.signalCode !== null) return resolve();
    const forca = setTimeout(() => matar(filho), ms);
    filho.once('exit', () => {
      clearTimeout(forca);
      vivos.delete(filho);
      resolve();
    });
  });
}

const barramento = spawn(BIN['dbus-daemon'], [`--config-file=${CONF}`, '--nofork'], {
  env: envBase,
  stdio: ['ignore', 'ignore', fs.openSync(path.join(RT, 'dbus.log'), 'a')],
});
vivos.add(barramento);

function donoDoNome(nome) {
  const r = spawnSync(
    'dbus-send',
    ['--session', '--print-reply', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.NameHasOwner', `string:${nome}`],
    { env: envBase, encoding: 'utf8' },
  );
  return r.status === 0 && /boolean true/.test(r.stdout);
}

/** O chaveiro do sistema, destrancado. Primeira subida cria o `login`; as outras o abrem. */
let chaveiro = null;
async function subirChaveiro() {
  chaveiro = spawn(BIN['gnome-keyring-daemon'], ['--foreground', '--unlock', '--components=secrets'], {
    env: envBase,
    stdio: ['pipe', 'ignore', fs.openSync(path.join(RT, 'chaveiro.log'), 'a')],
  });
  vivos.add(chaveiro);
  chaveiro.stdin.end('senha-da-bancada');
  await esperar('o chaveiro no barramento', () => donoDoNome('org.freedesktop.secrets'));
}
async function derrubarChaveiro() {
  if (chaveiro === null) return;
  chaveiro.kill('SIGTERM');
  await aguardarSaida(chaveiro, 5_000);
  chaveiro = null;
  await esperar('o chaveiro sair do barramento', () => !donoDoNome('org.freedesktop.secrets'));
}

// ---------------------------------------------------------------------------------------
// Um boot da instalação, e o que ficou no disco depois dele.
// ---------------------------------------------------------------------------------------

let nBoot = 0;
function lerMarcas(resultado) {
  const marcas = new Map();
  const boots = [];
  const pids = [];
  for (const linha of fs.readFileSync(resultado, 'utf8').split('\n')) {
    const i = linha.indexOf('=');
    if (i < 0) continue;
    const [k, v] = [linha.slice(0, i), linha.slice(i + 1)];
    if (k === 'BOOT') boots.push(v);
    if (k === 'PID') pids.push(Number(v));
    marcas.set(k, v);
  }
  return { marcas, boots, pids };
}
const vivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Lança o main do smoke e espera a cadeia inteira terminar. O processo relançado pelo probe
 * não herda o stdout do primeiro (medido no Electron 43), então quem diz "acabou" é a marca
 * `FIM` no arquivo de resultado, escrita pelo último boot da cadeia — e depois dela, a saída
 * de todo processo que a cadeia abriu.
 */
async function boot(ud, { acao = 'abrir', store = null, mutacao = '', desktop = false } = {}) {
  const resultado = path.join(RT, `boot-${++nBoot}.txt`);
  fs.writeFileSync(resultado, '');
  const args = [ELECTRON, NUCLEO, '--no-sandbox', `--user-data-dir=${ud}`, `--resultado=${resultado}`, `--acao=${acao}`];
  // Este ensaio só precisa do processo principal e do núcleo. O chaveiro é o
  // daemon real em um barramento privado mesmo quando não há sessão gráfica.
  if (!process.env.DISPLAY) args.push('--ozone-platform=headless');
  if (mutacao) args.push(`--mutacao=${mutacao}`);
  if (store) args.push(`--password-store=${store}`);
  const env = desktop ? { ...envBase, XDG_CURRENT_DESKTOP: 'GNOME' } : envBase;
  const filho = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  vivos.add(filho);
  let saida = '';
  filho.stdout.on('data', (d) => (saida += d));
  filho.stderr.on('data', (d) => (saida += d));
  let terminou = true;
  try {
    await esperar('a marca FIM do boot', () => lerMarcas(resultado).marcas.has('FIM'), 120_000);
  } catch {
    terminou = false;
  }
  const { pids } = lerMarcas(resultado);
  if (!terminou) for (const pid of pids) if (vivo(pid)) process.kill(pid, 'SIGKILL');
  // O próximo boot abre o mesmo `userData`: nenhum processo desta cadeia pode sobrar.
  await esperar('a cadeia sair', () => pids.every((pid) => !vivo(pid)), 15_000).catch(() => {
    for (const pid of pids) if (vivo(pid)) process.kill(pid, 'SIGKILL');
  });
  await aguardarSaida(filho, 5_000);
  fs.appendFileSync(path.join(RT, 'saida.log'), `\n===== boot ${nBoot} (${acao}${store ? ` ${store}` : ''}${mutacao ? ` ${mutacao}` : ''}) =====\n${saida}`);
  return { ...lerMarcas(resultado), saida, terminou };
}

/** O que a instalação guarda: o modo gravado, a Data Key embrulhada e os arquivos do probe. */
function disco(ud) {
  // O núcleo guarda os dados em `<userData>/p2p`; o probe do main, na raiz de `userData`.
  const db = new Database(path.join(ud, 'p2p', 'manifest.db'), { readonly: true, fileMustExist: true });
  try {
    const modo = db.prepare("SELECT value FROM meta WHERE key = 'keystore_mode'").get()?.value ?? null;
    const chave = db.prepare("SELECT ciphertext FROM secrets WHERE name = 'data_key'").get()?.ciphertext ?? null;
    const ler = (f) => (fs.existsSync(path.join(ud, f)) ? fs.readFileSync(path.join(ud, f), 'utf8').trim() : null);
    return {
      modo,
      dataKey: chave === null ? null : Buffer.from(chave).toString('utf8'),
      aprovado: ler('keystore-backend'),
      probe: ler('keystore-backend-probe'),
    };
  } finally {
    db.close();
  }
}

const problemas = [];
function conferir(ok, msg) {
  console.log(`${ok ? '  ok  ' : ' FALHA'} ${msg}`);
  if (!ok) problemas.push(msg);
}
const HEX64 = /^[0-9a-f]{64}$/;
const migrou = (b) => b.marcas.get('MIGROU') === 'sim';

try {
  await esperar('o D-Bus', () => fs.existsSync(path.join(RT, 'bus')));

  // ── Instalação A — sessão GNOME ─────────────────────────────────────────────────────
  console.log('\nsmoke do cofre (§3.2 L-2, A13) — sessão de desktop (GNOME)');
  const A = path.join(RT, 'instalacao-desktop');

  const a1 = await boot(A, { acao: 'criar', desktop: true });
  const a1d = disco(A);
  conferir(a1.terminou, 'sem chaveiro: o boot termina (nada espera senha)');
  conferir(a1.marcas.get('MODO') === 'insecure-fallback', `sem chaveiro: modo inseguro (veio ${a1.marcas.get('MODO')})`);
  conferir(
    a1.marcas.get('CRIAR_SEM_ACEITE') === 'E_KEYSTORE_INSECURE',
    `sem aceite a identidade não nasce: E_KEYSTORE_INSECURE (veio ${a1.marcas.get('CRIAR_SEM_ACEITE')})`,
  );
  conferir(a1.marcas.get('ACEITE') === 'ok' && a1.marcas.get('CRIAR') === 'ok', 'com o aceite de L-2 a identidade nasce');
  const chaveA = a1.marcas.get('CHAVE') ?? '';
  conferir(HEX64.test(chaveA), 'a identidade criada responde em query.identity');
  conferir(a1d.modo === 'insecure-fallback' && a1d.dataKey !== null, 'o disco grava o modo inseguro junto com a Data Key');

  await subirChaveiro();
  const a2 = await boot(A, { desktop: true });
  const a2d = disco(A);
  conferir(a2.marcas.get('MODO') === 'secure', `o chaveiro aparece: modo secure (veio ${a2.marcas.get('MODO')})`);
  conferir(migrou(a2), 'a migração sai no log como `keystore.upgraded`, sem pergunta (regra 2)');
  conferir(a2.marcas.get('CHAVE') === chaveA, 'a mesma identidade abre depois da migração');
  conferir(a2d.modo === 'secure', 'o disco passa a dizer `secure`');
  conferir(a2d.dataKey !== null && a2d.dataKey !== a1d.dataKey, 'a Data Key foi reembrulhada pelo chaveiro');

  await derrubarChaveiro();
  const a3 = await boot(A, { desktop: true });
  const a3d = disco(A);
  conferir(
    a3.marcas.get('BLOQUEADO') === 'E_KEYSTORE_MODE_CHANGED',
    `o chaveiro some: o núcleo para com E_KEYSTORE_MODE_CHANGED (veio ${a3.marcas.get('BLOQUEADO') ?? a3.marcas.get('MODO')})`,
  );
  conferir(a3d.modo === 'secure' && a3d.dataKey === a2d.dataKey, 'nada apagado nem reescrito: modo e Data Key intactos (regra 3)');

  // Mutação: o oráculo que responde pelo nome do backend. Mesmo cenário de a3.
  const a3m = await boot(A, { desktop: true, mutacao: 'nome-do-backend' });
  const nomeDoBackendPego = a3m.marcas.get('BLOQUEADO') !== 'E_KEYSTORE_MODE_CHANGED';
  conferir(
    nomeDoBackendPego,
    `mutação: com \`available\` pelo nome do backend o erro nomeado some (veio ${a3m.marcas.get('BLOQUEADO') ?? a3m.marcas.get('MODO')})`,
  );
  conferir(disco(A).dataKey === a2d.dataKey, 'mutação: nem ela apaga a Data Key');

  await subirChaveiro();
  const a4 = await boot(A, { desktop: true });
  const a4d = disco(A);
  conferir(a4.marcas.get('MODO') === 'secure' && a4.marcas.get('CHAVE') === chaveA, 'o chaveiro volta: abre com a mesma identidade');
  conferir(!migrou(a4) && a4d.dataKey === a2d.dataKey, 'sem migração nova: a Data Key é a mesma');

  const a5 = await boot(A, { desktop: true, mutacao: 'main-mudo' });
  conferir(
    a5.marcas.get('BLOQUEADO') === 'E_KEYSTORE_UNAVAILABLE',
    `o main mudo não vira modo inseguro: E_KEYSTORE_UNAVAILABLE (regra 1; veio ${a5.marcas.get('BLOQUEADO') ?? a5.marcas.get('MODO')})`,
  );
  const a5d = disco(A);
  conferir(a5d.modo === 'secure' && a5d.dataKey === a2d.dataKey, 'e não mexe no disco');
  await derrubarChaveiro();

  // ── Instalação B — sem ambiente reconhecido ─────────────────────────────────────────
  console.log('\nsmoke do cofre (§3.2 L-2, A13) — sem desktop (WSL2, SSH, contêiner)');
  const B = path.join(RT, 'instalacao-headless');
  const CADEIA = ['-', 'gnome-libsecret', 'kwallet6', 'kwallet5'];

  const b1 = await boot(B, { acao: 'criar' });
  const b1d = disco(B);
  conferir(
    JSON.stringify(b1.boots) === JSON.stringify(CADEIA),
    `sem chaveiro: o probe tenta os três candidatos, um relaunch cada (boots ${b1.boots.join(' → ')})`,
  );
  conferir(b1d.probe !== null && /esgotadoEm/.test(b1d.probe) && b1d.aprovado === null, 'o esgotamento fica datado e sem backend aprovado');
  conferir(b1.marcas.get('MODO') === 'insecure-fallback' && b1.marcas.get('CRIAR') === 'ok', 'modo inseguro, e com o aceite a identidade nasce');
  const chaveB = b1.marcas.get('CHAVE') ?? '';
  conferir(HEX64.test(chaveB) && b1d.modo === 'insecure-fallback', 'o disco grava o modo inseguro');

  await subirChaveiro();
  const b2 = await boot(B);
  conferir(
    JSON.stringify(b2.boots) === '["-"]' && b2.marcas.get('MODO') === 'insecure-fallback' && disco(B).dataKey === b1d.dataKey,
    'chaveiro instalado no mesmo dia: o boot sem switch não repete o probe (A13, um dia) e não mexe em nada',
  );

  const b3 = await boot(B, { store: 'gnome-libsecret' });
  const b3d = disco(B);
  conferir(b3.marcas.get('MODO') === 'secure' && migrou(b3), 'com `--password-store=gnome-libsecret` o chaveiro é visto e a migração acontece');
  conferir(b3.marcas.get('CHAVE') === chaveB && b3d.modo === 'secure' && b3d.dataKey !== b1d.dataKey, 'mesma identidade, Data Key reembrulhada');
  conferir(b3d.aprovado === 'gnome-libsecret' && b3d.probe === null, 'o backend que funcionou fica aprovado (A13 6)');

  const b4 = await boot(B);
  conferir(
    JSON.stringify(b4.boots) === '["-","gnome-libsecret"]' && b4.marcas.get('MODO') === 'secure' && !migrou(b4),
    `o boot seguinte reaplica o aprovado por relaunch e abre sem migrar (boots ${b4.boots.join(' → ')})`,
  );
  conferir(b4.marcas.get('CHAVE') === chaveB, 'com a mesma identidade');

  await derrubarChaveiro();
  const b5 = await boot(B);
  const b5d = disco(B);
  conferir(
    JSON.stringify(b5.boots) === JSON.stringify(['-', 'gnome-libsecret', 'kwallet6', 'kwallet5']),
    `o chaveiro some: aprovado reaplicado, falha, e a cadeia segue (boots ${b5.boots.join(' → ')})`,
  );
  conferir(b5.marcas.get('BLOQUEADO') === 'E_KEYSTORE_MODE_CHANGED', `e o núcleo para com E_KEYSTORE_MODE_CHANGED (veio ${b5.marcas.get('BLOQUEADO') ?? b5.marcas.get('MODO')})`);
  conferir(b5d.modo === 'secure' && b5d.dataKey === b3d.dataKey && b5d.aprovado === null, 'Data Key intacta; a aprovação obsoleta sai');

  await subirChaveiro();
  const b6 = await boot(B, { store: 'gnome-libsecret' });
  conferir(
    b6.marcas.get('MODO') === 'secure' && b6.marcas.get('CHAVE') === chaveB && !migrou(b6) && disco(B).dataKey === b3d.dataKey,
    'o chaveiro volta: abre com a mesma identidade e a mesma Data Key',
  );
  await derrubarChaveiro();
} catch (e) {
  conferir(false, `a bancada caiu: ${e.message}`);
}

for (const f of [...vivos]) matar(f);
await aguardarSaida(barramento, 3_000);
const manter = problemas.length > 0;
if (manter) console.log(`\nbancada mantida para inspeção em ${RT} (saida.log tem cada boot)`);
else fs.rmSync(RT, { recursive: true, force: true });
console.log(problemas.length === 0 ? '\ntudo verde' : `\n${problemas.length} problema(s)`);
process.exit(problemas.length === 0 ? 0 : 1);
