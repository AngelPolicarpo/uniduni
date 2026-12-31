/**
 * Smoke das contas numa instalação (§3.6, emenda de 2026-12-08; G10 emendado).
 *
 * Três partes, cada uma num nível diferente da fronteira:
 *
 *   A — Node puro sobre `dist/main/contas.js`: o caminho de uma conta (o único que vira
 *       `rm -r`), o registro (gravação atômica, reconstrução), as decisões puras do main e a
 *       paridade das caixas de §15.3 entre a cópia do main e a do núcleo.
 *   B — o `utilityProcess` REAL com um main de mentira (`smoke-contas-nucleo.cjs`): duas
 *       contas em diretórios distintos, a recusa de `E_IDENTITY_IN_OTHER_ACCOUNT` (com a
 *       mutação que prova quem recusa), o wipe que remove só a conta, `--conta` inválido.
 *   C — o MAIN REAL, o preload real e o núcleo real, com uma página de roteiro no lugar do
 *       renderer (`smoke-contas-pagina.html`): adicionar, a porta que só chega ao documento
 *       da conta do núcleo vivo, descartar a conta vazia, trocar e voltar.
 *
 *   xvfb-run -a npm run smoke:contas     (ou com DISPLAY já apontado)
 *
 * Requer `npm run build` em app/ e o build do core.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..');
const ELECTRON = path.join(RAIZ, 'node_modules/electron/cli.js');
const CONTAS = path.join(RAIZ, 'dist/main/contas.js');
const CAIXAS = path.join(RAIZ, 'dist/main/caixas.js');
const CAIXAS_DO_NUCLEO = path.resolve(RAIZ, '../core/dist/src/l3/ipcMain/index.js');

for (const p of [CONTAS, CAIXAS, path.join(RAIZ, 'dist/utility/index.js'), path.join(RAIZ, 'dist/main/index.js')]) {
  if (!fs.existsSync(p)) {
    console.error(`${p} não existe — rode \`npm run build\` em app/ antes.`);
    process.exit(2);
  }
}
if (!fs.existsSync(CAIXAS_DO_NUCLEO)) {
  console.error(`${CAIXAS_DO_NUCLEO} não existe — rode \`npm run build\` em core/ antes.`);
  process.exit(2);
}
if (process.env.DISPLAY === undefined && process.platform === 'linux') {
  console.error('sem DISPLAY: rode por `xvfb-run -a` ou aponte um display.');
  process.exit(2);
}

const require = createRequire(import.meta.url);
const contas = require(CONTAS);
const { CAIXA_POR_COMANDO } = require(CAIXAS);
const { COMANDOS_CONFIRMADOS } = await import(pathToFileURL(CAIXAS_DO_NUCLEO).href);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-contas-'));
const problemas = [];
function conferir(ok, msg) {
  console.log(`${ok ? '  ok  ' : ' FALHA'} ${msg}`);
  if (!ok) problemas.push(msg);
}
const lanca = (fn) => {
  try {
    fn();
    return null;
  } catch (e) {
    return e;
  }
};

// ─── A — Node puro ──────────────────────────────────────────────────────────────────
console.log('\nA — registro, caminho e decisões (Node puro)');
{
  const ud = path.join(tmp, 'a');
  fs.mkdirSync(ud, { recursive: true });
  const raiz = path.resolve(ud);
  conferir(contas.diretorioDaConta(ud, 'padrao') === path.join(raiz, 'p2p'), '`padrao` mora em <userData>/p2p (sem migração)');
  conferir(
    contas.diretorioDaConta(ud, '0123456789abcdef') === path.join(raiz, 'contas', '0123456789abcdef'),
    'conta nova mora em <userData>/contas/<id>',
  );
  const recusados = ['../x', '..', '', '.', 'PADRAO', '0123456789ABCDEF', '0123456789abcde', '0123456789abcdef0', '/etc', 'contas', '../../p2p', null, 7];
  const vazou = recusados.filter((id) => lanca(() => contas.diretorioDaConta(ud, id))?.code !== 'E_VALIDATION');
  conferir(vazou.length === 0, `todo id fora da regra é recusado com E_VALIDATION${vazou.length ? ` — vazou ${JSON.stringify(vazou)}` : ''}`);

  // Instalação nova: sem registro e sem diretório, nasce a `padrao` vazia.
  const novo = contas.lerRegistro(ud, 1000);
  conferir(
    novo.reconstruido && novo.registro.ativa === 'padrao' && novo.registro.contas.length === 1,
    'instalação nova reconstrói um registro com a `padrao` ativa',
  );

  // Reconstrução: varre p2p/ e contas/<id>/, ignora o que não é id.
  fs.mkdirSync(path.join(ud, 'p2p'), { recursive: true });
  fs.mkdirSync(path.join(ud, 'contas', 'aaaaaaaaaaaaaaaa'), { recursive: true });
  fs.mkdirSync(path.join(ud, 'contas', 'lixo'), { recursive: true });
  fs.writeFileSync(path.join(ud, 'contas.json'), '{ isto não é json');
  const rec = contas.lerRegistro(ud, 2000);
  conferir(
    rec.reconstruido &&
      rec.registro.ativa === 'padrao' &&
      JSON.stringify(rec.registro.contas.map((c) => c.id)) === JSON.stringify(['padrao', 'aaaaaaaaaaaaaaaa']) &&
      rec.registro.contas.every((c) => c.resumo === null),
    'registro ilegível é reconstruído pelos diretórios, com resumo nulo, `padrao` ativa',
  );

  // Gravação atômica e leitura de volta.
  const resumoA = { publicKey: 'a'.repeat(64), handle: 'ana', displayName: 'Ana', avatarColor: 3 };
  let r = contas.aplicarResumo(rec.registro, 'padrao', resumoA);
  contas.gravarRegistro(ud, r);
  const sobras = fs.readdirSync(ud).filter((n) => n.endsWith('.tmp'));
  const lido = contas.lerRegistro(ud, 3000);
  conferir(
    sobras.length === 0 && !lido.reconstruido && JSON.stringify(lido.registro) === JSON.stringify(r),
    'gravação atômica: lê de volta o mesmo registro e não deixa temporário',
  );

  // Uma conta sem identidade por vez.
  const semResumo = contas.tornarAtiva(r, 'aaaaaaaaaaaaaaaa', 4000);
  conferir(contas.novaConta(semResumo, 5000).ok === false, 'adicionar a partir de uma conta sem identidade é recusado');
  const nova = contas.novaConta(r, 5000, () => 'bbbbbbbbbbbbbbbb');
  conferir(nova.ok && nova.registro.ativa === 'bbbbbbbbbbbbbbbb' && nova.registro.contas.length === 3, 'adicionar cria a linha e a torna ativa');
  r = nova.registro;

  // Remover: a ativa passa à de uso mais recente; a última dá lugar a uma `padrao` vazia.
  r = contas.tornarAtiva(r, 'padrao', 6000);
  r = contas.tornarAtiva(r, 'bbbbbbbbbbbbbbbb', 7000);
  const semB = contas.removerConta(r, 'bbbbbbbbbbbbbbbb', 8000);
  conferir(semB.ativa === 'padrao' && semB.contas.length === 2, 'remover a ativa abre a de uso mais recente');
  const so = { versao: 1, ativa: 'padrao', contas: [{ id: 'padrao', resumo: resumoA, criadaEm: 1, ultimoUsoEm: 1 }], removerPendente: [] };
  const vazio = contas.removerConta(so, 'padrao', 9000, { sortear: () => 'dddddddddddddddd' });
  conferir(
    vazio.ativa === 'dddddddddddddddd' && vazio.contas.length === 1 && vazio.contas[0].resumo === null,
    'remover a última conta deixa uma conta vazia com id NOVO (id nunca é reusado)',
  );
  const presa = contas.removerConta(so, 'padrao', 9000, { pendente: true, sortear: () => 'cccccccccccccccc' });
  conferir(
    presa.ativa === 'cccccccccccccccc' && presa.removerPendente.includes('padrao'),
    'diretório preso fica em removerPendente, e a conta nova tem outro caminho',
  );

  conferir(
    JSON.stringify(contas.outrasIdentidades(contas.aplicarResumo(r, 'bbbbbbbbbbbbbbbb', { ...resumoA, publicKey: 'b'.repeat(64) }), 'padrao')) ===
      JSON.stringify(['b'.repeat(64)]),
    'outrasIdentidades: só as OUTRAS contas, só as com resumo',
  );

  // As duas decisões puras do main.
  const d = (o) => contas.decidirAoSairNucleo({ codigo: 0, conta: 'padrao', wipeConcluido: false, descartarVazia: false, identidadeNula: false, ...o }).removerConta;
  conferir(
    d({ wipeConcluido: true }) === 'padrao' &&
      d({ descartarVazia: true, identidadeNula: true }) === 'padrao' &&
      d({ descartarVazia: true, identidadeNula: false }) === null &&
      d({ descartarVazia: true, identidadeNula: true, codigo: 1 }) === null &&
      d({}) === null &&
      d({ conta: null, wipeConcluido: true }) === null &&
      d({ conta: '../x', wipeConcluido: true }) === null,
    'decidirAoSairNucleo: só wipe concluído ou conta vazia descartada com saída limpa removem',
  );
  conferir(
    contas.podeEntregarPorta('padrao', 'padrao') &&
      !contas.podeEntregarPorta('padrao', 'bbbbbbbbbbbbbbbb') &&
      !contas.podeEntregarPorta(null, null) &&
      !contas.podeEntregarPorta('padrao', null),
    'podeEntregarPorta: só ao documento da conta do núcleo vivo',
  );

  // Apagar: o diretório da conta sai, o resto da raiz fica.
  fs.writeFileSync(path.join(ud, 'contas', 'aaaaaaaaaaaaaaaa', 'LOCK'), '');
  const apagou = contas.apagarDiretorioDaConta(ud, 'aaaaaaaaaaaaaaaa');
  conferir(
    apagou && !fs.existsSync(path.join(ud, 'contas', 'aaaaaaaaaaaaaaaa')) && fs.existsSync(path.join(ud, 'p2p')) && fs.existsSync(path.join(ud, 'contas.json')),
    'apagarDiretorioDaConta remove a conta e só ela',
  );

  // §15.3 — as duas cópias da tabela de caixas dizem a mesma coisa.
  const doNucleo = Object.fromEntries(COMANDOS_CONFIRMADOS.map((c) => [c.cmd, { titulo: c.titulo, detalhe: c.detalhe, botao: c.botao, escopo: c.escopo }]));
  const divergentes = [...new Set([...Object.keys(doNucleo), ...Object.keys(CAIXA_POR_COMANDO)])].filter(
    (cmd) => JSON.stringify(doNucleo[cmd]) !== JSON.stringify(CAIXA_POR_COMANDO[cmd] && { ...CAIXA_POR_COMANDO[cmd] }),
  );
  conferir(divergentes.length === 0, `caixas de §15.3 idênticas no main e no núcleo${divergentes.length ? ` — divergem: ${divergentes.join(', ')}` : ''}`);
  conferir(CAIXA_POR_COMANDO['identity.wipe']?.titulo === 'Remover esta conta deste computador?', 'a caixa do wipe fala da CONTA, não da instalação');
}

// ─── B — utility real, main de mentira ──────────────────────────────────────────────
function rodar(args, { env = process.env, prazo = 120_000 } = {}) {
  return new Promise((resolve) => {
    const saida = [];
    const filho = spawn(process.execPath, [ELECTRON, ...args], { stdio: ['ignore', 'pipe', 'pipe'], env });
    const morte = setTimeout(() => filho.kill('SIGKILL'), prazo);
    filho.stdout.on('data', (d) => {
      saida.push(String(d));
      process.stdout.write(d);
    });
    filho.stderr.on('data', (d) => {
      saida.push(String(d));
      process.stderr.write(d);
    });
    filho.on('exit', (c) => {
      clearTimeout(morte);
      resolve({ codigo: c ?? 1, texto: saida.join('') });
    });
  });
}

console.log('\nB — utility real, duas contas');
{
  const ud = path.join(tmp, 'b');
  fs.mkdirSync(ud, { recursive: true });
  const { codigo, texto } = await rodar([path.join(AQUI, 'smoke-contas-nucleo.cjs'), `--data-dir=${ud}`, '--no-sandbox']);
  const marcas = [
    ['SEM_ARGUMENTO_ABRE_PADRAO', 'sem `--conta`, o núcleo abre `padrao` em <raiz>/p2p e a diz vazia no `ready`'],
    ['CRIAR_AVISA_O_MAIN', '`identity.create` manda `account.identity` com o resumo da identidade real'],
    ['EXPORTA', 'o backup sai pela IPC-M com token de §15.3'],
    ['A_SAI_LIMPA', 'a conta A sai com código 0'],
    ['CONTA_NOVA_ISOLADA', 'a conta nova abre vazia no próprio diretório, com LOCK e manifest próprios'],
    ['DUPLICATA_RECUSADA', 'o backup de A na conta B é recusado (E_IDENTITY_IN_OTHER_ACCOUNT) sem gravar nada'],
    ['MUTACAO_SEM_LISTA_IMPORTA', 'mutação: com a lista vazia o mesmo import passa — quem recusa é a lista do main'],
    ['WIPE_REMOVE_SO_A_CONTA', 'o wipe da B avisa `null`, e a decisão do main apaga só o diretório da B'],
    ['CONTA_INVALIDA_BLOQUEIA', '`--conta=../x` é `blocked` E_VALIDATION, sem criar diretório'],
    ['A_INTEGRA_DEPOIS_DO_WIPE_DA_B', 'a conta A reabre com a mesma identidade'],
  ];
  for (const [nome, msg] of marcas) conferir(texto.includes(`SMOKE_CONTAS:${nome}=OK`), msg);
  conferir(codigo === 0 && texto.includes('SMOKE_CONTAS:VEREDITO=PASSA'), 'parte B chegou ao veredito sem falha');
}

// ─── C — main real, preload real, núcleo real ───────────────────────────────────────
console.log('\nC — main real: adicionar, porta, descartar, trocar');
{
  const ud = path.join(tmp, 'c');
  fs.mkdirSync(ud, { recursive: true });
  // A13(6): sem chaveiro no display virtual, o probe relançaria o app por cada candidato, e o
  // processo relançado não devolve a saída a este smoke. Marcar a lista como esgotada agora
  // leva o main direto ao modo explícito de L-2 — que a página aceita como a pessoa aceitaria.
  fs.writeFileSync(path.join(ud, 'keystore-backend-probe'), JSON.stringify({ tentados: [], esgotadoEm: Date.now() }));
  const pagina = pathToFileURL(path.join(AQUI, 'smoke-contas-pagina.html')).href;
  const { codigo, texto } = await rodar(
    [RAIZ, `--user-data-dir=${ud}`, '--no-sandbox', '--password-store=basic_text'],
    {
      env: { ...process.env, P2P_RENDERER_URL: pagina, ELECTRON_ENABLE_LOGGING: '1', P2P_BOOTSTRAP: '127.0.0.1:9' },
      prazo: 120_000,
    },
  );
  const marcas = [
    ['P1_ABRE_PADRAO', 'a instalação nova abre a `padrao`'],
    ['P1_CRIOU_A', 'a página cria a identidade da Ana'],
    ['P1_ADICIONOU', '`contas.adicionar` cria a conta e troca'],
    ['P2_DOCUMENTO_NA_CONTA_NOVA', 'o documento recarregado declara a conta nova'],
    ['P2_PORTA_DO_NUCLEO_NOVO', 'a porta que chegou é do núcleo da conta nova (sem a identidade da Ana)'],
    ['P2_LISTA', '`contas.listar` mostra as duas, com a nova ativa'],
    ['P2_SEGUNDA_VAZIA_RECUSADA', 'adicionar de dentro da conta vazia é recusado (E_VALIDATION)'],
    ['P2_DESCARTOU', '"Voltar" descarta a conta vazia'],
    ['P3_VOLTOU_A_ANA', 'de volta à `padrao`, com a identidade da Ana'],
    ['P3_DESCARTADA_SAIU_DO_REGISTRO', 'a conta descartada saiu do registro'],
    ['P3_ADICIONOU', 'adicionar de novo'],
    ['P4_DOCUMENTO_NA_CONTA_NOVA', 'o documento declara a segunda conta nova'],
    ['P4_CRIOU_BIA', 'a conta nova tem identidade própria (Bia ≠ Ana)'],
    ['P4_TROCOU', '`contas.trocar` volta para a `padrao`'],
    ['P5_DE_VOLTA_A_ANA', 'depois da troca, a porta é da Ana'],
    ['P5_REGISTRO_COM_AS_DUAS', 'o registro guarda as duas, com o resumo da Bia informado pelo núcleo dela'],
  ];
  for (const [nome, msg] of marcas) conferir(texto.includes(`SMOKE_CONTAS_C:${nome}=OK`), msg);
  const falhas = [...texto.matchAll(/SMOKE_CONTAS_C:(\w+)=FALHOU[^"\n]*/g)].map((m) => m[0]);
  conferir(codigo === 0 && texto.includes('SMOKE_CONTAS_C:FIM') && falhas.length === 0, 'a janela fecha sem exceção e o processo termina normalmente');
  if (falhas.length > 0) console.log(`  detalhe das falhas:\n    ${falhas.join('\n    ')}`);

  let reg = null;
  try {
    reg = JSON.parse(fs.readFileSync(path.join(ud, 'contas.json'), 'utf8'));
  } catch {}
  const bia = reg?.contas?.find((c) => c.id !== 'padrao');
  const sobra = fs.existsSync(path.join(ud, 'contas')) ? fs.readdirSync(path.join(ud, 'contas')) : [];
  conferir(
    reg?.ativa === 'padrao' && reg.contas.length === 2 && bia !== undefined && JSON.stringify(sobra) === JSON.stringify([bia.id]),
    'no disco: `contas.json` com as duas, ativa `padrao`, e só o diretório da Bia em contas/ (o da descartada saiu)',
  );
  conferir(
    !/porta IPC-R retida/.test(texto) || /porta IPC-R retida: núcleo da conta \w+, documento da conta/.test(texto),
    'a retenção da porta, quando houve, foi registrada com as duas contas',
  );
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(problemas.length === 0 ? '\ntudo verde' : `\n${problemas.length} problema(s)`);
process.exit(problemas.length === 0 ? 0 : 1);
