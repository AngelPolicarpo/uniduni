// Ataque 2 — alguém com o app modificado grava sem parar. Os outros continuam conversando?
//   node scripts/c9-enchente.ts <pasta> <vistos|lixo|mensagens|grandes|gigante|nada> <com|sem> [segundos]
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import Corestore from 'corestore';
import { COTA } from '../src/cota.ts';
import { No } from '../src/no.ts';
import { ate, dorme, liga, type Fio } from '../src/rede.ts';
import { resumo } from '../src/dump.ts';
import { TAG } from '../src/passo.ts';

const [pasta, modo, limite, seg] = [process.argv[2]!, process.argv[3]!, process.argv[4]!, Number(process.argv[5] ?? 12)];
rmSync(pasta, { recursive: true, force: true });
const abre = (nome: string, chave: Buffer | null): Promise<No> => No.abre(new Corestore(join(pasta, nome)), { nome, chave, ack: 1000, rapido: true, ...(limite === 'com' ? { cota: COTA } : {}) });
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

// O app modificado grava direto no próprio registro, desligado dos outros, e só depois conecta. Assim o
// processador que ele gasta não entra na conta de quem se defende.
fios.filter((f) => f.a === mau || f.b === mau).forEach((f) => f.corta());
let gravou = 0;
let bytes = 0;
const poe = async (v: (Buffer | null)[]): Promise<void> => { await mau.base.append(v); gravou += v.length; bytes += v.reduce((s, x) => s + (x?.length ?? 1), 0); };
const lixo = (n: number): Buffer => Buffer.concat([Buffer.from([TAG.op]), Buffer.alloc(n, 7)]);
const vezes = async (n: number, f: () => Promise<(Buffer | null)[]> | (Buffer | null)[]): Promise<void> => { for (let i = 0; i < n; i++) await poe(await f()); };
const parte = Number(process.env['C9_PARTE'] ?? 1);
if (modo === 'vistos') await vezes(200 * parte, () => new Array<null>(100).fill(null));
if (modo === 'lixo') await vezes(100 * parte, () => Array.from({ length: 500 }, () => lixo(60)));
if (modo === 'grandes') await vezes(100 * parte, () => Array.from({ length: 20 }, () => lixo(60_000)));
if (modo === 'gigante') await vezes(2, () => [lixo(8 * 1024 * 1024)]);
if (modo === 'mensagens') {
  const e = await mau.estado();
  const canal = [...e.ds.channels][0]![0];
  await vezes(100 * parte, () => Array.from({ length: 50 }, () => Buffer.concat([Buffer.from([TAG.op]), mau.op(e, 'message.send', { channelId: canal, content: 'x'.repeat(1900), mentions: [] } as never, { kind: 'channel', channelId: canal }).env])));
}
for (const n of bons) fios.push(liga(n, mau, () => 10));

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
  await dorme(Math.max(0, 700 - (performance.now() - t)));
}
const usou = process.cpuUsage(cpu);
const doMau = bons.map((n) => { const w = n.base.activeWriters.get(Buffer.from(mau.writer, 'hex')); return { aceitos: w?.length ?? -1, baixados: w?.core.contiguousLength ?? -1 }; });
// Quem criou bane. Tem de valer, mesmo com o registro da pessoa cheio.
const t0 = performance.now();
await ana.faz('mod.ban', { targetKey: mau.par.publicKey } as never);
const saiu = await ate(async () => { for (const n of bons) if ((await n.estado()).escritores.has(mau.writer)) return false; return true; }, 15_000, 20);
const banir = performance.now() - t0;
await dorme(1500);
const antes = bons.map((n) => n.base.view.length);
await dorme(2000);
const parou = bons.every((n, i) => n.base.view.length - antes[i]! < 5);
for (const n of bons) await n.manda('depois do ban');
const iguais = await ate(async () => new Set(await Promise.all(bons.map(async (n) => resumo(await n.estado())))).size === 1, 15_000, 50);
const firme = await ate(() => bons.every((n) => n.base.view.signedLength === n.base.view.length), 15_000, 50);
const bytesOrdem = ana.base.view.byteLength as number;
const t1 = performance.now();
const nova = await entra('fabi').then(() => Math.round(performance.now() - t1), (e: Error) => e.message);
atrasos.sort((a, b) => a - b);
const r = {
  ataque: 2, modo, limite, 'gravou antes (registros)': gravou, 'gravou antes (MB)': Math.round(bytes / 1e5) / 10,
  'cada um aceitou': doMau.map((x) => x.aceitos), 'e baixou': doMau.map((x) => x.baixados), 'ordem (MB)': Math.round(bytesOrdem / 1e5) / 10,
  mandadas: atrasos.length + naoChegou, naoChegou, 'aparece p50 ms': Math.round(atrasos[atrasos.length >> 1] ?? -1), 'pior ms': Math.round(atrasos.at(-1) ?? -1),
  'processador (s)': Math.round((usou.user + usou.system) / 1e5) / 10, 'banir (ms)': saiu ? Math.round(banir) : 'não saiu', 'parou de entrar': parou, iguais, confirmando: firme, 'quem chega depois (ms)': nova,
  erros: bons.flatMap((n) => n.erros),
};
console.log(JSON.stringify(r));
rmSync(pasta, { recursive: true, force: true });
process.exit(limite === 'com' && (naoChegou > 0 || !saiu || !parou || !iguais || !firme || typeof nova === 'string') ? 1 : 0);
