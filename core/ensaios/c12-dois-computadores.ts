// A mesma conta em dois computadores: alguém restaurou o backup e continuou usando os dois. Só um segue escrevendo, e
// tudo o que foi escrito nos dois tem de aparecer uma vez, para todos. O grupo se separa e se junta no meio da troca,
// os dois continuam escrevendo enquanto conseguem, e cada um demora um tempo sorteado para reagir.
//   node ensaios/c12-dois-computadores.ts <pasta> <semente> <rodadas>
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Computador, Enlace } from './apoio/computador.ts';
import { resumo } from './apoio/resumo.ts';
import { ate, dorme, sorteio } from './apoio/rede.ts';
import { KINDS, decodeEnvelope, decodeOp, decodePayload, sequenceScopeKey } from '../src/l1/opCodec/index.ts';
import { entityId } from '../src/l1/idgen/index.ts';
import { TAG } from '../src/l1/ordem/index.ts';

const [pasta, ini, qtd] = [process.argv[2]!, Number(process.argv[3] ?? 1), Number(process.argv[4] ?? 1)];
async function textos(n: Computador): Promise<string[]> {
  const e = await n.no.estado();
  const r: string[] = [];
  const vistas = new Set<string>();
  for (let i = 0; i < n.no.view.length; i++) {
    const v = ((await n.no.view.get(i)) as Buffer).subarray(32);
    if (v[0] !== TAG.op) continue;
    const op = decodeOp(decodeEnvelope(v.subarray(1))!.op)!;
    // A ordem guarda também o que a regra recusou, inclusive a mesma ação gravada outra vez. Só conta o que a pessoa vê.
    if (op.kind !== KINDS['message.send']) continue;
    const id = entityId('message', n.no.chave, Buffer.from(op.author), op.authorSeq, sequenceScopeKey(op.sequenceScope));
    if (vistas.has(id) || !e.ds.messages.has(id)) continue;
    vistas.add(id);
    r.push(decodePayload('message.send', op.payload)!.content);
  }
  return r;
}
let abertos: Computador[] = [];
async function rodada(semente: number): Promise<Record<string, unknown>> {
  const r = sorteio(semente);
  const dirR = join(pasta, `r${semente}`);
  const abre = (nome: string, chave: Buffer | null, dir = nome): Promise<Computador> => Computador.abre(dirR, { nome, chave, ack: 40 }, {}, false, dir).then((c) => { abertos.push(c); return c; });
  const ana = await abre('ana', null);
  await ana.no.cria();
  const convite = await ana.no.convida('g');
  const nos = [ana];
  let fios: Enlace[] = [];
  for (const nome of ['bia', 'caio', 'duda']) {
    const x = await abre(nome, ana.no.chave);
    for (const y of nos) fios.push(new Enlace(y, x));
    await ate(() => x.vizinhos > 0, 4000);
    await ana.no.recebe(await x.no.pedido(convite));
    if (!(await ate(async () => { await x.no.base.update(); return x.no.base.writable; }, 8000))) return { semente, falha: `${nome} não entrou` };
    nos.push(x);
  }
  const firmes = (v: Computador[]) => ate(async () => {
    const rs = new Set<string>();
    for (const x of v) { if (x.trocando || x.no.view.signedLength !== x.no.view.length) return false; rs.add(resumo(await x.no.estado())); }
    return rs.size === 1;
  }, 20_000, 40);
  if (!(await firmes(nos))) return { semente, falha: 'não assentou antes' };
  const alvo = nos[Math.floor(r() * nos.length)]!;
  await alvo.fecha();
  cpSync(join(dirR, alvo.nome), join(dirR, `${alvo.nome}-copia`), { recursive: true });
  let c1 = await abre(alvo.nome, ana.no.chave);
  let c2 = await abre(alvo.nome, ana.no.chave, `${alvo.nome}-copia`);
  const outros = nos.filter((x) => x !== alvo);
  const t0 = performance.now();
  // Reage tarde: é o que acontece num computador ocupado, e decide qual dos dois fica.
  const atrasa = (c: Computador): void => { if (r() < 0.6) { const p = c.no.base.proprio; const faz = p.cuida.bind(p); const quando = performance.now() + r() * (r() < 0.6 ? 600 : 4000); p.cuida = async () => { if (performance.now() >= quando) await faz(); }; } };
  atrasa(c1); atrasa(c2);
  const lado = new Map<Computador, number>([[c1, 1], [c2, 2]]);
  outros.forEach((x, i) => lado.set(x, i === 0 ? 1 : i === 1 ? 2 : 1 + Math.floor(r() * 2)));
  let todos = [...outros, c1, c2];
  const separa = (): void => { fios.forEach((f) => f.corta()); fios = []; for (let i = 0; i < todos.length; i++) for (let j = i + 1; j < todos.length; j++) if (lado.get(todos[i]!) === lado.get(todos[j]!)) fios.push(new Enlace(todos[i]!, todos[j]!)); };
  const junta = (): void => { for (let i = 0; i < todos.length; i++) for (let j = i + 1; j < todos.length; j++) if (!fios.some((f) => f.vivo && [f.a, f.b].includes(todos[i]!) && [f.a, f.b].includes(todos[j]!))) fios.push(new Enlace(todos[i]!, todos[j]!)); };
  const aceitas: string[] = [];
  let escrevendo = true;
  let reaberturas = 0;
  /** O app fecha, às vezes no meio de uma gravação, e volta. */
  const reabre = async (qual: 1 | 2): Promise<void> => {
    const velho = qual === 1 ? c1 : c2;
    await velho.fecha();
    await dorme(r() * 300);
    const novo = await abre(alvo.nome, ana.no.chave, qual === 1 ? alvo.nome : `${alvo.nome}-copia`);
    atrasa(novo);
    lado.set(novo, qual);
    todos = todos.map((x) => (x === velho ? novo : x));
    if (qual === 1) c1 = novo; else c2 = novo;
    reaberturas++;
  };
  const escreve = async (qual: () => Computador, nome: string): Promise<void> => {
    for (let i = 0; escrevendo && !qual().parado; i++) {
      const x = qual(); const m = `${nome} ${i}`; try { await x.manda(m); aceitas.push(m); } catch { /* recusada: a pessoa vê o erro */ } await dorme(60 + r() * 500); }
  };
  separa();
  const escritas = [escreve(() => c1, 'um'), escreve(() => c2, 'dois'), ...outros.map((x) => escreve(() => x, x.nome))];
  await dorme(200 + r() * 500);
  const voltas = Math.floor(r() * 4);
  for (let i = 0; i < voltas; i++) { junta(); await dorme(60 + r() * 900); separa(); await dorme(200 + r() * 1200); if (r() < 0.3) { await reabre(r() < 0.5 ? 1 : 2); separa(); } }
  junta();
  for (let k = r() < 0.5 ? 1 + Math.floor(r() * 3) : 0; k > 0; k--) { await dorme(r() * 900); await reabre(r() < 0.5 ? 1 : 2); junta(); }
  await dorme(300 + r() * 2500);
  escrevendo = false;
  await Promise.all(escritas);
  const emDia = await ate(async () => {
    if ([c1, c2].filter((x) => x.parado).length !== 1) return false;
    return todos.every((x) => x.no.base.proprio.emDia && !x.trocando);
  }, 20_000, 40);
  const bem = await firmes(todos.filter((x) => !x.parado));
  const ts = await Promise.all(outros.map(textos));
  const vezes = (v: string[], m: string): number => v.filter((x) => x === m).length;
  const perdidas = aceitas.filter((m) => ts.some((v) => vezes(v, m) === 0));
  const repetidas = aceitas.filter((m) => ts.some((v) => vezes(v, m) > 1));
  const fatos: Record<string, number> = {};
  for (const x of [c1, c2]) for (const [k, v] of Object.entries(x.fatos)) fatos[k] = (fatos[k] ?? 0) + v;
  const s = { semente, alvo: alvo.nome, voltas, reaberturas, ms: Math.round(performance.now() - t0), aceitas: aceitas.length, 'da conta repetida': aceitas.filter((m) => /^(um|dois) /.test(m)).length, 'em dia': emDia, juntos: bem, perdidas, repetidas, erros: [...new Set(todos.flatMap((x) => x.no.erros))], fatos, falhou: !emDia || !bem || todos.some((x) => x.no.erros.length > 0) || perdidas.length + repetidas.length > 0 };
  if (s.falhou && process.env['DIZ']) for (const x of todos) console.error(`   ${x.situacao()}`);
  return s;
}
let ruim = false;
for (let s = ini; s < ini + qtd; s++) {
  const x = await Promise.race([rodada(s), dorme(70_000).then(() => ({ semente: s, falhou: true, falha: 'não terminou em 70 s' }))]).catch((e: Error) => ({ semente: s, falhou: true, falha: e.stack?.split('\n').slice(0, 6).join(' | ') })) as Record<string, unknown>;
  if (x['falhou'] === true || x['falha'] !== undefined) ruim = true;
  for (const c of abertos) if (!c.fechado) await c.fecha().catch(() => {});
  abertos = [];
  rmSync(join(pasta, `r${s}`), { recursive: true, force: true });
  console.log(JSON.stringify(x));
}
process.exit(ruim ? 1 : 0);
