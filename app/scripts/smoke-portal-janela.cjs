/**
 * A janela do `smoke:portal` (§17.5, B32) — o `setDisplayMediaRequestHandler` com a função
 * de PRODUTO (`dist/main/captura.js`), diante de um `xdg-desktop-portal` real. Rodado por
 * `smoke-portal.mjs`, dentro da sessão Wayland privada que ele monta; nunca à mão.
 *
 * Duas telas: a primeira mostra esta página (magenta), a segunda uma janela verde. O
 * "clique" da pessoa na caixa do portal é o arquivo `escolha` que o seletor de mentira do
 * smoke lê — e ele aponta a SEGUNDA tela, para que "a fonte concedida é a apontada" não
 * possa passar por acaso com a primeira.
 *
 * O núcleo é um dublê que concede: o que se mede aqui é o caminho do portal. A decisão do
 * núcleo sobre som e tipo é do `smoke:captura`, contra o `utilityProcess` real.
 */
const { app, BrowserWindow, desktopCapturer, ipcMain } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { AudioLinux, temPipeWire } = require('../dist/main/audioLinux.js');
const ts = require('typescript');
const C = require(path.join(__dirname, '../dist/main/captura.js'));

const arg = (nome) => (process.argv.find((a) => a.startsWith(`--${nome}=`)) ?? '').split('=')[1];
const PAGINA = arg('pagina');
const RT = arg('rt');

const diz = (chave, valor) => console.log(`PORTAL:${chave}=${JSON.stringify(valor)}`);
const escolher = (padrao) => fs.writeFileSync(path.join(RT, 'escolha'), padrao);
const OFERTAS = path.join(RT, 'ofertas.log');
const ofertasLidas = () => (fs.existsSync(OFERTAS) ? fs.readFileSync(OFERTAS, 'utf8') : '');
const swaymsg = (...args) =>
  new Promise((resolve) => execFile('swaymsg', args, (e, out) => resolve(e ? `ERRO ${e.message}` : out)));

/** Em que tela cada janela do smoke está, segundo o próprio compositor. */
async function disposicao() {
  const arvore = JSON.parse(await swaymsg('-t', 'get_tree'));
  const onde = {};
  const andar = (no, saida) => {
    const aqui = no.type === 'output' ? no.name : saida;
    if (typeof no.name === 'string' && no.name.startsWith('uniduni-smoke-')) onde[no.name] = aqui;
    for (const f of [...(no.nodes ?? []), ...(no.floating_nodes ?? [])]) andar(f, aqui);
  };
  andar(arvore, null);
  return onde;
}

app.on('window-all-closed', () => undefined);

app.whenReady().then(async () => {
  try {
    await principal();
    app.exit(0);
  } catch (e) {
    diz('ERRO', String(e?.stack ?? e));
    app.exit(1);
  }
});

async function principal() {
  const verde = new BrowserWindow({ width: 640, height: 360, backgroundColor: '#00ff00', title: 'uniduni-smoke-verde' });
  // A segunda tela fica parada até o portal conceder a captura. Só então
  // um canto muda para o compositor ter quadros novos para transmitir.
  await verde.loadURL(
    'data:text/html,' + encodeURIComponent(`<title>uniduni-smoke-verde</title>
      <style>
        body { margin: 0; background: #00ff00 }
        div { width: 24px; height: 24px; background: black; animation: pisca 500ms infinite alternate }
        @keyframes pisca { to { opacity: 0 } }
      </style><body></body>`),
  );
  const w = new BrowserWindow({
    width: 640,
    height: 360,
    backgroundColor: '#ff00ff',
    title: 'uniduni-smoke-magenta',
    webPreferences: { contextIsolation: true, preload: path.join(__dirname, '../dist/preload/index.js') },
  });
  const linux = new AudioLinux();
  ipcMain.on('audio-pipewire', (evento) => linux.abrir(evento.ports[0]));
  w.on('closed', () => linux.encerrar());
  await w.loadFile(PAGINA);
  // As opções e o leitor de PCM são os do produto.
  const fontes = ['opcoesDeCaptura', 'audioPipeWire'].map((nome) =>
    fs.readFileSync(path.join(__dirname, '../../frontend/src/live/', nome + '.ts'), 'utf8'));
  const js = ts.transpileModule(fontes.join('\n'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  await w.webContents.executeJavaScript(`{ const exports = {}; ${js} window.produto = exports; void 0; }`);
  await new Promise((r) => setTimeout(r, 500));
  await swaymsg('[title="uniduni-smoke-verde"]', 'move', 'container', 'to', 'output', 'HEADLESS-2');
  await swaymsg('[title="uniduni-smoke-magenta"]', 'move', 'container', 'to', 'output', 'HEADLESS-1');
  await new Promise((r) => setTimeout(r, 500));
  diz('DISPOSICAO', await disposicao());

  let declaracao = null;
  let pedidos = [];
  let concessao = null;
  w.webContents.session.setDisplayMediaRequestHandler((pedido, cb) => {
    C.atenderPedidoDeCaptura(
      {
        sessaoDeclarada: () => 's'.repeat(64),
        declaracao: () => declaracao,
        perguntarAoNucleo: async (_s, _kind, audio) => ({ allowed: true, sourceTypes: ['screen', 'window'], audio }),
        getSources: (o) => {
          pedidos.push(o.types);
          return desktopCapturer.getSources(o);
        },
        seletorDoSistema: () => C.seletorDoSistema(),
        temPipeWire,
      },
      (c) => {
        concessao = { video: c.video?.id ?? null, nome: c.video?.name ?? null, audio: c.audio ?? null };
        linux.autorizar(pedido.frame === w.webContents.mainFrame && pedido.audioRequested && c.audio === 'pipewire');
        C.responderCaptura(cb, c);
        if (concessao.video !== null && declaracao.kind === 'screen') {
          void verde.webContents.executeJavaScript('document.body.append(document.createElement("div"))');
        }
      },
    );
  });

  /** Um pedido inteiro: a declaração do renderer, o "clique" na caixa e a página medindo. */
  async function cenario(nome, { kind, audio, aponta, mode = 'share' }) {
    escolher(aponta);
    fs.writeFileSync(OFERTAS, '');
    declaracao = { kind, sourceId: null, audio, mode };
    pedidos = [];
    concessao = null;
    let limite;
    const pagina = await Promise.race([
      w.webContents.executeJavaScript(`medir(${JSON.stringify({ kind, audio })})`, true),
      new Promise((_, rejeita) => {
        limite = setTimeout(() => rejeita(new Error(`${nome} em espera há 35 s. ${JSON.stringify({ pedidos, concessao, ofertas: ofertasLidas() })}`)), 35_000);
      }),
    ]).finally(() => clearTimeout(limite));
    diz(nome, { pedidos, concessao, pagina, ofertas: ofertasLidas() });
  }

  // 0. O que o produto lê do portal — a mesma função que o `captureSupport` do main chama.
  const suporte = await C.suporteDeCaptura(process.platform, process.env, C.executarComPrazo);
  diz('SUPORTE', suporte);

  if (arg('testar-volume') === '1') {
    await cenario('MUSICA', { kind: 'screen', audio: true, aponta: 'Monitor: HEADLESS-2', mode: 'music' });
  }

  // 1. Tela inteira com som, apontando a SEGUNDA tela.
  await cenario('TELA', { kind: 'screen', audio: true, aponta: 'Monitor: HEADLESS-2' });

  // 2. Mutação embutida: o pedido antigo, tela E janela juntas, com a mesma tela apontada.
  escolher('Monitor: HEADLESS-2');
  try {
    const fontes = await desktopCapturer.getSources({ types: ['screen', 'window'] });
    diz('PEDIDO_ANTIGO', { fontes: fontes.map((f) => f.id), tipo: fontes[0] ? C.tipoDaFonte(fontes[0].id) : null });
  } catch (e) {
    diz('PEDIDO_ANTIGO', { erro: String(e) });
  }

  // 3. Uma janela — só onde o portal diz que oferece.
  if (suporte.systemSourceTypes?.includes('window')) {
    await cenario('JANELA', { kind: 'window', audio: true, aponta: 'uniduni-smoke-verde' });
  } else {
    diz('JANELA', { naoOferecida: true, systemSourceTypes: suporte.systemSourceTypes });
  }

  // 4. A pessoa desiste na caixa do sistema.
  await cenario('DESISTENCIA', { kind: 'screen', audio: false, aponta: '' });
}
