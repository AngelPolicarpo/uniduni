/**
 * Estima o número de cópias na origem e a exposição à queda de um voluntário.
 * É um modelo de capacidade, sem codecs, CPU, pacotes ou relógio de reprodução.
 * Executar com Node >= 22.18. Mesma semente em todas as execuções.
 */
import assert from 'node:assert/strict';
import { ramos, destinatarios } from '../../frontend/src/live/distribuicao/plano.ts';
import { Banda, preferenciasDeVideo } from '../../frontend/src/live/distribuicao/banda.ts';

const RODADAS = 1000;
const VIDEO = 600; // kbps por cópia
const banda = new Banda();
let semente = 20261231;
const sorteio = () => ((semente = (Math.imul(semente, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const decimal = n => Number(n.toFixed(2));

function grupo(n) {
  return Array.from({ length: n - 1 }, (_, i) => {
    const envio = [1, 3, 5, 10, 25][Math.floor(sorteio() * 5)];
    const colaborar = sorteio() < .55 ? 'assistindo' : 'nunca';
    const p = preferenciasDeVideo({ envio, colaborar });
    const perda = sorteio() < .1 ? .08 : .01;
    const rtt = sorteio() < .05 ? 350 : 50;
    const apto = perda <= .03 && rtt <= 300;
    const kbps = apto ? banda.dividir(p, n - 1, false, false, 0, false).repasse : 0;
    return { id: String(i).padStart(3, '0'), vendo: true, kbps, cai: sorteio() < .10 };
  });
}

// A segunda árvore é apenas uma hipótese. Duas partes de 300 kbps, com
// prioridade para as pessoas que ainda não gastaram a cota na primeira.
// As duas partes seriam indispensáveis para reconstruir o mesmo vídeo.
function estimar(pessoas, partes) {
  const tetos = new Map(pessoas.map(p => [p.id, VIDEO]));
  const saldo = new Map(pessoas.map(p => [p.id, p.kbps]));
  const cairam = new Set(pessoas.filter(p => p.cai).map(p => p.id));
  const afetados = new Set();
  let copias = pessoas.length;
  for (let i = 0; i < partes; i++) {
    const plano = ramos(tetos, pessoas.map(p => ({ ...p, kbps: saldo.get(p.id) * partes })));
    const atendidos = plano.flatMap(destinatarios);
    assert.equal(atendidos.length, new Set(atendidos).size);
    for (const { raiz, filhos } of plano) {
      const sobra = saldo.get(raiz) - filhos.length * VIDEO / partes;
      assert.ok(sobra >= 0);
      saldo.set(raiz, sobra);
      copias -= filhos.length / partes;
      if (cairam.has(raiz)) for (const k of filhos) if (!cairam.has(k)) afetados.add(k);
    }
  }
  return { copias, afetados: afetados.size };
}

const linhas = [];
for (const n of [5, 10, 20, 50, 100]) {
  const p = preferenciasDeVideo({ envio: 10 });
  const livre = banda.dividir(p, n - 1, false, true, n - 1, false).tela;
  const totais = [1, 2].map(() => ({ copias: 0, afetados: 0, cabe: 0 }));
  for (let i = 0; i < RODADAS; i++) {
    const pessoas = grupo(n);
    for (const [j, soma] of totais.entries()) {
      const { copias, afetados } = estimar(pessoas, j + 1);
      soma.copias += copias;
      soma.afetados += afetados;
      soma.cabe += Number(copias * VIDEO <= livre);
    }
  }
  const [uma, duas] = totais;
  linhas.push({
    pessoas: n, diretas: n - 1, uma: decimal(uma.copias / RODADAS), duas: decimal(duas.copias / RODADAS),
    'interrupções 1': decimal(uma.afetados / RODADAS), 'interrupções 2': decimal(duas.afetados / RODADAS),
    'cabe em 10 Mbps (%)': decimal(100 * uma.cabe / RODADAS),
    'karaokê (kbps)': 96 * (n - 1),
  });
}
console.table(linhas);
