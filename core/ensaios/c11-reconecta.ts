// A conexão cai e volta sem parar, e cada um escreve logo ao reconectar. Toda mensagem tem de chegar, sem que ninguém
// precise escrever outra para "empurrar". Roda sozinho: com a máquina ocupada, o instante que interessa se perde.
//   node ensaios/c11-reconecta.ts <pasta> <semente> <segundos> [gente-nova]
//
// Com `gente-nova`, quem volta só encontra alguém que entrou na ausência, enquanto os outros escrevem.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import Corestore from 'corestore';
import { No } from './apoio/no.ts';
import { ate, dorme, liga, sorteio, type Fio } from './apoio/rede.ts';

const [pasta, semente, seg, modo] = [process.argv[2]!, Number(process.argv[3] ?? 1), Number(process.argv[4] ?? 30), process.argv[5] ?? ''];
rmSync(pasta, { recursive: true, force: true });
const r = sorteio(semente);
const abre = (nome: string, chave: Buffer | null): Promise<No> => No.abre(join(pasta, nome), { nome, chave, ack: 200 });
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
const tem = (n: No, id: string): boolean => n.base.ultimo.ds.messages.has(id);
/** O que cada ponta sabe dos registros em que as duas diferem. */
function conta(n: No, outro: No): void {
  const b = n.base;
  console.error(`${n.nome} h=${b.h} fila=${b.fila.length} ordem=${b.length}/${b.n} registro=${b.writer.slice(0, 4)} guardas=${b.guardas.length}`);
  for (const r of b.regs.values()) {
    const o = outro.base.regs.get(r.w);
    if (o !== undefined && o.lidos === r.lidos && r.pronto === o.pronto) continue;
    console.error(`  ${r.w.slice(0, 4)} inicio=${r.inicio} pronto=${r.pronto} lidos=${r.lidos} core=${r.core.length} contíguo=${r.core.contiguousLength} conhecido=${r.conhecido} alvo=${r.alvo} pedidoEm=${r.pedidoEm} baixa=${r.baixa?.fim} andou=${JSON.stringify(r.andou)} agora=${performance.now()}`);
    for (const v of b.vizinhos) console.error(`     ${v.deQuem.slice(0, 4)} apres=${v.apresentei} tem=${v.tem.get(r.w)?.[0]} mudou=${v.mudou.has(r.w)} pedi=${v.pedi.get(r.w)} peers=${r.core.core.replicator.peers.map((p: any) => `mux=${p.protomux === v.mux} rem=${p.remoteLength}/${p.remoteContiguousLength} fork=${p.remoteFork} abriu=${p.remoteOpened} pausa=${p.paused} voo=${p.inflight} can=${p.remoteCanUpgrade}/${p.canUpgrade} sobe=${p.remoteUploading}/${p.remoteDownloading} sync=${p.syncsProcessing} fechado=${p.channel.closed}`).join(' ; ')} reps=${(r.core.core.replicator as any)._inflight?.idle} upg=${(r.core.core.replicator as any)._upgrade !== null}`);
  }
}
const tempos: number[] = [];
let [voltas, escritas] = [0, 0];
const perdidas: string[] = [];
const fim = Date.now() + seg * 1000;
while (modo === 'gente-nova' && Date.now() < fim && perdidas.length === 0) {
  // Alguém entra por meio da Ana, e o Caio, que não o conhece, volta falando só com essa pessoa.
  const nova = await abre(`nova-${voltas}`, ana.chave);
  nos.push(nova);
  const daAna = liga(ana, nova);
  await ana.recebe(await nova.pedido(convite));
  if (!(await ate(async () => { await nova.base.update(); return nova.base.writable; }, 8000))) throw new Error('não entrou');
  if (r() < 0.5) await ate(() => nova.base.h > 0 && nova.view.signedLength === nova.view.length, 8000);
  const fio = liga(nova, nos[2]!);
  await Promise.all(Array.from({ length: 2 + Math.floor(r() * 8) }, async (_, k) => {
    await dorme(r() * (r() < 0.5 ? 60 : 3000));
    const id = await [ana, nova][k % 2]!.manda(`oi ${++escritas}`);
    const t = performance.now();
    if (await ate(() => nos[2]!.base.ultimo.ds.messages.has(id), 12_000, 1)) tempos.push(performance.now() - t);
    else { perdidas.push(`volta ${voltas}`); if (process.env['DIZ']) { conta(nos[2]!, nova); conta(nova, nos[2]!); } }
  }));
  fio.corta(); daAna.corta();
  voltas++;
}
while (modo === '' && Date.now() < fim && perdidas.length === 0) {
  // Dois se ligam. Um escreve antes, durante ou logo depois da apresentação; às vezes os dois.
  const a = nos[Math.floor(r() * nos.length)]!;
  const b = nos.filter((x) => x !== a)[Math.floor(r() * 3)]!;
  const fio: Fio = r() < 0.5 ? liga(a, b) : liga(a, b, () => r() * 3);
  const quem = r() < 0.7 ? [a] : [a, b];
  const ids = await Promise.all(quem.map(async (x) => { await dorme(r() * 12); const t = performance.now(); return { id: await x.manda(`oi ${++escritas}`), t }; }));
  for (const { id, t } of ids) {
    if (await ate(() => tem(a, id) && tem(b, id), 12_000, 1)) tempos.push(performance.now() - t);
    else { perdidas.push(`volta ${voltas}: ${a.nome} e ${b.nome}`); if (process.env['DIZ']) { console.error(`falta em ${tem(a, id) ? b.nome : a.nome}`); conta(a, b); conta(b, a); } }
  }
  fio.corta();
  voltas++;
}
// No fim, todos se ligam e têm tudo.
for (let i = 0; i < nos.length; i++) for (let j = i + 1; j < nos.length; j++) liga(nos[i]!, nos[j]!);
const emDia = (n: No): boolean => n.base.ultimo.ds.messages.size === escritas && n.view.signedLength === n.view.length;
const t0 = performance.now();
const juntos = await ate(() => nos.every(emDia), 15_000, 20);
const juntosEm = Math.round(performance.now() - t0);
if (!juntos && process.env['DIZ']) for (const n of nos) console.error(`${n.nome} ${emDia(n) ? 'em dia' : 'NÃO'} h=${n.base.h} topo=${n.base.topo.slice(0, 6)} mensagens=${n.base.ultimo.ds.messages.size}/${escritas} ordem=${n.view.signedLength}/${n.view.length} fila=${n.base.fila.length} escreve=${n.base.writable} pedido=${n.base.pedido !== null} guardas=${n.base.guardas.map((g) => nos.find((x) => x.id === g)?.nome).join()} vizinhos=${[...n.base.vizinhos].map((v) => `${nos.find((x) => x.id === v.deQuem)?.nome}${v.trocando ? '' : '(não troca)'}${v.reservado ? '(estranho)' : ''}${v.h === n.base.h && v.topo === n.base.topo ? '' : `(diz h=${v.h} ${v.topo.slice(0, 6)}${v.ocupado ? ' ocupado' : ''} excesso=${v.excesso} julgado=${v.julgado.ate - Date.now()})`}`).join()}`);
tempos.sort((x, y) => x - y);
const religou = nos.reduce((s, n) => s + (n.base.fatos['religou um registro parado'] ?? 0), 0);
console.log(JSON.stringify({ ensaio: 'reconecta', semente, voltas, escritas, perdidas, 'chega p50 ms': Math.round(tempos[tempos.length >> 1] ?? -1), 'p99 ms': Math.round(tempos[Math.floor(tempos.length * 0.99)] ?? -1), 'pior ms': Math.round(tempos.at(-1) ?? -1), juntos, juntosEm, religou, erros: nos.flatMap((n) => n.erros) }));
rmSync(pasta, { recursive: true, force: true });
process.exit(perdidas.length > 0 || !juntos ? 1 : 0);
