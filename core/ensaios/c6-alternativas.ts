// Diagnóstico à parte do critério 6, sem alterar o protocolo nem o relatório da bateria.
// node ensaios/c6-alternativas.ts <4|12|50> <0|20> <atual|fixos|lista|reserva|dupla|indicados>
//   [rodadas] [início] [tamanho da lista] [aprovações indevidas] [simples|apoio] [horas de ausência até a troca]
// A primeira metade repete o calendário do c6. A segunda usa outro sorteio, só para os
// sobreviventes, para descobrir se o grupo que terminou sem maioria volta a confirmar.
import assert from 'node:assert/strict';
import { DIA, JANELA_DIAS, REGRA_PADRAO, confiaveis, listaNova, maioria, proximaTroca, type Candidato } from '../src/l1/ordem/guardioes.ts';
import { sorteio } from './apoio/rede.ts';

const pessoas = Number(process.argv[2]);
const falsas = Number(process.argv[3]);
const politica = process.argv[4];
const rodadas = Number(process.argv[5] ?? 2000);
const inicio = Number(process.argv[6] ?? 0);
const limite = Number(process.argv[7] ?? 12);
const indevidas = Number(process.argv[8] ?? 0);
assert.ok([4, 12, 50].includes(pessoas) && [0, 20].includes(falsas));
const exigeDois = politica === 'dupla' || politica === 'indicados';
const restrita = politica === 'lista' || exigeDois;
const apoio = process.argv[9] === 'apoio';
assert.ok(process.argv[9] === undefined || process.argv[9] === 'simples' || (apoio && exigeDois));
assert.ok(politica === 'atual' || politica === 'fixos' || restrita || politica === 'reserva');
assert.ok([rodadas, inicio, limite].every(Number.isSafeInteger) && rodadas > 0 && inicio >= 0 && limite >= 1);
assert.ok(Number.isSafeInteger(indevidas) && indevidas >= 0 && indevidas <= falsas);
assert.ok(!indevidas || politica === 'reserva' || restrita);
const HORA = DIA / 24;
const MES = 30 * 24;
const horasTroca = Number(process.argv[10] ?? REGRA_PADRAO.ausenciaMs / HORA);
assert.ok(Number.isSafeInteger(horasTroca) && horasTroca > 0 && process.argv.length <= 11);
const regra = { ...REGRA_PADRAO, ausenciaMs: horasTroca * HORA };
const mistura = pessoas === 4 ? [0.4, 0.4, 0.2, 0] : pessoas === 12 ? [0.25, 0.35, 0.2, 0.2] : [0.15, 0.25, 0.25, 0.35];
// Probabilidade de abrir por dia, duração média, chance diária de abandono.
const perfis = [[0.95, 5, 0.003], [0.6, 2, 0.01], [0.25, 3, 0.01], [0.3, 0.5, 0.12]] as const;

function calendario(semente: number) {
  const r = sorteio(semente);
  const depois = sorteio(semente ^ 0x47554152);
  return Array.from({ length: pessoas + falsas }, (_, i) => {
    const falsa = i >= pessoas;
    const on = new Uint8Array(2 * MES);
    let fim = Infinity;
    if (falsa) on.fill(1, 72);
    else {
      let k = r();
      let j = 0;
      while (k > mistura[j]!) k -= mistura[j++]!;
      const [porDia, horas, abandono] = perfis[i === 0 ? 0 : j]!;
      const pico = 18 + (r() - 0.5) * 6;
      for (let dia = 0; dia < 60; dia++) {
        const sorteia = dia < 30 ? r : depois;
        if (i === 0 ? dia >= 5 : sorteia() < abandono) { fim = dia * 24; break; }
        if (sorteia() >= porDia) continue;
        const de = Math.floor(dia * 24 + pico + (sorteia() - 0.5) * 8);
        // O critério original sorteia a continuação a cada hora. Sortear a duração
        // uma única vez mudaria também o calendário das pessoas seguintes.
        const ate = dia < 30 ? MES : 2 * MES;
        for (let h = de; h < de + Math.max(1, Math.round(horas * (0.5 + sorteia()))) && h < ate; h++) on[h] = 1;
      }
    }
    return { i, id: String(i).padStart(3, '0'), falsa, on, fim, dias: new Set<number>(falsa ? [] : [0]),
      visto: falsa ? -Infinity : 0, guardiao: i === 0, assumiu: i === 0 };
  });
}

function simula(semente: number) {
  const gente = calendario(semente);
  // Hipótese explícita: o grupo aprovou pessoas conhecidas antes das novas entradas.
  // As agendas futuras não participam da seleção. Nenhum cargo de moderação é concedido.
  // Na política "lista", só os aprovados podem votar. Em "reserva", os demais
  // podem ocupar os lugares de novatos que já existem na regra do produto.
  const aprovadas = Math.min(pessoas, politica === 'fixos' ? 4 : limite);
  const aprovada = (i: number, h: number) => i < aprovadas || (h >= 72 && i >= pessoas && i < pessoas + indevidas);
  const elegiveis = restrita ? gente.slice(0, politica === 'indicados' ? Math.min(4, aprovadas) : aprovadas) : gente;
  const viram = new Set<number>();
  const guardas = () => gente.filter((x) => x.guardiao);
  const temMaioria = (h: number) => {
    const gs = guardas();
    return gs.filter((x) => x.fim > h).length >= maioria(gs.length);
  };
  const cand = (agora: number): Candidato[] => {
    const bons = politica === 'atual' ? confiaveis(gente.filter((x) => x.dias.size > 0).map((x) => ({
      id: x.id, ordem: x.i, visto: x.visto, criador: x.i === 0, modera: false,
    })), agora) : null;
    return elegiveis.map((x) => ({
      writer: x.id, criador: x.i === 0, visto: x.visto, escreveu: x.dias.size > (x.falsa ? 0 : 1),
      dias: [...x.dias].filter((d) => d > Math.floor(agora / DIA) - JANELA_DIAS).length,
      guardiao: x.guardiao, assumiu: x.guardiao && x.assumiu,
      confiavel: restrita || (bons?.has(x.id) ?? aprovada(x.i, agora / HORA)),
    }));
  };
  let tomada = false, semMaioria = false, recente = false;
  let desde = -1, pior = 0, ultima = -1, retomou = 0, primeiraMaioria = -1;
  let origem = '', anterior = '', faltavam = 0, membrosQueRestam = 0, trocas = 0;
  for (let h = 0; h < 2 * MES; h++) {
    if (h === 72 && restrita) {
      // Simula a escolha de pessoas conhecidas e disponíveis. Usa exclusivamente
      // a presença já observada. Não promove por tempo de conexão no restante do mês.
      if (politica === 'indicados' && aprovadas > 4) {
        const dias = (on: Uint8Array) => [0, 24, 48].filter((i) => on.subarray(i, i + 24).includes(1)).length;
        const possiveis = gente.slice(4, pessoas).map((x) => ({ x, dias: dias(x.on) }));
        possiveis.sort((a, b) => b.dias - a.dias || a.x.i - b.x.i);
        elegiveis.push(...possiveis.slice(0, aprovadas - 4).map(({ x }) => x));
      }
      elegiveis.push(...gente.slice(pessoas, pessoas + indevidas));
    }
    if (h === MES) {
      pior = Math.max(pior, desde < 0 ? 0 : MES - desde);
      semMaioria = !temMaioria(h - 1) && gente.filter((x) => !x.falsa && x.fim >= MES).length >= 2;
      recente = semMaioria && ultima >= 0 && (MES - ultima) * HORA < regra.sumidoMs;
      if (!semMaioria) break;
      const gs = guardas();
      faltavam = maioria(gs.length) - gs.filter((x) => x.fim >= MES).length;
      membrosQueRestam = gente.filter((x) => !x.falsa && x.fim >= MES).length;
    }
    const online = gente.filter((x) => x.on[h]);
    if (!online.length) continue;
    const gs = guardas();
    const minimo = maioria(gs.length);
    if (h < MES && !tomada && gs.filter((x) => x.falsa).length >= minimo) {
      tomada = true;
      primeiraMaioria = h;
      origem = anterior;
    }
    const agora = h * HORA;
    for (const x of online) {
      x.visto = agora;
      x.dias.add(Math.floor(h / 24));
      if (x.guardiao) { x.assumiu = true; viram.add(x.i); }
    }
    if (desde < 0) desde = h;
    const ausentes = gs.filter((x) => agora - x.visto > regra.sumidoMs);
    const presentes = restrita ? elegiveis.filter((x) => x.on[h]) : online;
    let novos: string[] = [];
    if (ausentes.length >= minimo && presentes.length >= 2) {
      const aptos = cand(agora).filter((x) => gente[Number(x.writer)]!.on[h] && x.escreveu);
      // Sensibilidade a um recomeço mais exigente. É uma aproximação sem rede,
      // não a implementação das promessas e dos votos de l2/consenso/recomeco.ts.
      const recentes = elegiveis.filter((x) => agora - x.visto <= regra.sumidoMs);
      if (!apoio || ((h - ultima) * HORA >= regra.sumidoMs && presentes.length >= maioria(recentes.length))) {
        novos = listaNova(aptos, elegiveis.length, regra);
      }
      // Com dois presentes aptos, a lista ímpar cairia para uma pessoa. Na alternativa
      // "dupla" ficam os dois, e são necessários ambos para confirmar. Com um só, espera.
      if (exigeDois && novos.length === 1) novos = aptos.length === 2 ? aptos.map((x) => x.writer) : [];
    }
    if (novos.length) {
      anterior = 'recomeço';
      for (const x of gs) x.guardiao = false;
      for (const w of novos) { const x = gente[Number(w)]!; x.guardiao = x.assumiu = true; }
    } else if (gs.filter((x) => viram.has(x.i)).length >= minimo) {
      // Para contar recuperação, exija uma confirmação normal com maioria que ainda não abandonou.
      if (h >= MES && temMaioria(h)) { retomou = h - MES + 1; break; }
      anterior = 'troca';
      const t = proximaTroca(cand(agora), agora, regra);
      if (h < MES) trocas += t.entram.length;
      for (const w of t.entram) { const x = gente[Number(w)]!; x.guardiao = true; x.assumiu = !!x.on[h]; }
      if (!exigeDois || gs.length + t.entram.length - t.saem.length >= 2) {
        for (const w of t.saem) gente[Number(w)]!.guardiao = false;
      }
    } else continue;
    if (h < MES) { pior = Math.max(pior, h - desde); ultima = h; }
    desde = -1;
    viram.clear();
  }
  return { tomada, semMaioria, recente, retomou, pior, primeiraMaioria, origem, faltavam, membrosQueRestam, trocas };
}

const resultados = Array.from({ length: rodadas }, (_, i) => simula((inicio + i) * 7919 + 13));
const esperas = resultados.map((x) => x.pior).sort((a, b) => a - b);
const tomadas = resultados.filter((x) => x.tomada);
const semMaioria = resultados.filter((x) => x.semMaioria);
console.log(JSON.stringify({
  pessoas, falsas, politica, limite: politica === 'atual' ? null : Math.min(pessoas, politica === 'fixos' ? 4 : limite), indevidas, apoio, inicio, rodadas,
  horasTroca, trocasPorMes: resultados.reduce((n, x) => n + x.trocas, 0) / rodadas,
  tomadas: tomadas.length, porTroca: tomadas.filter((x) => x.origem === 'troca').length,
  porRecomeco: tomadas.filter((x) => x.origem === 'recomeço').length,
  antesDe14Dias: tomadas.filter((x) => x.primeiraMaioria < 14 * 24).length,
  semMaioria: semMaioria.length, ultimaHaMenosDe7Dias: semMaioria.filter((x) => x.recente).length,
  faltavaUm: semMaioria.filter((x) => x.faltavam === 1).length,
  medianaPessoasRestantes: semMaioria.map((x) => x.membrosQueRestam).sort((a, b) => a - b)[semMaioria.length >> 1] ?? null,
  retomaramEm7Dias: semMaioria.filter((x) => x.retomou && x.retomou <= 7 * 24).length,
  retomaramEm30Dias: semMaioria.filter((x) => x.retomou).length,
  medianaMaiorEsperaHoras: esperas[rodadas >> 1], p95MaiorEsperaHoras: esperas[Math.floor(rodadas * 0.95)],
}));
