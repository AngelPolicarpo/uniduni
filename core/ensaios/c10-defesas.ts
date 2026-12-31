// Ataques às próprias defesas: provas, trocas de registro e recomeços.
//   node ensaios/c10-defesas.ts <pasta> <cenário> [semente] [rodadas]
import { spawn } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import Corestore from 'corestore';
import { bancoDe } from '../src/l0/corestore/loja.ts';
import Hypercore from 'hypercore';
import { Computador, Enlace, type Prazos } from './apoio/computador.ts';
import { ZEROS, deBytes, emBytes, hashDoCorte, textoDoAceite, textoDoVoto, type Aceite, type Cedula, type Certificado, type Fechado } from '../src/l1/ordem/index.ts';
import { assina, parDe, type Par } from './apoio/no.ts';
import { TAG, corpoDoRecomeco, montaRecomeco, pedidoDeRecomeco, pedidoDeTroca } from '../src/l1/ordem/index.ts';
import { comeco, leProva, monta } from '../src/l1/ordem/index.ts';
import { ate, dorme, sorteio } from './apoio/rede.ts';
import { resumo } from './apoio/resumo.ts';
import { KINDS, decodeEnvelope, decodeOp, decodePayload, sequenceScopeKey } from '../src/l1/opCodec/index.ts';
import { entityId } from '../src/l1/idgen/index.ts';
import { VERSAO_DAS_REGRAS, certEmBytes, horaDaRodada } from '../src/l1/ordem/index.ts';
import { Vizinho } from '../src/l2/consenso/index.ts';

const [pasta, qual, ini, qtd] = [process.argv[2]!, process.argv[3]!, Number(process.argv[4] ?? 1), Number(process.argv[5] ?? 1)];
const NOMES = ['ana', 'bia', 'caio', 'duda', 'eva', 'fabi', 'gil', 'hugo'];
const H = 3_600_000;
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');

const abertos: Computador[] = [];
type Grupo = { dir: string; nos: Computador[]; fios: Enlace[]; hora(ms: number): void; abre(nome: string, chave: Buffer | null): Promise<Computador> };
Error.stackTraceLimit = 25;
let grupos = 0;
/** Em que etapa o cenário está, para quando não termina. */
let etapa = (): string => '';
async function grupo(nome: string, n: number, prazos: Partial<Prazos> = {}, primeiros = n): Promise<Grupo> {
  const dir = join(pasta, `${nome}-${++grupos}`);
  rmSync(dir, { recursive: true, force: true });
  let adianta = 0;
  const abre = (x: string, chave: Buffer | null): Promise<Computador> => Computador.abre(dir, { nome: x, chave, ack: 40, agora: () => Date.now() + adianta }, prazos).then((c) => { abertos.push(c); return c; });
  const ana = await abre('ana', null);
  await ana.no.cria();
  const convite = await ana.no.convida('g');
  const nos = [ana];
  const fios: Enlace[] = [];
  for (const x of NOMES.slice(1, n)) {
    // Quando o cenário precisa de guardiões específicos, eles aparecem antes
    // dos demais. Se todos aparecerem juntos, a ordem de chegada decide a vaga.
    if (nos.length === primeiros) {
      for (let i = 0; i < 5 && ana.no.guardas().length < primeiros; i++) {
        adianta += 2 * H;
        for (const p of nos) await p.no.hora();
        await firmes(nos);
      }
    }
    const q = await abre(x, ana.no.chave);
    for (const y of nos) fios.push(new Enlace(y, q));
    await ate(() => q.vizinhos > 0, 4000);
    await ana.no.recebe(await q.no.pedido(convite));
    if (!(await ate(async () => { await q.no.base.update(); return q.no.base.writable; }, 8000))) throw new Error(`${x} não entrou`);
    nos.push(q);
  }
  for (let i = 0; i < 5; i++) { adianta += 2 * H; for (const x of nos) await x.no.hora(); await firmes(nos); }
  return { dir, nos, fios, abre, hora: (ms) => { adianta += ms; } };
}
async function firmes(v: Computador[], ms = 15_000): Promise<boolean> {
  return ate(async () => {
    const rs = new Set<string>();
    for (const x of v) { if (x.trocando) return false; rs.add(resumo(await x.no.estado())); if (x.no.view.signedLength !== x.no.view.length) return false; }
    return rs.size === 1;
  }, ms, 60);
}
const mesmaOrdem = async (v: Computador[]): Promise<boolean> => {
  const n = Math.min(...v.map((x) => x.no.view.signedLength));
  return new Set(await Promise.all(v.map(async (x) => x.no.view.resumo(n)))).size === 1;
};
/** Todos escrevem, e todos recebem e confirmam. */
async function conversa(v: Computador[], texto: string): Promise<boolean> {
  const ids = await Promise.all(v.map((x) => Promise.race([x.manda(`${x.nome} ${texto}`), dorme(10_000).then(() => null)])));
  if (ids.includes(null)) return false;
  for (let i = 0; i < 2; i++) {
    if (await firmes(v)) break;
    for (const x of v) await Promise.race([x.no.hora().catch(() => {}), dorme(3000)]);
  }
  if (!(await firmes(v, 5000)) || !(await mesmaOrdem(v))) return false;
  // Quem trocou de registro no meio pode ter regravado a mensagem com outro número: vale o texto, uma vez só.
  const conta = async (): Promise<string[]> => { const r: string[] = []; for (const x of v) { const ts = await textos(x); for (const y of v) { const k = ts.filter((t) => t === `${y.nome} ${texto}`).length; if (k !== 1) r.push(`${y.nome} ×${k} em ${x.nome}`); } } return r; };
  const antes = await conta();
  if (antes.length === 0) return true;
  // Uma mensagem escrita no registro que acabou de parar ainda está sendo regravada.
  const depois = (await ate(async () => (await conta()).length === 0, 5000, 60)) && (await firmes(v, 5000));
  if (process.env['DIZ']) console.error(`   conversa "${texto}": ${antes.join()} → ${depois}; ${v.map((x) => `${x.nome} em dia=${x.no.base.proprio.emDia}`).join()}`);
  return depois;
}
const rodadaDe = (ts: number, id: string): Buffer => { const h = Buffer.alloc(8); h.writeBigUInt64BE(BigInt(Math.floor(ts))); return Buffer.concat([h, Buffer.from(id, 'hex')]); };
const mostra = (c: Computador): string => c.situacao();
/** Todos na mesma cadeia: o corte na menor altura é o mesmo. */
const umaOrdem = async (v: Computador[]): Promise<boolean> => { const h = Math.min(...v.map((x) => x.no.base.h)); return new Set(await Promise.all(v.map((x) => x.no.base.hashEm(h)))).size === 1; };
const seguiuRecomeco = (x: Computador): boolean => (x.fatos['seguiu um recomeço'] ?? 0) > 0;
/** Só gente que não está entre estas confirma. */
const semEstes = (x: Computador, saem: Computador[]): boolean => x.no.guardas().every((g) => !saem.some((s) => s.no.id === g));
type Falso = { quando: number; fora: Buffer[]; lista: string[]; guardas?: string[]; h?: number; autor?: string; assinam: { par: Par; como?: Buffer }[] };
/** Um recomeço assinado por quem se quiser, no lugar que se quiser da cadeia. */
async function recomecoFalso(c: Computador, f: Falso): Promise<{ valor: Buffer; corpo: Buffer; rodada: Buffer; corte: Fechado }> {
  const b = c.no.base;
  const h = f.h ?? b.h;
  const anterior = (await b.hashEm(h)) ?? ZEROS;
  const corpo = corpoDoRecomeco({ sistema: Buffer.from(anterior, 'hex'), ate: h + 1, guardas: (f.guardas ?? c.no.guardas()).map((x) => Buffer.from(x, 'hex')), lista: f.lista.map((x) => Buffer.from(x, 'hex')), fora: f.fora });
  const rodada = rodadaDe(f.quando, f.autor ?? c.no.id);
  const valor = montaRecomeco(corpo, rodada, f.assinam.map(({ par, como }) => ({ identidade: como ?? par.publicKey, sig: assina(pedidoDeRecomeco(b.key, corpo, rodada), par) })));
  const bytes = emBytes({ h: h + 1, anterior, autor: f.autor ?? c.no.id, hora: horaDaRodada(rodada), relogio: [], provas: [], guardas: f.lista, recomeco: valor });
  return { valor, corpo, rodada, corte: { bytes, corte: deBytes(bytes)!, hash: hashDoCorte(b.key, bytes), cert: null } };
}
/** Um corte comum com assinaturas que não bastam: de quem não é guardião, ou coladas em outro nome. */
function corteFalso(c: Computador, h: number, anterior: string, hora: number, assinam: { par: Par; como?: string }[]): Fechado {
  const b = c.no.base;
  const bytes = emBytes({ h, anterior, autor: c.no.id, hora, relogio: [], provas: [], guardas: [c.no.id], recomeco: null });
  const hash = hashDoCorte(b.key, bytes);
  const cedula = { r: 0, id: c.no.id };
  const cert: Certificado = { c: cedula, sigs: assinam.map(({ par, como }) => [como ?? hex(par.publicKey), hora, hex(assina(textoDoAceite(b.key, hash, cedula, hora), par))] as const) };
  return { bytes, corte: deBytes(bytes)!, hash, cert };
}
async function difere(todos: Computador[]): Promise<string> {
  if (todos.length === 0) return 'ninguém aberto';
  const v = todos.map((x) => x.no.view);
  for (let i = 0; i < Math.min(...v.map((x) => x.length)); i++) {
    const b = await Promise.all(v.map((x) => x.get(i)));
    const k = b.findIndex((x) => !x.equals(b[0]!));
    if (k >= 0) return `DIFERE em ${i}: ${todos[k]!.nome}${v[k]!.signedLength > i ? ' (confirmado)' : ''} tag=${b[0]![32]}/${b[k]![32]}`;
  }
  return 'DIFERE nada';
}
async function textos(c: Computador): Promise<string[]> {
  const e = await c.no.estado();
  const r: string[] = [];
  for (let i = 0; i < c.no.view.length; i++) {
    const v = await c.no.view.get(i);
    const env = v[32] === TAG.op ? decodeEnvelope(v.subarray(33)) : null;
    const op = env === null ? null : decodeOp(env.op);
    if (op?.kind === KINDS['message.send'] && e.ds.messages.has(entityId('message', c.no.chave, op.author, op.authorSeq, sequenceScopeKey(op.sequenceScope)))) r.push(decodePayload('message.send', op.payload)!.content);
  }
  return r;
}
const total = (v: Computador[], k: string): number => v.reduce((s, x) => s + (x.fatos[k] ?? 0), 0);

/** Duas versões de um registro que ninguém da comunidade conhece, assinadas de verdade. */
async function provaDeFora(dir: string, k: string): Promise<Buffer> {
  const par = parDe(k);
  const v: Buffer[] = [];
  let writer: Buffer = Buffer.alloc(0);
  for (const x of ['um', 'dois']) {
    const loja = new Corestore(join(dir, `fora-${k}-${x}`));
    const c = loja.get({ keyPair: par } as never);
    await c.ready();
    await c.append([Buffer.from(x), Buffer.from('fim')]);
    v.push(await comeco(c, 2));
    writer = c.key!;
    await loja.close();
  }
  return monta(writer, v[0]!, v[1]!);
}

const cenarios: Record<string, (semente: number) => Promise<Record<string, unknown>>> = {
  /** Um membro inventa provas: lixo, de registro de fora, e com o nome de outra pessoa. */
  async 'prova-falsa'() {
    const g = await grupo('prova-falsa', 5);
    const [ana, bia, caio] = g.nos;
    const boa = await provaDeFora(g.dir, 'x');
    const daBia = Buffer.concat([Buffer.from(bia!.no.writer, 'hex'), boa.subarray(32)]);
    // As duas metades iguais: o registro de bia, de verdade, contra ele mesmo.
    const dela = bia!.no.base.regDe(bia!.no.writer).core;
    const mesma = await comeco(dela, dela.length);
    // Dois tamanhos diferentes não são duas versões.
    const tamanhos = monta(Buffer.from(bia!.no.writer, 'hex'), mesma, await comeco(dela, dela.length - 1));
    const falsas = [Buffer.alloc(300, 7), daBia, monta(Buffer.from(bia!.no.writer, 'hex'), mesma, mesma), tamanhos, boa];
    for (const p of falsas) {
      await caio!.no.base.append(Buffer.concat([Buffer.from([TAG.prova]), p]));
      caio!.no.base.espalha('acordo', { votos: [], ofertas: [], provas: [p.toString('base64')] });
    }
    // Uma enxurrada de provas verdadeiras contra registros inventados.
    for (let i = 0; i < 40; i++) { const p = await provaDeFora(g.dir, `y${i}`); caio!.no.base.espalha('acordo', { votos: [], ofertas: [], provas: [p.toString('base64')] }); }
    await dorme(1500);
    const e = await ana!.no.estado();
    return { 'a de fora é prova de verdade': leProva(boa) !== null, 'ninguém foi isolado': e.escritores.size === 5 && e.aposentados.size === 0, 'ninguém guardou': g.nos.every((x) => x.no.base.provas.size === 0), 'ninguém trocou de registro': total(g.nos, 'começou outro registro') === 0, conversam: await conversa(g.nos, 'depois') };
  },

  /** Trocar o registro de outra pessoa: sem assinatura dela, com assinatura de outro pedido, e repetido. */
  async 'troca-falsa'() {
    const g = await grupo('troca-falsa', 5);
    const [ana, bia, caio] = g.nos;
    const k = ana!.no.chave;
    const b1 = Buffer.from(bia!.no.writer, 'hex');
    const [b2, b3, meu] = ['b2', 'b3', 'meu'].map((x) => parDe(x).publicKey);
    const pede = (novo: Buffer, sai: Buffer, quem = bia!.no.par, assinado = quem): Buffer => Buffer.concat([Buffer.from([TAG.troca]), novo, sai, quem.publicKey, assina(pedidoDeTroca(k, novo, sai), assinado)]);
    const atual = async (): Promise<string | undefined> => (await ana!.no.estado()).escritorDe.get(bia!.no.id);
    const tenta = async (v: Buffer): Promise<string | undefined> => { await caio!.no.recebe(v); await dorme(300); await firmes([ana!, caio!], 4000); return atual(); };
    const r: Record<string, unknown> = {};
    r['com a assinatura de outra pessoa'] = (await tenta(pede(meu!, b1, bia!.no.par, caio!.no.par))) === hex(b1);
    r['roubar o registro para si'] = (await tenta(Buffer.concat([Buffer.from([TAG.troca]), meu!, b1, caio!.no.par.publicKey, assina(pedidoDeTroca(k, meu!, b1), caio!.no.par)]))) === hex(b1);
    // Daqui em diante bia troca de verdade, por fora.
    r['a troca de verdade vale'] = (await tenta(pede(b2!, b1))) === hex(b2!);
    r['e a seguinte também'] = (await tenta(pede(b3!, b2!))) === hex(b3!);
    r['repetir a primeira não volta atrás'] = (await tenta(pede(b2!, b1))) === hex(b3!);
    r['pedido antigo para um registro novo'] = (await tenta(pede(meu!, b1))) === hex(b3!);
    r['os outros conversam'] = await conversa(g.nos.filter((x) => x !== bia), 'depois');
    return r;
  },

  /** Uma pessoa só tenta virar a única guardiã, com e sem assinaturas inventadas. */
  async 'recomeco-sozinho'() {
    const g = await grupo('recomeco-sozinho', 6);
    const [ana, , caio] = g.nos;
    const b = caio!.no.base;
    const antes = caio!.no.guardas().sort().join();
    const outros = g.nos.filter((x) => x !== caio).map((x) => x.no.par);
    const oficial = (await caio!.no.estadoFirme()).hora;
    const eu = caio!.no.par;
    const inventados = [1, 2, 3, 4, 5].map((i) => parDe(`inventado-${i}`));
    const todos = outros.map((p) => p.publicKey);
    const casos: [Buffer[], number][] = [[[], Date.now()], [todos, oficial], [todos, oficial + 8 * 24 * H], [todos, 9e15]];
    const assinantes: { par: Par; como?: Buffer }[][] = [
      [{ par: eu }], outros.map((p) => ({ par: eu, como: p.publicKey })), inventados.map((par) => ({ par })),
      // A mesma assinatura cinco vezes não são cinco pessoas.
      Array.from({ length: 5 }, () => ({ par: eu })),
    ];
    let tentativas = 0;
    for (const [fora, quando] of casos) for (const assinam of assinantes) {
      const x = await recomecoFalso(caio!, { quando, fora, lista: [caio!.no.id], assinam });
      // Num registro comum, e como se fosse a cadeia dele.
      await b.append(x.valor);
      await firmes(g.nos, 1500);
      b.ensaio.falsos = [(await recomecoFalso(caio!, { quando, fora, lista: [caio!.no.id], assinam })).corte];
      await dorme(200);
      b.ensaio.falsos = [];
      tentativas++;
    }
    // Cortes comuns também: com a própria assinatura, em nome dos outros, e com gente de fora.
    for (const assinam of [[{ par: eu }], outros.map((p) => ({ par: eu, como: hex(p.publicKey) })), Array.from({ length: 5 }, () => ({ par: eu })), inventados.map((par) => ({ par }))]) {
      b.ensaio.falsos = [corteFalso(caio!, b.h + 1, b.topo, Date.now(), assinam)];
      await dorme(200);
      b.ensaio.falsos = [];
      tentativas++;
    }
    // Pedir apoio também não adianta: os outros veem os guardiões presentes.
    const { corpo, rodada } = await recomecoFalso(caio!, { quando: caio!.no.agora(), fora: todos, lista: [caio!.no.id], assinam: [{ par: eu }] });
    const vizinhos = [...b.vizinhos];
    const apoios = await Promise.all(vizinhos.map((v) => v.pede('apoia', { corpo: corpo.toString('base64'), n: hex(rodada) })));
    const promessas = await Promise.all(vizinhos.map((v) => v.pede('jura', { s: b.topo, n: hex(rodada) })));
    const conversam = await conversa(g.nos, 'depois');
    return { tentativas, 'ninguém apoia': apoios.every((x) => x === null) && promessas.every((x) => x === null), 'a lista é a mesma': ana!.no.guardas().sort().join() === antes, 'ninguém seguiu': !g.nos.some(seguiuRecomeco), conversam };
  },

  /**
   * Duas contas falsas, as próximas da fila de confiança, assinam que os guardiões sumiram, com todos
   * presentes. Gil estava fora e, na volta, encontra primeiro só as duas.
   */
  async 'recomeco-mentira'() {
    const g = await grupo('mentira', 7, {}, 5);
    const [ana, bia, caio, duda, eva, fabi, gil] = g.nos as [Computador, Computador, Computador, Computador, Computador, Computador, Computador];
    // Só os de confiança e eva aparecem por uns dias: são os guardiões.
    for (let i = 0; i < 12 && ![ana, bia, caio, duda].every((x) => ana.no.guardas().includes(x.no.id)); i++) { g.hora(24 * H); for (const x of [ana, bia, caio, duda, eva]) await x.no.hora(); await firmes(g.nos); }
    const bons = [ana, bia, caio, duda];
    const guardas = ana.no.guardas();
    const montado = bons.every((x) => guardas.includes(x.no.id));
    for (const f of g.fios) if (f.a === gil || f.b === gil) f.corta();
    const b = eva.no.base;
    const oficial = (await eva.no.estadoFirme()).hora;
    const fora = bons.map((x) => x.no.par.publicKey);
    const faz = async (quando: number, h: number): Promise<Fechado> => (await recomecoFalso(eva, { quando, h, fora, lista: [eva.no.id], guardas, assinam: [eva, fabi].map((x) => ({ par: x.no.par })) })).corte;
    // Com a hora certa, adiantada na medida, adiantada demais, e partindo de um ponto antigo da cadeia.
    const fixo = Math.max(1, b.h - 3);
    for (const [quando, h] of [[oficial, b.h], [oficial + 60 * 24 * H, b.h], [oficial, fixo], [1, fixo], [oficial - 1000, b.h], [oficial + 7.1 * 24 * H, b.h]] as [number, number][]) {
      const x = await faz(quando, h);
      for (const y of [eva, fabi]) y.no.base.ensaio.falsos = [x];
      await dorme(350);
    }
    const tomaram = (): boolean => [...bons, gil].some((x) => x.no.guardas().every((w) => w === eva.no.id));
    const naHora = !tomaram();
    const conversam = await conversa(bons, 'depois da mentira');
    // Passam 8 dias, com os guardiões aparecendo todo dia. Para gil, a hora do recomeço já não é adiantada.
    for (let i = 0; i < 8; i++) { g.hora(24 * H); for (const x of bons) await x.no.hora(); await dorme(120); }
    const aindaNao = !tomaram();
    for (const x of [eva, fabi]) g.fios.push(new Enlace(gil, x));
    await dorme(2000);
    const gilCaiu = gil.no.guardas().every((w) => w === eva.no.id);
    for (const x of bons) g.fios.push(new Enlace(gil, x));
    const comGil = await conversa([...bons, gil], 'gil de volta');
    return { 'os de confiança eram guardiões': montado, 'ninguém honesto seguiu': naHora, conversam, 'nem 8 dias depois': aindaNao, 'gil foi enganado no começo': gilCaiu ? 'sim' : 'não', 'e se juntou aos outros': comGil, 'a lista continua dos de verdade': !tomaram(), 'uma ordem só': await umaOrdem([...bons, gil]), 'gil trocou de cadeia': total([gil], 'voltou atrás para outra cadeia') };
  },

  /** A maioria some e todos os que ficaram propõem ao mesmo tempo, com a rede caindo. */
  async 'propostas-juntas'(semente) {
    const r = sorteio(semente);
    const n = 6 + Math.floor(r() * 3);
    const g = await grupo(`juntas-${semente}`, n, { sumido: 1200, travado: 300, aviso: 60 });
    const guardas = g.nos.filter((x) => x.no.guardas().includes(x.no.id));
    const saem = guardas.sort(() => r() - 0.5).slice(0, 3 + Math.floor(r() * 2)).slice(0, n - 2);
    for (const x of saem) await x.fecha();
    const ficam = g.nos.filter((x) => !saem.includes(x));
    const cai = (async () => { for (let i = 0; i < 12; i++) { await dorme(150 + r() * 250); const v = g.fios.filter((f) => f.vivo); v[Math.floor(r() * v.length)]?.renova(50 + r() * 400); } })();
    for (const x of ficam) void x.manda(`${x.nome} sem os outros`).catch(() => {});
    await cai;
    const recomecou = await ate(() => ficam.every((x) => semEstes(x, saem)), 15_000, 60);
    const conversam = await conversa(ficam, 'depois');
    // Os que tinham sumido voltam.
    const voltam: Computador[] = [];
    for (const x of saem) { const v = await g.abre(x.nome, g.nos[0]!.no.chave); for (const y of [...ficam, ...voltam]) new Enlace(v, y); voltam.push(v); }
    const todos = [...ficam, ...voltam];
    const juntos = await conversa(todos, 'de volta');
    if (!juntos || !conversam) { for (const x of todos) console.error(mostra(x)); console.error(await difere(todos)); }
    return { semente, pessoas: n, sumiram: saem.length, recomecou, conversam, 'com os que voltaram': juntos, 'uma ordem só': await umaOrdem(todos), propostas: total(todos, 'recomeçou'), 'sem apoio': total(todos, 'recomeço sem apoio'), repetiu: total(todos, 'repetiu a proposta aceita'), erros: todos.flatMap((x) => x.no.erros) };
  },

  /**
   * Caio aceita uma proposta que precisa também de fabi, e a conexão cai antes de fabi saber dela. Fabi,
   * a mais nova, recomeça sem ninguém dos primeiros. Caio não pode ficar repetindo a que ninguém mais assina.
   */
  async 'promessa-presa'() {
    const g = await grupo('presa', 6, { sumido: 1200, travado: 300, aviso: 60 });
    const [caio, fabi] = [g.nos[2]!, g.nos[5]!];
    const saem = g.nos.filter((x) => x !== caio && x !== fabi);
    const [rc, rf] = [caio.no.base.recomeco!, fabi.no.base.recomeco!];
    const aceita = rf.apoia.bind(rf);
    rf.apoia = () => null;
    for (const x of saem) await x.fecha();
    void caio.manda('caio sem os outros').catch(() => {});
    const prometeu = await ate(() => [...rc.juras.values()].some((j) => j.aceito !== null), 12_000, 20);
    for (const f of g.fios) f.corta();
    rf.apoia = aceita;
    void fabi.manda('fabi sem ninguém').catch(() => {});
    const sozinha = await ate(() => (fabi.fatos['recomeçou'] ?? 0) > 0, 10_000, 40);
    new Enlace(caio, fabi);
    const conversam = await conversa([caio, fabi], 'de novo juntos');
    if (!conversam) for (const x of [caio, fabi]) console.error(mostra(x));
    return { prometeu, 'fabi recomeçou': sozinha, conversam, 'uma ordem só': await umaOrdem([caio, fabi]), erros: [caio, fabi].flatMap((x) => x.no.erros) };
  },

  /**
   * Com a maioria fora por 8 dias, a hora oficial fica parada. O recomeço tem de acertá-la: senão quem sumiu
   * ainda parece ter sido visto agora há pouco, e volta a ser guardião sem estar aqui.
   */
  async 'hora-parada'() {
    const g = await grupo('hora', 6, { travado: 300, aviso: 60 });
    const [caio, fabi] = [g.nos[2]!, g.nos[5]!];
    const saem = g.nos.filter((x) => x !== caio && x !== fabi);
    const antes = (await caio.no.estadoFirme()).hora;
    for (const x of saem) await x.fecha();
    // Uma mensagem espera confirmação, e ninguém escreve mais nada até o recomeço: a hora não anda por outro caminho.
    await caio.manda('caio espera');
    await dorme(300);
    g.hora(8 * 24 * H);
    const recomecou = await ate(() => [caio, fabi].every((x) => semEstes(x, saem)), 15_000, 40);
    const e = await caio.no.estado();
    const andou = (e.hora - antes) / (24 * H);
    const parecem = [...e.escritores.values()].filter((p) => p.escreveu && saem.some((s) => s.no.id === p.identidade) && e.hora - p.visto <= 24 * H).length;
    const conversam = await conversa([caio, fabi], 'depois');
    return { recomecou, 'a hora andou': andou > 7.5, 'sumidos que parecem presentes': parecem, conversam, 'sem sumidos na lista': semEstes(caio, saem) && parecem === 0, erros: [caio, fabi].flatMap((x) => x.no.erros) };
  },

  /** A maioria some, e os que ficaram também não se encontram por mais que o prazo: cada um recomeça sozinho. */
  async 'separados'(semente) {
    const r = sorteio(semente);
    const n = 6 + Math.floor(r() * 3);
    const g = await grupo(`separados-${semente}`, n, { sumido: 1200, travado: 300, aviso: 60 });
    const guardas = g.nos.filter((x) => x.no.guardas().includes(x.no.id)).sort(() => r() - 0.5);
    const saem = guardas.slice(0, Math.min(guardas.length, 3 + Math.floor(r() * 2), n - 2));
    for (const x of saem) await x.fecha();
    const ficam = g.nos.filter((x) => !saem.includes(x));
    for (const f of g.fios) f.corta();
    // Sem mensagem esperando confirmação ninguém recomeça. Às vezes só uma parte tem o que confirmar.
    const falam = r() < 0.3 ? ficam.slice(1) : ficam;
    for (const x of falam) void x.manda(`${x.nome} sem ninguém`).catch(() => {});
    const separados = await ate(() => falam.every((x) => (x.fatos['recomeçou'] ?? 0) > 0), 9000, 60);
    await dorme(300);
    const ordens = new Set(ficam.map((x) => x.no.base.topo)).size;
    ficam.forEach((x, i) => { for (const y of ficam.slice(i + 1)) new Enlace(x, y); });
    const conversam = await conversa(ficam, 'depois');
    const voltam: Computador[] = [];
    for (const x of saem) { const v = await g.abre(x.nome, g.nos[0]!.no.chave); for (const y of [...ficam, ...voltam]) new Enlace(v, y); voltam.push(v); }
    const todos = [...ficam, ...voltam];
    const juntos = await conversa(todos, 'de volta');
    if (!juntos || !conversam) { for (const x of todos) console.error(mostra(x)); console.error(await difere(todos)); }
    return { semente, pessoas: n, sumiram: saem.length, 'cada um recomeçou': separados, 'ordens antes de reencontrar': ordens > 1 ? 'várias' : 'uma', conversam, 'com os que voltaram': juntos, 'uma ordem só': await umaOrdem(todos), trocaram: total(todos, 'voltou atrás para outra cadeia'), erros: todos.flatMap((x) => x.no.erros) };
  },

  /** A maioria some de verdade, e duas contas falsas dizem que os outros também sumiram. */
  async 'sumidos-mentira'(semente) {
    const g = await grupo(`sumidos-mentira-${semente}`, 8, { travado: 300, aviso: 60 });
    const [ana, bia, caio, duda, eva, fabi, gil, hugo] = g.nos as [Computador, Computador, Computador, Computador, Computador, Computador, Computador, Computador];
    for (let i = 0; i < 12 && ![ana, bia, caio].every((x) => duda.no.guardas().includes(x.no.id)); i++) { g.hora(24 * H); for (const x of [ana, bia, caio, duda, eva]) await x.no.hora(); await firmes(g.nos); }
    const guardas = duda.no.guardas();
    const montado = [ana, bia, caio].every((x) => guardas.includes(x.no.id)) && guardas.length === 5;
    for (const x of [ana, bia, caio]) await x.fecha();
    // fabi só tem contato com as contas falsas.
    for (const f of g.fios) if ((f.a === fabi || f.b === fabi) && ![f.a, f.b].some((x) => x === gil || x === hugo)) f.corta();
    // As contas falsas não ajudam ninguém, e seguem o próprio recomeço sem conferir nada.
    for (const x of [gil, hugo]) { const y = x.no.base.recomeco!; y.apoia = () => null; y.jura = () => null; y.recusa = () => null; }
    for (let i = 0; i < 6; i++) { g.hora(24 * H); await dorme(200); }
    const { valor } = await recomecoFalso(gil, { quando: gil.no.agora() + 24 * H, fora: [ana, bia, caio, duda, eva, fabi].map((x) => x.no.par.publicKey), lista: [gil.no.id], assinam: [gil, hugo].map((x) => ({ par: x.no.par })) });
    g.hora(23.5 * H);
    const publicou = await gil.no.base.recomecou(valor, gil.no.base.topo);
    await dorme(1200);
    const caiu = (x: Computador): boolean => x.no.guardas().every((w) => w === gil.no.id);
    const enganou = [duda, eva].filter(caiu).map((x) => x.nome);
    const fabiCaiu = caiu(fabi);
    g.hora(24 * H);
    const seguiram = await conversa([duda, eva], 'sem os outros');
    for (const x of [duda, eva]) new Enlace(fabi, x);
    const bons = [duda, eva, fabi];
    const comFabi = await conversa(bons, 'fabi de volta');
    const lista = bons.every((x) => !x.no.guardas().includes(gil.no.id) || x.no.guardas().length > 2);
    if (!seguiram || !comFabi || enganou.length > 0) { for (const x of [...bons, gil, hugo]) console.error(mostra(x)); console.error(await difere(bons)); }
    return { semente, montagem: montado ? 'formou' : 'não formou', publicou, 'ninguém que via os outros seguiu': enganou.length === 0, 'fabi foi enganado': fabiCaiu ? 'sim' : 'não', 'os de verdade seguiram': seguiram, 'e fabi se juntou': comFabi, 'a lista não é das contas falsas': lista, 'uma ordem só': await umaOrdem(bons) };
  },

  /** Um recomeço de verdade, e contas falsas tentam desfazê-lo dizendo que os guardiões não tinham sumido. */
  async 'presenca-falsa'(semente) {
    const r = sorteio(semente);
    const g = await grupo(`presenca-falsa-${semente}`, 8, { sumido: 1200, travado: 300, aviso: 60 });
    const guardas = g.nos.filter((x) => x.no.guardas().includes(x.no.id)).sort(() => r() - 0.5);
    const saem = guardas.slice(0, 3);
    const [base, h] = [g.nos[0]!.no.base.topo, g.nos[0]!.no.base.h];
    for (const x of saem) await x.fecha();
    const ficam = g.nos.filter((x) => !saem.includes(x));
    const falam = Promise.all(ficam.map((x) => x.manda(`${x.nome} sem os outros`).catch(() => {})));
    const recomecou = await ate(() => ficam.every(seguiuRecomeco), 9000, 60);
    await falam;
    await firmes(ficam);
    const antes = total(ficam, 'voltou atrás para outra cadeia');
    // Quem ataca: um guardião que ficou, se houver, e as outras contas, cada uma com a própria chave. Eles
    // mostram cortes em que os sumidos teriam continuado confirmando.
    const maus = ficam.slice(-2);
    const bons = ficam.filter((x) => !maus.includes(x));
    const donos = guardas.map((x) => x.no.id);
    const agora = maus[0]!.no.agora();
    let tentativas = 0;
    for (const m of maus) for (const hora of [agora - 600, agora - 100, agora, agora + 60_000]) for (const assinam of [
      [{ par: m.no.par }], donos.map((como) => ({ par: m.no.par, como })), Array.from({ length: 5 }, () => ({ par: m.no.par })), maus.map((x) => ({ par: x.no.par })),
    ]) {
      const x = corteFalso(m, h + 1, base, hora, assinam);
      const v = [{ b: x.bytes.toString('base64'), c: certEmBytes(x.cert!).toString('base64') }];
      // Um corte de verdade, com a hora trocada.
      const real = m.no.base.fechadoEm(Math.max(1, h - 1));
      const mudado = { b: real.bytes.toString('base64'), c: real.cert === null ? null : certEmBytes({ ...real.cert, sigs: real.cert.sigs.map(([id, , sig]) => [id, hora, sig] as const) }).toString('base64') };
      m.no.base.espalha('vida', { h, v });
      m.no.base.espalha('vida', { h: Math.max(0, h - 2), v: [mudado] });
      m.no.base.ensaio.falsos = [x];
      await dorme(120);
      m.no.base.ensaio.falsos = [];
      tentativas++;
    }
    await dorme(600);
    const conversam = await conversa(ficam, 'depois');
    return { semente, recomecou, tentativas, 'ninguém desfez': total(ficam, 'voltou atrás para outra cadeia') === antes && bons.every((x) => semEstes(x, saem)), conversam, 'uma ordem só': await umaOrdem(ficam) };
  },

  /** Depois de um recomeço, metade fecha e abre o app normalmente, e os guardiões trocam. */
  async 'reabre'(semente) {
    const r = sorteio(semente);
    const n = 6 + Math.floor(r() * 2);
    const g = await grupo(`reabre-${semente}`, n, { sumido: 1200, travado: 300, aviso: 60 });
    // Ficam dois: a lista recomeça com um guardião e cresce para três e depois cinco.
    const saem = [...g.nos].sort(() => r() - 0.5).slice(0, n - 2);
    for (const x of saem) await x.fecha();
    let vivos = g.nos.filter((x) => !saem.includes(x));
    for (const x of vivos) void x.manda(`${x.nome} sem os outros`).catch(() => {});
    const recomecou = await ate(() => vivos.every(seguiuRecomeco), 9000, 60);
    const ordens = new Set<string>();
    let conversam = true;
    for (let volta = 0; volta < 4; volta++) {
      // Alguns fecham e abrem; os outros nunca fecham.
      for (const x of vivos.filter(() => r() < 0.5)) {
        await x.fecha();
        const v = await g.abre(x.nome, x.no.chave);
        for (const y of vivos) if (y !== x) new Enlace(v, y);
        vivos = vivos.map((y) => (y === x ? v : y));
      }
      // Volta alguém: entra na lista de guardiões, e a ordem muda de identidade.
      if (saem.length > 0) { const v = await g.abre(saem.pop()!.nome, vivos[0]!.no.chave); for (const y of vivos) new Enlace(v, y); vivos.push(v); }
      // Os dias passam e todos aparecem: é quando a lista de guardiões é revista.
      for (let dia = 0; dia < 2; dia++) { g.hora(24 * H); for (const x of vivos) await Promise.race([x.no.hora().catch(() => {}), dorme(2000)]); await firmes(vivos, 2500); }
      conversam &&= await conversa(vivos, `volta ${volta}`);
      ordens.add(vivos[0]!.no.guardas().sort().join());
    }
    const uma = await ate(() => umaOrdem(vivos), 4000, 60);
    if (!uma || !conversam) for (const x of vivos) console.error(mostra(x));
    return { semente, pessoas: n, recomecou, conversam, 'uma ordem só': uma, 'listas de guardiões': ordens.size, erros: vivos.flatMap((x) => x.no.erros) };
  },

  /** O programa é morto no meio de trocar de cadeia ou de registro, e tudo reabre do que ficou no disco. */
  async 'queda'(semente) {
    const la = join(pasta, `queda-${semente}`);
    const t0 = Date.now();
    const filho = spawn(process.execPath, [process.argv[1]!, la, 'queda-filho', String(semente), '1'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let saida = '';
    filho.stdout.on('data', (b) => { saida += String(b); });
    const sinal = await new Promise((r) => filho.on('exit', (_c, sig) => r(sig)));
    const achou = join(la, 'mandadas.txt');
    if (sinal !== 'SIGKILL' || !existsSync(achou)) return { semente, 'morreu no meio': false, filho: saida.slice(0, 9000) };
    const tempos: Record<string, number> = { morreu: Date.now() - t0 };
    etapa = () => JSON.stringify({ ...tempos, agora: Date.now() - t0 });
    const linhas = readFileSync(achou, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { dir?: string; chave?: string; nomes?: string[]; texto?: string; fazendo?: string });
    const g = linhas.find((l) => l.dir !== undefined)!;
    const fazendo = linhas.find((l) => l.fazendo !== undefined)!.fazendo!;
    const nos: Computador[] = [];
    for (const n of g.nomes!) {
      const v = await Computador.abre(g.dir!, { nome: n, chave: Buffer.from(g.chave!, 'hex'), ack: 40, agora: () => Date.now() + 10 * H }, { sumido: 1200, travado: 300, aviso: 60 });
      abertos.push(v);
      for (const y of nos) new Enlace(v, y);
      nos.push(v);
      tempos[`abriu ${n}`] = Date.now() - t0;
    }
    const conversam = await conversa(nos, 'depois da queda');
    tempos['conversou'] = Date.now() - t0;
    const faltam = new Set<string>();
    // Quem trocou de registro pode ter regravado a mensagem com outro número: vale o texto.
    const chegou = await ate(async () => {
      faltam.clear();
      for (const x of nos) { const ts = await textos(x); for (const l of linhas) if (l.texto !== undefined && ts.filter((t) => t === l.texto).length !== 1) faltam.add(`${l.texto} ×${ts.filter((t) => t === l.texto).length} em ${x.nome}`); }
      return faltam.size === 0;
    }, 15_000, 100);
    if (!conversam || !chegou) { for (const x of nos) console.error(mostra(x)); console.error(await difere(nos)); }
    return { semente, 'morreu no meio': 'sim', fazendo, conversam, 'uma ordem só': await umaOrdem(nos), mandadas: linhas.filter((l) => l.texto !== undefined).length, 'nenhuma mensagem perdida nem repetida': chegou, faltam: [...faltam].slice(0, 6).join(), regravou: total(nos, 'regravou'), ms: Date.now() - t0, erros: nos.flatMap((x) => x.no.erros) };
  },
  async 'queda-filho'(semente) {
    const r = sorteio(semente);
    const n = 5 + Math.floor(r() * 3);
    const g = await grupo('g', n, { sumido: 1200, travado: 300, aviso: 60 });
    const nota = (o: object): void => appendFileSync(join(pasta, 'mandadas.txt'), `${JSON.stringify(o)}\n`);
    nota({ dir: g.dir, chave: hex(g.nos[0]!.no.chave), nomes: g.nos.map((x) => x.nome) });
    const manda = async (x: Computador, texto: string): Promise<void> => { await x.manda(texto); nota({ texto }); };
    // Se o filho travar, diz em que passo estava.
    let passo = 'começando';
    etapa = () => passo;
    const morre = async (fazendo: string): Promise<void> => {
      await dorme(r() < 0.3 ? r() * 15 : r() * 500);
      nota({ fazendo });
      process.kill(process.pid, 'SIGKILL');
      await dorme(1000);
    };
    if (r() < 0.5) {
      // Alguém restaurou um backup e escreveu antes de ouvir os outros: o registro dele para, e outro começa.
      const x = g.nos[1 + Math.floor(r() * (n - 1))]!;
      const outros = g.nos.filter((y) => y !== x);
      await x.fecha();
      cpSync(join(g.dir, x.nome), join(g.dir, `${x.nome}-backup`), { recursive: true });
      const novo = await g.abre(x.nome, g.nos[0]!.no.chave);
      for (const y of outros) new Enlace(novo, y);
      await manda(novo, `${x.nome} depois do backup`);
      await firmes([...outros, novo]);
      await novo.fecha();
      rmSync(join(g.dir, x.nome), { recursive: true, force: true });
      cpSync(join(g.dir, `${x.nome}-backup`), join(g.dir, x.nome), { recursive: true });
      const velho = await g.abre(x.nome, g.nos[0]!.no.chave);
      for (let i = 0; i < 4; i++) await manda(velho, `${x.nome} do backup ${i}`);
      for (const y of outros) new Enlace(velho, y);
      passo = 'esperando trocar de registro';
      if (!(await ate(() => (velho.fatos['começou outro registro'] ?? 0) > 0, 9000, 1))) return { semente, 'ninguém trocou de registro': true, situacao: [velho, ...outros].map(mostra) };
      await morre('trocando de registro');
      return { semente };
    }
    passo = 'fechando quem sai';
    const guardas = g.nos.filter((x) => x.no.guardas().includes(x.no.id)).sort(() => r() - 0.5);
    const saem = guardas.slice(0, Math.min(3, n - 2));
    for (const x of saem) await x.fecha();
    const ficam = g.nos.filter((x) => !saem.includes(x));
    for (const f of g.fios) f.corta();
    for (const x of ficam) for (let i = 0; i < 3; i++) { passo = `${x.nome} manda ${i}`; await manda(x, `${x.nome} sem ninguém ${i}`); }
    passo = 'esperando recomeçarem';
    await ate(() => ficam.every((x) => (x.fatos['recomeçou'] ?? 0) > 0), 9000, 60);
    ficam.forEach((x, i) => { for (const y of ficam.slice(i + 1)) new Enlace(x, y); });
    passo = 'esperando trocarem de cadeia';
    if (!(await ate(() => total(ficam, 'voltou atrás para outra cadeia') > 0, 9000, 1))) return { semente, 'ninguém trocou de cadeia': true, situacao: ficam.map(mostra) };
    await morre('trocando de cadeia');
    return { semente };
  },

  /** O grupo se parte em dois por mais que o prazo, e cada metade segue. Depois se reencontra. */
  async 'partido'(semente) {
    const r = sorteio(semente);
    const g = await grupo(`partido-${semente}`, 7, { travado: 300, aviso: 60 });
    const guardas = g.nos.filter((x) => x.no.guardas().includes(x.no.id)).sort(() => r() - 0.5);
    const menor = new Set([...guardas.slice(0, 2), ...g.nos.filter((x) => !guardas.includes(x)).slice(0, 1)]);
    const [a, b] = [g.nos.filter((x) => !menor.has(x)), g.nos.filter((x) => menor.has(x))];
    for (const f of g.fios) if (menor.has(f.a) !== menor.has(f.b)) f.corta();
    for (let i = 0; i < 9; i++) { g.hora(24 * H); for (const x of g.nos) await Promise.race([x.no.hora().catch(() => {}), dorme(2000)]); await dorme(250); }
    const ladoA = await conversa(a, 'lado a');
    const ladoB = await conversa(b, 'lado b');
    const antes = new Set(g.nos.map((x) => x.no.base.topo));
    const inicio = guardas.map((x) => x.no.id).sort().join();
    const trocou = a[0]!.no.guardas().sort().join() !== inicio;
    for (const x of a) for (const y of b) new Enlace(x, y);
    const juntos = await conversa(g.nos, 'juntos');
    return { semente, 'a metade maior seguiu': ladoA, 'a menor também': ladoB, 'ordens antes de reencontrar': antes.size, 'a maior trocou guardiões': trocou ? 'sim' : 'não', juntos, 'uma ordem só': await umaOrdem(g.nos), propostas: total(g.nos, 'recomeçou'), trocaram: total(g.nos, 'voltou atrás para outra cadeia'), erros: [...new Set(g.nos.flatMap((x) => x.no.erros))] };
  },

  /**
   * Guardiões que atrapalham a votação de propósito, sem chegar à maioria: abrem rodadas sem parar, alegam ter
   * aceitado o que ninguém viu, propõem o que não se sustenta ou só se calam. Os honestos têm de confirmar assim mesmo.
   */
  async 'atropela'(semente) {
    const r = sorteio(semente);
    const g = await grupo(`atropela-${semente}`, 5 + Math.floor(r() * 3), { aviso: 60 });
    const guardas = g.nos.filter((x) => x.no.guardas().includes(x.no.id)).sort(() => r() - 0.5);
    const podem = Math.ceil(guardas.length / 2) - 1;
    // Em metade das rodadas, a vez de propor já é de quem ataca.
    if (r() < 0.5) guardas.sort((x, y) => Number(y.no.id === g.nos[0]!.no.base.votacao.primeiro) - Number(x.no.id === g.nos[0]!.no.base.votacao.primeiro));
    const maus = guardas.slice(0, 1 + Math.floor(r() * podem));
    const fora = guardas.slice(maus.length, podem).filter(() => r() < 0.5);
    for (const x of fora) await x.fecha();
    const bons = g.nos.filter((x) => !maus.includes(x) && !fora.includes(x));
    const modos = maus.map((_, i) => ['rodadas', 'alega', 'propõe', 'cala'][(semente + i) % 4]!);
    let segue = true;
    let enviados = 0;
    const ataques = maus.map(async (x, i) => {
      const b = x.no.base;
      b.ensaio.cala = true;
      const vota = (p: Cedula, a: Aceite | null, ofertas: object[] = []): void => {
        const v = { h: b.h + 1, anterior: b.topo, prometido: p, aceito: a, id: b.id };
        b.espalha('acordo', { votos: [{ ...v, sig: hex(assina(textoDoVoto(b.key, v), b.par)) }], ofertas });
        enviados++;
      };
      const aceite = (c: Cedula, corte: string): Aceite => { const hora = Date.now(); return { c, corte, hora, sig: hex(assina(textoDoAceite(b.key, corte, c, hora), b.par)) }; };
      let k = 0;
      while (segue) {
        await dorme(15);
        const vot = b.votacao;
        const maior = Math.max(0, ...[...vot.votos.values()].filter((v) => !maus.some((m) => m.no.id === v.id)).map((v) => v.prometido?.r ?? 0));
        const minha = (de: number): Cedula => { let q = Math.max(1, de); while (vot.dono(q) !== b.id) q++; return { r: q, id: b.id }; };
        k++;
        if (modos[i] === 'rodadas') vota(minha(maior + (k % 5 === 0 ? 1_000_000 + k * 10 : 1 + (k % 7))), null);
        // Promete a quem abriu, dizendo que já aceitou algo antes: quem propõe teria de repetir isso.
        if (modos[i] === 'alega') { const alvo = vot.aberta(Infinity); if (alvo !== null && alvo.id !== b.id) vota(alvo, aceite({ r: 0, id: vot.primeiro }, k % 2 === 0 ? hex(Buffer.alloc(32, k)) : b.topo)); }
        if (modos[i] === 'propõe') {
          const reg = b.regDe(x.no.writer);
          const c = vot.primeiro === b.id ? { r: 0, id: b.id } : minha(maior + 1);
          const bytes = emBytes({ h: b.h + 1, anterior: b.topo, autor: b.id, hora: Date.now(), relogio: [[x.no.writer, reg.lidos + 5, hex(Buffer.alloc(32, k))]], provas: [], guardas: null, recomeco: null });
          vota(c, aceite(c, hashDoCorte(b.key, bytes)), [{ c, b: bytes.toString('base64'), v: [] }]);
        }
      }
    });
    const tempos: number[] = [];
    let conversam = true;
    for (let i = 0; i < 10 && conversam; i++) { const t = performance.now(); conversam = await conversa(bons, `no meio do ataque ${i}`); tempos.push(Math.round(performance.now() - t)); }
    segue = false;
    await Promise.all(ataques);
    for (const x of maus) x.no.base.ensaio.cala = false;
    const depois = await conversa([...bons, ...maus], 'sem ataque');
    const todos = [...bons, ...maus];
    if (!conversam || !depois) for (const x of todos) console.error(mostra(x));
    return { semente, modos, pessoas: g.nos.length, 'guardiões fora': fora.length, conversam, depois, 'uma ordem só': await umaOrdem(todos), 'ms por rodada': tempos, enviados, rodadas: total(bons, 'abriu outra rodada'), erros: [...new Set(bons.flatMap((x) => x.no.erros))] };
  },

  /** Os guardiões só se alcançam por meio de alguém que não é um deles, ficam quietos, e quem confirmava sai. */
  async 'longe'(semente) {
    const r = sorteio(semente);
    const g = await grupo(`longe-${semente}`, 7, { aviso: 60 });
    const eh = (x: Computador): boolean => x.no.guardas().includes(x.no.id);
    const meio = g.nos.find((x) => !eh(x))!;
    for (const f of g.fios) if (f.a !== meio && f.b !== meio) f.corta();
    const juntos = await conversa(g.nos, 'pelo meio');
    const sai = g.nos.find((x) => x.no.id === meio.no.base.votacao.primeiro) ?? g.nos.find((x) => x !== meio && eh(x))!;
    await sai.fecha();
    await dorme(4500);
    const ficam = g.nos.filter((x) => x !== sai);
    const quem = ficam[Math.floor(r() * ficam.length)]!;
    const t = performance.now();
    await quem.manda('depois do silêncio');
    const confirmou = await ate(() => ficam.every((x) => x.no.view.signedLength === x.no.view.length), 10_000, 20) && (await firmes(ficam));
    const ms = Math.round(performance.now() - t);
    const conversam = confirmou && (await conversa(ficam, 'de novo'));
    if (!conversam) for (const x of ficam) console.error(mostra(x));
    return { semente, 'pelo meio': juntos, 'confirmou depois do silêncio': confirmou, ms, conversam, 'uma ordem só': await umaOrdem(ficam), erros: ficam.flatMap((x) => x.no.erros) };
  },

  /** O app modificado encurta o próprio registro e assina outro por cima. */
  async encurta() {
    const g = await grupo('encurta', 5);
    const mau = g.nos[3]!;
    await conversa(g.nos, 'antes');
    const n = mau.no.base.local.length as number;
    const chave = mau.no.writer;
    g.fios.filter((f) => f.a === mau || f.b === mau).forEach((f) => f.corta());
    await mau.fecha();
    const loja = new Corestore(bancoDe(join(g.dir, mau.nome, 'registros'), 'mensagens'));
    const local = loja.get({ key: Buffer.from(chave, 'hex') });
    await local.ready();
    const podia = local.writable;
    await (local as any).truncate(n - 4, local.fork + 1);
    for (let i = 0; i < 9; i++) await local.append(Buffer.from(`outra história ${i}`));
    const bons = g.nos.filter((x) => x !== mau);
    const resumoDela = hex(await Hypercore.treeHashFromStorage(local, local.length));
    const fios = bons.map((x) => {
      const y = Hypercore.createProtocolStream(true, { keyPair: mau.no.par, ondiscoverykey: () => { local.core.replicator.attachTo(y.noiseStream.userData); } });
      const z = x.no.replica(false);
      y.on('error', () => {}); z.on('error', () => {}); y.pipe(z).pipe(y);
      // Conversa como um membro qualquer, dizendo que o registro dele agora é outro.
      void y.noiseStream.opened.then(() => {
        const mux = y.noiseStream.userData;
        const v = new Vizinho(mux, x.no.chave, x.no.id, mau.no.id, false, async () => null, () => {});
        v.manda('oi', { v: VERSAO_DAS_REGRAS, h: x.no.base.h, topo: x.no.base.topo, tem: [[chave, local.length, resumoDela]] });
        local.core.replicator.attachTo(mux);
      });
      return y;
    });
    await dorme(2500);
    const conversam = await conversa(bons, 'depois');
    const guardaram = bons.every((x) => { const k = x.no.base.regDe(chave).core; return k.length >= n && k.fork === 0; });
    for (const y of fios) y.destroy();
    await loja.close();
    return { 'o atacante conseguiu reescrever o dele': podia, 'ninguém aceitou a versão encurtada': guardaram, conversam };
  },
};

mkdirSync(pasta, { recursive: true });
let falhou = false;
for (let s = ini; s < ini + qtd; s++) {
  // O limite de uma rodada que já terminou não pode disparar no meio de outra.
  let limite: NodeJS.Timeout | undefined;
  const r = await Promise.race([cenarios[qual]!(s), new Promise<void>((ok) => { limite = setTimeout(ok, qual === 'queda-filho' ? 45_000 : 70_000); }).then(async () => ({ semente: s, terminou: false, etapa: etapa(), difere: await Promise.race([difere(abertos.filter((c) => !c.fechado)).catch((e: Error) => e.message), dorme(3000).then(() => 'não leu')]), situacao: abertos.filter((c) => !c.fechado).map(mostra) }))]).catch((e: Error) => ({ semente: s, falha: e.stack?.split('\n').slice(0, 22).join(' | '), situacao: abertos.filter((c) => !c.fechado).map(mostra) }));
  clearTimeout(limite);
  for (const c of abertos.splice(0)) if (!c.fechado) await c.fecha().catch(() => {});
  for (const d of readdirSync(pasta, { withFileTypes: true })) rmSync(join(pasta, d.name), { recursive: true, force: true });
  const mau = 'falha' in r || Object.values(r).includes(false) || (Array.isArray((r as any).erros) && (r as any).erros.length > 0);
  falhou ||= mau;
  console.log(JSON.stringify({ cenario: qual, ...r, semente: s, ok: !mau }));
}
rmSync(pasta, { recursive: true, force: true });
process.exit(falhou ? 1 : 0);
