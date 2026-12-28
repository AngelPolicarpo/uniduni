// Ataque 2 — alguém com o app modificado grava sem parar. Os outros continuam conversando?
//   node ensaios/c9-enchente.ts <pasta> <vistos|lixo|mensagens|grandes|gigante|corte|citacoes|conversa|nada> <com|sem> [segundos]
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import Corestore from 'corestore';
import { COTA } from '../src/l2/consenso/index.ts';
import { emBytes, hashDoCorte, textoDoAceite, textoDoVoto } from '../src/l1/ordem/index.ts';
import { No, assina } from './apoio/no.ts';
import { ate, dorme, liga, type Fio } from './apoio/rede.ts';
import { resumo } from './apoio/resumo.ts';
import { codifica } from '../src/l1/ordem/index.ts';
import { TAG } from '../src/l1/ordem/index.ts';

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const [pasta, modo, limite, seg] = [process.argv[2]!, process.argv[3]!, process.argv[4]!, Number(process.argv[5] ?? 12)];
rmSync(pasta, { recursive: true, force: true });
let adianta = 0;
const abre = (nome: string, chave: Buffer | null): Promise<No> => No.abre(join(pasta, nome), { nome, chave, agora: () => Date.now() + adianta, ack: modo === 'corte' ? 100 : 1000, ...(limite === 'com' ? { cota: COTA } : {}) });
const ana = await abre('ana', null);
await ana.cria();
const convite = await ana.convida('g');
const nos = [ana];
const fios: Fio[] = [];
const entra = async (nome: string): Promise<No> => {
  const n = await abre(nome, ana.chave);
  for (const x of nos) fios.push(liga(x, n, () => 10));
  await ana.recebe(await n.pedido(convite));
  if (!(await ate(async () => { await n.base.update(); return n.base.writable; }, 20_000))) throw new Error(`${nome} não entrou`);
  nos.push(n);
  return n;
};
for (const nome of ['bia', 'caio', 'duda', 'eva']) await entra(nome);
const mau = nos[4]!;
const bons = nos.slice(0, 4);
await mau.hora();
await ate(async () => { for (const n of bons) if (!(await n.estado()).escritores.get(mau.writer)?.escreveu) return false; return true; }, 8000);

// `corte`: quem ataca é guardião, e a cada vez que lhe cabe propõe confirmar um pedaço enorme do próprio registro.
if (modo === 'corte') for (let i = 0; i < 6 && !ana.guardas().includes(mau.id); i++) { adianta += 2 * 3_600_000; for (const n of nos) await n.hora(); await ate(() => nos.every((n) => n.view.signedLength === n.view.length), 8000, 40); }
const ehGuarda = ana.guardas().includes(mau.id);
if (modo === 'corte' && !ehGuarda) throw new Error('quem ataca não é guardião');

// O app modificado grava direto no próprio registro, desligado dos outros, e só depois conecta. Assim o
// processador que ele gasta não entra na conta de quem se defende.
fios.filter((f) => f.a === mau || f.b === mau).forEach((f) => f.corta());
let gravou = 0;
let bytes = 0;
const poe = async (v: Buffer[]): Promise<void> => { await mau.base.append(v); gravou += v.length; bytes += v.reduce((s, x) => s + x.length, 0); };
const lixo = (n: number): Buffer => Buffer.concat([Buffer.from([TAG.op]), Buffer.alloc(n, 7)]);
const vezes = async (n: number, f: () => Promise<Buffer[]> | Buffer[]): Promise<void> => { for (let i = 0; i < n; i++) await poe(await f()); };
const parte = Number(process.env['C9_PARTE'] ?? 1);
if (modo === 'vistos') await vezes(200 * parte, () => new Array<Buffer>(100).fill(Buffer.from([TAG.presenca])));
if (modo === 'lixo') await vezes(100 * parte, () => Array.from({ length: 500 }, () => lixo(60)));
if (modo === 'grandes' || modo === 'corte') await vezes(100 * parte, () => Array.from({ length: 20 }, () => lixo(60_000)));
// Cada registro cita 2.600 pessoas que não existem.
if (modo === 'citacoes') for (let i = 0; i < 40; i++) { const b = codifica(Date.now(), Array.from({ length: 2600 }, () => [hex(randomBytes(32)), 1] as const), Buffer.from([TAG.op])); await mau.base.local.append(b); gravou++; bytes += b.length; }
if (modo === 'gigante') await vezes(2, () => [lixo(8 * 1024 * 1024)]);
if (modo === 'mensagens') {
  const e = await mau.estado();
  const canal = [...e.ds.channels][0]![0];
  await vezes(100 * parte, () => Array.from({ length: 50 }, () => Buffer.concat([Buffer.from([TAG.op]), mau.op('message.send', { channelId: canal, content: 'x'.repeat(1900), mentions: [] } as never, { kind: 'channel', channelId: canal }).env])));
}
for (const n of bons) fios.push(liga(n, mau, () => 10));
let ataca = modo === 'corte';
let propostas = 0;
// `conversa`: mensagens grandes e sem valor no canal entre os computadores, e pedidos que dão trabalho.
if (modo === 'conversa') {
  ataca = true;
  const v = { h: mau.base.votacao.h, anterior: mau.base.votacao.anterior, prometido: { r: 0, id: mau.id }, aceito: null };
  const votos = Array.from({ length: 64 }, () => ({ ...v, id: ana.id, sig: hex(randomBytes(64)) }));
  void (async () => { while (ataca) { mau.base.espalha('acordo', { votos, ofertas: [], provas: [randomBytes(300).toString('base64')] }); for (let i = 0; i < 20; i++) mau.base.espalha('cortes', { q: 1e9 + i, de: 1, n: 128 }); propostas++; await dorme(1); } })();
}
if (modo === 'corte') void (async () => {
  const b = mau.base;
  b.ensaio.cala = true;
  const w = mau.writer;
  const assinado = (texto: Buffer): string => hex(assina(texto, b.par));
  while (ataca) {
    await dorme(100);
    const v = b.votacao;
    let r = Math.max(0, ...[...v.votos.values()].filter((x) => x.id !== b.id).map((x) => x.prometido?.r ?? 0));
    while (v.dono(r) !== b.id) r++;
    const n = Math.min(b.local.length as number, (b.relogio.get(w) ?? 0) + 1990);
    const resumoDele = await b.versao(w, n);
    if (r > 0 || resumoDele === null || v.votos.has(b.id)) continue;
    const c = { r, id: b.id };
    const bytes = emBytes({ h: v.h, anterior: v.anterior, autor: b.id, hora: Math.floor(Date.now() + adianta), relogio: [[w, n, resumoDele]], provas: [], guardas: null, recomeco: null });
    const corte = hashDoCorte(b.key, bytes);
    const hora = Date.now();
    const voto = { h: v.h, anterior: v.anterior, id: b.id, prometido: c, aceito: { c, corte, hora, sig: assinado(textoDoAceite(b.key, corte, c, hora)) } };
    b.espalha('acordo', { votos: [{ ...voto, sig: assinado(textoDoVoto(b.key, voto)) }], ofertas: [{ c, b: bytes.toString('base64'), v: [] }] });
    propostas++;
  }
})().catch((e: Error) => { console.error(e.stack); });

const atrasos: number[] = [];
let naoChegou = 0;
const fim = Date.now() + seg * 1000;
const cpu = process.cpuUsage();
for (let i = 0; Date.now() < fim; i++) {
  const quem = bons[i % 4]!;
  const t = performance.now();
  const id = await quem.manda(`oi ${i}`);
  const chegou = await ate(async () => { for (const n of bons) if (!(await n.estado()).ds.messages.has(id)) return false; return true; }, 15_000, 10);
  if (chegou) atrasos.push(performance.now() - t); else naoChegou++;
  await dorme(Math.max(0, (modo === 'corte' ? 120 : 700) - (performance.now() - t)));
}
ataca = false;
const usou = process.cpuUsage(cpu);
const doMau = bons.map((n) => { const w = n.base.regs.get(mau.writer); return { aceitos: w?.pronto ?? -1, baixados: w?.core.contiguousLength ?? -1 }; });
// Quem criou bane. Tem de valer, mesmo com o registro da pessoa cheio.
const t0 = performance.now();
await ana.faz('mod.ban', { targetKey: mau.par.publicKey } as never);
const saiu = await ate(async () => { for (const n of bons) if ((await n.estado()).escritores.has(mau.writer)) return false; return true; }, 15_000, 20);
const banir = performance.now() - t0;
await dorme(1500);
const antes = bons.map((n) => n.view.length);
await dorme(2000);
const parou = bons.every((n, i) => n.view.length - antes[i]! < 5);
for (const n of bons) await n.manda('depois do ban');
const iguais = await ate(async () => new Set(await Promise.all(bons.map(async (n) => resumo(await n.estado())))).size === 1, 15_000, 50);
const firme = await ate(() => bons.every((n) => n.view.signedLength === n.view.length), 15_000, 50);
const bytesOrdem = ana.view.byteLength;
const t1 = performance.now();
const nova = await entra('fabi').then(() => Math.round(performance.now() - t1), (e: Error) => e.message);
atrasos.sort((a, b) => a - b);
const r = {
  ataque: 2, modo, limite, ...(modo === 'corte' || modo === 'conversa' ? { propostas } : {}), 'gravou antes (registros)': gravou, 'gravou antes (MB)': Math.round(bytes / 1e5) / 10,
  'cada um aceitou': doMau.map((x) => x.aceitos), 'e baixou': doMau.map((x) => x.baixados), 'ordem (MB)': Math.round(bytesOrdem / 1e5) / 10,
  mandadas: atrasos.length + naoChegou, naoChegou, 'aparece p50 ms': Math.round(atrasos[atrasos.length >> 1] ?? -1), 'pior ms': Math.round(atrasos.at(-1) ?? -1),
  'processador (s)': Math.round((usou.user + usou.system) / 1e5) / 10, 'banir (ms)': saiu ? Math.round(banir) : 'não saiu', 'parou de entrar': parou, iguais, confirmando: firme, 'quem chega depois (ms)': nova,
  'registros abertos': Math.max(...bons.map((n) => n.base.regs.size)), 'memória (MB)': Math.round(process.memoryUsage().rss / 1e6),
  erros: bons.flatMap((n) => n.erros),
};
console.log(JSON.stringify(r));
rmSync(pasta, { recursive: true, force: true });
process.exit(limite === 'com' && (naoChegou > 0 || !saiu || !parou || !iguais || !firme || typeof nova === 'string') ? 1 : 0);
