// Forma canônica do estado, para comparar computadores.
import { createHash } from 'node:crypto';
import type { Estado } from '../../src/l1/ordem/index.ts';

function canonico(v: unknown): unknown {
  if (v instanceof Uint8Array) return `0x${Buffer.from(v).toString('hex')}`;
  if (typeof (v as Iterable<unknown> | null)?.[Symbol.iterator] === 'function' && typeof (v as Map<unknown, unknown>).get === 'function') return { M: [...(v as Map<unknown, unknown>)].map(([k, x]) => [String(k), canonico(x)]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)) };
  if (v instanceof Set) return { S: [...v].map((x) => JSON.stringify(canonico(x))).sort() };
  if (Array.isArray(v)) return v.map(canonico);
  if (v !== null && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) o[k] = canonico((v as Record<string, unknown>)[k]);
    return o;
  }
  return v;
}

export const texto = (e: Estado): string => JSON.stringify(canonico(e));
export const resumo = (e: Estado): string => createHash('sha256').update(texto(e)).digest('hex');
