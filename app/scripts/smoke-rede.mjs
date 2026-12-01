/**
 * `smoke:rede` — a configuração de rede atravessa do main ao núcleo como foi pedida
 * (§17.2 guarda 2; §25.5/U-21; §27.2). Ver `smoke-rede-nucleo.cjs` para os cinco cenários e para
 * a mutação embutida.
 *
 * Exige `npm run build` em app/ e o build do core/.
 *
 *   xvfb-run -a npm run smoke:rede
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..');
const UTILITY = path.join(RAIZ, 'dist/utility/index.js');
const AMBIENTE = path.join(RAIZ, 'dist/main/ambienteDoNucleo.js');
const ELECTRON = path.join(RAIZ, 'node_modules/electron/cli.js');
const NUCLEO = path.join(AQUI, 'smoke-rede-nucleo.cjs');

for (const f of [UTILITY, AMBIENTE]) {
  if (!fs.existsSync(f)) {
    console.error(`${f} não encontrado — rode \`npm run build\` em app/ antes.`);
    process.exit(2);
  }
}
if (process.env.DISPLAY === undefined && process.platform === 'linux') {
  console.error('sem DISPLAY: rode por `xvfb-run -a` ou aponte um display.');
  process.exit(2);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-rede-'));
const saida = [];
const filho = spawn(
  process.execPath,
  [ELECTRON, NUCLEO, `--utility=${UTILITY}`, `--ambiente=${AMBIENTE}`, `--tmp=${tmp}`, '--no-sandbox', '--password-store=basic_text'],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
const morte = setTimeout(() => filho.kill('SIGKILL'), 180_000);
filho.stdout.on('data', (d) => {
  saida.push(String(d));
  process.stdout.write(d);
});
filho.stderr.on('data', (d) => saida.push(String(d)));
const codigo = await new Promise((resolve) => {
  filho.on('exit', (c) => {
    clearTimeout(morte);
    resolve(c ?? 1);
  });
});
fs.rmSync(tmp, { recursive: true, force: true });

const texto = saida.join('');
const problemas = [];
function conferir(ok, msg) {
  console.log(`${ok ? '  ok  ' : ' FALHA'} ${msg}`);
  if (!ok) problemas.push(msg);
}

console.log('\nsmoke da configuração de rede (§17.2, §25.5)');
conferir(texto.includes('SMOKE_REDE:PADRAO=OK'), 'sem nada definido: STUN de terceiro ligado pelo default, indicador apagado');
conferir(texto.includes('SMOKE_REDE:DESLIGADO=OK'), 'P2P_STUN_SERVERS="" pelo caminho do main desliga e acende o indicador');
conferir(
  texto.includes('SMOKE_REDE:MUTACAO=OK'),
  'mutação: sem a composição do main a variável vazia some e o default liga (o cenário anterior mede algo)',
);
conferir(texto.includes('SMOKE_REDE:SHELL=OK'), '--user-data-dir e P2P_BOOTSTRAP chegam ao indicador');
conferir(
  texto.includes('SMOKE_REDE:CONFIG=OK'),
  '§27.2: o config.json de userData é lido, clampado e listado; a chave só-ambiente fica de fora; o log registra config.invalid',
);
conferir(codigo === 0, `o processo terminou com 0 (foi ${codigo})`);

if (problemas.length > 0) {
  console.log(`\nREPROVADO: ${problemas.length} problema(s).`);
  process.exit(1);
}
console.log('\nAPROVADO.');
