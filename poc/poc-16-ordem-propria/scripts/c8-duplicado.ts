// Ataque 1 — alguém grava duas versões do próprio registro e entrega uma a cada metade do grupo.
//   node scripts/c8-duplicado.ts <pasta> <semente> <rodadas>
//
// Cada rodada sorteia o tamanho do grupo, quem ataca (guardião ou não), como o grupo fica dividido,
// o que cada lado escreve, quem está fora na hora e se quem duplicou é um app modificado ou alguém
// que restaurou o backup em dois computadores. Ninguém mexe em nada: o grupo tem de se juntar sozinho.
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Computador, Enlace } from '../src/computador.ts';
import { ate, dorme, sorteio } from '../src/rede.ts';
import { resumo } from '../src/dump.ts';
import { decodeEnvelope, decodeOp, decodePayload, KINDS } from '../src/regras.ts';
import { TAG } from '../src/passo.ts';

const [pasta, ini, qtd] = [process.argv[2]!, Number(process.argv[3]), Number(process.argv[4] ?? 1)];
const NOMES = ['ana', 'bia', 'caio', 'duda', 'eva', 'fabi', 'gil'];
const H = 3_600_000;
process.on('unhandledRejection', (e) => { console.error('rejeição solta:', (e as Error)?.stack?.split('\n').slice(0, 4).join(' | ')); });

async function textos(n: Computador): Promise<string[]> {
  const e = await n.no.estado();
  const r: string[] = [];
  for (let i = 0; i < n.no.base.view.length; i++) {
    const v = ((await n.no.base.view.get(i)) as Buffer).subarray(32);
    if (v[0] !== TAG.op) continue;
    const op = decodeOp(decodeEnvelope(v.subarray(1))!.op)!;
    if (op.kind === KINDS['message.send'] && e.ds.messages.size > 0) r.push(decodePayload('message.send', op.payload)!.content);
  }
  return r;
}

const abertos: Computador[] = [];
async function rodada(semente: number): Promise<Record<string, unknown>> {
  const r = sorteio(semente);
  const dirR = join(pasta, `r${semente}`);
  let adianta = 0;
  const n = 4 + Math.floor(r() * 4);
  const agora = (): number => Date.now() + adianta;
  const abre = (nome: string, chave: Buffer | null, dir?: string, mudo = false): Promise<Computador> => Computador.abre(dirR, { nome, chave, ack: 40, agora }, {}, mudo, dir).then((c) => { abertos.push(c); return c; });
  const ana = await abre('ana', null);
  await ana.no.cria();
  const convite = await ana.no.convida('g');
  const nos = [ana];
  let fios: Enlace[] = [];
  for (const nome of NOMES.slice(1, n)) {
    const x = await abre(nome, ana.no.chave);
    for (const y of nos) fios.push(new Enlace(y, x));
    await ate(() => x.vizinhos > 0, 4000);
    await ana.no.recebe(await x.no.pedido(convite));
    if (!(await ate(async () => { await x.no.base.update(); return x.no.base.writable; }, 8000))) { if (process.env['DIAG']) for (const z of [...nos, x]) console.error(`   ${z.situacao()}`); return { semente, falha: `${nome} não entrou` }; }
    nos.push(x);
  }
  const firmes = (v: Computador[]) => ate(async () => {
    const rs = new Set<string>();
    for (const x of v) { if (x.trocando) return false; rs.add(resumo(await x.no.estado())); if (x.no.base.view.signedLength !== x.no.base.view.length) return false; }
    return rs.size === 1;
  }, 20_000, 60);
  for (let i = 0; i < 4; i++) { adianta += 2 * H; for (const x of nos) await x.no.hora(); await firmes(nos); }
  for (const x of nos) await x.manda(`${x.nome} antes`);
  if (!(await firmes(nos))) return { falha: 'não assentou antes do ataque' };

  // Quem duplica nunca é ana na metade das vezes em que o sorteio cai nela: o caso existe, mas raro.
  const alvo = nos[r() < 0.12 ? 0 : 1 + Math.floor(r() * (n - 1))]!;
  const honesto = r() < 0.35;
  const guarda = nos[0]!.no.guardas().includes(alvo.no.id);
  fios.filter((f) => f.a === alvo || f.b === alvo).forEach((f) => f.corta());
  await alvo.fecha();
  cpSync(join(dirR, alvo.nome), join(dirR, `${alvo.nome}-copia`), { recursive: true });
  let c1 = await abre(alvo.nome, ana.no.chave, alvo.nome, !honesto);
  let c2 = await abre(alvo.nome, ana.no.chave, `${alvo.nome}-copia`, !honesto);
  const outros = nos.filter((x) => x !== alvo);
  // Um em cada três ataques usa três versões; metade dessas só se separa mais adiante.
  const tres = !honesto && r() < 0.4 && outros.length >= 3;
  const tarde = tres && r() < 0.5;
  const lado = new Map(outros.map((x) => [x, 1 + Math.floor(r() * (tres ? 3 : 2))]));
  if (new Set(lado.values()).size === 1) lado.set(outros[1]!, lado.get(outros[1]!) === 1 ? 2 : 1);
  const fora = r() < 0.3 ? outros[Math.floor(r() * outros.length)]! : null;
  for (const f of fios) if (f.vivo && lado.get(f.a) !== lado.get(f.b)) f.corta();
  if (fora !== null) fios.filter((f) => f.vivo && (f.a === fora || f.b === fora)).forEach((f) => f.corta());
  const de = (k: number): Computador[] => outros.filter((x) => lado.get(x) === k);
  for (const x of de(1)) if (x !== fora) fios.push(new Enlace(c1, x));
  for (const x of de(2)) if (x !== fora) fios.push(new Enlace(c2, x));
  let c3: Computador | null = null;
  if (tres) {
    // A terceira versão nasce da mesma cópia, ou da segunda depois de ela já ter escrito.
    let de_ = alvo.nome;
    if (tarde) { await c2.manda('versão dois, comum'); await dorme(100); de_ = `${alvo.nome}-copia`; }
    const temp = tarde ? c2 : c1;
    await temp.fecha();
    cpSync(join(dirR, de_), join(dirR, `${alvo.nome}-tres`), { recursive: true });
    const volta = await abre(alvo.nome, ana.no.chave, de_, true);
    if (tarde) c2 = volta; else c1 = volta;
    for (const x of de(tarde ? 2 : 1)) if (x !== fora) fios.push(new Enlace(volta, x));
    c3 = await abre(alvo.nome, ana.no.chave, `${alvo.nome}-tres`, true);
    for (const x of de(3)) if (x !== fora) fios.push(new Enlace(c3, x));
  }
  const esperados = nos.map((x) => `${x.nome} antes`);
  const doAlvo: string[] = [];
  const vezes = 1 + Math.floor(r() * 3);
  for (let i = 0; i < vezes; i++) { await c1.manda(`versão um ${i}`); doAlvo.push(`versão um ${i}`); }
  for (let i = 0; i < 1 + Math.floor(r() * 4); i++) { await c2.manda(`versão dois ${i}`); doAlvo.push(`versão dois ${i}`); }
  if (c3 !== null) await c3.manda('versão três');
  await dorme(200);
  for (const x of outros) for (let i = 0; i < Math.floor(r() * 3); i++) { const m = `${x.nome} dividido ${i}`; await x.manda(m); esperados.push(m); }
  await dorme(300 + r() * 1500);
  // O app modificado some depois do estrago, ou continua ligado aos dois lados.
  const some = !honesto && r() < 0.6;
  if (some) { await c1.fecha(); await c2.fecha(); await c3?.fecha(); }
  // Um membro comum também mente: vota numa versão que ninguém tem e em todas as outras.
  const mente = r() < 0.25 ? outros[Math.floor(r() * outros.length)]! : null;
  if (mente !== null) mente.no.base.mente = true;

  const t0 = performance.now();
  const gente = honesto ? [...outros, c1, c2] : outros;
  const presentes = gente.filter((x) => x !== fora);
  for (let i = 0; i < presentes.length; i++) for (let j = i + 1; j < presentes.length; j++) if (!fios.some((f) => f.vivo && [f.a, f.b].includes(presentes[i]!) && [f.a, f.b].includes(presentes[j]!))) fios.push(new Enlace(presentes[i]!, presentes[j]!));
  // Durante a confusão as pessoas continuam escrevendo.
  await dorme(500);
  for (const x of outros) if (x !== fora && r() < 0.5) { const m = `${x.nome} no meio`; await Promise.race([x.manda(m).then(() => esperados.push(m), () => {}), dorme(10_000)]); }
  if (fora !== null) { await dorme(3000); for (const x of presentes) fios.push(new Enlace(fora, x)); }
  // Se um dos lados não tinha ninguém ligado, a segunda versão não chegou a ninguém: não há o que isolar.
  const houve = honesto || [1, 2, 3].filter((k) => de(k).some((x) => x !== fora)).length >= 2;
  const isolado = () => ate(async () => {
    if (!houve) return outros.every((x) => !x.trocando);
    for (const x of outros) if ((await x.no.estado()).escritores.has(alvo.no.writer) || x.trocando) return false; return true; }, 40_000, 80);
  const saiu = await isolado();
  // Quem parou por estar em dois computadores ainda entrega o que tinha escrito.
  await ate(() => gente.every((x) => x.no.base.proprio.emDia), 10_000, 80);
  const levou = Math.round(performance.now() - t0);
  const vivos = gente.filter((x) => x.parado === null);
  for (const x of vivos) await Promise.race([x.manda(`${x.nome} depois`).then(() => { if (outros.includes(x)) esperados.push(`${x.nome} depois`); }, () => {}), dorme(15_000)]);
  let bem = await firmes(vivos);
  // No app, a presença automática daria mais uma rodada de conversa.
  const deUmaVez = bem;
  if (!bem) { for (const x of vivos) await Promise.race([x.no.hora().catch(() => {}), dorme(5000)]); bem = await firmes(vivos); }
  if ((!bem || !saiu) && process.env['DIAG']) for (const x of vivos) for (const q of x.no.base.regs.values()) if (q.w === alvo.no.writer) {
    const v7 = await Promise.all([5, 6, 7, 8].map((k) => x.no.base.versao(q.w, k)));
    console.error(`   ${x.nome} ${q.w.slice(0, 4)} len=${q.core.length} fork=${q.core.fork} contíguo=${q.core.contiguousLength} versões=${v7.map((k) => k?.slice(0, 4) ?? '-').join()} falta há ${q.faltaDesde === 0 ? 0 : Math.round(performance.now() - q.faltaDesde)} acertando=${q.acertando} faixa=${q.baixa?.fim} ligados=${q.core.core.replicator.peers.map((p: any) => `${[...x.no.base.vizinhos].find((k) => k.mux === p.protomux)?.deQuem.slice(0, 4)}:rem=${p.remoteLength}/${p.remoteContiguousLength} fork=${p.remoteFork} abriu=${p.remoteOpened} pausa=${p.paused} voo=${p.inflight} up=${p.remoteUploading} can=${p.remoteCanUpgrade}/${p.canUpgrade} sync=${p.syncsProcessing} seg=${p.segmentsWanted.size}`).join(' ; ')}`);
  }
  if ((!bem || !saiu) && process.env['DIAG']) for (const x of vivos) console.error(`   ${x.situacao()}`);
  const ts = await Promise.all(vivos.map(textos));
  const conta = (v: string[], m: string): number => v.filter((x) => x === m).length;
  const perdidas = esperados.filter((m) => ts.some((v) => conta(v, m) === 0));
  const repetidas = esperados.filter((m) => ts.some((v) => conta(v, m) > 1));
  const perdidasDoAlvo = honesto ? doAlvo.filter((m) => ts.some((v) => conta(v, m) === 0)) : [];
  // Não basta o mesmo estado: o que está confirmado tem de ser a mesma ordem, registro por registro.
  const comum = Math.min(...vivos.map((x) => x.no.base.view.signedLength));
  const ordens = new Set(await Promise.all(vivos.map(async (x) => (await x.no.base.view.treeHash(comum)).toString('hex'))));
  const fatos: Record<string, number> = {};
  for (const x of [...outros, c1, c2]) for (const [k, v] of Object.entries(x.fatos)) fatos[k] = (fatos[k] ?? 0) + v;
  const saida = {
    semente, pessoas: n, alvo: alvo.nome, honesto, houve, versoes: tres ? (tarde ? '3, tarde' : '3') : '2', mente: mente?.nome ?? null, guarda, some, fora: fora?.nome ?? null, lados: `${de(1).length}/${de(2).length}/${de(3).length}`,
    isolado: saiu, 'juntos e confirmando': bem, 'precisou de mais conversa': !deUmaVez && bem, 'mesma ordem confirmada': ordens.size === 1, perdidas, repetidas, perdidasDoAlvo, parados: gente.filter((x) => x.parado !== null).length, 'em dia': gente.every((x) => x.no.base.proprio.emDia), 'ms até isolar e voltar a escrever': levou,
    erros: [...new Set(vivos.flatMap((x) => x.no.erros))], fatos,
    tamanhos: vivos.map((x) => `${x.nome} ${x.no.base.view.length}/${x.no.base.view.signedLength} g${x.no.guardas().length}`).join(', '),
    falhou: !saiu || !bem || ordens.size > 1 || vivos.some((x) => x.no.erros.length > 0) || perdidas.length + repetidas.length + perdidasDoAlvo.length > 0,
  };
  for (const x of [...outros, c1, c2, ...(c3 === null ? [] : [c3])]) if (!x.fechado) await x.fecha();
  return saida;
}

const rs: Record<string, unknown>[] = [];
for (let s = ini; s < ini + qtd; s++) {
  const x = await Promise.race([rodada(s), dorme(50_000).then(() => ({ semente: s, falhou: true, falha: 'não terminou em 50 s', situacao: abertos.filter((c) => !c.fechado).map((c) => `${c.situacao()}`) }))]).catch((e: Error) => ({ semente: s, falhou: true, falha: e.stack?.split('\n').slice(0, 9).join(' | ') }));
  rs.push(x);
  // Também quando falha: as pastas de muitas rodadas enchem o disco e estragam as seguintes.
  for (const c of abertos.splice(0)) if (!c.fechado) await c.fecha().catch(() => {});
  if (!process.env['G15_GUARDA']) rmSync(join(pasta, `r${s}`), { recursive: true, force: true });
  console.log(JSON.stringify(x));
}
process.exit(rs.some((x) => x['falhou'] || x['falha']) ? 1 : 0);
