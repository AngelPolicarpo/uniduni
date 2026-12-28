// Ataques às próprias defesas: provas, trocas de registro e recomeços.
//   node scripts/c10-defesas.ts <pasta> <cenário> [semente] [rodadas]
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import Corestore from 'corestore';
import { Computador, Enlace, type Prazos, textoDaPresenca, type Presenca } from '../src/computador.ts';
import { assina, parDe } from '../src/no.ts';
import { TAG, VEREDITO, corpoDoRecomeco, pedidoDeRecomeco, pedidoDeTroca } from '../src/passo.ts';
import { comeco, leProva, monta } from '../src/prova.ts';
import { ate, dorme, sorteio } from '../src/rede.ts';
import { resumo } from '../src/dump.ts';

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
async function grupo(nome: string, n: number, prazos: Partial<Prazos> = {}): Promise<Grupo> {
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
    const q = await abre(x, ana.no.chave);
    for (const y of nos) fios.push(new Enlace(y, q));
    await ate(() => [...q.lados].some((l) => l.trocando), 4000);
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
    for (const x of v) { if (x.refazendo !== null) return false; rs.add(resumo(await x.no.estado())); if (x.no.base.view.signedLength !== x.no.base.view.length) return false; }
    return rs.size === 1;
  }, ms, 60);
}
const mesmaOrdem = async (v: Computador[]): Promise<boolean> => {
  const n = Math.min(...v.map((x) => x.no.base.view.signedLength));
  return new Set(await Promise.all(v.map(async (x) => hex(await x.no.base.view.treeHash(n))))).size === 1;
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
  for (const x of v) { const m = (await x.no.estado()).ds.messages; if (ids.some((id) => !m.has(id!))) return false; }
  return true;
}
const rodadaDe = (ts: number, id: string): Buffer => { const h = Buffer.alloc(8); h.writeBigUInt64BE(BigInt(Math.floor(ts))); return Buffer.concat([h, Buffer.from(id, 'hex')]); };
const mostra = (c: Computador): string => `${c.situacao()} guardas=${c.no.guardas().map((w) => w.slice(0, 4)).join()} sis=${hex(c.no.base.core.key).slice(0, 4)} ate=${c.no.base.signedLength} recomeços=${[...c.no.recomecos.values()].map((x) => `${hex(x.r.sistema).slice(0, 4)}/${x.r.ate}${x.vale ? '+' : x.adiado ? '~' : `-(${x.por})`}`).join()} presenças=${c.presencas().map((x) => `${x.s.slice(0, 4)}:${x.id.slice(0, 4)}${x.passou ? '!' : ''}`).join()} fatos=${JSON.stringify(c.fatos)}`;
/** O estado interno do Autobase, para achar por que a confirmação para. */
function dentro(c: Computador): string {
  const b = c.no.base;
  const l = b.linearizer;
  const st = b._applyState;
  const w = [...l.indexers].map((x: any) => `${hex(x.core.key).slice(0, 4)} len=${x.length} avail=${x.available} idx=${x.indexed} nós=${x.nodes?.length}`);
  return `${c.nome} vista=${b.view.length}/${b.view.signedLength} sys=${st?.system?.core?.length}/${b.core.length}/${b.signedLength} remoto=${b.core.core?.state?.length}:${b.core.remoteLength} prologo=${b.core.manifest?.prologue?.length} updates=${l.updates?.length ?? st?.updates?.length} indexado=${st?.indexedLength} fork=${st?.pendingFork ? 'sim' : 'não'} tails=${l.tails?.size} heads=${l.heads?.size} ordem=${l.consensus?.merges?.size} atualizando=${b.updating} aplicando=${st?.applying} ff=${b.fastForwardTo !== null} alcançou=${b._caughtup} avançando=${b._advancing !== null} drenando=${b._draining} parado=${b.paused}/${b._interrupting} aberto=${b.opened} erro=${b._lastError?.stack?.split('\n').slice(0, 5).join(' | ')} boot=${st?.fastForwarding}/${st?.indexersUpdated} [${w.join('; ')}]`;
}
/** Ordens com o mesmo conteúdo e identidades diferentes: o que entra em cada identidade, e o primeiro bloco interno que difere. */
async function identidades(todos: Computador[]): Promise<string> {
  const por = new Map<string, Computador>();
  for (const x of todos) if (!por.has(hex(x.no.base.core.key))) por.set(hex(x.no.base.core.key), x);
  if (por.size < 2) return '';
  const v = [...por.values()];
  const curto = (o: any): string => JSON.stringify(o, (_k, y) => (y?.type === 'Buffer' ? Buffer.from(y.data).toString('hex').slice(0, 8) : y));
  const r = v.map((x) => `\n   ${x.nome} ${curto(x.no.base.core.manifest)}`);
  for (const x of v) {
    const k = x.no.base._applyState.encryptionView.core;
    const de = x.no.base.store.get({ key: x.no.base.core.manifest.linked?.[0] ?? Buffer.alloc(32), active: false, wait: false });
    await de.ready().catch(() => {});
    r.push(`\n   ${x.nome} cifra len=${k.length} ${curto(k.manifest)} blocos=${(await Promise.all(Array.from({ length: k.length }, (_, i) => k.get(i, { wait: false, raw: true }).then((b: Buffer) => createHash('sha256').update(b).digest('hex').slice(0, 8)).catch(() => 'falta')))).join()} ligada=${curto(de.manifest)}`);
  }
  const sys = v.map((x) => x.no.base._applyState.system.core);
  for (let i = 0; i < Math.min(...sys.map((k) => k.length)); i++) {
    const b: (Buffer | null)[] = await Promise.all(sys.map((k) => k.get(i, { wait: false, raw: true }).catch(() => null)));
    if (b.some((x) => x === null || !x.equals(b[0]!))) { r.push(`\n   bloco ${i}: ${b.map((x) => (x === null ? 'falta' : x.toString('hex').slice(0, 700))).join('\n      ')}`); break; }
  }
  return r.join('');
}
/** O que falta baixar de cada registro, e quem está pedindo. */
function baixa(c: Computador): string {
  return [...c.no.base.activeWriters].map((w: any) => { const k = w.core; const r = k.core?.replicator; return `${hex(k.key).slice(0, 4)} ${k.contiguousLength}/${k.length} remoto=${k.remoteLength} vizinhos=${k.peers?.length} faixas=${r?._ranges?.length}:${(r?._ranges ?? []).map((x: any) => `${x.start}-${x.end}`).join('/')} voando=${r?._inflight?._requests?.filter(Boolean).length ?? '?'} pausado=${w.isActive === false} aberto=${k.opened}/${k.closed} ativo=${k.active} baixa=${r?.downloading} p=${(k.peers ?? []).map((x: any) => `${x.remoteLength}:${x.remoteContiguousLength}:${x.canUpgrade}:${x.inflight}:${x.remoteUploading}:${x.syncsProcessing}:${x.paused}`).join('|')}`; }).join('\n      ');
}
/** Onde a ordem de cada um começa a diferir da do primeiro, e se a diferença é só o veredito de um recomeço. */
async function difere(todos: Computador[]): Promise<string> {
  if (todos.length === 0) return 'ninguém aberto';
  const v = todos.map((x) => x.no.base.view);
  const r: string[] = [];
  for (let i = 0; i < Math.min(...v.map((x) => x.length)); i++) {
    const b: Buffer[] = await Promise.all(v.map((x) => x.get(i)));
    const outros = b.map((x, k) => (x.equals(b[0]!) ? null : k)).filter((k) => k !== null);
    if (outros.length > 0) { r.push(`${i}: ${outros.map((k) => `${todos[k]!.nome}${v[k].signedLength > i ? '(confirmado)' : ''}`).join()} tag=${b[0]![32]}/${b[outros[0]!]![32]} veredito=${b[0]![33]}/${b[outros[0]!]![33]} mesmo=${b[0]!.subarray(34).equals(b[outros[0]!]!.subarray(34))}`); if (r.length > 3) break; }
  }
  return `DIFERE ${r.join(' | ') || 'nada'}`;
}
const total = (v: Computador[], k: string): number => v.reduce((s, x) => s + (x.fatos[k] ?? 0), 0);

/** Duas versões de um registro que ninguém da comunidade conhece, assinadas de verdade. */
async function provaDeFora(dir: string, k: string): Promise<Buffer> {
  const par = parDe(k);
  const v: Buffer[] = [];
  let writer = Buffer.alloc(0);
  for (const x of ['um', 'dois']) {
    const loja = new Corestore(join(dir, `fora-${k}-${x}`));
    const c = loja.get({ keyPair: par });
    await c.ready();
    await c.append([Buffer.from(x), Buffer.from('fim')]);
    v.push(await comeco(c, 2));
    writer = c.key;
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
    const mesma = await comeco(bia!.registro(bia!.no.writer), 5);
    // Dois tamanhos diferentes não são duas versões.
    const tamanhos = monta(Buffer.from(bia!.no.writer, 'hex'), mesma, await comeco(bia!.registro(bia!.no.writer), 6));
    const falsas = [Buffer.alloc(300, 7), daBia, monta(Buffer.from(bia!.no.writer, 'hex'), mesma, mesma), tamanhos, boa];
    for (const p of falsas) {
      await caio!.no.base.append(Buffer.concat([Buffer.from([TAG.prova]), p]));
      for (const l of caio!.lados) l.manda('prova', { v: p.toString('base64') });
    }
    // Uma enxurrada de provas verdadeiras contra registros inventados.
    for (let i = 0; i < 40; i++) { const p = await provaDeFora(g.dir, `y${i}`); for (const l of caio!.lados) l.manda('prova', { v: p.toString('base64') }); }
    await dorme(1500);
    const e = await ana!.no.estado();
    return { 'a de fora é prova de verdade': leProva(boa) !== null, 'ninguém foi isolado': e.escritores.size === 5 && e.aposentados.size === 0, 'ninguém guardou': g.nos.every((x) => x.provas.size === 0), 'ninguém refez a cópia': total(g.nos, 'refez a cópia: estava na outra versão') === 0, conversam: await conversa(g.nos, 'depois') };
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
    bia!.fechado = true; // daqui em diante bia troca de verdade, por fora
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
    const k = caio!.no.chave;
    const antes = caio!.no.guardas().sort().join();
    const lista = [Buffer.from(caio!.no.writer, 'hex')];
    const outros = g.nos.filter((x) => x !== caio).map((x) => x.no.par);
    const oficial = (await caio!.no.estadoFirme()).hora;
    const faz = (fora: Buffer[], quando: number) => {
      const corpo = corpoDoRecomeco({ sistema: b.core.key, ate: b.signedLength, guardas: caio!.no.guardas().map((w) => Buffer.from(w, 'hex')), lista, fora });
      const rodada = rodadaDe(quando, caio!.no.id);
      const apoio = (p: { publicKey: Buffer; secretKey: Buffer }, id = p.publicKey): Buffer => Buffer.concat([id, assina(pedidoDeRecomeco(k, corpo, rodada), p)]);
      return { corpo, rodada, apoio, monta_: (veredito: number, ...a: Buffer[]): Buffer => Buffer.concat([Buffer.from([TAG.recomeco, veredito]), corpo, rodada, ...a]) };
    };
    const inventados = [1, 2, 3, 4, 5].map((i) => parDe(`inventado-${i}`));
    const todos = outros.map((p) => p.publicKey);
    for (const { apoio, monta_ } of [faz([], Date.now()), faz(todos, oficial), faz(todos, oficial + 8 * 24 * H), faz(todos, 9e15)]) {
      for (const v of [0, VEREDITO.vale, VEREDITO.valendo]) {
        await b.append(monta_(v, apoio(caio!.no.par)));
        await b.append(monta_(v, ...outros.map((p) => apoio(caio!.no.par, p.publicKey))));
        await b.append(monta_(v, ...inventados.map((p) => apoio(p))));
        // A mesma assinatura cinco vezes não são cinco pessoas.
        await b.append(monta_(v, ...Array.from({ length: 5 }, () => apoio(caio!.no.par))));
      }
    }
    const { corpo, rodada } = faz(todos, oficial + 8 * 24 * H);
    await dorme(800);
    // Pedir apoio também não adianta: os outros veem os guardiões presentes.
    const apoios = await Promise.all([...caio!.lados].map((l) => l.pede('apoia', { corpo: corpo.toString('base64'), n: hex(rodada) })));
    const promessas = await Promise.all([...caio!.lados].map((l) => l.pede('jura', { s: hex(b.core.key), n: hex(rodada) })));
    const conversam = await conversa(g.nos, 'depois');
    return { 'ninguém apoia': apoios.every((x) => x === null) && promessas.every((x) => x === null), 'a lista é a mesma': ana!.no.guardas().sort().join() === antes, conversam };
  },

  /**
   * Duas contas falsas, as próximas da fila de confiança, assinam que os guardiões sumiram, com todos
   * presentes. Gil estava fora e, na volta, encontra primeiro só as duas.
   */
  async 'recomeco-mentira'() {
    const g = await grupo('mentira', 7);
    const [ana, bia, caio, duda, eva, fabi, gil] = g.nos as [Computador, Computador, Computador, Computador, Computador, Computador, Computador];
    // Só os de confiança e eva aparecem por uns dias: são os guardiões.
    for (let i = 0; i < 12 && ![ana, bia, caio, duda].every((x) => ana.no.guardas().includes(x.no.writer)); i++) { g.hora(24 * H); for (const x of [ana, bia, caio, duda, eva]) await x.no.hora(); await firmes(g.nos); }
    // As duas contas falsas não repassam a prova que as desmente.
    for (const x of [eva, fabi]) { x.presencas = () => []; x.recebePresenca = () => {}; }
    const bons = [ana, bia, caio, duda];
    const guardas = ana.no.guardas();
    const montado = bons.every((x) => guardas.includes(x.no.writer));
    for (const f of g.fios) if (f.a === gil || f.b === gil) f.corta();
    const b = eva.no.base;
    const oficial = (await eva.no.estadoFirme()).hora;
    const fora = bons.map((x) => x.no.par.publicKey);
    // Com a hora certa, adiantada na medida, adiantada demais, e partindo de um ponto antigo da ordem.
    const fixo = b.core.manifest?.prologue?.length ?? 0;
    for (const [quando, ate] of [[oficial, b.signedLength], [oficial + 7.1 * 24 * H, b.signedLength], [oficial + 60 * 24 * H, b.signedLength], [oficial, fixo], [1, fixo], [oficial - 1000, b.signedLength]] as [number, number][]) {
      const corpo = corpoDoRecomeco({ sistema: b.core.key, ate, guardas: guardas.map((w) => Buffer.from(w, 'hex')), lista: [Buffer.from(eva.no.writer, 'hex')], fora });
      const rodada = rodadaDe(quando, eva.no.id);
      await b.append(Buffer.concat([Buffer.from([TAG.recomeco, 0]), corpo, rodada, ...[eva, fabi].map((x) => Buffer.concat([x.no.par.publicKey, assina(pedidoDeRecomeco(b.key, corpo, rodada), x.no.par)]))]));
    }
    await dorme(1500);
    const tomaram = (): boolean => [...bons, gil].some((x) => x.no.guardas().every((w) => w === eva.no.writer));
    const naHora = !tomaram();
    const conversam = await conversa(bons, 'depois da mentira');
    // Passam 8 dias, com os guardiões aparecendo todo dia. Para gil, a hora do recomeço já não é adiantada.
    for (let i = 0; i < 8; i++) { g.hora(24 * H); for (const x of bons) await x.no.hora(); await dorme(120); }
    const aindaNao = !tomaram();
    for (const x of [eva, fabi]) g.fios.push(new Enlace(gil, x));
    await dorme(2000);
    const gilCaiu = gil.no.guardas().every((w) => w === eva.no.writer);
    for (const x of bons) g.fios.push(new Enlace(gil, x));
    const comGil = await conversa([...bons, gil], 'gil de volta');
    return { 'os de confiança eram guardiões': montado, 'ninguém honesto seguiu': naHora, conversam, 'nem 8 dias depois': aindaNao, 'gil foi enganado no começo': gilCaiu ? 'sim' : 'não', 'e se juntou aos outros': comGil, 'a lista continua dos de verdade': !tomaram(), 'uma ordem só': new Set([...bons, gil].map((x) => hex(x.no.base.core.key))).size === 1, refez: total([gil], 'refez a cópia: recomeço sem efeito') };
  },

  /** A maioria some e todos os que ficaram propõem ao mesmo tempo, com a rede caindo. */
  async 'propostas-juntas'(semente) {
    const r = sorteio(semente);
    const n = 6 + Math.floor(r() * 3);
    const g = await grupo(`juntas-${semente}`, n, { sumido: 1200, travado: 300, aviso: 60 });
    const guardas = g.nos.filter((x) => x.no.guardas().includes(x.no.writer));
    const saem = guardas.sort(() => r() - 0.5).slice(0, 3 + Math.floor(r() * 2)).slice(0, n - 2);
    for (const x of saem) await x.fecha();
    const ficam = g.nos.filter((x) => !saem.includes(x));
    const cai = (async () => { for (let i = 0; i < 12; i++) { await dorme(150 + r() * 250); const v = g.fios.filter((f) => f.vivo); v[Math.floor(r() * v.length)]?.renova(50 + r() * 400); } })();
    for (const x of ficam) void x.manda(`${x.nome} sem os outros`).catch(() => {});
    await cai;
    const recomecou = await ate(() => ficam.every((x) => x.no.guardas().every((w) => !saem.some((s) => s.meus.has(w)))), 15_000, 60);
    const conversam = await conversa(ficam, 'depois');
    // Os que tinham sumido voltam.
    const voltam: Computador[] = [];
    for (const x of saem) { const v = await g.abre(x.nome, g.nos[0]!.no.chave); for (const y of [...ficam, ...voltam]) new Enlace(v, y); voltam.push(v); }
    const todos = [...ficam, ...voltam];
    const juntos = await conversa(todos, 'de volta');
    const chaves = new Set(todos.map((x) => hex(x.no.base.core.key)));
    if (!juntos || !conversam) { for (const x of todos) console.error(mostra(x)); console.error(await difere(todos)); }
    return { semente, pessoas: n, sumiram: saem.length, recomecou, conversam, 'com os que voltaram': juntos, 'uma ordem só': chaves.size === 1, propostas: total(todos, 'recomeçou'), 'sem apoio': total(todos, 'recomeço sem apoio'), repetiu: total(todos, 'repetiu a proposta aceita'), erros: todos.flatMap((x) => x.no.erros) };
  },

  /**
   * Caio aceita uma proposta que precisa também de fabi, e a conexão cai antes de fabi saber dela. Fabi,
   * a mais nova, recomeça sem ninguém dos primeiros. Caio não pode ficar repetindo a que ninguém mais assina.
   */
  async 'promessa-presa'() {
    const g = await grupo('presa', 6, { sumido: 1200, travado: 300, aviso: 60 });
    const [caio, fabi] = [g.nos[2]!, g.nos[5]!];
    const saem = g.nos.filter((x) => x !== caio && x !== fabi);
    const aceita = fabi.apoia.bind(fabi);
    fabi.apoia = async () => null;
    for (const x of saem) await x.fecha();
    void caio.manda('caio sem os outros').catch(() => {});
    const prometeu = await ate(() => [...caio.juras.values()].some((j) => j.aceito !== null), 12_000, 20);
    for (const f of g.fios) f.corta();
    fabi.apoia = aceita;
    void fabi.manda('fabi sem ninguém').catch(() => {});
    const sozinha = await ate(() => (fabi.fatos['recomeçou'] ?? 0) > 0, 10_000, 40);
    new Enlace(caio, fabi);
    const conversam = await conversa([caio, fabi], 'de novo juntos');
    if (!conversam) for (const x of [caio, fabi]) console.error(mostra(x));
    return { prometeu, 'fabi recomeçou': sozinha, conversam, 'uma ordem só': hex(caio.no.base.core.key) === hex(fabi.no.base.core.key), erros: [caio, fabi].flatMap((x) => x.no.erros) };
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
    const recomecou = await ate(() => [caio, fabi].every((x) => x.no.guardas().every((w) => !saem.some((s) => s.meus.has(w)))), 15_000, 40);
    const e = await caio.no.estado();
    const andou = (e.hora - antes) / (24 * H);
    const parecem = [...e.escritores.values()].filter((p) => p.escreveu && saem.some((s) => s.no.id === p.identidade) && e.hora - p.visto <= 24 * H).length;
    const conversam = await conversa([caio, fabi], 'depois');
    return { recomecou, 'a hora andou': andou > 7.5, 'sumidos que parecem presentes': parecem, conversam, 'sem sumidos na lista': caio.no.guardas().every((w) => !saem.some((s) => s.meus.has(w))) && parecem === 0, erros: [caio, fabi].flatMap((x) => x.no.erros) };
  },

  /** A maioria some, e os que ficaram também não se encontram por mais que o prazo: cada um recomeça sozinho. */
  async 'separados'(semente) {
    const r = sorteio(semente);
    const n = 6 + Math.floor(r() * 3);
    const g = await grupo(`separados-${semente}`, n, { sumido: 1200, travado: 300, aviso: 60 });
    const guardas = g.nos.filter((x) => x.no.guardas().includes(x.no.writer)).sort(() => r() - 0.5);
    const saem = guardas.slice(0, Math.min(guardas.length, 3 + Math.floor(r() * 2), n - 2));
    for (const x of saem) await x.fecha();
    const ficam = g.nos.filter((x) => !saem.includes(x));
    for (const f of g.fios) f.corta();
    // Sem mensagem esperando confirmação ninguém recomeça. Às vezes só uma parte tem o que confirmar.
    const falam = r() < 0.3 ? ficam.slice(1) : ficam;
    for (const x of falam) void x.manda(`${x.nome} sem ninguém`).catch(() => {});
    const separados = await ate(() => falam.every((x) => (x.fatos['recomeçou'] ?? 0) > 0), 9000, 60);
    await dorme(300);
    const ordens = new Set(ficam.map((x) => hex(x.no.base.core.key))).size;
    ficam.forEach((x, i) => { for (const y of ficam.slice(i + 1)) new Enlace(x, y); });
    const conversam = await conversa(ficam, 'depois');
    const voltam: Computador[] = [];
    for (const x of saem) { const v = await g.abre(x.nome, g.nos[0]!.no.chave); for (const y of [...ficam, ...voltam]) new Enlace(v, y); voltam.push(v); }
    const todos = [...ficam, ...voltam];
    const juntos = await conversa(todos, 'de volta');
    if (!juntos || !conversam) { for (const x of todos) console.error(mostra(x)); console.error(await difere(todos)); }
    return { semente, pessoas: n, sumiram: saem.length, 'cada um recomeçou': separados, 'ordens antes de reencontrar': ordens > 1 ? 'várias' : 'uma', conversam, 'com os que voltaram': juntos, 'uma ordem só': new Set(todos.map((x) => hex(x.no.base.core.key))).size === 1, venceu: total(todos, 'refez a cópia: outro recomeço venceu'), erros: todos.flatMap((x) => x.no.erros) };
  },

  /** A maioria some de verdade, e duas contas falsas dizem que os outros também sumiram. */
  async 'sumidos-mentira'(semente) {
    const g = await grupo(`sumidos-mentira-${semente}`, 8, { travado: 300, aviso: 60 });
    const [ana, bia, caio, duda, eva, fabi, gil, hugo] = g.nos as [Computador, Computador, Computador, Computador, Computador, Computador, Computador, Computador];
    for (let i = 0; i < 12 && ![ana, bia, caio].every((x) => duda.no.guardas().includes(x.no.writer)); i++) { g.hora(24 * H); for (const x of [ana, bia, caio, duda, eva]) await x.no.hora(); await firmes(g.nos); }
    const guardas = duda.no.guardas();
    const montado = [ana, bia, caio].every((x) => guardas.includes(x.no.writer)) && guardas.length === 5;
    for (const x of [ana, bia, caio]) await x.fecha();
    // fabi só tem contato com as contas falsas.
    for (const f of g.fios) if ((f.a === fabi || f.b === fabi) && ![f.a, f.b].some((x) => x === gil || x === hugo)) f.corta();
    for (const x of [gil, hugo]) { x.apoia = async () => null; x.jura = async () => null; }
    const b = gil.no.base;
    const [sistema, firme] = [b.core.key, b.signedLength as number];
    const corpo = corpoDoRecomeco({ sistema, ate: firme, guardas: guardas.map((w) => Buffer.from(w, 'hex')), lista: [Buffer.from(gil.no.writer, 'hex')], fora: [ana, bia, caio, duda, eva, fabi].map((x) => x.no.par.publicKey) });
    for (let i = 0; i < 6; i++) { g.hora(24 * H); await dorme(200); }
    const rodada = rodadaDe((gil.no.agora() + 24 * H), gil.no.id);
    const valor = Buffer.concat([Buffer.from([TAG.recomeco, 0]), corpo, rodada, ...[gil, hugo].map((x) => Buffer.concat([x.no.par.publicKey, assina(pedidoDeRecomeco(b.key, corpo, rodada), x.no.par)]))]);
    g.hora(23.5 * H);
    await b.append(valor);
    await dorme(1200);
    const caiu = (x: Computador): boolean => x.no.guardas().every((w) => w === gil.no.writer);
    const enganou = [duda, eva].filter(caiu).map((x) => x.nome);
    const fabiCaiu = caiu(fabi);
    g.hora(24 * H);
    const seguiram = await conversa([duda, eva], 'sem os outros');
    for (const x of [duda, eva]) new Enlace(fabi, x);
    const bons = [duda, eva, fabi];
    const comFabi = await conversa(bons, 'fabi de volta');
    const lista = bons.every((x) => !x.no.guardas().includes(gil.no.writer) || x.no.guardas().length > 2);
    if (!seguiram || !comFabi || enganou.length > 0) { for (const x of [...bons, gil, hugo]) console.error(mostra(x)); console.error(await difere(bons)); }
    return { semente, montagem: montado ? 'formou' : 'não formou', 'ninguém que via os outros seguiu': enganou.length === 0, 'fabi foi enganado': fabiCaiu ? 'sim' : 'não', 'os de verdade seguiram': seguiram, 'e fabi se juntou': comFabi, 'a lista não é das contas falsas': lista, 'uma ordem só': new Set(bons.map((x) => hex(x.no.base.core.key))).size === 1 };
  },

  /** Um recomeço de verdade, e contas falsas tentam desfazê-lo dizendo que os guardiões não tinham sumido. */
  async 'presenca-falsa'(semente) {
    const r = sorteio(semente);
    const g = await grupo(`presenca-falsa-${semente}`, 8, { sumido: 1200, travado: 300, aviso: 60 });
    const guardas = g.nos.filter((x) => x.no.guardas().includes(x.no.writer)).sort(() => r() - 0.5);
    const saem = guardas.slice(0, 3);
    const donos = guardas.map((x) => x.no.id);
    const s = hex(g.nos[0]!.no.base.core.key);
    for (const x of saem) await x.fecha();
    const ficam = g.nos.filter((x) => !saem.includes(x));
    for (const x of ficam) void x.manda(`${x.nome} sem os outros`).catch(() => {});
    const recomecou = await ate(() => ficam.every((x) => hex(x.no.base.core.key) !== s), 9000, 60);
    const antes = new Set(ficam.map((x) => hex(x.no.base.core.key)));
    // Quem ataca: um guardião que ficou, se houver, e as outras contas, cada uma com a própria chave.
    const maus = ficam.slice(-2);
    const bons = ficam.filter((x) => !maus.includes(x));
    const agora = Date.now();
    const base = { s, desde: agora - 60_000, ativo: agora + 60_000, passou: false };
    const falsas: Presenca[] = [];
    for (const m of maus) {
      for (const id of [...donos, m.no.id]) for (const passou of [false, true]) {
        const x = { ...base, passou, id };
        falsas.push({ ...x, sig: hex(assina(textoDaPresenca(x), m.no.par)) });
      }
      const x = { ...base, passou: true, id: m.no.id };
      const sig = hex(assina(textoDaPresenca(x), m.no.par));
      // A assinatura de uma declaração colada em outra pessoa, em outra ordem ou em outra hora.
      falsas.push({ ...x, id: donos[0]!, sig }, { ...x, s: hex(Buffer.alloc(32, 7)), sig }, { ...x, ativo: 9e15, sig }, { ...x, sig: '' }, { ...x, sig: 'zz' });
    }
    for (const f of falsas) for (const b of bons) b.recebePresenca(f);
    await dorme(1500);
    // Só a declaração assinada pela própria pessoa pode ter sido guardada.
    const guardadas = bons.every((b) => b.presencas().every((p) => maus.some((m) => m.no.id === p.id) || !falsas.some((f) => f.id === p.id && f.sig === p.sig)));
    const conversam = await conversa(ficam, 'depois');
    const depois = new Set(ficam.map((x) => hex(x.no.base.core.key)));
    return { semente, recomecou, tentativas: falsas.length, 'nenhuma em nome de outra pessoa': guardadas, 'ninguém desfez': total(bons, 'refez a cópia: recomeço sem efeito') === 0, conversam, ordens: `${antes.size}/${depois.size}` };
  },

  /** Depois de um recomeço, metade fecha e abre o app normalmente, e os guardiões trocam. */
  async 'reabre'(semente) {
    const r = sorteio(semente);
    const n = 6 + Math.floor(r() * 2);
    const g = await grupo(`reabre-${semente}`, n, { sumido: 1200, travado: 300, aviso: 60 });
    // Ficam dois: a lista recomeça com um guardião e cresce para três e depois cinco. São duas trocas, e
    // só com uma reabertura entre elas o defeito do Autobase aparece.
    const saem = [...g.nos].sort(() => r() - 0.5).slice(0, n - 2);
    const s = hex(g.nos[0]!.no.base.core.key);
    for (const x of saem) await x.fecha();
    let vivos = g.nos.filter((x) => !saem.includes(x));
    for (const x of vivos) void x.manda(`${x.nome} sem os outros`).catch(() => {});
    const recomecou = await ate(() => vivos.every((x) => hex(x.no.base.core.key) !== s), 9000, 60);
    const ordens = new Set<string>();
    let conversam = true;
    const trilha: string[] = [];
    const nota = (): void => { const m = new Map<string, string[]>(); for (const x of vivos) { const k = `${x.no.guardas().length}g cifra=${hex(x.no.base.core.manifest?.linked?.[0] ?? Buffer.alloc(4)).slice(0, 4)} atual=${hex(x.no.base._applyState?.encryptionView?.ref?.core?.key ?? Buffer.alloc(4)).slice(0, 4)} v${x.no.base.core.manifest?.version}`; m.set(k, [...(m.get(k) ?? []), x.nome]); } trilha.push([...m].map(([k, v]) => `${k}: ${v.join('+')}`).join(' / ')); };
    nota();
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
      nota();
    }
    const uma = await ate(() => new Set(vivos.map((x) => hex(x.no.base.core.key))).size === 1, 4000, 60);
    if (!uma || !conversam) { for (const x of vivos) console.error(mostra(x)); console.error('IDENTIDADES', await identidades(vivos).catch((e: Error) => e.message)); }
    return { semente, pessoas: n, recomecou, conversam, 'uma ordem só': uma, 'listas de guardiões': ordens.size, trilha, refez: total(vivos, 'refez a cópia: sozinho em outra ordem'), erros: vivos.flatMap((x) => x.no.erros) };
  },

  /** O programa é morto no meio de refazer a cópia, e tudo reabre do que ficou no disco. */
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
    const linhas = readFileSync(achou, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { dir?: string; chave?: string; nomes?: string[]; id?: string; de?: string; refazendo?: string[] });
    const g = linhas.find((l) => l.dir !== undefined)!;
    const refazendo = linhas.find((l) => l.refazendo !== undefined)!.refazendo!;
    const resgates = g.nomes!.filter((n) => existsSync(join(g.dir!, `${n}-resgate.json`)));
    const nos: Computador[] = [];
    for (const n of g.nomes!) {
      const v = await Computador.abre(g.dir!, { nome: n, chave: Buffer.from(g.chave!, 'hex'), ack: 40, agora: () => Date.now() + 10 * H }, { sumido: 1200, travado: 300, aviso: 60, sozinho: 3000 });
      abertos.push(v);
      for (const y of nos) new Enlace(v, y);
      nos.push(v);
      tempos[`abriu ${n}`] = Date.now() - t0;
    }
    // Quem caiu no pior momento pode depender da rede de segurança, que espera antes de agir.
    const conversam = (await conversa(nos, 'depois da queda')) || (await conversa(nos, 'de novo'));
    tempos['conversou'] = Date.now() - t0;
    // Uma troca de guardiões em curso muda a ordem de todos, um de cada vez.
    if (!(await ate(() => new Set(nos.map((x) => hex(x.no.base.core.key))).size === 1, 2500, 60))) console.error('IDENTIDADES', await identidades(nos).catch((e: Error) => e.message));
    await ate(() => new Set(nos.map((x) => hex(x.no.base.core.key))).size === 1, 12_000, 60);
    const faltam = new Set<string>();
    for (const x of nos) { const m = (await x.no.estado()).ds.messages; for (const l of linhas) if (l.id !== undefined && !m.has(l.id)) faltam.add(`${l.de} ${l.id.slice(0, 6)}`); }
    if (!conversam || faltam.size > 0 || total(nos, 'refez a cópia: sozinho em outra ordem') > 0) { for (const x of nos) console.error(mostra(x)); console.error(await difere(nos), 'IDENTIDADES', await identidades(nos).catch((e: Error) => e.message)); }
    return { semente, 'morreu no meio': 'sim', refaziam: refazendo.length, 'com resgate no disco': resgates.length, conversam, 'uma ordem só': new Set(nos.map((x) => hex(x.no.base.core.key))).size === 1, mandadas: linhas.filter((l) => l.id !== undefined).length, 'nenhuma mensagem perdida': faltam.size === 0, faltam: [...faltam].join(), continuaram: total(nos, 'refez a cópia: continuou depois de fechar'), rede: total(nos, 'refez a cópia: sozinho em outra ordem'), ms: Date.now() - t0, erros: nos.flatMap((x) => x.no.erros) };
  },
  async 'queda-filho'(semente) {
    const r = sorteio(semente);
    const n = 5 + Math.floor(r() * 3);
    const g = await grupo('g', n, { sumido: 1200, travado: 300, aviso: 60 });
    const nota = (o: object): void => appendFileSync(join(pasta, 'mandadas.txt'), `${JSON.stringify(o)}\n`);
    nota({ dir: g.dir, chave: hex(g.nos[0]!.no.chave), nomes: g.nos.map((x) => x.nome) });
    // Se o filho travar, diz em que passo estava.
    let passo = 'fechando quem sai';
    etapa = () => passo;
    const guardas = g.nos.filter((x) => x.no.guardas().includes(x.no.writer)).sort(() => r() - 0.5);
    const saem = guardas.slice(0, Math.min(3, n - 2));
    for (const x of saem) await x.fecha();
    const ficam = g.nos.filter((x) => !saem.includes(x));
    for (const f of g.fios) f.corta();
    for (const x of ficam) for (let i = 0; i < 3; i++) { passo = `${x.nome} manda ${i}`; nota({ id: await x.manda(`${x.nome} sem ninguém ${i}`), de: x.nome }); }
    passo = 'esperando recomeçarem';
    await ate(() => ficam.every((x) => (x.fatos['recomeçou'] ?? 0) > 0), 9000, 60);
    ficam.forEach((x, i) => { for (const y of ficam.slice(i + 1)) new Enlace(x, y); });
    if (!(await ate(() => ficam.some((x) => x.refazendo !== null), 9000, 1))) return { semente, 'ninguém refez': true };
    await dorme(r() < 0.3 ? r() * 15 : r() * 500);
    passo = 'morrendo';
    nota({ refazendo: ficam.filter((x) => x.refazendo !== null).map((x) => x.nome) });
    process.kill(process.pid, 'SIGKILL');
    await dorme(1000);
    return { semente };
  },

  /** O grupo se parte em dois por mais que o prazo, e cada metade segue. Depois se reencontra. */
  async 'partido'(semente) {
    const r = sorteio(semente);
    const g = await grupo(`partido-${semente}`, 7, { travado: 300, aviso: 60 });
    const guardas = g.nos.filter((x) => x.no.guardas().includes(x.no.writer)).sort(() => r() - 0.5);
    const menor = new Set([...guardas.slice(0, 2), ...g.nos.filter((x) => !guardas.includes(x)).slice(0, 1)]);
    const [a, b] = [g.nos.filter((x) => !menor.has(x)), g.nos.filter((x) => menor.has(x))];
    for (const f of g.fios) if (menor.has(f.a) !== menor.has(f.b)) f.corta();
    for (let i = 0; i < 9; i++) { g.hora(24 * H); for (const x of g.nos) await Promise.race([x.no.hora().catch(() => {}), dorme(2000)]); await dorme(250); }
    const ladoA = await conversa(a, 'lado a');
    const ladoB = await conversa(b, 'lado b');
    const antes = new Set(g.nos.map((x) => hex(x.no.base.core.key).slice(0, 4)));
    const inicio = guardas.map((x) => x.no.writer).sort().join();
    const trocou = a[0]!.no.guardas().sort().join() !== inicio;
    for (const x of a) for (const y of b) new Enlace(x, y);
    const juntos = await conversa(g.nos, 'juntos');
    return { semente, 'a metade maior seguiu': ladoA, 'a menor também': ladoB, 'ordens antes de reencontrar': antes.size, 'a maior trocou guardiões': trocou ? 'sim' : 'não', juntos, 'uma ordem só': new Set(g.nos.map((x) => hex(x.no.base.core.key))).size === 1, propostas: total(g.nos, 'recomeçou'), refez: g.nos.reduce((s, x) => s + Object.entries(x.fatos).filter(([k]) => k.startsWith('refez')).reduce((q, [, v]) => q + v, 0), 0), erros: [...new Set(g.nos.flatMap((x) => x.no.erros))] };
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
    const loja = new Corestore(join(g.dir, mau.nome), { allowBackup: true });
    const local = loja.get({ key: Buffer.from(chave, 'hex'), active: false });
    await local.ready();
    const podia = local.writable;
    await local.truncate(n - 4, local.fork + 1);
    for (let i = 0; i < 9; i++) await local.append(Buffer.from(`outra história ${i}`));
    const bons = g.nos.filter((x) => x !== mau);
    const fios = bons.map((x) => { const y = loja.replicate(true); const z = x.no.base.replicate(false); y.on('error', () => {}); z.on('error', () => {}); y.pipe(z).pipe(y); return y; });
    await dorme(2500);
    const conversam = await conversa(bons, 'depois');
    const guardaram = bons.every((x) => x.registro(chave).length >= n && x.registro(chave).fork === 0);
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
  const r = await Promise.race([cenarios[qual]!(s), new Promise<void>((ok) => { limite = setTimeout(ok, qual === 'queda-filho' ? 45_000 : 70_000); }).then(async () => ({ semente: s, terminou: false, etapa: etapa(), identidades: await Promise.race([identidades(abertos.filter((c) => !c.fechado)).catch((e: Error) => e.message), dorme(3000).then(() => 'não leu')]), dentro: abertos.filter((c) => !c.fechado).map((c) => dentro(c)), difere: await Promise.race([difere(abertos.filter((c) => !c.fechado)), dorme(3000).then(() => 'não leu')]), situacao: abertos.filter((c) => !c.fechado).map((c) => `${c.refazendo !== null ? `REFAZENDO ${baixa(c)} ` : ''}${mostra(c)}`) }))]).catch((e: Error) => ({ semente: s, falha: e.stack?.split('\n').slice(0, 22).join(' | '), dentro: abertos.filter((c) => !c.fechado).map((c) => dentro(c)), situacao: abertos.filter((c) => !c.fechado).map(mostra) }));
  clearTimeout(limite);
  for (const c of abertos.splice(0)) if (!c.fechado) await c.fecha().catch(() => {});
  for (const d of readdirSync(pasta, { withFileTypes: true })) rmSync(join(pasta, d.name), { recursive: true, force: true });
  const mau = 'falha' in r || Object.values(r).includes(false) || (Array.isArray((r as any).erros) && (r as any).erros.length > 0);
  falhou ||= mau;
  console.log(JSON.stringify({ cenario: qual, ...r, ok: !mau }));
}
rmSync(pasta, { recursive: true, force: true });
process.exit(falhou ? 1 : 0);
