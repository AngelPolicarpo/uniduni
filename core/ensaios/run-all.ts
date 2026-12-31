// Roda todos os critérios e grava out/gate/gate.json. São os mesmos da POC-15, com os mesmos números de rodadas.
//   node ensaios/run-all.ts            completo
//   PERFIL=rapido node ...             fumaça, sem gravar o artefato
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, release, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const rapido = process.env['PERFIL'] === 'rapido';
// Um ambiente pode deixar o filho executar e não devolver nada pelo pipe.
// Confira antes de gastar uma hora rodando e substituir o último relatório válido.
const canal = spawnSync(process.execPath, ['-p', '1'], { encoding: 'utf8', timeout: 10_000 });
if (canal.status !== 0 || canal.stdout?.trim() !== '1') {
  throw new Error('O processo não recebeu a saída do filho. Confira as permissões do ambiente de testes.');
}

const trab = mkdtempSync(join(process.env['TRAB'] ?? tmpdir(), 'ordem-'));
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
// `SO=c2,c4` repete só esses critérios e mantém os outros do resultado já gravado. Serve quando
// só a medição deles mudou; se `src/` mudou, tem de rodar tudo.
const so = (process.env['SO'] ?? '').split(',').filter(Boolean);
const saida = join(aqui, 'out', 'gate', 'gate.json');
const r: Record<string, unknown> = so.length > 0 ? (JSON.parse(readFileSync(saida, 'utf8')) as { criterios: Record<string, unknown> }).criterios : {};
const vale = (c: string): boolean => so.length === 0 || so.includes(c);

if (vale('c1')) r['c1'] = await passo('1. mesmo estado', async () => {
  const cada = rapido ? 4 : Math.ceil(1000 / paralelo);
  const rs = await Promise.all(Array.from({ length: paralelo }, (_, p) => roda('c1-determinismo.ts', [join(trab, `c1-${p}`), 50_001 + p * cada, cada, 400], { G15_AVISO_MS: '200' }, 460)));
  const conta: Record<string, number> = {};
  for (const x of rs) for (const [k, v] of Object.entries((x.json.conta ?? {}) as Record<string, number>)) conta[k] = k.includes('máx') ? Math.max(conta[k] ?? 0, v) : Math.round(((conta[k] ?? 0) + v) * 10) / 10;
  // O próprio roteiro pode atingir o prazo e devolver só as rodadas concluídas, mesmo com código zero.
  const falhas: string[] = rs.flatMap((x) => x.json.falhas ?? ['sem saída']);
  rs.forEach((x, i) => {
    const feitas = x.json.conta?.rodadas ?? 0;
    if (feitas !== cada || (x.codigo !== 0 && !x.json.falhas?.length)) {
      falhas.push(`critério 1 a partir de ${50_001 + i * cada} terminou com ${feitas} de ${cada} rodadas, código ${x.codigo}`);
    }
  });
  return { conta, falhas };
});
if (vale('c2')) r['c2'] = await passo('2. nada se perde', async () => (await Promise.all([1, 2, 3, 4].map((s) => roda('c2-quedas.ts', [join(trab, `c2-${s}`), s, rapido ? 6 : 60], { C2_RAPIDO: '1', ...(s > 2 ? { C2_JANELA: '1' } : {}) })))).map((x) => x.json));
const CEN = ['banem-se', 'rebaixado-sem-rede', 'corrida', 'banido-volta', 'falsificar', 'ultima-vaga', 'relogio', 'guardiao-banido', 'volta-no-tempo-e-ouve', 'volta-no-tempo-e-escreve', 'copia-da-pasta'];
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
const rodadasGuardioes = rapido ? 200 : 2000;
if (vale('c6')) r['c6'] = await passo('6. guardiões', async () => ({
  regra: (await roda('c6-guardioes.ts', [rodadasGuardioes], {}, 600)).json,
  recomeco: (await Promise.all(['simples', 'dois-ao-mesmo-tempo', 'volta-com-novidade'].flatMap((m) => [1, 2, 3, 4].map((k) => roda('c6b-recomeco.ts', [join(trab, `c6-${m}-${k}`), m]))))).map((x) => x.json),
}));
/** Muitas rodadas sorteadas, em processos separados. Cada falha guarda a semente, para poder repetir. */
const sorteadas = async (script: string, args: (semente: number) => (string | number)[], processos: number, cada: number, env: Record<string, string> = {}): Promise<{ rodadas: number; falhas: unknown[]; linhas: any[] }> => {
  // Cada rodada tem seu próprio prazo (50 s em c8, até 70 s nas demais).
  // O prazo do processo precisa comportar todas, mais o fechamento dos bancos.
  const limiteS = Math.max(200, cada * (script === 'c8-duplicado.ts' ? 55 : 75) + 20);
  const rs = await Promise.all(Array.from({ length: processos }, (_, i) => roda(script, args(i), env, limiteS)));
  const linhas = rs.flatMap((x) => x.linhas);
  const ruim = (x: any): boolean => x.falhou === true || x.falha !== undefined || x.ok === false;
  const falhas: unknown[] = linhas.filter(ruim).map((x) => ({ semente: x.semente, falha: String(x.falha ?? '').slice(0, 200) || Object.entries(x).filter(([k, v]) => v === false && k !== 'ok' && k !== 'falhou' && k !== 'honesto' && k !== 'houve').map(([k]) => `não: ${k}`).join('; '), perdidas: x.perdidas, repetidas: x.repetidas, erros: x.erros, ...(x.terminou === false ? { etapa: x.etapa, difere: x.difere, situacao: x.situacao } : {}) }));
  // Um processo que travou ou morreu some da conta das rodadas: sem isto, pareceria que tudo passou.
  rs.forEach((x, i) => {
    if (x.linhas.length !== cada || (x.codigo !== 0 && !x.linhas.some(ruim))) {
      falhas.push({ semente: `depois de ${x.linhas.at(-1)?.semente ?? `processo ${i}`}`, falha: `parou com ${x.linhas.length} de ${cada} rodadas, código ${x.codigo}, ${x.segundos} s`, erro: x.erro });
    }
  });
  return { rodadas: linhas.length, falhas, linhas };
};
if (vale('c8')) r['c8'] = await passo('ataque 1. duas versões do mesmo registro', async () => {
  const x = await sorteadas('c8-duplicado.ts', (i) => [join(trab, `c8-${i}`), 400_000 + i * 100, rapido ? 1 : 25], paralelo, rapido ? 1 : 25);
  // Sementes que já falharam, cada uma por um motivo. O defeito aparecia em 1 de cada 3 a 7 vezes: uma vez só não prova nada.
  const ja: number[] = [];
  if (!rapido) for (const s of [400_101, 400_407, 400_803]) for (let k = 0; k < 2; k++) {
    const y = await sorteadas('c8-duplicado.ts', (i) => [join(trab, `c8r-${s}-${i}`), s, 1], paralelo, 1);
    ja.push(...y.linhas.map(() => s));
    x.falhas.push(...y.falhas);
  }
  const ms = x.linhas.map((y) => y['ms até isolar e voltar a escrever'] as number).filter((y) => y > 0).sort((a, b) => a - b);
  const fatos: Record<string, number> = {};
  for (const y of x.linhas) for (const [k, v] of Object.entries((y.fatos ?? {}) as Record<string, number>)) fatos[k] = (fatos[k] ?? 0) + v;
  return { rodadas: x.rodadas, 'repetições das que já falharam': ja.length, falhas: x.falhas, 'precisaram de mais conversa': x.linhas.filter((y) => y['precisou de mais conversa'] === true).length, 'ms até o grupo se juntar': { mediana: ms[ms.length >> 1], pior: ms.at(-1) }, fatos };
});
if (vale('c9')) r['c9'] = await passo('ataque 2. enchente', async () => {
  const o: any[] = [];
  // De dois em dois: aqui se mede atraso, e muitos juntos mediriam o processador.
  const casos = [...['vistos', 'lixo', 'mensagens', 'grandes', 'gigante', 'corte', 'citacoes', 'conversa', 'nada'].map((m) => [m, 'com']), ...(rapido ? [] : ['lixo', 'mensagens', 'grandes'].map((m) => [m, 'sem']))];
  for (let i = 0; i < casos.length; i += 2) o.push(...(await Promise.all(casos.slice(i, i + 2).map(([m, l]) => roda('c9-enchente.ts', [join(trab, `c9-${m}-${l}`), m!, l!, 10])))).map((x) => x.json));
  const volta = await Promise.all([['viagem', 10_000, 'com'], ['viagem', 10_000, 'sem'], ['sozinho', 1000, 'com']].map(([m, q, l]) => roda('c9-volta.ts', [join(trab, `c9v-${m}-${l}`), m!, l!, q!])));
  return { ataque: o, 'gente honesta': volta.map((x) => x.json) };
});
const ATAQUES: [string, number, number][] = [['prova-falsa', 2, 10], ['troca-falsa', 2, 10], ['recomeco-sozinho', 2, 10], ['encurta', 2, 10], ['presenca-falsa', 4, 10], ['recomeco-mentira', 6, 10], ['promessa-presa', 2, 10], ['hora-parada', 2, 10], ['sumidos-mentira', 6, 8], ['propostas-juntas', 4, 10], ['separados', 4, 10], ['partido', 4, 6], ['reabre', 4, 10], ['atropela', 4, 8], ['longe', 2, 6], ['queda', 10, 8]];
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
if (vale('c7')) r['c7'] = await passo('7. maioria dos guardiões fora: nada cresce', async () => (await Promise.all([1, 2, 3].map((q) => roda('c7-vistos.ts', [join(trab, `c7-${q}`), q, 5])))).map((x) => x.json));
// Um de cada vez: é com a máquina livre que os avisos se atropelam.
if (vale('c11')) r['c11'] = await passo('8. cai, reconecta e escreve na hora', async () => { const o: unknown[] = []; for (const k of rapido ? [1] : [1, 2, 3, 4]) o.push((await roda('c11-reconecta.ts', [join(trab, 'c11'), k, rapido ? 8 : 25])).json); return o; });
if (vale('c12')) r['c12'] = await passo('9. a mesma conta em dois computadores', async () => {
  const x = await sorteadas('c12-dois-computadores.ts', (i) => [join(trab, `c12-${i}`), 30_000 + i * 100, rapido ? 1 : 12], paralelo, rapido ? 1 : 12);
  const soma = (k: string): number => x.linhas.reduce((s, y) => s + ((y[k] as number) ?? 0), 0);
  return { rodadas: x.rodadas, falhas: x.falhas, 'mensagens da conta repetida': soma('da conta repetida'), 'mensagens de todos': soma('aceitas'), reaberturas: soma('reaberturas') };
});
rmSync(trab, { recursive: true, force: true });
// Um resumo que só diz "terminou" esconde ensaio que quebrou: aqui entra tudo o que não foi limpo.
const x = r as any;
// O critério 6 compara políticas. Uma simulação completa pode revelar riscos mesmo quando
// a implementação seguiu todas as regras. Destaque os resultados da política atual sem moderadores.
type Grupo = { comunidade: string; regra: string; 'criador some': boolean; falsas: number; 'tomadas %': number; 'presas %': number };
const simulacao: { rodadas?: number; saida?: Grupo[] } = x.c6.regra;
const atual = (simulacao.saida ?? []).filter((y) => y.regra === '4, cedem em 14d');
// Três tamanhos de grupo, com ou sem o criador, com ou sem contas falsas, para cada uma das seis regras.
const gruposPorRegra = 3 * 2 * 2;
const alertas: string[] = [];
for (const [chave, risco] of [
  ['tomadas %', 'contas falsas chegaram à maioria dos guardiões'],
  ['presas %', 'faltou a maioria dos guardiões ao fim dos 30 dias'],
] as const) {
  const pior = atual.reduce<Grupo | undefined>((a, b) => b[chave] > (a?.[chave] ?? 0) ? b : a, undefined);
  if (pior) {
    const grupo = `${pior.comunidade}, ${pior['criador some'] ? 'sem' : 'com'} o criador, ${pior.falsas} contas falsas`;
    alertas.push(`Simulação sem moderadores (${grupo}) — ${risco} em ${pior[chave].toLocaleString('pt-BR')}% das rodadas.`);
  }
}
const problemas: string[] = [
  ...x.c1.falhas,
  ...x.c2.filter((y: any) => y.totalFalhas !== 0).map((y: any) => `critério 2, semente ${y.semente ?? '?'}: ${y.falhas?.[0] ?? 'sem saída'}`),
  ...x.c3.cenarios.map((y: any, i: number) => (y.falhou === false ? '' : `critério 3, ${CEN[i]}: ${y.falhou === undefined ? 'sem saída' : 'falhou'}`)),
  x.c3.corrida['sem falha'] === x.c3.corrida.vezes ? '' : 'critério 3, corrida repetida',
  ...x.c4.map((y: any) => (y.iguais && y.confirmado && y.naoChegou === 0 && y.erros.length === 0 ? '' : `critério 4, ${y.pessoas ?? '?'} pessoas`)),
  ...(x.c11 ?? []).map((y: any) => (y.perdidas?.length === 0 && y.juntos && y.erros.length === 0 ? '' : `reconexão, semente ${y.semente ?? '?'}: ${y.perdidas?.join() ?? 'sem saída'}`)),
  ...(x.c12?.falhas ?? []).map((y: any) => `dois computadores, semente ${y.semente}: ${y.falha} ${[...(y.perdidas ?? []), ...(y.erros ?? [])].join()}`),
  ...x.c5.map((y: any) => (y['mesmo estado'] && y['ainda confirmado'] && y['quem chega: mesmo estado'] && y.juntou && y.erros.length === 0 ? '' : `critério 5, ${y.mensagens ?? '?'} mensagens`)),
  simulacao.rodadas === rodadasGuardioes && simulacao.saida?.length === 6 * gruposPorRegra && atual.length === gruposPorRegra ? '' : 'critério 6, simulação de guardiões incompleta',
  ...x.c6.recomeco.map((y: any) => (recomecou(y) ? '' : `recomeço, ${y.modo ?? 'sem saída'}`)),
  ...x.c8.falhas.map((y: any) => `ataque 1, semente ${y.semente}: ${y.falha}`),
  ...x.c9.ataque.filter((y: any) => y.limite !== 'sem').map((y: any) => (y.naoChegou === 0 && y['parou de entrar'] === true && y.iguais && y.confirmando && y.erros.length === 0 ? '' : `ataque 2, ${y.modo ?? 'sem saída'}`)),
  ...x.c9['gente honesta'].filter((y: any) => y.modo !== 'sozinho').map((y: any) => (y['alcançou'] === true ? '' : 'ataque 2, quem volta de viagem não alcançou')),
  ...Object.entries(x.c10 as Record<string, any>).flatMap(([c, y]) => y.falhas.map((z: any) => `ataque 3, ${c}, semente ${z.semente}: ${z.falha}`)),
  ...x.c7.map((y: any) => (y['na volta confirmou'] === true && (y['registros sem ninguém escrever'] ?? [1]).every((z: number) => z === 0) ? '' : `critério 7, ${y.presentes ?? '?'} presentes`)),
].filter((y) => y !== '');
const artefato = { gate: 'ordem própria', data: new Date().toISOString().slice(0, 10), node: process.version, sistema: `linux ${release()}`, processadores: cpus().length, problemas, alertas, criterios: r };
if (rapido) console.log(JSON.stringify(artefato).slice(0, 4000));
else {
  mkdirSync(dirname(saida), { recursive: true });
  writeFileSync(saida, `${JSON.stringify(artefato, null, 2)}\n`);
  console.log(`gravado em ${saida}`);
}
console.log(problemas.length === 0 ? 'Nenhuma falha nas verificações automáticas.' : `PROBLEMAS:\n  ${problemas.join('\n  ')}`);
for (const alerta of alertas) console.log(`ATENÇÃO — ${alerta}`);
process.exit(problemas.length === 0 ? 0 : 1);
