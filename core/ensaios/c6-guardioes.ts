// Critério 6 — 30 dias sem perder a maioria dos guardiões.
//   node ensaios/c6-guardioes.ts <rodadas>
//
// Simulação da REGRA de escolha (src/guardioes.ts, a mesma do protótipo), sem rede: o que se
// mede é gente aparecendo e sumindo. Um registro só é confirmado quando a maioria dos guardiões
// da época o viu; aqui, "viu" = abriu o app depois dele, no mesmo momento que outra pessoa.
import { DIA, JANELA_DIAS, REGRA_PADRAO, confiaveis, listaNova, maioria as metadeMais, proximaTroca, type Candidato, type Regra } from '../src/l1/ordem/index.ts';
import { sorteio } from './apoio/rede.ts';

const HORA = DIA / 24;
type Perfil = { nome: string; porDia: number; horas: number; some: number };
/** Chance de abrir o app num dia, quantas horas fica, e chance diária de abandonar para sempre. */
const PERFIS: Perfil[] = [
  { nome: 'todo dia', porDia: 0.95, horas: 5, some: 0.003 },
  { nome: 'quase todo dia', porDia: 0.6, horas: 2, some: 0.01 },
  { nome: 'fim de semana', porDia: 0.25, horas: 3, some: 0.01 },
  { nome: 'curioso', porDia: 0.3, horas: 0.5, some: 0.12 },
];
type Cenario = { nome: string; pessoas: number; mistura: number[]; criadorSome: boolean; ausenciaDias: number; recomecoDias: number; regra: Variante; falsas: number };
/** `primeiros`: quantos contam como confiáveis; `desliza`: quem sumiu há tantos dias cede a vez. */
type Variante = { nome: string; primeiros: number; desliza: number; novatos: (n: number) => number; mods?: number; protótipo?: boolean };

function simula(c: Cenario, semente: number): { parado: number; maior: number; presa: boolean; trocas: number; recomecos: number; tomada: boolean } {
  const r = sorteio(semente);
  const regra: Regra = { ...REGRA_PADRAO, ausenciaMs: c.ausenciaDias * DIA, novatos: c.regra.novatos };
  type G = { p: Perfil; dias: Set<number>; visto: number; g: boolean; assumiu: boolean; fim: number; on: boolean[]; falsa: boolean };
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
    gente.push({ p, dias: new Set([0]), visto: 0, g: i === 0, assumiu: i === 0, fim, on, falsa: false });
  }
  // O ataque: no 3º dia entram contas falsas que nunca desligam.
  for (let i = 0; i < c.falsas; i++) gente.push({ p: PERFIS[0]!, dias: new Set(), visto: -Infinity, g: false, assumiu: false, fim: Infinity, on: new Array<boolean>(DIAS * 24).fill(true, 72).fill(false, 0, 72), falsa: true });
  // Moderadores: gente que aparece todo dia, escolhida por quem criou. Podem sumir como os outros.
  const mods = new Set(gente.filter((x, i) => i > 0 && !x.falsa).sort((a, b) => a.p.porDia === b.p.porDia ? 0 : b.p.porDia - a.p.porDia).slice(0, c.regra.mods ?? 0));
  let tomada = false;
  // Quem entrou primeiro vem primeiro em `gente`; as contas falsas são as últimas. O pior caso para a
  // regra: ninguém tem cargo de moderação.
  const cand = (h: number): Candidato[] => {
    // A regra escolhida passa pela função do protótipo, não por uma cópia dela.
    const daqui = c.regra.protótipo !== true ? null : confiaveis(gente.map((x, i) => ({ x, i })).filter(({ x, i }) => i === 0 || x.dias.size > 0).map(({ x, i }) => ({ id: String(i), ordem: i, visto: x.visto, criador: i === 0, modera: mods.has(x) })), h * HORA);
    const antigos = daqui !== null ? new Set([...daqui].map(Number)) : new Set(gente.map((x, i) => ({ x, i })).filter(({ x, i }) => i === 0 || (x.dias.size > 0 && h * HORA - x.visto <= c.regra.desliza * DIA)).slice(0, c.regra.primeiros).map(({ i }) => i));
    return gente.map((x, i) => ({
    writer: String(i).padStart(3, '0'), visto: x.visto, escreveu: x.dias.size > (x.falsa ? 0 : 1), criador: i === 0,
    dias: [...x.dias].filter((d) => d > Math.floor(h / 24) - JANELA_DIAS).length, guardiao: x.g, assumiu: x.g && x.assumiu,
      confiavel: antigos.has(i) || mods.has(x),
    }));
  };
  let desde = -1; // hora do primeiro registro ainda não confirmado
  let viram = new Set<G>();
  let parado = 0; let maior = 0; let trocas = 0; let recomecos = 0;
  for (let h = 0; h < DIAS * 24; h++) {
    const online = gente.filter((x) => x.on[h]);
    if (online.length === 0) continue;
    const lista = gente.filter((x) => x.g);
    if (lista.filter((x) => x.falsa).length >= metadeMais(lista.length)) tomada = true;
    const agora = h * HORA;
    for (const x of online) { x.visto = agora; x.dias.add(Math.floor(h / 24)); if (x.g) { x.assumiu = true; viram.add(x); } }
    if (desde < 0) desde = h;
    const gs = gente.filter((x) => x.g);
    const maioria = (gs.length >> 1) + 1;
    // Recomeço (c6b): a maioria não aparece há `recomecoDias`, e quem está presente escolhe outra lista.
    const sumidos = gs.filter((x) => agora - x.visto > c.recomecoDias * DIA).length;
    const novos = sumidos >= maioria && online.length >= 2 ? listaNova(cand(h).filter((_, i) => gente[i]!.on[h] === true), gente.length, regra).map((w) => gente[Number(w)]!) : [];
    if (novos.length > 0) {
      for (const x of gs) x.g = false;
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
      const t = proximaTroca(cand(h), agora, regra);
      for (const w of t.entram) { const x = gente[Number(w)]!; x.g = true; x.assumiu = x.on[h] === true; trocas++; }
      for (const w of t.saem) { gente[Number(w)]!.g = false; }
    }
  }
  const fim = desde < 0 ? 0 : DIAS * 24 - desde;
  maior = Math.max(maior, fim);
  // Presa para sempre: a maioria dos guardiões abandonou, e ainda há gente conversando.
  const gs = gente.filter((x) => x.g);
  const vivos = gs.filter((x) => x.fim === Infinity && !x.falsa).length + gs.filter((x) => x.falsa).length;
  const presa = vivos < (gs.length >> 1) + 1 && gente.filter((x) => x.fim === Infinity && !x.falsa).length >= 2;
  return { parado, maior, presa, trocas, recomecos, tomada };
}

const N = Number(process.argv[2] ?? 2000);
const saida: Record<string, unknown>[] = [];
const qual = process.argv[3];
const minoria = (n: number): number => metadeMais(n) - 1;
const REGRAS: Variante[] = [
  { nome: 'sem limite', primeiros: 0, desliza: Infinity, novatos: () => Infinity },
  { nome: '4 fixos', primeiros: 4, desliza: Infinity, novatos: minoria },
  { nome: '4, cedem em 7d', primeiros: 4, desliza: 7, novatos: minoria },
  { nome: '4, cedem em 14d', primeiros: 4, desliza: 14, novatos: minoria, protótipo: true },
  { nome: '4 fixos + 2 mods', primeiros: 4, desliza: Infinity, novatos: minoria, mods: 2 },
  { nome: '4, cedem em 14d + 2 mods', primeiros: 4, desliza: 14, novatos: minoria, mods: 2, protótipo: true },
];
for (const [nome, pessoas, mistura] of [
  ['4 amigos', 4, [0.4, 0.4, 0.2, 0]], ['12 pessoas', 12, [0.25, 0.35, 0.2, 0.2]], ['50 pessoas', 50, [0.15, 0.25, 0.25, 0.35]],
] as const) for (const criadorSome of [false, true]) for (const regra of REGRAS) for (const falsas of [0, 20]) {
  if (qual !== undefined && !nome.startsWith(qual)) continue;
  const r = { presas: 0, tomadas: 0, trocas: 0, recomecos: 0 };
  let maiores: number[] = [];
  for (let s = 0; s < N; s++) {
    const x = simula({ nome, pessoas, mistura: [...mistura], criadorSome, ausenciaDias: 2, recomecoDias: 7, regra, falsas }, s * 7919 + 13);
    if (x.presa) r.presas++;
    if (x.tomada) r.tomadas++;
    maiores.push(x.maior); r.trocas += x.trocas; r.recomecos += x.recomecos;
  }
  maiores = maiores.sort((a, b) => a - b);
  const pct = (n: number): number => Math.round((n / N) * 1000) / 10;
  saida.push({ comunidade: nome, 'criador some': criadorSome, regra: regra.nome, falsas, 'tomadas %': pct(r.tomadas), 'presas %': pct(r.presas), 'espera mediana h': maiores[N >> 1], 'pior 5% h': maiores[Math.floor(N * 0.95)], 'trocas/mês': Math.round((r.trocas / N) * 10) / 10 });
}
console.table(saida);
console.log(JSON.stringify({ criterio: 6, rodadas: N, saida }));
