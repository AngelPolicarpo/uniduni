/**
 * Smoke do portal do Linux (§17.5, B32) — a captura de tela pelo `xdg-desktop-portal` real.
 *
 * No Wayland a escolha da fonte é da caixa do sistema, e o produto só vê o que volta dela.
 * O que este smoke existe para não deixar voltar: pedidas tela E janela juntas, o Electron
 * monta uma lista só, do tipo janela, e a tela inteira que a pessoa apontou voltava
 * `window:1:0:s`. O main concluía "janela", negava o som da máquina e a tela subia MUDA para
 * toda escolha — com a mensagem culpando o sistema. Nada na suíte de unidade alcança isso:
 * o rótulo é do Chromium, e só um portal de verdade o produz.
 *
 *   npm run smoke:portal       (não precisa de DISPLAY: a sessão gráfica é montada aqui)
 *
 * Exige `sway`, `pipewire`, `wireplumber`, `xdg-desktop-portal` e `xdg-desktop-portal-wlr`
 * (no Ubuntu: `sudo apt install --no-install-recommends sway xdg-desktop-portal-wlr pipewire
 * wireplumber`) e o `npm run build` de `app/`. Sem eles, sai com 2 e diz o que falta — nunca
 * aprovado.
 * Para medir o sinal de áudio, use também `pipewire-pulse`, `pactl` e `paplay`.
 * O ensaio cria um servidor de som próprio com uma saída virtual.
 *
 * Nada toca na sessão de quem roda: barramento D-Bus, PipeWire, compositor e portal sobem
 * num diretório de runtime próprio e morrem no fim. O sway roda sem tela, com DUAS saídas; o
 * "clique" da pessoa na caixa do portal é um seletor no estilo dmenu que lê o arquivo
 * `escolha`, e ele aponta a SEGUNDA saída.
 *
 * O que se mede (o detalhe de cada cenário está em `smoke-portal-janela.cjs`):
 *   tela        — o main pede ao portal só o tipo declarado; a fonte volta `screen:` e o som
 *                 é concedido; a imagem é a da tela apontada; e ela chega a outra
 *                 `RTCPeerConnection`.
 *   mutação     — o pedido antigo, com os dois tipos, rotula a mesma tela como janela.
 *   janela      — só onde o portal oferece janelas; onde não oferece, é NÃO MEDIDO, e o que
 *                 se confere é o produto saber disso (`AvailableSourceTypes`).
 *   desistência — nada apontado na caixa: a captura é negada, com um desfecho só.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..');
const ELECTRON = path.join(RAIZ, 'node_modules/electron/cli.js');
const JANELA = path.join(AQUI, 'smoke-portal-janela.cjs');
const PAGINA = path.join(AQUI, 'smoke-portal-pagina.html');
const CAPTURA = path.join(RAIZ, 'dist/main/captura.js');

if (process.platform !== 'linux') {
  console.error('smoke:portal é do Linux: o xdg-desktop-portal não existe nesta plataforma.');
  process.exit(2);
}
if (!fs.existsSync(CAPTURA)) {
  console.error(`${CAPTURA} não encontrado — rode \`npm run build\` em app/ antes.`);
  process.exit(2);
}

/** O primeiro caminho que existe: absoluto como está, nome solto procurado no PATH. */
function achar(candidatos) {
  for (const c of candidatos) {
    if (path.isAbsolute(c)) {
      if (fs.existsSync(c)) return c;
      continue;
    }
    for (const dir of (process.env.PATH ?? '').split(':')) {
      const p = path.join(dir, c);
      if (dir !== '' && fs.existsSync(p)) return p;
    }
  }
  return null;
}

const BIN = {
  'dbus-daemon': achar(['dbus-daemon']),
  sway: achar(['sway']),
  swaymsg: achar(['swaymsg']),
  pipewire: achar(['pipewire']),
  wireplumber: achar(['wireplumber']),
  'xdg-desktop-portal': achar(['/usr/libexec/xdg-desktop-portal', '/usr/lib/xdg-desktop-portal', 'xdg-desktop-portal']),
  'xdg-desktop-portal-wlr': achar(['/usr/libexec/xdg-desktop-portal-wlr', '/usr/lib/xdg-desktop-portal-wlr', 'xdg-desktop-portal-wlr']),
};
const faltam = Object.entries(BIN).filter(([, p]) => p === null).map(([n]) => n);
if (faltam.length > 0) {
  console.error(`NÃO MEDIDO — falta: ${faltam.join(', ')}.`);
  console.error('No Ubuntu: sudo apt install --no-install-recommends sway xdg-desktop-portal-wlr pipewire wireplumber');
  process.exit(2);
}

// ---------------------------------------------------------------------------------------
// A sessão privada.
// ---------------------------------------------------------------------------------------

const RT = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-portal-'));
fs.chmodSync(RT, 0o700);
const CFG = path.join(RT, 'cfg');
fs.mkdirSync(path.join(CFG, 'xdg-desktop-portal'), { recursive: true });
fs.mkdirSync(path.join(CFG, 'xdg-desktop-portal-wlr'), { recursive: true });

// O portal precisa saber que o backend da captura é o `wlr`.
fs.writeFileSync(path.join(CFG, 'xdg-desktop-portal', 'sway-portals.conf'), '[preferred]\ndefault=wlr\n');

// O "clique": o portal entrega as opções no stdin, uma por linha, e o seletor devolve a que
// casa com o arquivo `escolha`. Vazio é a pessoa fechando a caixa sem escolher.
const SELETOR = path.join(RT, 'escolher.sh');
fs.writeFileSync(
  SELETOR,
  [
    '#!/bin/sh',
    'ofertas=$(cat)',
    `printf '%s\\n' "$ofertas" >> '${path.join(RT, 'ofertas.log')}'`,
    `padrao=$(cat '${path.join(RT, 'escolha')}' 2>/dev/null)`,
    '[ -z "$padrao" ] && exit 0',
    `printf '%s\\n' "$ofertas" | grep -m1 -F -- "$padrao"`,
    '',
  ].join('\n'),
);
fs.chmodSync(SELETOR, 0o755);

// `max_fps`: a saída sem tela não tem taxa de atualização, e sem teto o portal anuncia uma
// faixa de quadros vazia (0/1 abaixo de 1/1) — a negociação do PipeWire falha antes de
// qualquer pixel. É limite da bancada, não do produto.
fs.writeFileSync(
  path.join(CFG, 'xdg-desktop-portal-wlr', 'config'),
  `[screencast]\nmax_fps=30\nchooser_type=dmenu\nchooser_cmd=${SELETOR}\n`,
);

const SWAY_CONF = path.join(RT, 'sway.conf');
fs.writeFileSync(
  SWAY_CONF,
  [
    'output HEADLESS-1 mode 640x360@30Hz position 0 0',
    'output HEADLESS-2 mode 640x360@30Hz position 640 0',
    'default_border none',
    'xwayland disable',
    '',
  ].join('\n'),
);

const pulso = achar(['pipewire-pulse']);
const paplay = achar(['paplay']);
const testarVolume = pulso !== null && paplay !== null && achar(['pactl']) !== null;
const socket = path.join(RT, 'pulse', 'native');
const env = {
  ...process.env,
  XDG_RUNTIME_DIR: RT,
  XDG_CONFIG_HOME: CFG,
  XDG_STATE_HOME: path.join(RT, 'estado'),
  PIPEWIRE_RUNTIME_DIR: RT,
  XDG_CURRENT_DESKTOP: 'sway',
  XDG_SESSION_TYPE: 'wayland',
  // O loopback da captura deve ficar dentro da sessão de teste, inclusive
  // quando quem iniciou o roteiro já tem um servidor de som aberto.
  PULSE_SERVER: `unix:${socket}`,
  PULSE_RUNTIME_PATH: path.dirname(socket),
  DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(RT, 'bus')}`,
};
delete env.DISPLAY;
delete env.WAYLAND_DISPLAY;
delete env.SWAYSOCK;
delete env.PIPEWIRE_REMOTE;

const filhos = [];
function subir(nome, cmd, args, extra = {}) {
  const log = fs.openSync(path.join(RT, `${nome}.log`), 'a');
  const filho = spawn(cmd, args, { env: { ...env, ...extra }, stdio: ['ignore', log, log] });
  filhos.push(filho);
  return filho;
}
async function esperar(oQue, cond, ms = 10_000) {
  const ate = Date.now() + ms;
  while (Date.now() < ate) {
    const v = cond();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${oQue} não subiu em ${ms} ms (logs em ${RT})`);
}
function encerrar() {
  for (const f of [...filhos].reverse()) {
    try {
      f.kill('SIGTERM');
    } catch {
      /* já morreu */
    }
  }
}
process.on('exit', encerrar);

/**
 * Derruba a bancada e apaga o diretório. A ordem importa: o portal de documentos, que o
 * D-Bus ativa sozinho, monta um FUSE em `$RT/doc` e só o desmonta quando morre — apagar
 * antes disso tropeça na montagem. Espera os filhos, espera a montagem sumir e só então
 * apaga; o que sobrar é avisado, nunca lançado.
 */
async function desmontar(apagar) {
  encerrar();
  await Promise.all(
    filhos.map(
      (f) =>
        new Promise((r) => {
          if (f.exitCode !== null || f.signalCode !== null) return r();
          const forca = setTimeout(() => f.kill('SIGKILL'), 3_000);
          f.once('exit', () => {
            clearTimeout(forca);
            r();
          });
        }),
    ),
  );
  const montado = () => fs.readFileSync('/proc/self/mountinfo', 'utf8').includes(` ${RT}/`);
  const ate = Date.now() + 5_000;
  while (montado() && Date.now() < ate) await new Promise((r) => setTimeout(r, 100));
  if (!apagar) return;
  try {
    fs.rmSync(RT, { recursive: true, force: true });
  } catch (e) {
    console.log(`(a bancada não foi apagada inteira: ${e.message})`);
  }
}

const problemas = [];
const naoMedidos = [];
function conferir(ok, msg) {
  console.log(`${ok ? '  ok  ' : ' FALHA'} ${msg}`);
  if (!ok) problemas.push(msg);
}
function naoMedido(msg) {
  console.log(`  --   ${msg}`);
  naoMedidos.push(msg);
}

let saida = '';
let encerrou = false;
try {
  subir('dbus', BIN['dbus-daemon'], ['--session', '--nofork', `--address=${env.DBUS_SESSION_BUS_ADDRESS}`]);
  await esperar('o D-Bus', () => fs.existsSync(path.join(RT, 'bus')));
  subir('pipewire', BIN.pipewire, []);
  await esperar('o PipeWire', () => fs.existsSync(path.join(RT, 'pipewire-0')));
  subir('wireplumber', BIN.wireplumber, []);
  if (pulso !== null) {
    subir('pulso', pulso, []);
    await esperar('o servidor de som da bancada', () => fs.existsSync(socket));
  }
  subir('sway', BIN.sway, ['-c', SWAY_CONF], {
    WLR_BACKENDS: 'headless',
    WLR_HEADLESS_OUTPUTS: '2',
    WLR_RENDERER: 'pixman',
    WLR_LIBINPUT_NO_DEVICES: '1',
  });
  const wayland = await esperar('o sway', () => fs.readdirSync(RT).find((f) => /^wayland-\d+$/.test(f)));
  const swaysock = await esperar('o IPC do sway', () => fs.readdirSync(RT).find((f) => /^sway-ipc\..*\.sock$/.test(f)));
  env.WAYLAND_DISPLAY = wayland;
  env.SWAYSOCK = path.join(RT, swaysock);
  subir('xdpw', BIN['xdg-desktop-portal-wlr'], ['-r', '-l', 'DEBUG']);
  subir('xdp', BIN['xdg-desktop-portal'], ['-r']);

  // O portal está de pé quando responde à pergunta que o PRODUTO faz a ele.
  const C = await import(`file://${CAPTURA}`);
  const executar = (cmd, args) =>
    new Promise((resolve, reject) => {
      const f = spawn(cmd, args, { env });
      let out = '';
      f.stdout.on('data', (d) => (out += d));
      f.on('error', reject);
      f.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} saiu com ${code}`))));
    });
  const ate = Date.now() + 15_000;
  let tipos = null;
  while (tipos === null && Date.now() < ate) {
    tipos = await C.tiposDoSeletorDoSistema(executar);
    if (tipos === null) await new Promise((r) => setTimeout(r, 300));
  }
  if (tipos === null) throw new Error(`o portal não respondeu AvailableSourceTypes (logs em ${RT})`);

  if (testarVolume) {
    // O sinal nunca toca na saída física. Todos os comandos falam com o socket privado.
    const sink = 'uniduni_ensaio';
    await executar('pactl', ['load-module', 'module-null-sink', 'sink_name=' + sink, 'rate=48000']);
    await executar('pactl', ['set-default-sink', sink]);
    const tom = Buffer.alloc(48_000 * 2);
    for (let i = 0; i < 48_000; i++) tom.writeInt16LE(Math.round(4096 * Math.sin(2 * Math.PI * i / 48)), 2 * i);
    const arquivo = path.join(RT, 'sinal.raw');
    fs.writeFileSync(arquivo, Buffer.concat(Array(60).fill(tom)));
    subir('sinal', paplay, ['-d', sink, '--raw', '--format=s16le', '--channels=1', '--rate=48000', arquivo]);
  }

  saida = await new Promise((resolve) => {
    const partes = [];
    const filho = spawn(
      process.execPath,
      [
        ELECTRON,
        JANELA,
        `--pagina=${PAGINA}`,
        `--rt=${RT}`,
        ...(testarVolume ? ['--testar-volume=1'] : []),
        '--no-sandbox',
        '--autoplay-policy=no-user-gesture-required',
        '--password-store=basic_text',
        `--user-data-dir=${path.join(RT, 'ud')}`,
      ],
      { env, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const registrar = (d) => {
      partes.push(String(d));
      fs.appendFileSync(path.join(RT, 'electron.log'), d);
    };
    const morte = setTimeout(() => {
      registrar('Tempo esgotado ao executar o Electron.\n');
      filho.kill('SIGKILL');
    }, 150_000);
    filho.stdout.on('data', registrar);
    filho.stderr.on('data', registrar);
    filho.on('close', (codigo, sinal) => {
      clearTimeout(morte);
      encerrou = codigo === 0;
      if (codigo !== 0) registrar(`Electron terminou com ${sinal ?? codigo}.\n`);
      resolve(partes.join(''));
    });
  });
} catch (e) {
  console.error(`a bancada não subiu: ${e.message}`);
  await desmontar(false);
  process.exit(2);
}

// ---------------------------------------------------------------------------------------
// O veredito.
// ---------------------------------------------------------------------------------------

function marca(chave) {
  const linha = saida.split('\n').find((l) => l.startsWith(`PORTAL:${chave}=`));
  return linha === undefined ? undefined : JSON.parse(linha.slice(`PORTAL:${chave}=`.length));
}
const verde = (c) => Array.isArray(c) && c[1] > 180 && c[0] < 90 && c[2] < 90;
const BYTES_MINIMOS = 4_096;

if (marca('ERRO') !== undefined) {
  console.error(saida);
  conferir(false, `a janela do smoke quebrou: ${marca('ERRO')}`);
}

console.log('\nportal real (sway sem tela + xdg-desktop-portal-wlr + PipeWire):');
conferir(encerrou, 'o Electron terminou normalmente');
const disp = marca('DISPOSICAO') ?? {};
conferir(
  disp['uniduni-smoke-verde'] === 'HEADLESS-2' && disp['uniduni-smoke-magenta'] === 'HEADLESS-1',
  `a bancada: verde na segunda tela, magenta na primeira (${JSON.stringify(disp)})`,
);

const suporte = marca('SUPORTE');
conferir(
  suporte?.systemPicker === true && Array.isArray(suporte.systemSourceTypes) && suporte.systemSourceTypes.includes('screen'),
  `o produto lê o que a caixa do sistema oferece (AvailableSourceTypes → ${JSON.stringify(suporte?.systemSourceTypes)})`,
);

const tela = marca('TELA');
conferir(
  JSON.stringify(tela?.pedidos) === JSON.stringify([['screen']]),
  `o main pede ao portal SÓ o tipo declarado (${JSON.stringify(tela?.pedidos)})`,
);
conferir(
  typeof tela?.ofertas === 'string' && tela.ofertas.trim() !== '' &&
    tela.ofertas.trim().split('\n').every((l) => l.startsWith('Monitor:')),
  `a caixa ofereceu só telas (${JSON.stringify(tela?.ofertas?.trim())})`,
);
conferir(
  typeof tela?.concessao?.video === 'string' && tela.concessao.video.startsWith('screen:') && tela.concessao.audio === 'pipewire',
  `tela inteira apontada volta como TELA, e o som da máquina é concedido (${JSON.stringify(tela?.concessao)})`,
);
conferir(tela?.pagina?.surface === 'monitor', `a trilha se diz tela (displaySurface=${tela?.pagina?.surface})`);
conferir(
  verde(tela?.pagina?.centro),
  `a imagem é a da tela APONTADA — a segunda, verde (${JSON.stringify(tela?.pagina?.centro)})`,
);
conferir(
  (tela?.pagina?.bytesDoOutroLado ?? 0) > BYTES_MINIMOS && verde(tela?.pagina?.centroDoOutroLado),
  `a imagem chega ao outro lado de uma RTCPeerConnection (${tela?.pagina?.bytesDoOutroLado ?? 0} B, ` +
    `${JSON.stringify(tela?.pagina?.centroDoOutroLado)})`,
);
if (pulso !== null) {
  conferir(tela?.pagina?.audioTracks === 1, `o som da máquina sobe junto (${tela?.pagina?.audioTracks} trilha de áudio)`);
  const som = tela?.pagina?.som;
  conferir(som && !som.eco && !som.ganho && !som.ruido,
    `a captura do sistema está sem o tratamento da voz (${JSON.stringify(som)})`);
  if (testarVolume) {
    for (const [modo, pagina] of [['música', marca('MUSICA')?.pagina], ['tela', tela?.pagina]]) {
      const { nivelCapturado, nivelRecebido, som } = pagina ?? {};
      conferir(som && !som.ganho, `ganho automático desligado para ${modo}`);
      conferir(pagina?.vozCapturada < -70 && pagina?.vozRecebida < -60,
        `${modo} sem retorno do Uniduni (captura ${pagina?.vozCapturada} dB, recepção ${pagina?.vozRecebida} dB)`);
      conferir(nivelCapturado > 0.078 && nivelCapturado < 0.099 && Math.abs(nivelRecebido - nivelCapturado) < 0.015,
        `${modo} via WebRTC (RMS capturado ${nivelCapturado}, recebido ${nivelRecebido})`);
    }
  } else {
    naoMedido('nível do monitor sem pactl e paplay');
  }
} else {
  naoMedido('trilha de áudio da sessão de teste indisponível sem pipewire-pulse');
}

const antigo = marca('PEDIDO_ANTIGO');
conferir(
  antigo?.tipo === 'window',
  `mutação: o pedido antigo (tela E janela) rotula a mesma tela como janela (${JSON.stringify(antigo)}) — ` +
    'se isto deixar de reprovar, o Electron mudou e o comentário de `tipoDaFonte` precisa ser revisto',
);

const janela = marca('JANELA');
if (janela?.naoOferecida === true) {
  conferir(
    !(suporte?.systemSourceTypes ?? []).includes('window'),
    'o portal não oferece janelas, e o produto sabe disso — o seletor tira "Uma janela" do alcance',
  );
  naoMedido('a captura de JANELA pelo portal — este compositor não oferece janelas (AvailableSourceTypes sem o bit 2)');
} else {
  conferir(
    typeof janela?.concessao?.video === 'string' && janela.concessao.video.startsWith('window:') && janela.concessao.audio === null,
    `uma janela apontada volta como JANELA, sem o som da máquina (${JSON.stringify(janela?.concessao)})`,
  );
  conferir(verde(janela?.pagina?.centro), `a imagem é a da janela apontada (${JSON.stringify(janela?.pagina?.centro)})`);
}

const desist = marca('DESISTENCIA');
conferir(
  desist?.concessao?.video === null && ['NotAllowedError', 'AbortError'].includes(desist?.pagina?.erro),
  `desistir na caixa nega a captura (${JSON.stringify({ concessao: desist?.concessao, erro: desist?.pagina?.erro })})`,
);
conferir(!saida.includes('segundo desfecho'), 'cada pedido teve um desfecho só (nenhum "segundo desfecho" no main)');

await desmontar(problemas.length === 0);
if (problemas.length > 0) console.log(`\nlogs da bancada em ${RT}`);
if (naoMedidos.length > 0) console.log(`\n${naoMedidos.length} cenário(s) NÃO MEDIDO(S) neste ambiente`);
console.log(problemas.length === 0 ? 'tudo verde' : `\n${problemas.length} problema(s)`);
process.exit(problemas.length === 0 ? 0 : 1);
