// Critério 4 — 50 pessoas em uso normal: em quanto tempo a mensagem aparece para os outros.
//   node scripts/c4-uso.ts <pasta> <pessoas> <segundos> <mensagens por segundo> <vizinhos>
//
// Um processo só faz o papel de todos, então o processador é dividido por N: os números são um
// teto, não o de um computador de verdade. A rede atrasa cada pacote de 2 a 20 ms.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import Corestore from 'corestore';
import { No } from '../src/no.ts';
import { ate, dorme, liga, sorteio } from '../src/rede.ts';
import { resumo } from '../src/dump.ts';

const [pasta, N, segundos, ritmo, vizinhos] = [process.argv[2]!, ...process.argv.slice(3).map(Number)] as [string, number, number, number, number];
rmSync(pasta, { recursive: true, force: true });
const r = sorteio(7);
const atraso = (): number => 2 + r() * 18;
const ana = await No.abre(new Corestore(join(pasta, 'p0')), { nome: 'p0', ack: 1000 });
await ana.cria();
const nos: No[] = [ana];
const convite = await ana.convida('grupo');
const t0 = performance.now();
for (let i = 1; i < N; i += 10) {
  const leva = await Promise.all(Array.from({ length: Math.min(10, N - i) }, (_, k) => No.abre(new Corestore(join(pasta, `p${i + k}`)), { nome: `p${i + k}`, chave: ana.chave, ack: 1000 })));
  for (const n of leva) {
    // Cada um se liga a alguns, não a todos: é o teto de conexões do plano.
    for (let k = 0; k < Math.min(vizinhos, nos.length); k++) liga(nos[k === 0 ? nos.length - 1 : Math.floor(r() * nos.length)]!, n, atraso);
    await ana.recebe(await n.pedido(convite));
    nos.push(n);
  }
}
const pronto = (n: No): boolean => n.base.writable && (n.base.estados.get(n.base.view.length)?.ds.channels.size ?? 0) > 0;
const entraram = await ate(() => nos.every(pronto), 40_000, 50);
const fora = nos.filter((n) => !pronto(n)).map((n) => `${n.nome} ${n.base.view.length}${n.base.writable ? '' : ' não escreve'}`);
const entrada = performance.now() - t0;
await dorme(3000);
const cpu0 = process.cpuUsage();
const apply0 = nos.reduce((a, n) => a + n.base.interpretados, 0);
const espera: number[] = [];
const pend = new Map<string, { t: number; faltam: Set<No> }>();
for (const n of nos) n.base.on('update', () => {
  const agora = performance.now();
  const e = n.base.estados.get(n.base.view.length);
  if (e === undefined) return;
  for (const [id, p] of pend) if (p.faltam.has(n) && e.ds.messages.has(id)) { p.faltam.delete(n); espera.push(agora - p.t); if (p.faltam.size === 0) pend.delete(id); }
});
let recusadas = 0;
let mandadas = 0;
let proprias = 0;
const fim = performance.now() + segundos * 1000;
while (performance.now() < fim) {
  const n = nos[Math.floor(r() * N)]!;
  const t = performance.now();
  void n.manda(`oi ${mandadas}`).then((id) => { proprias += performance.now() - t; const p = { t, faltam: new Set(nos.filter((x) => x !== n && !x.base.estados.get(x.base.view.length)?.ds.messages.has(id))) }; pend.set(id, p); }).catch(() => { recusadas++; });
  mandadas++;
  await dorme((-Math.log(1 - r()) / ritmo) * 1000);
}
await ate(() => pend.size === 0, 10_000);
const cpu = process.cpuUsage(cpu0);
const reint = (nos.reduce((a, n) => a + n.base.interpretados, 0) - apply0) / (mandadas * N);
const c0 = performance.now();
const tudo = await ate(() => nos.every((n) => n.base.view.signedLength === n.base.view.length), 30_000, 100);
espera.sort((a, b) => a - b);
const q = (p: number): number => Math.round(espera[Math.min(espera.length - 1, Math.floor(espera.length * p))] ?? -1);
const rs = new Set<string>();
// `sobraram` é medida que faltou; o que importa é se a mensagem não chegou a alguém.
const naoChegou: string[] = [];
for (const n of nos) {
  const e = await n.estado();
  rs.add(resumo(e));
  for (const [id, p] of pend) if (p.faltam.has(n) && !e.ds.messages.has(id)) naoChegou.push(n.nome);
}
console.log(JSON.stringify({
  criterio: 4, pessoas: N, vizinhos, entraram, fora, recusadas, entradaS: Math.round(entrada / 100) / 10, mandadas, medidas: espera.length, sobraram: pend.size, naoChegou: naoChegou.length,
  'aparece p50 ms': q(0.5), 'p95 ms': q(0.95), 'pior ms': q(1), 'gravar a própria ms': Math.round(proprias / mandadas),
  'cpu por pessoa %': Math.round(((cpu.user + cpu.system) / 1000 / (segundos * 1000) / N) * 1000) / 10,
  'interpretações por registro': Math.round(reint * 10) / 10, confirmado: tudo, 'confirmar tudo ms': Math.round(performance.now() - c0),
  iguais: rs.size === 1, guardioes: ana.guardas().length, cortes: ana.base.h, memoriaMB: Math.round(process.memoryUsage().rss / 1e6 / N), erros: nos.flatMap((n) => n.erros).slice(0, 3),
}));
rmSync(pasta, { recursive: true, force: true });
process.exit(0);
