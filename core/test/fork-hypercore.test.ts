/**
 * §18.9 (emenda de 2026-12-02, B70) — o cabo de L0 diante do fork de L-4, contra o
 * `hypercore` de verdade.
 *
 * Duas instalações com a mesma chave escrevem blocos diferentes no mesmo índice; um leitor
 * que conhece os dois ramos faz o hypercore achar duas assinaturas válidas para o mesmo
 * comprimento. O que se afirma, medido em `hypercore@11.35.1`:
 * - o `conflict` chega ao cabo nas duas pontas que se encontraram;
 * - o hypercore fecha as sessões, e o cabo **reabre** o core antes de avisar: quem o usa
 *   continua lendo, e o ouvinte de `append` continua ouvindo;
 * - reaberto, o escritor escreve (é o produto quem tem de parar — o hypercore não para);
 * - o conflito volta quando o ramo divergente reconecta.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import Hypercore from 'hypercore';
import { openCore, openWritableCore, type CoreHandle } from '../src/l0/corestore/index.ts';
import { tempDir } from './helpers/composition.ts';
import { keypairFromSeed } from './helpers/world.ts';

type Fluxo = NodeJS.ReadWriteStream & { destroy(): void; on(ev: 'error', f: () => void): unknown };

/** Liga dois cabos por um par de streams de protocolo, como o mux faz no produto. */
function ligar(x: CoreHandle, y: CoreHandle): () => void {
  const criar = (Hypercore as unknown as { createProtocolStream(i: boolean): Fluxo }).createProtocolStream;
  const a = criar(true);
  const b = criar(false);
  a.on('error', () => {});
  b.on('error', () => {});
  a.pipe(b).pipe(a);
  x.replicate?.(a);
  y.replicate?.(b);
  return () => {
    a.destroy();
    b.destroy();
  };
}

async function ate(cond: () => boolean, rotulo: string, ms = 20_000): Promise<void> {
  const limite = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > limite) assert.fail(`esperando: ${rotulo}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** O leitor só produz a prova do seu ramo com os blocos (e os nós da árvore) em mãos. */
async function todosOsBlocos(core: CoreHandle, n: number, rotulo: string, ms = 20_000): Promise<void> {
  const limite = Date.now() + ms;
  for (let i = 0; i < n; i++) {
    while ((await core.get(i)) === null) {
      if (Date.now() > limite) assert.fail(`esperando: ${rotulo} (bloco ${i})`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}

describe('§18.9 — o cabo do core diante do fork (L-4)', { timeout: 60_000 }, () => {
  it('avisa nas duas pontas, reabre antes de avisar e continua utilizável', async () => {
    const dir = tempDir('fork-hypercore');
    const kp = keypairFromSeed('fork-l4');
    const a = await openWritableCore(path.join(dir, 'a'), kp);
    const b = await openWritableCore(path.join(dir, 'b'), kp);
    const m = await openCore(path.join(dir, 'm'), kp.publicKey);
    try {
      for (const w of [a, b]) await w.append([Buffer.from('genese'), Buffer.from('x')]);
      await a.append([Buffer.from('ramo-a')]);
      await b.append([Buffer.from('ramo-b'), Buffer.from('mais-b')]);

      const conflitos: string[] = [];
      m.onConflict?.((ev) => conflitos.push(`m@${ev.length}`));
      b.onConflict?.((ev) => conflitos.push(`b@${ev.length}`));
      let appendsEmB = 0;
      b.onAppend(() => appendsEmB++);

      let desligar = ligar(a, m);
      m.download?.();
      await ate(() => m.length === 3, 'o leitor baixar o ramo a');
      await todosOsBlocos(m, 3, 'o leitor ter os blocos do ramo a');
      desligar();

      desligar = ligar(b, m);
      await ate(() => conflitos.length === 2, 'o conflito nas duas pontas');
      desligar();
      assert.deepEqual([...conflitos].sort(), ['b@3', 'm@3']);

      // Reaberto pelo cabo: o leitor lê o que tinha, e o escritor escreve e é ouvido.
      assert.equal(Buffer.from((await m.get(2))!).toString(), 'ramo-a');
      const antes = appendsEmB;
      await b.append([Buffer.from('depois')]);
      await ate(() => appendsEmB > antes, 'o ouvinte de append sobreviver à reabertura');
      assert.equal(b.length, 5);

      // O ramo divergente reconecta: o conflito volta, e o cabo reabre de novo.
      desligar = ligar(b, m);
      await ate(() => conflitos.length === 4, 'o conflito voltar na reconexão');
      desligar();
      assert.equal(b.length, 5);
    } finally {
      for (const c of [a, b, m]) await c.close().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('quem fecha o cabo não o vê reaberto', async () => {
    const dir = tempDir('fork-fechado');
    const kp = keypairFromSeed('fork-fechado');
    const a = await openWritableCore(path.join(dir, 'a'), kp);
    await a.append([Buffer.from('g')]);
    let avisos = 0;
    a.onConflict?.(() => avisos++);
    await a.close();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(avisos, 0);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
