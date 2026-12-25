// Rede de mentira entre os nós: liga, corta e atrasa.
import type { No } from './no.ts';

export const dorme = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function atraso(ms: () => number): (de: any, para: any) => void {
  return (de, para) => {
    let livre = 0;
    const fila: Buffer[] = [];
    de.on('data', (b: Buffer) => {
      // Os bytes chegam na ordem, como num TCP: o relógio solta o primeiro da fila, seja qual for.
      fila.push(b);
      livre = Math.max(livre, performance.now() + ms());
      setTimeout(() => { const c = fila.shift()!; if (!para.destroyed) para.write(c); }, livre - performance.now());
    });
  };
}

export type Fio = { readonly a: No; readonly b: No; corta(): void; vivo(): boolean };

/** De quanto em quanto tempo dois computadores ligados comparam o que têm. */
export const AVISO_MS = Number(process.env['G15_AVISO_MS'] ?? 1000);

/** `ms` = atraso de ida, sorteado a cada pacote. */
export function liga(a: No, b: No, ms?: () => number): Fio {
  const x = a.base.replicate(true);
  const y = b.base.replicate(false);
  x.on('error', () => {});
  y.on('error', () => {});
  if (ms === undefined) x.pipe(y).pipe(x);
  else { const p = atraso(ms); p(x, y); p(y, x); }
  let vivo = true;
  const avisa = (): void => { a.avisa(b); b.avisa(a); };
  avisa();
  const relogio = setInterval(avisa, AVISO_MS);
  const fim = (): void => { vivo = false; clearInterval(relogio); if (!x.destroyed) x.destroy(); if (!y.destroyed) y.destroy(); };
  x.on('close', fim);
  y.on('close', fim);
  return { a, b, corta: fim, vivo: () => vivo };
}

export async function ate(cond: () => Promise<boolean> | boolean, ms: number, passoMs = 15): Promise<boolean> {
  const fim = Date.now() + ms;
  for (;;) {
    if (await cond()) return true;
    if (Date.now() > fim) return false;
    await dorme(passoMs);
  }
}

/** Gerador determinístico: a mesma semente refaz a mesma rodada. */
export function sorteio(semente: number): () => number {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
