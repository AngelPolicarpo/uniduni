// A conexão cai e volta sem parar, e cada um escreve logo ao reconectar. Toda mensagem tem de chegar, sem que ninguém
// precise escrever outra para "empurrar". Roda sozinho: com a máquina ocupada, o instante que interessa se perde.
// É o mesmo ensaio da POC-16.
//   node scripts/c11-reconecta.ts <pasta> <semente> <segundos>
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import Corestore from 'corestore';
import { No } from '../src/no.ts';
import { ate, dorme, liga, sorteio, type Fio } from '../src/rede.ts';

const [pasta, semente, seg] = [process.argv[2]!, Number(process.argv[3] ?? 1), Number(process.argv[4] ?? 30)];
rmSync(pasta, { recursive: true, force: true });
const r = sorteio(semente);
const abre = (nome: string, chave: Buffer | null): Promise<No> => No.abre(new Corestore(join(pasta, nome)), { nome, chave, ack: 200, rapido: true });
const ana = await abre('ana', null);
await ana.cria();
const convite = await ana.convida('g');
const nos = [ana];
for (const nome of ['bia', 'caio', 'duda']) {
  const n = await abre(nome, ana.chave);
  const f = liga(ana, n);
  await ana.recebe(await n.pedido(convite));
  if (!(await ate(async () => { await n.base.update(); return n.base.writable; }, 8000))) throw new Error(`${nome} não entrou`);
  f.corta();
  nos.push(n);
}
const tem = async (n: No, id: string): Promise<boolean> => { await n.base.update(); return (await n.estado()).ds.messages.has(id); };
const tempos: number[] = [];
let [voltas, escritas] = [0, 0];
const perdidas: string[] = [];
const fim = Date.now() + seg * 1000;
while (Date.now() < fim && perdidas.length === 0) {
  // Dois se ligam. Um escreve antes, durante ou logo depois da apresentação; às vezes os dois.
  const a = nos[Math.floor(r() * nos.length)]!;
  const b = nos.filter((x) => x !== a)[Math.floor(r() * 3)]!;
  const fio: Fio = r() < 0.5 ? liga(a, b) : liga(a, b, () => r() * 3);
  const quem = r() < 0.7 ? [a] : [a, b];
  const ids = await Promise.all(quem.map(async (x) => { await dorme(r() * 12); const t = performance.now(); return { id: await x.manda(`oi ${++escritas}`), t }; }));
  for (const { id, t } of ids) {
    if (await ate(async () => (await tem(a, id)) && (await tem(b, id)), 12_000, 1)) tempos.push(performance.now() - t);
    else perdidas.push(`volta ${voltas}: ${a.nome} e ${b.nome}`);
  }
  fio.corta();
  voltas++;
}
// No fim, todos se ligam e têm tudo.
for (let i = 0; i < nos.length; i++) for (let j = i + 1; j < nos.length; j++) liga(nos[i]!, nos[j]!);
const juntos = await ate(async () => { for (const n of nos) if ((await n.estado()).ds.messages.size !== escritas || n.base.view.signedLength !== n.base.view.length) return false; return true; }, 15_000, 20);
tempos.sort((x, y) => x - y);
console.log(JSON.stringify({ ensaio: 'reconecta', semente, voltas, escritas, perdidas, 'chega p50 ms': Math.round(tempos[tempos.length >> 1] ?? -1), 'p99 ms': Math.round(tempos[Math.floor(tempos.length * 0.99)] ?? -1), 'pior ms': Math.round(tempos.at(-1) ?? -1), juntos, erros: nos.flatMap((n) => n.erros) }));
rmSync(pasta, { recursive: true, force: true });
process.exit(perdidas.length > 0 || !juntos ? 1 : 0);
