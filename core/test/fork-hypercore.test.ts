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
import { CoreHandleImpl, type CoreHandle } from '../src/l0/corestore/index.ts';
import { tempDir } from './helpers/composition.ts';
import { keypairFromSeed } from './helpers/world.ts';

// Registros isolados permitem criar os dois ramos e controlar a reabertura de um deles.
// O caso com vários registros no banco compartilhado fica em l0/corestore/loja.test.ts.
async function abre(dir: string, chave: Buffer | ReturnType<typeof keypairFromSeed>) {
  const abrir = async () => {
    const h = new Hypercore(dir, Buffer.isBuffer(chave) ? { key: chave } : { key: chave.publicKey, keyPair: chave, compat: true });
    await h.ready();
    return h;
  };
  return new CoreHandleImpl(await abrir(), abrir);
}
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
    const a = await abre(path.join(dir, 'a'), kp);
    const b = await abre(path.join(dir, 'b'), kp);
    const m = await abre(path.join(dir, 'm'), kp.publicKey);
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

  /**
   * Um escritor sob o cabo com fábrica de reabertura controlada, outro escritor com a mesma
   * chave e um leitor com o ramo do segundo: ligar o cabo ao leitor provoca o conflito.
   */
  async function cenarioDeReabertura(rotulo: string, abrir: (abrirDeVerdade: () => Promise<Hypercore>) => Promise<Hypercore>) {
    const dir = tempDir(rotulo);
    const kp = keypairFromSeed(rotulo);
    const caminho = path.join(dir, 'a');
    const abrirDeVerdade = async (): Promise<Hypercore> => {
      const h = new Hypercore(caminho, { key: kp.publicKey, keyPair: kp, compat: true });
      await h.ready();
      return h;
    };
    const a = new CoreHandleImpl(await abrirDeVerdade(), () => abrir(abrirDeVerdade));
    const b = await abre(path.join(dir, 'b'), kp);
    const m = await abre(path.join(dir, 'm'), kp.publicKey);
    for (const w of [a, b]) await w.append([Buffer.from('genese'), Buffer.from('x')]);
    await a.append([Buffer.from('ramo-a'), Buffer.from('mais-a')]);
    await b.append([Buffer.from('ramo-b')]);
    let desligar = ligar(b, m);
    m.download?.();
    await ate(() => m.length === 3, 'o leitor baixar o ramo b');
    await todosOsBlocos(m, 3, 'o leitor ter os blocos do ramo b');
    desligar();
    desligar = ligar(a, m);
    return { dir, caminho, a, b, m, desligar };
  }

  it('fechar o cabo no meio da reabertura espera por ela, e nada fica aberto no diretório', async () => {
    let liberar!: () => void;
    const portao = new Promise<void>((r) => (liberar = r));
    let pedidas = 0;
    let aberto: Hypercore | null = null;
    const c = await cenarioDeReabertura('fork-reabrindo', async (abrirDeVerdade) => {
      pedidas++;
      await portao;
      aberto = await abrirDeVerdade();
      return aberto;
    });
    try {
      let avisos = 0;
      c.a.onConflict?.(() => avisos++);
      await ate(() => pedidas === 1, 'a reabertura começar');
      c.desligar();

      let fechou = false;
      const fechando = c.a.close().then(() => (fechou = true));
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(fechou, false, '`close` voltou com a reabertura ainda abrindo o diretório');

      liberar();
      await fechando;
      assert.equal(aberto!.closed, true, 'o core reaberto ficou aberto sem dono');
      assert.equal(avisos, 0, 'quem fechou o cabo recebeu o aviso da reabertura');
      // O diretório está livre: abre de novo e sai inteiro.
      const depois = new Hypercore(c.caminho, { compat: true });
      await depois.ready();
      await depois.close();
    } finally {
      for (const x of [c.b, c.m]) await x.close().catch(() => {});
      fs.rmSync(c.dir, { recursive: true, force: true });
    }
  });

  it('a reabertura não desiste: o aviso do conflito sai mesmo depois de várias tentativas falhas', async () => {
    let falhas = 0;
    const c = await cenarioDeReabertura('fork-teimoso', async (abrirDeVerdade) => {
      // Mais falhas do que a lista de esperas: antes, o cabo desistia na quarta e o conflito
      // ficava sem aviso — a comunidade bifurcada seguia sem marca.
      if (falhas < 5) {
        falhas++;
        throw new Error('armazenamento ainda fechando');
      }
      return await abrirDeVerdade();
    });
    try {
      const avisos: number[] = [];
      c.a.onConflict?.((ev) => avisos.push(ev.length));
      await ate(() => avisos.length > 0, 'o aviso do conflito depois das falhas', 30_000);
      c.desligar();
      assert.equal(falhas, 5);
      assert.equal(Buffer.from((await c.a.get(2))!).toString(), 'ramo-a', 'o cabo reaberto lê o que tinha');
    } finally {
      for (const x of [c.a, c.b, c.m]) await x.close().catch(() => {});
      fs.rmSync(c.dir, { recursive: true, force: true });
    }
  });

  it('quem fecha o cabo não o vê reaberto', async () => {
    const dir = tempDir('fork-fechado');
    const kp = keypairFromSeed('fork-fechado');
    const a = await abre(path.join(dir, 'a'), kp);
    await a.append([Buffer.from('g')]);
    let avisos = 0;
    a.onConflict?.(() => avisos++);
    await a.close();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(avisos, 0);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
