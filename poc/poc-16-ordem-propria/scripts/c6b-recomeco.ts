// Critério 6, segunda parte — a maioria dos guardiões sumiu de vez. Quem ficou recomeça sem ela?
//   node scripts/c6b-recomeco.ts <pasta> <simples|dois-ao-mesmo-tempo|volta-com-novidade>
//
// Cinco pessoas, todas guardiãs. Três somem; as duas que ficam recomeçam; as três voltam.
import { rmSync } from 'node:fs';
import { Computador, Enlace } from '../src/computador.ts';
import { ate, dorme } from '../src/rede.ts';
import { resumo } from '../src/dump.ts';

const [pasta, modo] = [process.argv[2]!, process.argv[3]!];
rmSync(pasta, { recursive: true, force: true });
let adianta = 0;
const abre = (nome: string, chave: Buffer | null): Promise<Computador> => Computador.abre(pasta, { nome, chave, ack: 40, agora: () => Date.now() + adianta }, { sumido: 1200, travado: 300, aviso: 60 });
const firmes = (v: Computador[], ms = 10_000): Promise<boolean> => ate(async () => {
  const rs = new Set<string>();
  for (const x of v) { rs.add(resumo(await x.no.estado())); if (x.no.base.signedLength !== x.no.base.length) return false; }
  return rs.size === 1;
}, ms, 40);
const ana = await abre('ana', null);
await ana.no.cria();
const convite = await ana.no.convida('g');
const nos = [ana];
for (const nome of ['bia', 'caio', 'duda', 'eva']) {
  const x = await abre(nome, ana.no.chave);
  for (const y of nos) new Enlace(y, x);
  await ana.no.recebe(await x.no.pedido(convite));
  await ate(async () => { await x.no.base.update(); return x.no.base.writable; }, 8000);
  nos.push(x);
}
for (let i = 0; i < 6 && ana.no.guardas().length < 5; i++) { adianta += 2 * 3_600_000; for (const x of nos) await x.no.hora(); await firmes(nos); }
const [, bia, caio, duda, eva] = nos as [Computador, Computador, Computador, Computador, Computador];
const saida: Record<string, unknown> = { 'cinco guardiões confirmam': ana.no.guardas().length === 5 && (await firmes(nos)) };
const [somem, ficam] = [[ana, bia, caio], [duda, eva]];
for (const e of new Set(nos.flatMap((x) => [...x.enlaces]))) if (somem.includes(e.a) || somem.includes(e.b)) e.corta();
const textos = ['duda sem eles', 'eva sem eles'];
// Antes de sumir de vez, dois dos três ainda conversam entre si. Sem a maioria, nada disso é confirmado.
if (modo === 'volta-com-novidade') { new Enlace(ana, bia); await ana.manda('ana à parte'); await bia.manda('bia à parte'); textos.push('ana à parte', 'bia à parte'); }
const antes = duda.no.base.h;
await Promise.all([duda.manda('duda sem eles'), modo === 'dois-ao-mesmo-tempo' ? eva.manda('eva sem eles') : dorme(500).then(() => eva.manda('eva sem eles'))]);
saida['sem a maioria, para de confirmar'] = duda.no.base.h === antes;
saida['recomeçou e voltou a confirmar'] = (await ate(() => ficam.every((x) => x.no.guardas().every((g) => !somem.some((y) => y.no.id === g))), 10_000, 40)) && (await firmes(ficam));
for (const x of somem) for (const y of nos) if (x !== y && ![...x.enlaces].some((e) => e.a === y || e.b === y)) new Enlace(x, y);
for (const x of nos) { await x.manda(`${x.nome} de volta`); textos.push(`${x.nome} de volta`); }
saida['os antigos voltam na mesma ordem'] = await firmes(nos);
const e = await caio.no.estado();
const tem = [...e.ds.messages.keys()].length;
saida['está tudo lá'] = tem === textos.length;
saida['erros'] = nos.flatMap((x) => x.no.erros);
if (Object.values(saida).includes(false)) for (const x of nos) console.error(x.situacao());
console.log(JSON.stringify({ criterio: '6b', modo, saida }));
for (const x of nos) await x.fecha();
rmSync(pasta, { recursive: true, force: true });
process.exit(0);
