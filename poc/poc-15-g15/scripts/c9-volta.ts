// Ataque 2, o outro lado — o limite contra a enchente atrapalha gente honesta?
//   node scripts/c9-volta.ts <pasta> <viagem|sozinho> <com|sem> [mensagens]
// viagem: alguém fica fora enquanto quem não é de confiança escreve muito; na volta, quanto leva para alcançar?
// sozinho: quem não é de confiança escreve muito sem conexão e volta; quanto disso os outros já veem?
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import Corestore from 'corestore';
import { COTA } from '../src/cota.ts';
import { No } from '../src/no.ts';
import { ate, dorme, liga, type Fio } from '../src/rede.ts';
import { TAG } from '../src/passo.ts';

const [pasta, modo, limite, quantas] = [process.argv[2]!, process.argv[3]!, process.argv[4]!, Number(process.argv[5] ?? 2000)];
rmSync(pasta, { recursive: true, force: true });
// Na viagem, as mensagens são dias de conversa. Para quem ficou, a folga encheu muitas vezes no caminho; só
// quem volta recebe tudo de uma vez, com a cota de verdade.
const dias = { ...COTA, porMinuto: 1e10 };
const abre = (nome: string, chave: Buffer | null): Promise<No> => No.abre(new Corestore(join(pasta, nome)), { nome, chave, ack: 1000, rapido: true, ...(limite === 'com' ? { cota: modo === 'viagem' && nome !== 'duda' ? dias : COTA } : {}) });
const ana = await abre('ana', null);
await ana.cria();
const convite = await ana.convida('g');
const nos = [ana];
const fios: Fio[] = [];
for (const nome of ['bia', 'caio', 'duda', 'eva', 'fabi']) {
  const n = await abre(nome, ana.chave);
  for (const x of nos) fios.push(liga(x, n, () => 10));
  await ana.recebe(await n.pedido(convite));
  if (!(await ate(async () => { await n.base.update(); return n.base.writable; }, 20_000))) throw new Error(`${nome} não entrou`);
  nos.push(n);
}
const [, , , duda, , fabi] = nos as [No, No, No, No, No, No];
await fabi.hora();
await ate(async () => { for (const n of nos) if (!(await n.estado()).escritores.get(fabi.writer)?.escreveu) return false; return true; }, 8000);
const sai = modo === 'viagem' ? duda : fabi;
fios.filter((f) => f.a === sai || f.b === sai).forEach((f) => f.corta());
const e = await fabi.estado();
const canal = [...e.ds.channels][0]![0];
// Mensagens curtas, como as de uma conversa. Num lote só, para o ensaio não levar horas.
const lote = 50;
const base = await fabi.estado();
for (let i = 0; i < quantas; i += lote) {
  const vs: Buffer[] = [];
  for (let j = 0; j < lote; j++) {
    const { env } = fabi.op(base, 'message.send', { channelId: canal, content: `mensagem ${i + j} de quem fala bastante`, mentions: [] } as never);
    vs.push(Buffer.concat([Buffer.from([TAG.op]), env]));
  }
  await fabi.base.append(vs);
  // Quem está conectado acompanha: a conversa é em tempo real, não uma enchente.
  if (modo === 'viagem') await dorme(5);
}
const alvo = fabi.base.local.length as number;
const outros = nos.filter((n) => n !== sai && n !== fabi);
const tem = (n: No): number => n.base.activeWriters.get(Buffer.from(fabi.writer, 'hex'))?.length ?? 0;
const acompanharam = modo === 'viagem' ? await ate(() => outros.every((n) => tem(n) >= alvo), 40_000, 50) : null;
if (modo === 'viagem') { for (const n of outros) await n.manda('resposta'); await dorme(1500); }
const t = performance.now();
for (const n of nos) if (n !== sai) fios.push(liga(n, sai, () => 10));
const veem = modo === 'viagem' ? [sai] : outros;
const chegou = await ate(() => veem.every((n) => tem(n) >= alvo), 30_000, 20);
const levou = Math.round(performance.now() - t);
// A conversa dos outros não pode parar por causa disso.
const t1 = performance.now();
const id = await ana.manda('e aí');
const conversa = await ate(async () => { for (const n of outros) if (!(await n.estado()).ds.messages.has(id)) return false; return true; }, 15_000, 10);
console.log(JSON.stringify({ ataque: '2, gente honesta', modo, limite, mensagens: quantas, 'os presentes acompanharam': acompanharam, 'alcançou': chegou, 'ms': levou, 'registros vistos': veem.map(tem), de: alvo, 'conversa segue (ms)': conversa ? Math.round(performance.now() - t1) : 'não' }));
rmSync(pasta, { recursive: true, force: true });
process.exit(0);
