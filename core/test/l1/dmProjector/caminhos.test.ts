// Uma conversa direta por caminhos sorteados: o que as duas pessoas escrevem, a ordem em que chega, os buracos, o app que
// fecha e abre no meio, a atualização que muda o código, o disco que falha.
//
// A cada passo, o que está nas tabelas tem de ser exatamente o que os registros já lidos dizem, na ordem de §31.6: nem
// pela metade, nem de um jeito que dependa do caminho. O gabarito (`referencia`) não passa pelo leitor.
//
// `SEGUNDOS=50 SEMENTE=1000` roda quantos couberem no tempo, e de outro ponto. Uma falha diz a semente dela.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { ViewDb, ViewStatement } from '../../../src/l0/view/index.ts';
import { dmFoldRecord, DM_ORIGINS, type DmOrdRef, type DmOrigin, type DmState } from '../../../src/l1/dmFold/index.ts';
import { corteDoEstado, estadoDoCorte, fotosDoCorte, type DmCorte, type DmProjectedEvent, type DmProjector } from '../../../src/l1/dmProjector/index.ts';
import { dmEntityId } from '../../../src/l1/idgen/index.ts';
import { dmHello, dmRecord, dmWorld, DM_T0, type DmWorld } from '../../helpers/dm.ts';
import { harness, projetor, referencia, DM_BUILD_A, DM_BUILD_B, type DmHarness, type Gabarito } from '../../helpers/dmProjector.ts';

const QUANTOS = Number(process.env['CAMINHOS'] ?? 60);
const SEGUNDOS = Number(process.env['SEGUNDOS'] ?? 0);
const PRIMEIRA = Number(process.env['SEMENTE'] ?? 1);

type Sorte = { ate(n: number): number; vez(p: number): boolean; um<T>(de: readonly T[]): T };
function sorte(semente: number): Sorte {
  let s = (semente * 2_654_435_761) >>> 0;
  const r = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const ate = (n: number): number => Math.floor(r() * n);
  return { ate, vez: (p) => r() < p, um: (de) => de[ate(de.length)]! };
}

const outro = (o: DmOrigin): DmOrigin => (o === 'lo' ? 'hi' : 'lo');
const webp = (n: number): Buffer => Buffer.concat([Buffer.from('RIFF'), Buffer.from([n, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(8, n)]);

/** O que as duas escrevem. Cada uma escreve sabendo só o que já viu da outra: longe uma da outra, escrevem às cegas. */
function escreve(w: DmWorld, r: Sorte, quantos: number): Record<DmOrigin, Buffer[]> {
  const logs: Record<DmOrigin, Buffer[]> = { lo: [], hi: [] };
  const viu = { lo: 0, hi: 0 };
  const ids: string[] = [];
  const longe = r.um([0.05, 0.3, 0.9]);
  for (let i = 0; i < quantos; i++) {
    const o = r.vez(0.5) ? 'lo' : 'hi';
    const eu = w.side(o);
    const index = logs[o].length;
    if (r.vez(longe)) viu[o] = logs[outro(o)].length;
    const ack = r.vez(0.03) ? r.ate(500) : r.vez(0.03) ? 0 : viu[o];
    const authorSeq = r.vez(0.02) ? r.ate(50) : index + 1;
    const ts = DM_T0 + i * 1_000 + (r.vez(0.05) ? r.ate(2) * 86_400_000 : 0);
    const como = { authorSeq, ack, ts };
    if (index === 0 && !r.vez(0.04)) { logs[o].push(dmHello(w, eu, { ts, displayName: `nome ${i}` })); continue; }
    const alvo = ids.length > 0 ? r.um(r.vez(0.5) ? ids.slice(-6) : ids) : '0'.repeat(26);
    const sai = r.ate(100);
    if (sai < 46) {
      ids.push(dmEntityId('message', w.conversationKey, eu.identity.publicKey, index + 1));
      const attachment = { blob: { blobsCoreKey: r.vez(0.1) ? Buffer.alloc(32, 9) : eu.blobs.publicKey, byteOffset: i, blockOffset: i, blockLength: 1, byteLength: 5 }, name: 'a.txt', sizeBytes: 5, kind: 0, hash: Buffer.alloc(32, i & 0xff) };
      logs[o].push(dmRecord(w, eu, { kind: 'dm.message', ...como, payload: { content: `m${i}`, ...(r.vez(0.25) ? { replyToId: alvo } : {}), ...(r.vez(0.15) ? { attachment } : {}) } as never }));
    } else if (sai < 66) logs[o].push(dmRecord(w, eu, { kind: 'dm.react', ...como, payload: { messageId: alvo, emoji: r.um(['👍', '❤️', '🎉', '🔥']), present: r.vez(0.7) } }));
    else if (sai < 76) logs[o].push(dmRecord(w, eu, { kind: 'dm.edit', ...como, payload: { messageId: alvo, content: `e${i}` } }));
    else if (sai < 84) logs[o].push(dmRecord(w, eu, { kind: 'dm.delete', ...como, payload: { messageId: alvo } }));
    else if (sai < 90) logs[o].push(dmRecord(w, eu, { kind: 'dm.profile', ...como, payload: { displayName: `perfil ${i}`, avatarColor: r.ate(8), ...(r.vez(0.5) ? { avatarImage: r.vez(0.3) ? Buffer.alloc(0) : webp(i & 0xff) } : {}) } as never }));
    else if (sai < 93) logs[o].push(Buffer.alloc(1 + r.ate(40), i & 0xff));
    else if (sai < 95) logs[o].push(dmRecord(w, eu, { kind: 'dm.message', ...como, payload: { content: 'x' }, kindNumber: 90 + r.ate(3) }));
    else if (sai < 97) logs[o].push(dmRecord(w, eu, { kind: 'dm.message', ...como, payload: { content: 'x' }, v: 2 + r.ate(2) }));
    else if (sai < 98) logs[o].push(dmRecord(w, eu, { kind: 'dm.message', ...como, payload: { content: 'x' }, corruptSig: true }));
    else logs[o].push(dmHello(w, eu, como));
  }
  return logs;
}

/** O banco que de vez em quando falha, como quando o disco enche. */
function quebradico(view: ViewDb, r: Sorte, falhas: { ligadas: boolean; quantas: number }, aoComecar: () => void): ViewDb {
  const talvez = (p: number): void => {
    if (!falhas.ligadas || !r.vez(p)) return;
    falhas.quantas++;
    throw Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' });
  };
  return new Proxy(view, {
    get(alvo, qual) {
      if (qual === 'transaction') return <T>(fn: () => T): T => alvo.transaction(() => { aoComecar(); const x = fn(); talvez(0.05); return x; });
      if (qual === 'prepare') {
        return (sql: string): ViewStatement => {
          const s = alvo.prepare(sql);
          return { run: (...a) => { talvez(0.002); return s.run(...a); }, get: (...a) => { talvez(0.002); return s.get(...a); }, all: (...a) => { talvez(0.002); return s.all(...a); } } as ViewStatement;
        };
      }
      const v: unknown = Reflect.get(alvo, qual, alvo);
      return typeof v === 'function' ? v.bind(alvo) : v;
    },
  });
}

type Rodada = { readonly passos: number; readonly inseridas: number; readonly falhas: number };

async function caminho(semente: number): Promise<Rodada> {
  const r = sorte(semente);
  const w = dmWorld();
  const logs = escreve(w, r, 6 + r.ate(r.vez(0.2) ? 260 : 70));
  const meuLado = r.um(DM_ORIGINS);
  const h = harness(w);
  const falhas = { ligadas: false, quantas: 0 };
  const quebra = r.vez(0.25);
  let leitor!: DmProjector;
  const comprimentos = (): Record<DmOrigin, number> => ({ lo: leitor.state.sides.lo.length, hi: leitor.state.sides.hi.length });
  /** O que havia quando a gravação em curso começou. */
  let antes!: Record<DmOrigin, number>;
  let aberto = false;
  const view = quebradico(h.view, r, falhas, () => { if (aberto) antes = comprimentos(); });
  let agora = 1_700_000_000_000;

  const buracos: { o: DmOrigin; i: number }[] = [];
  // Uma conversa retomada depois de esquecida: nada abaixo do corte é lido, nem volta. Menos o primeiro registro de cada
  // um, que diz quem ele é: foi esquecida às vezes antes de ele ser lido, e às vezes antes de ele chegar.
  const cortada = r.vez(0.3);
  const desde = { lo: cortada ? r.ate(logs.lo.length) : 0, hi: cortada ? r.ate(logs.hi.length) : 0 };
  let corte: DmCorte | undefined;
  if (cortada) {
    const visto = (o: DmOrigin): number => (r.vez(0.5) ? desde[o] : r.ate(Math.min(3, desde[o] + 1)));
    const lido = { lo: visto('lo'), hi: visto('hi') };
    const antes = referencia(w, logs.lo.slice(0, lido.lo), logs.hi.slice(0, lido.hi));
    corte = corteDoEstado(antes.state, desde, antes.fotos);
    for (const o of DM_ORIGINS) {
      const aqui = lido[o] > 0 || r.vez(0.3);
      h.cores[o].push(...logs[o].slice(0, desde[o]).map((rec, i) => (i === 0 && aqui ? rec : null)));
      if (desde[o] > 0 && !aqui) buracos.push({ o, i: 0 });
    }
  }
  /** Quem escreveu o quê já se sabe, ou pelo corte ou pelo primeiro registro. */
  const apresentado = (o: DmOrigin) => {
    const { coreKey, displayName, avatarColor } = dmFoldRecord(w.state(), logs[o][0]!, o, 0, w.ctx).next.sides[o];
    return coreKey === undefined ? null : { coreKey: coreKey.toString('hex'), displayName, avatarColor };
  };
  const corteComNomes = (sabe: Record<DmOrigin, boolean>): DmCorte | undefined => {
    if (corte === undefined) return undefined;
    const lado = (o: DmOrigin) => ({ ...corte!.sides[o], ...(sabe[o] && corte!.sides[o].coreKey === null && desde[o] > 0 ? apresentado(o) : {}) });
    return { ...corte, sides: { lo: lado('lo'), hi: lado('hi') } };
  };
  const eu = { conversationId: w.conversationId, conversationKey: w.conversationKey, loKey: w.lo.identity.publicKey, hiKey: w.hi.identity.publicKey };

  if (r.vez(0.6)) {
    for (const o of DM_ORIGINS) {
      h.cores[o].demora = async () => { for (let i = r.ate(3); i > 0; i--) await new Promise<void>((f) => { setImmediate(f); }); };
    }
  }

  const soMeuBuraco = r.vez(0.3);
  /** Quantas vezes em cem, entre uma chegada e a seguinte, a leitura anda só um pouco. */
  const atropela = r.um([0, 60, 95]);
  const prontos = new Map<string, Gabarito>();
  const certo = (ate: Record<DmOrigin, number>): Gabarito => {
    const { lo, hi } = leitor.state.sides;
    const sabe = { lo: lo.coreKey !== undefined, hi: hi.coreKey !== undefined };
    const k = `${ate.lo}/${ate.hi}/${sabe.lo}/${sabe.hi}`;
    const g = prontos.get(k) ?? referencia(w, logs.lo.slice(0, ate.lo), logs.hi.slice(0, ate.hi), corteComNomes(sabe));
    prontos.set(k, g);
    return g;
  };
  let nomes = '';
  const comoSeChamam = (): string => DM_ORIGINS.map((o) => leitor.state.sides[o].displayName).join('/');

  let lidos: Record<DmOrigin, number> = { ...desde };
  let inseridas = 0;
  const confere = (onde: string): void => {
    const ate = comprimentos();
    for (const o of DM_ORIGINS) assert.ok(ate[o] >= lidos[o], `${onde}: ${o} andou para trás, de ${lidos[o]} para ${ate[o]}`);
    const g = certo(ate);
    assert.equal(h.texto(), g.texto, `${onde}: as tabelas com ${ate.lo}+${ate.hi} registros`);
    assert.equal(resumo(leitor.state), resumo(g.state), `${onde}: o estado com ${ate.lo}+${ate.hi} registros`);
  };
  /** Os avisos de uma gravação: do que é novo, e só dele. */
  const avisos = (evs: readonly DmProjectedEvent[]): void => {
    const agora = comprimentos();
    for (const o of DM_ORIGINS) assert.ok(antes[o] <= agora[o] && lidos[o] <= antes[o], 'cada registro é novo uma vez só');
    lidos = agora;
    if (nomes !== comoSeChamam()) assert.ok(evs.some((e) => e.topic === 'dm.conversationChanged'), `de ${nomes} para ${comoSeChamam()}`);
    nomes = comoSeChamam();
    const { ordem } = certo(lidos);
    const novo = (x: DmOrdRef): boolean => x.index >= antes[x.origin];
    const primeiroNovo = ordem.findIndex(novo);
    const noMeio = primeiroNovo >= 0 && ordem.slice(primeiroNovo).some((x) => !novo(x));
    const reordenou = evs.find((e) => e.topic === 'dm.reordered');
    // Quando o código mudou a conversa toda é relida, e o aviso é do começo.
    if (reordenou?.data['fromOrdSum'] !== 0) assert.equal(reordenou !== undefined, noMeio, `reordered com ${antes.lo}+${antes.hi} → ${lidos.lo}+${lidos.hi}: ${JSON.stringify(reordenou?.data)} · ${ordem.map((x) => `${novo(x) ? '*' : ''}${x.origin}${x.index}@${x.ordSum}`).join(' ')}`);
    if (reordenou !== undefined) {
      inseridas++;
      if (noMeio) assert.ok(Number(reordenou.data['fromOrdSum']) <= ordem[primeiroNovo]!.ordSum);
    }
    const naTela = mensagens(h, w);
    const chegou = (m: Mensagem): boolean => m.index >= antes[m.origin];
    const ultimaVista = naTela.findLastIndex((m) => !chegou(m));
    const tarde = naTela.filter((m, i) => m.origin !== meuLado && chegou(m) && i < ultimaVista).map((m) => m.id);
    assert.deepEqual(evs.filter((e) => e.topic === 'dm.late').flatMap((e) => e.data['messageIds']), tarde, 'as que entraram antes do que já se via');
    const chegaram = naTela.filter((m) => m.origin !== meuLado && chegou(m)).length;
    const minhas = naTela.filter((m) => m.origin === meuLado && chegou(m)).length;
    const appended = evs.filter((e) => e.topic === 'dm.appended');
    assert.ok(appended.length <= 1, 'um aviso por gravação');
    if (chegaram + minhas > 0) assert.equal(appended[0]?.data['hasIncoming'], chegaram > 0, `aviso de mensagem nova: ${chegaram} dela, ${minhas} minhas`);
  };
  const abre = (codigo: string): void => {
    aberto = false;
    leitor = projetor(h, {
      foldBuildId: codigo, meuLado, onEvent: avisos, now: () => agora, buracoMs: 1 + r.ate(4), onFailure: () => {},
      lote: r.um([1, 2, 5, 128]), diario: r.um([1, 3, 10, 256]), ...(corte === undefined ? {} : { base: () => estadoDoCorte(corte, eu), fotos: fotosDoCorte(corte) }),
    });
    aberto = true;
    nomes = comoSeChamam();
  };
  (h as { view: ViewDb }).view = view;
  let codigo = DM_BUILD_A;
  abre(codigo);
  const le = async (): Promise<void> => { try { await leitor.catchUp(); } catch (e) { assert.equal((e as { code?: string }).code, 'SQLITE_FULL', String(e)); } };
  await le();
  leitor.start();
  falhas.ligadas = quebra;

  let passos = 0;
  try {
    while (h.cores.lo.length < logs.lo.length || h.cores.hi.length < logs.hi.length || buracos.length > 0) {
      passos++;
      agora += r.um([5, 1_000, 40_000]);
      const que = r.ate(100);
      if (que < 55) {
        const o = r.vez(0.5) ? 'lo' : 'hi';
        const de = h.cores[o].length;
        const quantos = Math.min(logs[o].length - de, 1 + r.ate(r.vez(0.2) ? 60 : 5));
        const comBuraco = soMeuBuraco ? o === meuLado && r.vez(0.5) : r.vez(0.3);
        h.cores[o].push(...logs[o].slice(de, de + quantos).map((rec, k) => {
          if (!comBuraco || !r.vez(0.4)) return rec;
          buracos.push({ o, i: de + k });
          return null;
        }));
      } else if (que < 80 && buracos.length > 0) {
        const [b] = buracos.splice(r.ate(buracos.length), 1);
        h.cores[b!.o].fill(b!.i, logs[b!.o][b!.i]!);
      } else if (que < 88) {
        leitor.stop();
        if (r.vez(0.15)) codigo = codigo === DM_BUILD_A ? DM_BUILD_B : DM_BUILD_A;
        falhas.ligadas = false; // se o banco nem abre, não há leitor
        abre(codigo);
        falhas.ligadas = quebra;
        leitor.start();
      } else if (que < 94) await new Promise<void>((f) => { setTimeout(f, r.ate(8)); });
      else await new Promise<void>((f) => { setImmediate(f); });
      if (r.vez(atropela / 100)) { for (let i = r.ate(4); i > 0; i--) await new Promise<void>((f) => { setImmediate(f); }); }
      else if (r.vez(0.5)) await le();
      confere(`passo ${passos}`);
    }
    falhas.ligadas = false;
    await le();
    // Depois de reler a conversa inteira há uma folga: o que falta entra quando ela acaba, sem ninguém pedir.
    for (let i = 0; i < 1_000 && (comprimentos().lo < logs.lo.length || comprimentos().hi < logs.hi.length); i++) await new Promise<void>((f) => { setTimeout(f, 2); });
    confere('no fim');
    assert.deepEqual(comprimentos(), { lo: logs.lo.length, hi: logs.hi.length }, 'tudo o que chegou foi lido');
    for (const o of DM_ORIGINS) assert.equal(leitor.state.sides[o].coreKey === undefined, logs[o].length === 0 || apresentado(o) === null, `quem é ${o}`);
    // E continua igual para quem abre de novo.
    leitor.stop();
    abre(codigo);
    await le();
    confere('ao reabrir');
    return { passos, inseridas, falhas: falhas.quantas };
  } finally {
    leitor.stop();
    h.close();
  }
}

/** O estado, sem as mensagens, que moram nas tabelas. A ordem dos campos não importa. */
function resumo({ messages: _, ...s }: DmState): string {
  const emOrdem = (_k: string, v: unknown): unknown => (v !== null && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  return JSON.stringify(s, emOrdem, 1);
}

type Mensagem = { readonly id: string; readonly origin: DmOrigin; readonly index: number };
/** As mensagens que estão nas tabelas, na ordem da tela. */
function mensagens(h: DmHarness, w: DmWorld): Mensagem[] {
  const linhas = h.view.prepare('SELECT id, author_key AS autor, author_seq AS seq FROM dm_messages WHERE conversation_id = ? ORDER BY ord_sum, author_key').all(w.conversationId) as { id: string; autor: Buffer; seq: number }[];
  return linhas.map((l) => ({ id: l.id, origin: l.autor.equals(w.lo.identity.publicKey) ? 'lo' : 'hi', index: l.seq - 1 }));
}

describe('§31.6 e §31.13 — uma conversa por qualquer caminho', () => {
  it(`${SEGUNDOS > 0 ? `${SEGUNDOS} s de` : QUANTOS} caminhos a partir da semente ${PRIMEIRA}`, { timeout: 600_000 }, async () => {
    const soma = { caminhos: 0, passos: 0, inseridas: 0, falhas: 0 };
    const ate = performance.now() + SEGUNDOS * 1_000;
    for (let s = PRIMEIRA; SEGUNDOS > 0 ? performance.now() < ate : s < PRIMEIRA + QUANTOS; s++) {
      try {
        const x = await caminho(s);
        soma.caminhos++; soma.passos += x.passos; soma.inseridas += x.inseridas; soma.falhas += x.falhas;
      } catch (e) { throw Object.assign(new Error(`semente ${s}: ${e instanceof Error ? e.message : String(e)}`, { cause: e }), {}); }
    }
    assert.ok(soma.inseridas > soma.caminhos / 4, `o sorteio precisa pôr registros no meio (${JSON.stringify(soma)})`);
    if (process.env['DIZ'] === '1') console.log(soma);
  });
});
