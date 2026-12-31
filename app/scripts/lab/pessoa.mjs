/**
 * Uma pessoa com o Uniduni aberto: o app de verdade, sem janela na tela, e os gestos que ela faria nele.
 *
 * Os botões são achados pelo nome que um leitor de tela diria, e clicados onde estão. Se algo cobre o
 * botão, ou ele está desligado, o ensaio espera; se isso não passa, falha dizendo o que havia ali.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as espera } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Cdp } from './cdp.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(AQUI, '../..');
const ELECTRON = createRequire(import.meta.url)('electron');

const PADRAO_MS = 15_000;
const casa = (nome, valor) => (nome instanceof RegExp ? nome.test(valor) : valor === nome);

export class Pessoa {
  #lab;
  #cdp = null;
  #pagina = null;
  #processo = null;
  #saida = null;
  #montado = false;

  /** `disco`: a pasta de dados mora num disco só dela, com tantos MB. */
  constructor(lab, { nome, comando = [], env = {}, argumentos = [], disco, dir, executavel }) {
    this.#lab = lab;
    this.nome = nome;
    this.comando = comando;
    this.executavel = executavel;
    this.env = env;
    this.argumentos = argumentos;
    this.dir = dir;
    this.caixas = path.join(dir, 'caixas');
    this.dados = path.join(dir, 'dados');
    /** O que deu errado dentro da página: exceções que ninguém tratou, e erros no console. */
    this.erros = [];
    fs.mkdirSync(this.caixas, { recursive: true });
    fs.mkdirSync(this.dados, { recursive: true });
    if (disco !== undefined) {
      execFileSync('mount', ['-t', 'tmpfs', '-o', `size=${disco}m`, 'none', this.dados]);
      this.#montado = true;
    }
  }

  desmontaDisco() {
    if (!this.#montado) return;
    execFileSync('umount', ['--', this.dados]);
    this.#montado = false;
  }

  get pid() {
    return this.#processo?.pid;
  }

  get aberta() {
    return this.#processo !== null;
  }

  async abre() {
    const env = {
      PATH: process.env.PATH, HOME: this.dir, LANG: process.env.LANG ?? 'pt_BR.UTF-8',
      XDG_CONFIG_HOME: path.join(this.dir, 'xdg'), XDG_CACHE_HOME: path.join(this.dir, 'xdg'),
      // Com ela o app deixa a escolha da tela para o sistema, que aqui é a página de ensaio.
      XDG_SESSION_TYPE: 'wayland',
      LAB_CAIXAS: this.caixas, ...this.#lab.env, ...this.env,
    };
    // O pacote traz o próprio Electron e abre sem as substituições feitas pelo gancho.
    const [programa, ...antes] = [...this.comando, this.executavel ?? ELECTRON];
    const carregar = this.executavel ? [] : ['-r', path.join(AQUI, 'gancho.cjs'), APP];
    const p = spawn(programa, [...antes, ...carregar, `--user-data-dir=${this.dados}`,
      '--no-sandbox', '--password-store=basic_text', '--ozone-platform=headless', '--remote-debugging-pipe', '--mute-audio', '--ozone-override-screen-size=1600,1000',
      '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
      ...this.argumentos], { env, stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'], detached: true });
    this.#processo = p;
    const log = fs.createWriteStream(path.join(this.dir, 'app.log'), { flags: 'a' });
    p.stdout.pipe(log, { end: false });
    p.stderr.pipe(log, { end: false });
    this.#saida = new Promise((ok) => p.once('exit', (codigo, sinal) => {
      if (this.#processo === p) this.#processo = null;
      log.end();
      ok({ codigo, sinal });
    }));
    this.#pagina = null;
    const cdp = (this.#cdp = new Cdp(p.stdio[3], p.stdio[4]));
    cdp.ouve((metodo, params, de) => void this.#evento(cdp, metodo, params, de));
    await cdp.manda('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    const pronto = this.executavel ? 'location.protocol === "file:" && !!window.electron' : 'typeof __lab === "object"';
    await this.ate(async () => {
      if (!this.aberta) throw new Error(`${this.nome}: o app fechou ao abrir (veja ${path.join(this.dir, 'app.log')})`);
      return this.#pagina !== null && (await this.avalia(`document.readyState === "complete" && ${pronto}`).catch(() => false));
    }, 'o app abrir', 30_000);
    return this;
  }

  async #evento(cdp, metodo, params, de) {
    if (metodo === 'Target.attachedToTarget') {
      const { sessionId, targetInfo } = params;
      if (targetInfo.type === 'page') {
        this.#pagina = sessionId;
        await cdp.manda('Runtime.enable', {}, sessionId);
      }
    } else if (de !== this.#pagina) {
      return;
    } else if (metodo === 'Runtime.exceptionThrown') {
      const { exception, text } = params.exceptionDetails;
      this.#anota('exceção', exception?.description ?? text);
    } else if (metodo === 'Runtime.consoleAPICalled') {
      this.#anota(params.type, params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
  }

  /** O que a página diz vai para `tela.log`, com a hora do ensaio. */
  #anota(tipo, texto) {
    fs.appendFileSync(path.join(this.dir, 'tela.log'), `${this.#lab.segundos()} ${tipo} ${texto}\n`);
    if (tipo === 'exceção' || tipo === 'error') this.erros.push(`${tipo}: ${texto}`);
  }

  #manda(metodo, params) {
    return this.#cdp.manda(metodo, params, this.#pagina);
  }

  /** Roda na página e devolve o valor. */
  async avalia(expressao) {
    const r = await this.#manda('Runtime.evaluate', { expression: expressao, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails !== undefined) throw new Error(`${this.nome}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }

  /* ─── Ver ───────────────────────────────────────────────────────────────────── */

  /** Tudo o que um leitor de tela alcança: `{papel, nome, id, filhos, valor, …}`. */
  async arvore() {
    const { nodes } = await this.#manda('Accessibility.getFullAXTree', {});
    return nodes.map((n) => ({
      no: n.nodeId, pai: n.parentId, filhos: n.childIds ?? [], dom: n.backendDOMNodeId, fora: n.ignored,
      papel: n.role?.value ?? '', nome: n.name?.value ?? '', valor: n.value?.value, descricao: n.description?.value ?? '',
      ...Object.fromEntries((n.properties ?? []).map((p) => [p.name, p.value.value])),
    }));
  }

  /** Quem casa agora com o papel e o nome, dentro de `dentro` se ele veio. */
  async #procura(papel, nome, dentro) {
    const nos = await this.arvore();
    let escopo = null;
    if (dentro !== undefined) {
      const porId = new Map(nos.map((n) => [n.no, n]));
      escopo = new Set();
      const desce = (n) => {
        escopo.add(n.no);
        for (const f of n.filhos) if (porId.has(f)) desce(porId.get(f));
      };
      for (const n of nos) if (n.dom === dentro.dom) desce(n);
    }
    return nos.filter((n) => !n.fora && n.dom !== undefined && (escopo === null || escopo.has(n.no))
      && (papel === null || n.papel === papel) && casa(nome, n.nome));
  }

  /** Espera aparecer, e devolve. `n` é qual deles, contando de 0; negativo conta do fim. */
  async acha(papel, nome, { ms = PADRAO_MS, n = 0, dentro } = {}) {
    let achados = [];
    await this.ate(async () => {
      achados = await this.#procura(papel, nome, dentro);
      return achados.at(n) !== undefined;
    }, `${papel ?? 'algo'} "${nome}"`, ms);
    return achados.at(n);
  }

  async quantos(papel, nome, { dentro } = {}) {
    return (await this.#procura(papel, nome, dentro)).length;
  }

  async some(papel, nome, { ms = PADRAO_MS, dentro } = {}) {
    await this.ate(async () => (await this.#procura(papel, nome, dentro)).length === 0, `sumir ${papel ?? 'algo'} "${nome}"`, ms);
  }

  texto() {
    return this.avalia('document.body.innerText');
  }

  /** Espera a tela dizer isto. Quebra de linha e espaço dobrado contam como um espaço. */
  async le(oque, ms = PADRAO_MS) {
    await this.ate(async () => {
      const t = (await this.texto()).replace(/\s+/g, ' ');
      return oque instanceof RegExp ? oque.test(t) : t.includes(oque);
    }, `ler "${oque}"`, ms);
  }

  async naoLe(oque, ms = PADRAO_MS) {
    await this.ate(async () => {
      const t = (await this.texto()).replace(/\s+/g, ' ');
      return !(oque instanceof RegExp ? oque.test(t) : t.includes(oque));
    }, `deixar de ler "${oque}"`, ms);
  }

  /** Repete até dar certo. O erro diz quem esperava, e o quê. */
  async ate(confere, oque, ms = PADRAO_MS) {
    const fim = Date.now() + ms;
    for (;;) {
      if (await confere()) return;
      if (Date.now() > fim) throw new Error(`${this.nome} esperou ${Math.round(ms / 1000)} s: ${oque}`);
      await espera(80);
    }
  }

  /** Exercita a mesma tela em diferentes larguras, medindo em pixels CSS. */
  async tamanhoDaTela(width, height) {
    await this.#manda('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await this.avalia('new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok(true))))');
  }

  async foto(nome, trecho) {
    const { data } = await this.#manda('Page.captureScreenshot', { format: 'png', ...(trecho && { clip: { scale: 1, ...trecho } }) });
    const arquivo = path.join(this.#lab.fotos, `${nome}.png`);
    fs.writeFileSync(arquivo, Buffer.from(data, 'base64'));
    return arquivo;
  }

  /* ─── Fazer ─────────────────────────────────────────────────────────────────── */

  /** Onde clicar no elemento, já à vista, parado e com nada por cima. */
  async #ponto(alvo) {
    const { object } = await this.#manda('DOM.resolveNode', { backendNodeId: alvo.dom });
    const { result, exceptionDetails } = await this.#manda('Runtime.callFunctionOn', {
      objectId: object.objectId, awaitPromise: true, returnByValue: true,
      functionDeclaration: `async function () {
        if (!this.isConnected) return { erro: 'saiu da tela' };
        const el = this.nodeType === 1 ? this : this.parentElement;
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const quadro = () => new Promise((ok) => setTimeout(ok, 32));
        let r = el.getBoundingClientRect();
        for (let i = 0; i < 30; i++) {
          await quadro();
          const agora = el.getBoundingClientRect();
          if (agora.x === r.x && agora.y === r.y && agora.width === r.width && agora.height === r.height) break;
          r = agora;
        }
        if (r.width === 0 || r.height === 0) return { erro: 'não tem tamanho' };
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { erro: 'está desligado' };
        const x = r.x + r.width / 2;
        const y = r.y + r.height / 2;
        const encima = document.elementFromPoint(x, y);
        const rotulo = el.closest('label') ?? (el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null);
        if (encima === null || !(el.contains(encima) || encima.contains(el) || rotulo?.contains(encima))) {
          return { erro: 'está coberto por ' + (encima?.outerHTML.slice(0, 160) ?? 'nada'), x, y };
        }
        return { x, y };
      }`,
    });
    if (exceptionDetails !== undefined) return { erro: exceptionDetails.exception?.description ?? 'não respondeu' };
    return result.value;
  }

  #mouse(type, { x, y }, mais = {}) {
    return this.#manda('Input.dispatchMouseEvent', { type, x, y, button: 'none', ...mais });
  }

  async #ate_ponto(papel, nome, opcoes) {
    const { ms = PADRAO_MS } = opcoes;
    const fim = Date.now() + ms;
    for (let k = 0; ; k++) {
      const alvo = await this.acha(papel, nome, { ...opcoes, ms: Math.max(0, fim - Date.now()) });
      const p = await this.#ponto(alvo).catch((e) => ({ erro: e.message }));
      if (p.erro === undefined) return p;
      if (Date.now() > fim) throw new Error(`${this.nome}: ${papel} "${nome}" ${p.erro}`);
      // Há controles que só aparecem quando o mouse se mexe por cima.
      if (p.x !== undefined) await this.#mouse('mouseMoved', { x: p.x + (k % 2), y: p.y });
      await espera(80);
    }
  }

  async clica(papel, nome, { botao = 'left', vezes = 1, ...opcoes } = {}) {
    const p = await this.#ate_ponto(papel, nome, opcoes);
    await this.#mouse('mouseMoved', p);
    for (let i = 1; i <= vezes; i++) {
      await this.#mouse('mousePressed', p, { button: botao, clickCount: i });
      await this.#mouse('mouseReleased', p, { button: botao, clickCount: i });
    }
  }

  async arrasta(papel, de, para, opcoes = {}) {
    const p = await this.#ate_ponto(papel, de, opcoes);
    const q = await this.#ate_ponto(papel, para, opcoes);
    await this.#mouse('mouseMoved', p);
    await this.#mouse('mousePressed', p, { button: 'left', clickCount: 1 });
    for (let i = 1; i <= 8; i++) {
      await this.#mouse('mouseMoved', { x: p.x + (q.x - p.x) * i / 8, y: p.y + (q.y - p.y) * i / 8 }, { buttons: 1, button: 'left' });
    }
    await this.#mouse('mouseReleased', q, { button: 'left', clickCount: 1 });
  }

  /** O mesmo, num elemento já achado. */
  async clicaEm(alvo, { botao = 'left' } = {}) {
    let p;
    await this.ate(async () => {
      p = await this.#ponto(alvo).catch((e) => ({ erro: e.message }));
      return p.erro === undefined;
    }, `clicar em ${alvo.papel} "${alvo.nome}"`);
    await this.#mouse('mouseMoved', p);
    await this.#mouse('mousePressed', p, { button: botao, clickCount: 1 });
    await this.#mouse('mouseReleased', p, { button: botao, clickCount: 1 });
  }

  async passaPor(papel, nome, opcoes = {}) {
    await this.#mouse('mouseMoved', await this.#ate_ponto(papel, nome, opcoes));
  }

  /** Escreve onde está o cursor. */
  async digita(texto) {
    await this.#manda('Input.insertText', { text: texto });
  }

  async escreveEm(nome, texto, { papel = 'textbox', limpa = true, ...opcoes } = {}) {
    await this.clica(papel, nome, opcoes);
    if (limpa) {
      await this.tecla('a', { ctrl: true });
      await this.tecla('Backspace');
    }
    await this.digita(texto);
  }

  /** Escolhe numa lista. A caixa que ela abre é do sistema, e não da página: a escolha entra direto. */
  async escolhe(nome, opcao, opcoes = {}) {
    const alvo = await this.acha('combobox', nome, opcoes);
    const { object } = await this.#manda('DOM.resolveNode', { backendNodeId: alvo.dom });
    const { result } = await this.#manda('Runtime.callFunctionOn', {
      objectId: object.objectId, returnByValue: true, arguments: [{ value: opcao instanceof RegExp ? opcao.source : `^${opcao.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$` }],
      functionDeclaration: `function (qual) {
        const el = this.nodeType === 1 ? this : this.parentElement;
        const textos = [...el.options].map((o) => o.text.trim());
        const i = textos.findIndex((t) => new RegExp(qual).test(t));
        if (i < 0) return 'há só ' + textos.join(', ');
        el.focus();
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex').set.call(el, i);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return '';
      }`,
    });
    if (result.value !== '') throw new Error(`${this.nome}: em "${nome}" não há "${opcao}": ${result.value}`);
  }

  async tecla(key, { ctrl = false, shift = false, alt = false } = {}) {
    const CODIGOS = { Enter: 13, Escape: 27, Backspace: 8, Tab: 9, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, F2: 113, ' ': 32 };
    const codigo = CODIGOS[key] ?? key.toUpperCase().charCodeAt(0);
    const modifiers = (alt ? 1 : 0) | (ctrl ? 2 : 0) | (shift ? 8 : 0);
    const comum = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: codigo, modifiers };
    // O Chromium só edita o campo se a tecla disser que comando é.
    const commands = ctrl && key === 'a' ? ['selectAll'] : ctrl && key === 'v' ? ['paste'] : [];
    const text = key === 'Enter' ? '\r' : !ctrl && !alt && key.length === 1 ? key : undefined;
    await this.#manda('Input.dispatchKeyEvent', { type: text === undefined ? 'rawKeyDown' : 'keyDown', ...comum, commands, ...(text === undefined ? {} : { text }) });
    await this.#manda('Input.dispatchKeyEvent', { type: 'keyUp', ...comum });
  }

  recarrega() {
    return this.#manda('Page.reload', {});
  }

  /* ─── O computador ──────────────────────────────────────────────────────────── */

  /** Fecha como quem clica no X. Devolve quanto levou e como saiu. */
  async fecha() {
    const de = Date.now();
    await this.avalia('void window.electron.windowClose()').catch(() => undefined);
    const fim = await Promise.race([this.#saida, espera(20_000)]);
    if (fim === undefined) {
      this.mata();
      throw new Error(`${this.nome}: o app não fechou em 20 s`);
    }
    return { ms: Date.now() - de, ...fim };
  }

  /** A luz caiu: nenhum processo tem chance de se despedir. */
  async mata() {
    if (this.#processo === null) return;
    const saiu = this.#saida;
    process.kill(-this.#processo.pid, 'SIGKILL');
    await saiu;
  }

  async reabre() {
    if (this.aberta) await this.fecha();
    return this.abre();
  }

  /** Só o núcleo morre; a janela continua. */
  mataNucleo() {
    const [pid] = this.processos().filter((p) => p.nucleo).map((p) => p.pid);
    if (pid === undefined) throw new Error(`${this.nome}: não achei o núcleo`);
    process.kill(pid, 'SIGKILL');
  }

  /** Ocupa o disco até não caber mais nada. Devolve o que solta. */
  encheODisco() {
    const f = path.join(this.dados, 'enchimento');
    const h = fs.openSync(f, 'w');
    try {
      for (let pedaco = Buffer.alloc(1_048_576); pedaco.length > 0;) {
        try {
          fs.writeSync(h, pedaco);
        } catch {
          pedaco = pedaco.subarray(0, pedaco.length >> 1);
        }
      }
    } finally {
      fs.closeSync(h);
    }
    return () => fs.rmSync(f);
  }

  /** As caixas do sistema que apareceram. */
  caixasVistas() {
    const f = path.join(this.caixas, 'caixas.jsonl');
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  }

  responde(r) {
    fs.writeFileSync(path.join(this.caixas, 'respostas.json'), JSON.stringify(r));
  }

  log() {
    const f = path.join(this.dir, 'app.log');
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  }

  /** O que o núcleo anotou, das contas todas. */
  registro() {
    const dados = path.join(this.dir, 'dados');
    if (!fs.existsSync(dados)) return [];
    return fs.readdirSync(dados, { recursive: true })
      .filter((f) => /logs[/\\]core-[\d-]+\.ndjson$/.test(f)).sort()
      .flatMap((f) => fs.readFileSync(path.join(dados, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  }

  /** Os processos deste app, com o que cada um já gastou de processador e quanta memória é só dele. */
  processos() {
    if (this.#processo === null) return [];
    const grupo = this.#processo.pid;
    const r = [];
    for (const n of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(n)) continue;
      try {
        const stat = fs.readFileSync(`/proc/${n}/stat`, 'utf8');
        const campos = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        if (Number(campos[2]) !== grupo) continue;
        const linha = fs.readFileSync(`/proc/${n}/cmdline`, 'utf8').replaceAll('\0', ' ');
        const soDele = /^Private_(?:Clean|Dirty):\s+(\d+)/gm;
        const memoria = [...fs.readFileSync(`/proc/${n}/smaps_rollup`, 'utf8').matchAll(soDele)].reduce((a, m) => a + Number(m[1]), 0);
        r.push({ pid: Number(n), tipo: /--type=([\w-]+)/.exec(linha)?.[1] ?? 'principal', nucleo: linha.includes('node.mojom.NodeService'),
          cpuMs: (Number(campos[11]) + Number(campos[12])) * 10, memoriaMb: Math.round(memoria / 1024) });
      } catch {
        // Saiu entre listar e ler.
      }
    }
    return r;
  }

  /** Por onde o núcleo fala com o mundo. */
  portas() {
    const { pid } = this.processos().find((p) => p.nucleo);
    const dele = new Set(fs.readdirSync(`/proc/${pid}/fd`).map((fd) => {
      try {
        return /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`))?.[1];
      } catch {
        return undefined;
      }
    }));
    return fs.readFileSync(`/proc/${pid}/net/udp`, 'utf8').split('\n').slice(1)
      .map((l) => l.trim().split(/\s+/)).filter((c) => c[9] !== undefined && dele.has(c[9]))
      .map((c) => Number.parseInt(c[1].split(':')[1], 16));
  }

  /** Quanto do processador o app usou em `ms`, em % de um núcleo, e a memória dele. */
  async consumo(ms = 3_000) {
    const soma = (l) => l.reduce((a, p) => a + p.cpuMs, 0);
    const antes = soma(this.processos());
    await espera(ms);
    const agora = this.processos();
    return { cpu: Math.round(((soma(agora) - antes) / ms) * 100), memoriaMb: agora.reduce((a, p) => a + p.memoriaMb, 0) };
  }

  /* ─── A chamada ─────────────────────────────────────────────────────────────── */

  /** O que passa por cada ligação aberta (`pagina.js`). */
  ligacoes() {
    return this.avalia('__lab.medidas()');
  }

  /** O que passou em `ms` por cada ligação: bytes por linha de mídia, nos dois sentidos. */
  async trafego(ms = 2_000) {
    const antes = await this.ligacoes();
    await espera(ms);
    const agora = await this.ligacoes();
    const menos = (a, b) => Object.fromEntries(Object.entries(a).map(([mid, m]) => [mid, {
      ...m, bytes: m.bytes - (b?.[mid]?.bytes ?? 0), quadros: (m.quadros ?? 0) - (b?.[mid]?.quadros ?? 0),
      energia: (m.energia ?? 0) - (b?.[mid]?.energia ?? 0),
      inventadas: (m.inventadas ?? 0) - (b?.[mid]?.inventadas ?? 0), amostras: (m.amostras ?? 0) - (b?.[mid]?.amostras ?? 0),
    }]));
    return agora.map((l, i) => ({ ...l, entra: menos(l.entra, antes[i]?.entra), sai: menos(l.sai, antes[i]?.sai) }));
  }
}
