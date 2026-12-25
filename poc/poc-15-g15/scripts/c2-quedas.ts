// Critério 2 — nenhuma mensagem gravada se perde, com queda de energia e de rede.
//   node scripts/c2-quedas.ts <pasta> <semente> <segundos>
//
// Quatro processos conversam por TCP. Um deles, sorteado, morre com SIGKILL no meio da escrita e
// volta, o tempo todo. "Gravada" = o append voltou e o app já pode mostrar a mensagem como enviada.
import { spawn, type ChildProcess } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dorme, sorteio } from '../src/rede.ts';

const [pasta, semente, segundos] = [process.argv[2]!, Number(process.argv[3]), Number(process.argv[4])];
rmSync(pasta, { recursive: true, force: true });
const filho = join(dirname(fileURLToPath(import.meta.url)), 'c2-filho.ts');
const r = sorteio(semente);
const NOMES = ['ana', 'bia', 'caio', 'duda'];
const porta = (i: number): number => 21_000 + semente * 10 + i;
type P = { nome: string; proc: ChildProcess; linhas: string[]; gravadas: number; tamanho: number; vivo: boolean; stderr: string };
const ps: P[] = [];
let chave = '-';
/** Os números que cada pessoa viu gravados, guardados aqui fora, onde a queda não alcança. */
const confirmadas = new Map<string, number[]>();

function sobe(i: number): P {
  const nome = NOMES[i]!;
  const viz = NOMES.map((_, k) => k).filter((k) => k < i).map(porta).join(',');
  const antigo = ps[i];
  const proc = spawn(process.execPath, [filho, join(pasta, nome), nome, chave, String(porta(i)), viz], { stdio: ['pipe', 'pipe', 'pipe'] });
  const p: P = { nome, proc, linhas: [], gravadas: antigo?.gravadas ?? 0, tamanho: antigo?.tamanho ?? 0, vivo: true, stderr: '' };
  let resto = '';
  proc.stdout!.setEncoding('utf8');
  proc.stdout!.on('data', (d: string) => {
    resto += d;
    const ls = resto.split('\n');
    resto = ls.pop()!;
    for (const l of ls) { 
      if (l.startsWith('adiantado ')) { adiantados += Number(l.slice(10)); continue; }
      if (l.startsWith('conserto ')) { conserto[l.slice(9)] = (conserto[l.slice(9)] ?? 0) + 1; continue; }
      if (!l.startsWith('gravou ')) { p.linhas.push(l); continue; }
      const [, a, len] = l.split(' ');
      const k = Number(a);
      p.tamanho = Number(len);
      p.gravadas = k + 1;
      confirmadas.set(nome, [...(confirmadas.get(nome) ?? []), k]);
     }
  });
  proc.stderr!.on('data', (d: Buffer) => { p.stderr += d.toString(); });
  proc.on('close', () => { p.vivo = false; });
  proc.stdin!.on('error', () => {});
  ps[i] = p;
  return p;
}
async function linha(p: P, prefixo: string, ms = 10_000): Promise<string> {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    const i = p.linhas.findIndex((l) => l.startsWith(prefixo));
    if (i >= 0) return p.linhas.splice(i, 1)[0]!;
    if (!p.vivo) throw new Error(`${p.nome} caiu sozinho: ${p.stderr.slice(-400)}`);
    await dorme(10);
  }
  throw new Error(`${p.nome} não disse "${prefixo}": ${p.linhas.slice(-3).join(' / ')} ${p.stderr.slice(-200)}`);
}
const manda = (p: P, c: string): void => { p.proc.stdin!.write(`${c}\n`); };
const falhas: string[] = [];
let quedas = 0;
const proximo = [0, 0, 0, 0];
let adiantados = 0;
const conserto: Record<string, number> = {};
/** O registro da própria pessoa voltou menor do que ela já tinha gravado. */
const encolheu: string[] = [];
const rapido = process.env['C2_RAPIDO'] !== undefined;
let maiorVolta = 0;
try {
  chave = (await linha(sobe(0), 'pronto')).split(' ')[1]!;
  manda(ps[0]!, 'convida'); await linha(ps[0]!, 'convidou');
  for (let i = 1; i < 4; i++) {
    const p = sobe(i);
    await linha(p, 'pronto');
    manda(p, 'pedido');
    manda(ps[0]!, `recebe ${(await linha(p, 'pedido')).slice(7)}`);
    await linha(ps[0]!, 'recebeu');
    const fim = Date.now() + 8000;
    for (;;) {
      manda(p, 'estado');
      if ((JSON.parse((await linha(p, 'estado')).slice(7)) as { escreve: boolean }).escreve) break;
      if (Date.now() > fim) throw new Error(`${p.nome} não entrou`);
      await dorme(60);
    }
  }
  for (const p of ps) manda(p, 'escreve 0');
  const fim = Date.now() + segundos * 1000;
  while (Date.now() < fim) {
    await dorme(rapido ? 60 + r() * 160 : 150 + r() * 500);
    const i = Math.floor(r() * 4);
    const morto = ps[i]!;
    morto.proc.kill('SIGKILL');
    quedas++;
    // Só depois de ler tudo o que ele chegou a dizer.
    while (morto.vivo) await dorme(2);
    await dorme(rapido ? 10 : 20 + r() * 400);
    const t = Date.now();
    const p = sobe(i);
    const [, , volta] = (await linha(p, 'pronto')).split(' ');
    if (Number(volta) < morto.tamanho) encolheu.push(`${p.nome} ${morto.tamanho} → ${volta}`);
    maiorVolta = Math.max(maiorVolta, Date.now() - t);
    // A que ficou no ar pode ter entrado ou não: o número dela, e o de quem morreu calado, não volta.
    proximo[i] = Math.max(p.gravadas, proximo[i]!) + 1;
    manda(p, `escreve ${proximo[i]}`);
  }
  for (const p of ps) { manda(p, 'para'); await linha(p, 'parou'); }
  let es: { hash: string; resumo: string; textos: string[]; firme: number; vista: number; erros: string[]; mensagens: number }[] = [];
  const prazo = Date.now() + 15_000;
  for (;;) {
    for (const p of ps) manda(p, 'estado');
    es = await Promise.all(ps.map(async (p) => JSON.parse((await linha(p, 'estado', 15_000)).slice(7))));
    if (es[0]!.hash !== 'mudando' && new Set(es.map((e) => `${e.hash} ${e.resumo}`)).size === 1) break;
    if (Date.now() > prazo) { falhas.push(`não ficaram iguais: ${es.map((e, i) => `${NOMES[i]} ${e.vista}/${e.firme}`).join(' ')}`); break; }
    await dorme(200);
  }
  for (const e of es) for (const m of e.erros) falhas.push(m);
  const vistos = new Map<string, number>();
  for (const t of es[0]!.textos) vistos.set(t, (vistos.get(t) ?? 0) + 1);
  for (const [t, k] of vistos) if (k > 1) falhas.push(`${t} apareceu ${k} vezes`);
  let gravadas = 0;
  // Cada volta pula um número (o que estava no ar); o resto tem de estar todo lá.
  for (const p of ps) {
    const meus = new Set(es[0]!.textos.filter((t) => t.startsWith(`${p.nome}-`)).map((t) => Number(t.split('-')[1])));
    for (const g of confirmadas.get(p.nome) ?? []) { gravadas++; if (!meus.has(g)) { manda(p, `procura ${p.nome}-${g}`); falhas.push(`${p.nome}-${g} se perdeu: ${await linha(p, 'procura')}`); } }
  }
  console.log(JSON.stringify({ criterio: 2, semente, quedas, gravadas, 'append voltou antes de gravar': adiantados, encolheu, 'ordem refeita na abertura': conserto, mensagens: es[0]!.mensagens, maiorVoltaMs: maiorVolta, falhas: falhas.slice(0, 8), totalFalhas: falhas.length }));
} catch (err) {
  falhas.push((err as Error).message);
  console.log(JSON.stringify({ criterio: 2, semente, quedas, falhas }));
}
for (const p of ps) p.proc.kill('SIGKILL');
await dorme(100);
if (!process.env['C2_GUARDA'] || falhas.length === 0) rmSync(pasta, { recursive: true, force: true });
process.exit(falhas.length === 0 ? 0 : 1);
