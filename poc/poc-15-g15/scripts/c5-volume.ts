// Critério 5 — comunidade com muitas mensagens: abrir, receber uma nova, refazer a parte provisória.
//   node scripts/c5-volume.ts <pasta> <mensagens> <rapido|atual>
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import Corestore from 'corestore';
import { No } from '../src/no.ts';
import { ate, dorme, liga } from '../src/rede.ts';
import { resumo } from '../src/dump.ts';
import { REGRA_PADRAO } from '../src/guardioes.ts';
import { TAG } from '../src/passo.ts';

const [pasta, N, modo] = [process.argv[2]!, Number(process.argv[3]), process.argv[4]!];
rmSync(pasta, { recursive: true, force: true });
const rapido = modo === 'rapido';
// Um guardião só, a ana, que está sempre aqui: o que se mede é volume, não ausência.
const regra = { ...REGRA_PADRAO, maximo: 1 };
const abre = (nome: string, chave: Buffer | null = null, avancoRapido = false): Promise<No> => No.abre(new Corestore(join(pasta, nome)), { nome, chave, ack: 200, rapido, avancoRapido, regra });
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
// R-15 deixa 2.000 ops por autor a cada 10.000 registros: o volume é repartido entre 6 autores.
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
  for (let k = 0; k < LOTE && feito < N; k++, feito++) lote.push(Buffer.concat([Buffer.from([TAG.op]), x.op(ex, 'message.send', { channelId: canal, content: `mensagem número ${feito} de um tamanho comum numa conversa`, mentions: [] } as never, escopo).env]));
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
await ate(async () => { await ana.base.update(); return ana.base.view.signedLength === ana.base.view.length; }, 8000);
s['na ordem'] = `${ana.base.view.length} (${ana.base.view.signedLength} confirmados)`;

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
  const antes = ana.interpretados;
  const h = monitorEventLoopDelay({ resolution: 1 });
  h.enable();
  t = performance.now();
  liga(ana, n);
  const quer = (await ana.estado()).ds.messages.size + 200;
  s['juntou'] = await ate(() => (ana.estados.get(ana.base.view.length)?.ds.messages.size ?? 0) >= quer, 60_000, 5);
  s['juntar 200 + 200 ms'] = ms(t);
  h.disable();
  s['maior travada ms'] = Math.round(h.max / 1e6);
  s['refeitos'] = ana.interpretados - antes;
  await dorme(300);
}

// Abrir de novo: o Autobase, e o estado refeito do zero (hoje o snapshot do view.db evita isto).
const certo = resumo(await ana.estado());
const loja = ana.base.store;
const chave = ana.chave;
await ana.fecha(); await loja.close().catch(() => {});
t = performance.now();
const de = await abre('ana', chave);
await de.base.update();
s['abrir o Autobase ms'] = ms(t);
t = performance.now();
const refeito = await de.estado();
s['reinterpretar tudo do zero ms'] = ms(t);
s['mesmo estado'] = resumo(refeito) === certo;

// Quem chega agora: seguindo os registros de cada um, e pelo avanço rápido.
for (const [rotulo, av] of [['seguindo cada autor', false], ['avanço rápido', true]] as const) {
  const n = await abre(`nova-${av}`, chave, av);
  t = performance.now();
  liga(de, n);
  const total = de.base.view.length;
  const ok = await ate(async () => { await n.base.update(); return n.base.view.length >= total; }, 60_000, 50);
  s[`quem chega (${rotulo}): ordem pronta ms`] = ok ? ms(t) : 'não em 60 s';
  if (ok && av) { t = performance.now(); await n.estado(); s['  e baixar + interpretar ms'] = ms(t); s['  saltou'] = n.saltos; }
}
s['memória MB (7 computadores num processo)'] = Math.round(process.memoryUsage().rss / 1e6);
s['erros'] = [...autores, de].flatMap((n) => n.erros).slice(0, 3);
console.log(JSON.stringify(s, null, 1));
rmSync(pasta, { recursive: true, force: true });
process.exit(0);
