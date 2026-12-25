// Critério 6, segunda parte — a maioria dos guardiões sumiu de vez. Dá para recomeçar sem ela?
//   node scripts/c6b-recomeco.ts <pasta> <simples|dois-ao-mesmo-tempo|volta-com-novidade>
//
// Só o Autobase, sem as regras: `host.fork` troca a lista de guardiões a partir do último ponto
// confirmado. Cinco pessoas; os guardiões a e b somem; c, d e e recomeçam; a e b voltam.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import Autobase from 'autobase';
import Corestore from 'corestore';
import { ligaConserto } from '../src/conserto.ts';
import { ate, dorme } from '../src/rede.ts';

if (process.env['G15_SEM_CONSERTO'] === undefined) ligaConserto();

const [pasta, modo] = [process.argv[2]!, process.argv[3]!];
rmSync(pasta, { recursive: true, force: true });
const nos: any[] = [];
const erros: string[] = [];
const abre = async (nome: string, chave: Buffer | null): Promise<any> => {
  const b: any = new Autobase(new Corestore(join(pasta, nome)), chave, {
    valueEncoding: 'json', ackInterval: 30, fastForward: false,
    open: (s: any) => s.get('v', { valueEncoding: 'json' }),
    async apply(nodes: any[], view: any, host: any) {
      for (const { value } of nodes) {
        for (const [k, i] of value.w ?? []) await host.addWriter(Buffer.from(k, 'hex'), { indexer: i });
        if (value.fork) await host.fork(value.fork.map((x: string) => Buffer.from(x, 'hex')), { key: Buffer.from(value.sys, 'hex'), length: value.len });
        await view.append(value);
      }
    },
  });
  await b.ready();
  b.nome = nome;
  b.on('error', (e: Error) => erros.push(`${nome}: ${e.message}`));
  nos.push(b);
  return b;
};
const liga = (a: any, b: any): (() => void) => {
  const x = a.replicate(true); const y = b.replicate(false);
  x.on('error', () => {}); y.on('error', () => {}); x.pipe(y).pipe(x);
  return () => { x.destroy(); y.destroy(); };
};
const h = (b: any): string => b.local.key.toString('hex');
const firme = (v: any[]) => ate(async () => { for (const b of v) { await b.update(); if (b.view.signedLength !== b.view.length || b.view.length !== v[0].view.length) return false; } return true; }, 6000, 40);
/** AB-3: a confirmação pode parar até alguém escrever. Aqui não há `No`, que cuida disso. */
const confirma = async (v: any[]): Promise<boolean> => { if (await firme(v)) return true; await v[0].append({ t: 'mais um' }); return firme(v); };
let etapa = '';
process.on('exit', (c) => { if (c !== 0) console.error(`parou em: ${etapa}`); });
etapa = 'montar';
const A = await abre('a', null);
for (const n of ['b', 'c', 'd', 'e']) await abre(n, A.key);
const [, B, C, D, E] = nos;
const fios: [any, any, () => void][] = [];
for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) fios.push([nos[i], nos[j], liga(nos[i], nos[j])]);
await A.append({ w: [B, C, D, E].map((x) => [h(x), false]) });
for (const x of [B, C, D, E]) { await ate(async () => { await x.update(); return x.writable; }, 6000); await x.append({ t: x.nome }); }
await dorme(300);
await A.append({ w: [[h(B), true], [h(C), true]] });
await dorme(600);
for (let i = 0; i < 3; i++) { await A.append({ t: `x${i}` }); await C.append({ t: `y${i}` }); await dorme(200); }
const saida: Record<string, unknown> = { 'três guardiões confirmam': await confirma(nos) };
etapa = 'sumiço';
for (const [x, y, corta] of fios) if ([A, B].includes(x) || [A, B].includes(y)) corta();
if (modo === 'volta-com-novidade') { liga(A, B); await A.append({ t: 'a escreveu à parte' }); await dorme(500); }
for (let i = 0; i < 4; i++) { await D.append({ t: `d${i}` }); await E.append({ t: `e${i}` }); }
await dorme(500);
saida['sem a maioria, para de confirmar'] = C.view.signedLength < C.view.length;
const quem = modo === 'dois-ao-mesmo-tempo' ? [D, E] : [D];
etapa = 'recomeço';
await Promise.all(quem.map((q) => q.append({ fork: [h(C), h(D), h(E)], sys: q.core.key.toString('hex'), len: q.signedLength })));
await dorme(600);
for (const x of [C, D, E]) { etapa = `depois do recomeço, ${x.nome} escreve`; await x.append({ t: `depois ${x.nome}` }); }
etapa = 'confirmar depois do recomeço';
saida['recomeçou e voltou a confirmar'] = await confirma([C, D, E]);
etapa = 'volta dos antigos';
for (const x of [A, B]) for (const y of [C, D, E]) liga(x, y);
if (modo !== 'volta-com-novidade') liga(A, B);
await dorme(1500);
const presos: string[] = [];
for (const x of [A, B]) {
  const foi = await Promise.race([x.append({ t: `${x.nome} voltou` }).then(() => true, () => true), dorme(4000).then(() => false)]);
  if (!foi) presos.push(x.nome);
}
await dorme(1500);
// De vez em quando um dos antigos para ao voltar: com erro ("snapshot not available") ou preso ao
// escrever, sem erro nenhum. Vale o que o app faria: fechar e reabrir a comunidade, na mesma pasta.
const motivos: string[] = [];
const parados = [...new Set([...erros.map((e) => e.split(':')[0]!), ...presos])];
for (const nome of parados) {
  etapa = `reabrir ${nome}`;
  const velho = nos.find((x) => x.nome === nome);
  const loja = velho.store;
  // Quem está preso pode não fechar; no app, seria encerrar o processo.
  await Promise.race([velho.close().catch(() => {}).then(() => loja.close()).catch(() => {}), dorme(3000).then(() => { etapa = `${nome} não fechou`; })]);
  if (etapa.endsWith('não fechou')) await loja.close({ force: true }).catch(() => {});
  const novo = await abre(nome, A.key);
  nos.splice(nos.indexOf(novo), 1); nos[nos.indexOf(velho)] = novo;
  for (const x of nos) if (x !== novo) liga(x, novo);
}
if (parados.length > 0) {
  saida['antigos reabertos'] = true;
  motivos.push(...erros, ...presos.map((p) => `${p}: preso ao escrever`));
  erros.length = 0;
  await dorme(1500);
  for (const x of nos) await x.append({ t: `${x.nome} depois de reabrir` }).catch(() => {});
  await dorme(1500);
  if (!(await firme(nos))) await nos[2].append({ t: 'mais um' });
  await firme(nos);
}
etapa = 'ler tudo';
const vs = await Promise.all(nos.map(async (b) => { const o: string[] = []; for (let i = 0; i < b.view.length; i++) o.push(JSON.stringify(await b.view.get(i).catch(() => '?'))); return o.join(); }));
saida['quem ficou continua igual'] = new Set(vs.slice(2)).size === 1;
saida['os antigos voltam na mesma ordem'] = new Set(vs).size === 1;
if (modo === 'volta-com-novidade') saida['o que os antigos confirmaram à parte está em todos'] = vs.every((v) => v.includes('a escreveu à parte'));
saida['erros'] = [...new Set(erros)];
console.log(JSON.stringify({ criterio: '6b', modo, saida, motivos }));
rmSync(pasta, { recursive: true, force: true });
process.exit(0);
