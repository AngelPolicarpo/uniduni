// Quanto cada registro cresce enquanto a maioria dos guardiões está fora: ninguém escreve, nada pode crescer.
//   node scripts/c7-vistos.ts <pasta> <guardiões presentes> <segundos>
//
// Cinco pessoas, todas guardiãs, "visto" a cada 15 ms (no produto seria 1 s). Some gente, quem
// fica manda uma mensagem, e se conta quanto cada registro cresce sem ninguém escrever mais nada.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import Corestore from 'corestore';
import { No } from '../src/no.ts';
import { ate, dorme, liga, type Fio } from '../src/rede.ts';

const [pasta, presentes, segundos] = [process.argv[2]!, Number(process.argv[3]), Number(process.argv[4])];
rmSync(pasta, { recursive: true, force: true });
// A lista de guardiões é revista uma vez por hora: o relógio do ensaio anda para ela chegar a cinco.
let adianta = 0;
const abre = (nome: string, chave: Buffer | null): Promise<No> => No.abre(new Corestore(join(pasta, nome)), { nome, chave, ack: 15, agora: () => Date.now() + adianta });
const ana = await abre('ana', null);
await ana.cria();
const convite = await ana.convida('g');
const nos = [ana];
const fios: Fio[] = [];
for (const nome of ['bia', 'caio', 'duda', 'eva']) {
  const n = await abre(nome, ana.chave);
  for (const x of nos) fios.push(liga(x, n));
  await ana.recebe(await n.pedido(convite));
  await ate(async () => { await n.base.update(); return n.base.writable; }, 8000);
  nos.push(n);
}
const firme = (v: No[]) => ate(() => v.every((n) => n.base.view.signedLength === n.base.view.length && n.guardas().length === 5), 3000, 30);
let pronto = false;
for (let i = 0; i < 6 && !pronto; i++) {
  adianta += 2 * 3_600_000;
  for (const n of nos) await n.hora();
  pronto = await firme(nos);
}
if (!pronto) { console.log(JSON.stringify({ ensaio: 'vistos', presentes, invalido: `só ${ana.guardas().length} guardiões` })); process.exit(1); }
const fora = nos.slice(presentes);
const aqui = nos.slice(0, presentes);
fios.filter((f) => fora.includes(f.a) || fora.includes(f.b)).forEach((f) => f.corta());
await dorme(300);
await aqui[0]!.manda('alguém aí?');
await dorme(1000);
const antes = aqui.map((n) => n.base.local.length);
await dorme(segundos * 1000);
const cresceu = aqui.map((n, i) => n.base.local.length - antes[i]!);
// Voltam todos: tem de confirmar.
for (const a of aqui) for (const b of fora) fios.push(liga(a, b));
for (let i = 0; i < fora.length; i++) for (let j = i + 1; j < fora.length; j++) fios.push(liga(fora[i]!, fora[j]!));
const t = performance.now();
const confirmou = await ate(() => nos.every((n) => n.base.view.signedLength === n.base.view.length), 8000, 30);
console.log(JSON.stringify({ ensaio: 'vistos', presentes, segundos, 'registros sem ninguém escrever': cresceu, rodadas: aqui.map((n) => n.base.fatos['abriu outra rodada'] ?? 0), 'na volta confirmou': confirmou, 'em ms': Math.round(performance.now() - t)}));
rmSync(pasta, { recursive: true, force: true });
process.exit(0);
