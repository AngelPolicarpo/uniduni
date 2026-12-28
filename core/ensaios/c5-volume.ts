// Critério 5 — comunidade com muitas mensagens: abrir, receber uma nova, refazer a parte provisória.
//   node ensaios/c5-volume.ts <pasta> <mensagens> <rapido|atual>
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import Corestore from 'corestore';
import { No } from './apoio/no.ts';
import { ate, dorme, liga } from './apoio/rede.ts';
import { resumo } from './apoio/resumo.ts';
import { REGRA_PADRAO } from '../src/l1/ordem/index.ts';
import { TAG } from '../src/l1/ordem/index.ts';

const [pasta, N, modo] = [process.argv[2]!, Number(process.argv[3]), process.argv[4]!];
rmSync(pasta, { recursive: true, force: true });
// Um guardião só, a ana, que está sempre aqui: o que se mede é volume, não ausência.
const regra = { ...REGRA_PADRAO, maximo: 1 };
const abre = (nome: string, chave: Buffer | null = null): Promise<No> => No.abre(join(pasta, nome), { nome, chave, ack: 200, regra });
const s: Record<string, unknown> = { criterio: 5, mensagens: N, modo };
const ms = (t: number): number => Math.round(performance.now() - t);
const ana = await abre('ana');
await ana.cria();
const convite = await ana.convida('grupo');
const bia = await abre('bia', ana.chave);
const fio = liga(ana, bia);
await ana.recebe(await bia.pedido(convite));
await ate(async () => { await bia.base.update(); return bia.base.writable; }, 5000);
fio.corta();
// O volume é repartido entre 6 autores.
const autores: No[] = [ana];
for (let i = 1; i < 6; i++) {
  const x = await abre(`x${i}`, ana.chave);
  const f = liga(ana, x);
  await ana.recebe(await x.pedido(convite));
  await ate(async () => { await x.base.update(); return x.base.writable; }, 5000);
  f.corta();
  autores.push(x);
}
let e = await ana.estado();
const canal = [...e.ds.channels.keys()][0]!;
const escopo = { kind: 'channel', channelId: canal } as const;
let t = performance.now();
const LOTE = 100;
const custo: number[] = [];
// Cada autor grava no próprio computador; quem mede é a ana, que recebe tudo.
for (let feito = 0, v = 0; feito < N; v++) {
  const x = autores[v % autores.length]!;
  const f = x === ana ? null : liga(ana, x);
  const lote: Buffer[] = [];
  const ex = x === ana ? e : await x.estado();
  for (let k = 0; k < LOTE && feito < N; k++, feito++) lote.push(Buffer.concat([Buffer.from([TAG.op]), x.op('message.send', { channelId: canal, content: `mensagem número ${feito} de um tamanho comum numa conversa`, mentions: [] } as never, escopo).env]));
  const alvo = (await ana.estado()).ds.messages.size + lote.length;
  const t1 = performance.now();
  await x.base.append(lote);
  if (!(await ate(async () => (e = await ana.estado()).ds.messages.size >= alvo, 30_000, 1))) throw new Error(`parou em ${e.ds.messages.size}`);
  custo.push((performance.now() - t1) / LOTE);
  f?.corta();
  if (performance.now() - t > 260_000) { s['interrompido em'] = feito; break; }
}
const terco = Math.max(1, Math.floor(custo.length / 5));
const media = (v: number[]): number => Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 1000) / 1000;
s['receber: ms por mensagem, no começo'] = media(custo.slice(0, terco));
s['receber: ms por mensagem, no fim'] = media(custo.slice(-terco));
await ate(async () => { await ana.base.update(); return ana.view.signedLength === ana.view.length; }, 8000);
s['na ordem'] = `${ana.view.length} (${ana.view.signedLength} confirmados)`;

// Uma mensagem só, com a comunidade cheia.
const uma: number[] = [];
for (let i = 0; i < 20; i++) { t = performance.now(); await ana.manda('mais uma'); uma.push(performance.now() - t); }
s['gravar uma ms'] = media(uma);

// Quem ficou fora volta: 200 mensagens suas contra 200 dos outros.
for (const n of [autores[1]!]) {
  const f = liga(ana, n);
  await ate(async () => (await n.estado()).ds.messages.size === (await ana.estado()).ds.messages.size, 60_000, 50);
  f.corta();
  for (let i = 0; i < 200; i++) { await ana.manda(`ana ${i}`); await n.manda(`fora ${i}`); }
  const antes = ana.base.interpretados;
  const h = monitorEventLoopDelay({ resolution: 1 });
  h.enable();
  t = performance.now();
  liga(ana, n);
  const quer = (await ana.estado()).ds.messages.size + 200;
  s['juntou'] = await ate(() => ana.base.ultimo.ds.messages.size >= quer, 60_000, 5);
  s['juntar 200 + 200 ms'] = ms(t);
  h.disable();
  s['maior travada ms'] = Math.round(h.max / 1e6);
  s['refeitos'] = ana.base.interpretados - antes;
  await dorme(300);
}

// Abrir de novo: a cadeia, e o estado refeito do zero (hoje o snapshot do view.db evita isto).
const certo = resumo(await ana.estado());
const chave = ana.chave;
const [altura, firmes] = [ana.base.h, ana.base.n];
await ana.fecha();
t = performance.now();
const de = await abre('ana', chave);
s['abrir a cadeia ms'] = ms(t);
s['ainda confirmado'] = altura > 0 && de.base.h === altura && de.base.n === firmes;
t = performance.now();
const refeito = await de.estado();
s['reinterpretar tudo do zero ms'] = ms(t);
s['mesmo estado'] = resumo(refeito) === certo;

// Quem chega agora: a cadeia de cortes, os registros de cada um, e tudo interpretado.
{
  const n = await abre('nova', chave);
  t = performance.now();
  liga(de, n);
  await de.recebe(await n.pedido(convite));
  const ok = await ate(async () => n.base.writable && n.view.length >= de.view.length, 90_000, 50);
  s['quem chega: tudo pronto ms'] = ok ? ms(t) : `não em 90 s (${n.view.length} de ${de.view.length})`;
  s['quem chega: mesmo estado'] = ok && resumo(await n.estado()) === resumo(await de.estado());
}
s['memória MB (7 computadores num processo)'] = Math.round(process.memoryUsage().rss / 1e6);
s['erros'] = [...autores, de].flatMap((n) => n.erros).slice(0, 3);
console.log(JSON.stringify(s, null, 1));
rmSync(pasta, { recursive: true, force: true });
process.exit(0);
