// Critério 6 — 30 dias sem perder a maioria dos guardiões.
//   node scripts/c6-guardioes.ts <rodadas>
//
// Simulação da REGRA de escolha (src/guardioes.ts, a mesma do protótipo), sem rede: o que se
// mede é gente aparecendo e sumindo. Um registro só é confirmado quando a maioria dos guardiões
// da época o viu; aqui, "viu" = abriu o app depois dele, no mesmo momento que outra pessoa.
import { DIA, JANELA_DIAS, REGRA_PADRAO, proximaTroca, type Candidato, type Regra } from '../src/guardioes.ts';
import { sorteio } from '../src/rede.ts';

const HORA = DIA / 24;
type Perfil = { nome: string; porDia: number; horas: number; some: number };
/** Chance de abrir o app num dia, quantas horas fica, e chance diária de abandonar para sempre. */
const PERFIS: Perfil[] = [
  { nome: 'todo dia', porDia: 0.95, horas: 5, some: 0.003 },
  { nome: 'quase todo dia', porDia: 0.6, horas: 2, some: 0.01 },
  { nome: 'fim de semana', porDia: 0.25, horas: 3, some: 0.01 },
  { nome: 'curioso', porDia: 0.3, horas: 0.5, some: 0.12 },
];
type Cenario = { nome: string; pessoas: number; mistura: number[]; criadorSome: boolean; ausenciaDias: number; recomecoDias: number };

function simula(c: Cenario, semente: number): { parado: number; maior: number; presa: boolean; trocas: number; recomecos: number } {
  const r = sorteio(semente);
  const regra: Regra = { ...REGRA_PADRAO, ausenciaMs: c.ausenciaDias * DIA };
  type G = { p: Perfil; dias: Set<number>; visto: number; g: boolean; assumiu: boolean; fim: number; on: boolean[] };
  const gente: G[] = [];
  const DIAS = 30;
  for (let i = 0; i < c.pessoas; i++) {
    let k = r(); let j = 0;
    while (k > c.mistura[j]!) { k -= c.mistura[j]!; j++; }
    const p = i === 0 ? PERFIS[0]! : PERFIS[j]!;
    const on = new Array<boolean>(DIAS * 24).fill(false);
    let fim = Infinity;
    const pico = 18 + (r() - 0.5) * 6;
    for (let d = 0; d < DIAS; d++) {
      if (i === 0 && c.criadorSome && d >= 5) { fim = Math.min(fim, d); break; }
      if (i !== 0 && r() < p.some) { fim = d; break; }
      if (r() >= p.porDia) continue;
      const ini = Math.floor(d * 24 + pico + (r() - 0.5) * 8);
      for (let h = ini; h < ini + Math.max(1, Math.round(p.horas * (0.5 + r()))) && h < on.length; h++) if (h >= 0) on[h] = true;
    }
    gente.push({ p, dias: new Set([0]), visto: 0, g: i === 0, assumiu: i === 0, fim, on });
  }
  let desde = -1; // hora do primeiro registro ainda não confirmado
  let viram = new Set<G>();
  let parado = 0; let maior = 0; let trocas = 0; let recomecos = 0;
  for (let h = 0; h < DIAS * 24; h++) {
    const online = gente.filter((x) => x.on[h]);
    if (online.length === 0) continue;
    const agora = h * HORA;
    for (const x of online) { x.visto = agora; x.dias.add(Math.floor(h / 24)); if (x.g) { x.assumiu = true; viram.add(x); } }
    if (desde < 0) desde = h;
    const gs = gente.filter((x) => x.g);
    const maioria = (gs.length >> 1) + 1;
    // Recomeço (c6b): a maioria não aparece há `recomecoDias`, e quem está presente escolhe outra lista.
    const sumidos = gs.filter((x) => agora - x.visto > c.recomecoDias * DIA).length;
    if (sumidos >= maioria && online.length >= 2) {
      for (const x of gs) x.g = false;
      const novos = online.sort((a, b) => b.dias.size - a.dias.size).slice(0, online.length >= 5 ? 5 : online.length >= 3 ? 3 : 1);
      for (const x of novos) { x.g = true; x.assumiu = true; viram.add(x); }
      recomecos++;
      maior = Math.max(maior, h - desde); desde = -1; viram = new Set();
      continue;
    }
    if (gs.filter((x) => viram.has(x)).length >= maioria) {
      const espera = h - desde;
      if (espera >= 24) parado += espera;
      maior = Math.max(maior, espera);
      desde = -1; viram = new Set();
      // Só com a maioria presente a troca passa a valer.
      const cands: Candidato[] = gente.map((x, i) => ({
        writer: String(i).padStart(3, '0'), visto: x.visto, escreveu: x.dias.size > 1, criador: i === 0,
        dias: [...x.dias].filter((d) => d > Math.floor(h / 24) - JANELA_DIAS).length, guardiao: x.g, assumiu: x.g && x.assumiu,
      }));
      const t = proximaTroca(cands, agora, regra);
      for (const w of t.entram) { const x = gente[Number(w)]!; x.g = true; x.assumiu = x.on[h] === true; trocas++; }
      for (const w of t.saem) { gente[Number(w)]!.g = false; }
    }
  }
  const fim = desde < 0 ? 0 : DIAS * 24 - desde;
  maior = Math.max(maior, fim);
  // Presa para sempre: a maioria dos guardiões abandonou, e ainda há gente conversando.
  const gs = gente.filter((x) => x.g);
  const vivos = gs.filter((x) => x.fim === Infinity).length;
  const presa = vivos < (gs.length >> 1) + 1 && gente.filter((x) => x.fim === Infinity).length >= 2;
  return { parado, maior, presa, trocas, recomecos };
}

const N = Number(process.argv[2] ?? 2000);
const saida: Record<string, unknown>[] = [];
for (const [nome, pessoas, mistura] of [
  ['4 amigos', 4, [0.4, 0.4, 0.2, 0]], ['12 pessoas', 12, [0.25, 0.35, 0.2, 0.2]], ['50 pessoas', 50, [0.15, 0.25, 0.25, 0.35]],
] as const) for (const criadorSome of [false, true]) for (const [ausenciaDias, recomecoDias] of [[1, Infinity], [2, Infinity], [4, Infinity], [2, 7]] as const) {
  let presas = 0; let maiores: number[] = []; let trocas = 0; let recomecos = 0;
  for (let s = 0; s < N; s++) {
    const x = simula({ nome, pessoas, mistura: [...mistura], criadorSome, ausenciaDias, recomecoDias }, s * 7919 + 13);
    if (x.presa) presas++;
    maiores.push(x.maior); trocas += x.trocas; recomecos += x.recomecos;
  }
  maiores = maiores.sort((a, b) => a - b);
  saida.push({ comunidade: nome, 'criadora some no 5º dia': criadorSome, 'troca após (dias)': ausenciaDias, 'recomeça após (dias)': recomecoDias === Infinity ? 'nunca' : recomecoDias, 'presas em 30 dias (%)': Math.round((presas / N) * 1000) / 10, 'maior espera, mediana (h)': maiores[N >> 1], 'maior espera, pior 5% (h)': maiores[Math.floor(N * 0.95)], 'trocas por mês': Math.round((trocas / N) * 10) / 10, 'recomeços por mês': Math.round((recomecos / N) * 100) / 100 });
}
console.table(saida);
console.log(JSON.stringify({ criterio: 6, rodadas: N, saida }));
