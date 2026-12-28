// Um recomeço é justo? E de dois do mesmo ponto, qual vale? Só funções puras: quem propõe e assina recomeços é
// `l2/consenso/recomeco.ts`.
import type { Estado, RecomecoLido } from './passo.ts';
import { assinaram, horaDaRodada, porChegada } from './passo.ts';
import { PRIMEIROS } from './guardioes.ts';

/** Diferença de relógio tolerada. Também o quanto os que sumiram podem ter confirmado entre si depois de os outros saírem. */
export const FOLGA_MS = 60 * 60 * 1000;

/**
 * Em que corte fica claro que os guardiões não tinham sumido na hora do recomeço? `horas`: quando cada corte
 * foi confirmado, desde o ponto de onde o recomeço saiu. `-1`: em nenhum.
 */
export function ondeDesmente(r: RecomecoLido, horas: readonly number[], sumido: number): number {
  const quando = horaDaRodada(r.rodada);
  const folga = Math.min(FOLGA_MS, sumido / 10);
  return horas.findIndex((t, i) => (t > quando - sumido + folga && t <= quando) || (i > 0 && horas[i - 1]! <= quando && t > quando && t - horas[i - 1]! < sumido));
}

/** Quantos dos primeiros da comunidade assinaram, e a posição de todos os que assinaram, por ordem de chegada. */
export function forca(r: RecomecoLido, e: Estado): { primeiros: number; ordem: number[] } {
  const fila = [...e.chegada.keys()].sort(porChegada(e));
  const isolados = new Set([...e.aposentados.values()].filter((p) => p.motivo === 'isolado' && !e.escritorDe.has(p.identidade)).map((p) => p.identidade));
  const ordem = [...assinaram(e, r)].filter((id) => !isolados.has(id)).map((id) => fila.indexOf(id)).filter((i) => i >= 0).sort((a, b) => a - b);
  return { primeiros: ordem.filter((i) => i <= PRIMEIROS).length, ordem };
}

/**
 * Dois recomeços do mesmo ponto: qual vale? Acontece se quem ficou não se encontrou por mais que o prazo,
 * ou se contas falsas dizem que todos sumiram. Vence o que mais gente entre as primeiras a entrar assinou;
 * depois, o de quem entrou antes. Negativo: `a`.
 */
export function comparaRecomecos(a: RecomecoLido, b: RecomecoLido, e: Estado): number {
  const [x, y] = [forca(a, e), forca(b, e)];
  if (x.primeiros !== y.primeiros) return y.primeiros - x.primeiros;
  for (let i = 0; i < Math.max(x.ordem.length, y.ordem.length); i++) { const d = (x.ordem[i] ?? 1e9) - (y.ordem[i] ?? 1e9); if (d !== 0) return d; }
  return Buffer.compare(a.rodada, b.rodada) || Buffer.compare(a.corpo, b.corpo);
}
