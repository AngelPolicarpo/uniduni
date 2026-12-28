// Roda todos os critérios e grava out/gate-G15/gate-G15.json.
//   node scripts/run-all.ts            completo (cerca de 45 minutos)
//   POC15_PERFIL=rapido node ...       fumaça, sem gravar o artefato
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, release, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const rapido = process.env['POC15_PERFIL'] === 'rapido';
const trab = mkdtempSync(join(tmpdir(), 'g15-'));
/** `linhas`: os ensaios de ataque escrevem um resultado por rodada. */
type Saida = { codigo: number | null; json: any; linhas: any[]; erro: string; segundos: number };

function roda(script: string, args: (string | number)[], env: Record<string, string> = {}, limiteS = 200): Promise<Saida> {
  return new Promise((ok) => {
    const p = spawn(process.execPath, ['--max-old-space-size=12000', join(aqui, script), ...args.map(String)], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let o = ''; let e = ''; const inicio = performance.now();
    p.stdout.on('data', (d) => { o += d; });
    p.stderr.on('data', (d) => { e += d; });
    const t = setTimeout(() => p.kill('SIGKILL'), limiteS * 1000);
    p.on('close', (codigo) => {
      clearTimeout(t);
      const i = o.indexOf('{');
      let json: any = null;
      try { json = JSON.parse(o.slice(i)); } catch { try { json = JSON.parse(o.trim().split('\n').at(-1)!); } catch { json = { semSaida: true, stderr: e.slice(-400) }; } }
      const linhas = o.split('\n').filter((l) => l.startsWith('{')).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      ok({ codigo, json, linhas, erro: e.slice(-3000), segundos: Math.round((performance.now() - inicio) / 1000) });
    });
  });
}
const passo = async (nome: string, f: () => Promise<unknown>): Promise<unknown> => {
  const t = performance.now();
  const r = await f();
  console.log(`${nome}: ${Math.round((performance.now() - t) / 1000)} s`);
  // Ensaio que quebra deixa a pasta para trás, e o conjunto delas enche o disco.
  for (const d of readdirSync(trab)) rmSync(join(trab, d), { recursive: true, force: true });
  return r;
};
/** Todos os itens verdadeiros e nenhum erro. */
const recomecou = (j: any): boolean => j.saida !== undefined && Object.entries(j.saida).every(([k, v]) => (k === 'erros' ? (v as unknown[]).length === 0 : v === true));
const paralelo = Math.max(2, Math.min(12, cpus().length - 4));
// `G15_SO=c2,c4` repete só esses critérios e mantém os outros do resultado já gravado. Serve quando
// só a medição deles mudou; se `src/` mudou, tem de rodar tudo.
const so = (process.env['G15_SO'] ?? '').split(',').filter(Boolean);
const saida = join(aqui, '..', 'out', 'gate-G15', 'gate-G15.json');
const r: Record<string, unknown> = so.length > 0 ? (JSON.parse(readFileSync(saida, 'utf8')) as { criterios: Record<string, unknown> }).criterios : {};
const vale = (c: string): boolean => so.length === 0 || so.includes(c);

if (vale('c1')) r['c1'] = await passo('1. mesmo estado', async () => {
  const cada = rapido ? 4 : Math.ceil(1000 / paralelo);
  const rs = await Promise.all(Array.from({ length: paralelo }, (_, p) => roda('c1-determinismo.ts', [join(trab, `c1-${p}`), 50_001 + p * cada, cada, 400], { G15_AVISO_MS: '200' }, 460)));
  const conta: Record<string, number> = {};
  for (const x of rs) for (const [k, v] of Object.entries((x.json.conta ?? {}) as Record<string, number>)) conta[k] = k.includes('máx') ? Math.max(conta[k] ?? 0, v) : Math.round(((conta[k] ?? 0) + v) * 10) / 10;
  return { conta, falhas: rs.flatMap((x) => x.json.falhas ?? ['sem saída']) };
});
if (vale('c2')) r['c2'] = await passo('2. nada se perde', async () => (await Promise.all([1, 2, 3, 4].map((s) => roda('c2-quedas.ts', [join(trab, `c2-${s}`), s, rapido ? 6 : 60], { C2_RAPIDO: '1', ...(s > 2 ? { C2_JANELA: '1' } : {}) })))).map((x) => x.json));
const CEN = ['banem-se', 'rebaixado-sem-rede', 'corrida', 'banido-volta', 'falsificar', 'ultima-vaga', 'relogio', 'guardiao-banido', 'volta-no-tempo-e-busca', 'volta-no-tempo-e-escreve', 'copia-da-pasta', 'copia-da-pasta-conserto'];
if (vale('c3')) r['c3'] = await passo('3. segurança', async () => {
  const cenarios = (await Promise.all(CEN.map((c) => roda('c3-seguranca.ts', [join(trab, `c3-${c}`), c], {}, 90)))).map((x) => x.json);
  // A corrida é sorte: repete para saber com que frequência o cargo dado na corrida fica.
  const corridas = await Promise.all(Array.from({ length: 12 }, (_, i) => roda('c3-seguranca.ts', [join(trab, `c3-r${i}`), 'corrida'], {}, 90)));
  return { cenarios, corrida: { vezes: corridas.length, 'o cargo ficou': corridas.filter((x) => x.json.resultado?.['o cargo dado na corrida ficou'] === true).length, 'sem falha': corridas.filter((x) => x.json.falhou === false).length, 'a confirmação precisou de mais um registro': corridas.filter((x) => x.json.resultado?.['a confirmação precisou de mais um registro'] === true).length } };
});
if (vale('c4')) r['c4'] = await passo('4. uso normal', async () => {
  const o: unknown[] = [];
  // Um processo faz o papel de todos: 50 pessoas a 5 por segundo passam do que um processador
  // aguenta. O ritmo alto é medido com menos gente, e o caso saturado fica registrado.
  const casos = rapido ? [[12, 8, 1]] : [[50, 40, 1], [50, 30, 2], [15, 30, 5], [50, 20, 5]];
  for (const [pessoas, seg, ritmo] of casos) o.push((await roda('c4-uso.ts', [join(trab, 'c4'), pessoas!, seg!, ritmo!, 6])).json);
  return o;
});
if (vale('c5')) r['c5'] = await passo('5. volume', async () => {
  const n = rapido ? [2000] : [10_000, 100_000];
  const o: unknown[] = [];
  for (const k of n) o.push((await roda('c5-volume.ts', [join(trab, 'c5'), k, 'rapido'], {}, 500)).json);
  o.push((await roda('c5-volume.ts', [join(trab, 'c5'), n[0]!, 'atual'], {}, 500)).json);
  return o;
});
if (vale('c6')) r['c6'] = await passo('6. guardiões', async () => ({
  regra: (await roda('c6-guardioes.ts', [rapido ? 200 : 2000])).json,
  recomeco: (await Promise.all(['simples', 'dois-ao-mesmo-tempo', 'volta-com-novidade'].flatMap((m) => [1, 2, 3, 4].map((k) => roda('c6b-recomeco.ts', [join(trab, `c6-${m}-${k}`), m]))))).map((x) => x.json),
}));
/** Muitas rodadas sorteadas, em processos separados. Cada falha guarda a semente, para poder repetir. */
const sorteadas = async (script: string, args: (semente: number) => (string | number)[], processos: number, cada: number, env: Record<string, string> = {}): Promise<{ rodadas: number; falhas: unknown[]; linhas: any[] }> => {
  const rs = await Promise.all(Array.from({ length: processos }, (_, i) => roda(script, args(i), env, 580)));
  const linhas = rs.flatMap((x) => x.linhas);
  const ruim = (x: any): boolean => x.falhou === true || x.falha !== undefined || x.ok === false;
  const falhas: unknown[] = linhas.filter(ruim).map((x) => ({ semente: x.semente, falha: String(x.falha ?? '').slice(0, 200) || Object.entries(x).filter(([k, v]) => v === false && k !== 'ok' && k !== 'falhou' && k !== 'honesto' && k !== 'houve').map(([k]) => `não: ${k}`).join('; '), perdidas: x.perdidas, repetidas: x.repetidas, ...(x.terminou === false ? { etapa: x.etapa, dentro: x.dentro, situacao: x.situacao } : {}) }));
  // Um processo que travou ou morreu some da conta das rodadas: sem isto, pareceria que tudo passou.
  rs.forEach((x, i) => { if (x.linhas.length < cada) falhas.push({ semente: `depois de ${x.linhas.at(-1)?.semente ?? `processo ${i}`}`, falha: `parou com ${x.linhas.length} de ${cada} rodadas, código ${x.codigo}, ${x.segundos} s`, erro: x.erro }); });
  return { rodadas: linhas.length, falhas, linhas };
};
if (vale('c8')) r['c8'] = await passo('ataque 1. duas versões do mesmo registro', async () => {
  const x = await sorteadas('c8-duplicado.ts', (i) => [join(trab, `c8-${i}`), 400_000 + i * 100, rapido ? 1 : 25], paralelo, rapido ? 1 : 25);
  const ms = x.linhas.map((y) => y['ms até isolar e refazer'] as number).filter((y) => y > 0).sort((a, b) => a - b);
  const fatos: Record<string, number> = {};
  for (const y of x.linhas) for (const [k, v] of Object.entries((y.fatos ?? {}) as Record<string, number>)) fatos[k] = (fatos[k] ?? 0) + v;
  return { rodadas: x.rodadas, falhas: x.falhas, 'ms até o grupo se juntar': { mediana: ms[ms.length >> 1], pior: ms.at(-1) }, fatos };
});
if (vale('c9')) r['c9'] = await passo('ataque 2. enchente', async () => {
  const o: any[] = [];
  // De dois em dois: aqui se mede atraso, e muitos juntos mediriam o processador.
  const casos = [...['vistos', 'lixo', 'mensagens', 'grandes', 'gigante', 'nada'].map((m) => [m, 'com']), ...(rapido ? [] : ['lixo', 'mensagens', 'grandes'].map((m) => [m, 'sem']))];
  for (let i = 0; i < casos.length; i += 2) o.push(...(await Promise.all(casos.slice(i, i + 2).map(([m, l]) => roda('c9-enchente.ts', [join(trab, `c9-${m}-${l}`), m!, l!, 10])))).map((x) => x.json));
  const volta = await Promise.all([['viagem', 10_000, 'com'], ['viagem', 10_000, 'sem'], ['sozinho', 1000, 'com']].map(([m, q, l]) => roda('c9-volta.ts', [join(trab, `c9v-${m}-${l}`), m!, l!, q!])));
  return { ataque: o, 'gente honesta': volta.map((x) => x.json) };
});
const ATAQUES: [string, number, number][] = [['prova-falsa', 2, 10], ['troca-falsa', 2, 10], ['recomeco-sozinho', 2, 10], ['encurta', 2, 10], ['presenca-falsa', 4, 10], ['recomeco-mentira', 6, 10], ['promessa-presa', 2, 10], ['hora-parada', 2, 10], ['sumidos-mentira', 6, 8], ['propostas-juntas', 4, 10], ['separados', 4, 10], ['partido', 4, 6], ['reabre', 4, 10], ['queda', 10, 8]];
if (vale('c10')) r['c10'] = await passo('ataque 3. contas falsas e recomeço', async () => {
  const o: Record<string, unknown> = {};
  let fila = [...ATAQUES];
  while (fila.length > 0) {
    // Enche os processadores sem passar deles.
    const vez: typeof ATAQUES = []; let n = 0;
    for (const c of fila) if (n === 0 || n + c[1] <= paralelo) { vez.push(c); n += c[1]; }
    fila = fila.filter((c) => !vez.includes(c));
    await Promise.all(vez.map(async ([c, p, q]) => { const { linhas: _, ...x } = await sorteadas('c10-defesas.ts', (i) => [join(trab, `c10-${c}-${i}`), c, 500_000 + i * 100, rapido ? 1 : q], p, rapido ? 1 : q); o[c] = x; }));
  }
  return o;
});
if (vale('defeitos')) r['defeitos'] = await passo('defeitos do Autobase, sem e com os consertos', async () => {
  const vezes = rapido ? 4 : 12;
  const falhou = (x: Saida): boolean => (x.json.falhas ?? ['sem saída']).length > 0;
  const ab2 = async (env: Record<string, string>): Promise<string> => {
    const rs = await Promise.all(Array.from({ length: vezes }, (_, i) => roda('c1-determinismo.ts', [join(trab, `ab2-${i}`), 50_001 + i * 84, rapido ? 2 : 16, 400], { G15_AVISO_MS: '200', ...env })));
    const soma = (f: (x: Saida) => number): number => rs.reduce((s, x) => s + f(x), 0);
    return `${soma((x) => (x.json.falhas ?? ['sem saída']).length)} de ${soma((x) => x.json.conta?.rodadas ?? 0)} divididas; o defeito ocorreu ${soma((x) => x.json.conta?.['aviso do Autobase: Node must exist for catchup'] ?? 0)} vezes`;
  };
  const ab1 = async (env: Record<string, string>): Promise<string> => {
    const rs = await Promise.all([1, 2, 3, 4].map((i) => roda('c2-quedas.ts', [join(trab, `ab1-${i}`), 200 + i, rapido ? 10 : 40], { C2_RAPIDO: '1', C2_JANELA: '1', ...env })));
    const como = rs.filter(falhou).map((y) => y.json.falhas?.[0] ?? 'sem saída').join(' | ');
    return `${rs.filter(falhou).length} de 4 com falha${como === '' ? '' : `: ${como}`}`;
  };
  const ab4 = async (env: Record<string, string>): Promise<string> => {
    const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => roda('c6b-recomeco.ts', [join(trab, `ab4-${i}`), ['simples', 'dois-ao-mesmo-tempo', 'volta-com-novidade'][i % 3]!], env, 60)));
    return `${rs.filter((x) => !recomecou(x.json)).length} de 12 com falha`;
  };
  const quantas = (x: { rodadas: number; falhas: unknown[] }): string => `${x.falhas.length} de ${x.rodadas} com falha`;
  const reabre = async (env: Record<string, string>): Promise<string> => quantas(await sorteadas('c10-defesas.ts', (i) => [join(trab, `ab10-${i}`), 'reabre', 600_000 + i * 100, rapido ? 1 : 3], 8, rapido ? 1 : 3, env));
  // Uma semente em que quem está atrás depende do fim de um registro que já não cresce.
  const fim = async (env: Record<string, string>): Promise<string> => quantas(await sorteadas('c8-duplicado.ts', (i) => [join(trab, `hc-${i}`), 250_606, 1], 10, 1, env));
  return {
    'AB-10 (cifra na troca) sem conserto': await reabre({ G15_SEM_CIFRA: '1' }), 'AB-10 com': await reabre({}),
    'AB-11 (confirmado além do recomeço) sem conserto': await reabre({ G15_SEM_MARCA: '1' }), 'AB-11 com': await reabre({}),
    'HC-3 (fim de registro parado) sem conserto': await fim({ G15_SEM_AVISO: '1' }), 'HC-3 com': await fim({}),
    'AB-1 (queda) sem conserto': await ab1({ G15_SEM_CONSERTO: '1' }), 'AB-1 com': await ab1({}),
    'AB-2 (troca de guardiões) sem conserto': await ab2({ G15_SEM_CONSERTO: '1' }), 'AB-2 com': await ab2({}),
    'AB-4 (recomeço) sem conserto': await ab4({ G15_SEM_CONSERTO: '1' }), 'AB-4 com': await ab4({}),
    'AB-3 (confirmação parada), maioria fora e de volta': (await Promise.all([1, 2, 3].map((q) => roda('c7-vistos.ts', [join(trab, `ab3-${q}`), q, 5])))).map((x) => x.json),
  };
});
rmSync(trab, { recursive: true, force: true });
// Um resumo que só diz "terminou" esconde ensaio que quebrou: aqui entra tudo o que não foi limpo.
const x = r as any;
const problemas: string[] = [
  ...x.c1.falhas,
  ...x.c2.filter((y: any) => y.totalFalhas !== 0).map((y: any) => `critério 2, semente ${y.semente ?? '?'}: ${y.falhas?.[0] ?? 'sem saída'}`),
  ...x.c3.cenarios.map((y: any, i: number) => (y.falhou === false ? '' : `critério 3, ${CEN[i]}: ${y.falhou === undefined ? 'sem saída' : 'falhou'}`)),
  x.c3.corrida['sem falha'] === x.c3.corrida.vezes ? '' : 'critério 3, corrida repetida',
  ...x.c4.map((y: any) => (y.iguais && y.confirmado && y.naoChegou === 0 && y.erros.length === 0 ? '' : `critério 4, ${y.pessoas ?? '?'} pessoas`)),
  ...x.c5.map((y: any) => (y['mesmo estado'] && y.juntou && y.erros.length === 0 ? '' : `critério 5, ${y.mensagens ?? '?'} mensagens`)),
  ...x.c6.recomeco.map((y: any) => (recomecou(y) ? '' : `recomeço, ${y.modo ?? 'sem saída'}`)),
  ...x.c8.falhas.map((y: any) => `ataque 1, semente ${y.semente}: ${y.falha}`),
  ...x.c9.ataque.filter((y: any) => y.limite !== 'sem').map((y: any) => (y.naoChegou === 0 && y['parou de entrar'] === true && y.iguais && y.confirmando ? '' : `ataque 2, ${y.modo ?? 'sem saída'}`)),
  ...x.c9['gente honesta'].filter((y: any) => y.modo !== 'sozinho').map((y: any) => (y['alcançou'] === true ? '' : 'ataque 2, quem volta de viagem não alcançou')),
  ...Object.entries(x.c10 as Record<string, any>).flatMap(([c, y]) => y.falhas.map((z: any) => `ataque 3, ${c}, semente ${z.semente}: ${z.falha}`)),
  ...Object.entries(x.defeitos).filter(([n, v]) => n.endsWith(' com') && !String(v).startsWith('0 de ')).map(([n, v]) => `${n} conserto: ${v}`),
].filter((y) => y !== '');
const artefato = { gate: 'G15', data: new Date().toISOString().slice(0, 10), node: process.version, sistema: `linux ${release()}`, processadores: cpus().length, problemas, criterios: r };
if (rapido) console.log(JSON.stringify(artefato).slice(0, 4000));
else {
  mkdirSync(dirname(saida), { recursive: true });
  writeFileSync(saida, `${JSON.stringify(artefato, null, 2)}\n`);
  console.log(`gravado em ${saida}`);
}
console.log(problemas.length === 0 ? 'nenhum problema' : `PROBLEMAS:\n  ${problemas.join('\n  ')}`);
process.exit(problemas.length === 0 ? 0 : 1);
