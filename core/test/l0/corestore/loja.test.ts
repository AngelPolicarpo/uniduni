// Muitos registros num banco só: o que um faz não toca no outro, e o que se apaga volta ao disco.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import Hypercore from 'hypercore';
import hypercoreCrypto from 'hypercore-crypto';
import { Loja, bancoDe } from '../../../src/l0/corestore/loja.ts';
import type { CoreHandle } from '../../../src/l0/corestore/index.ts';

const MIB = 1024 * 1024;
let raiz: string;
let dir: string;
let n = 0;
before(() => { raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'uniduni-loja-')); });
after(() => { fs.rmSync(raiz, { recursive: true, force: true }); });
beforeEach(() => { dir = path.join(raiz, String(n++)); });

const par = (): { publicKey: Buffer; secretKey: Buffer } => hypercoreCrypto.keyPair();
const b = (s: string): Buffer => Buffer.from(s);
const le = async (c: CoreHandle, i: number): Promise<string | null> => { const x = await c.get(i); return x === null ? null : Buffer.from(x).toString(); };
/** O que a pasta ocupa no disco, contando o que está só reservado. */
const ocupa = (d: string): number => fs.readdirSync(d, { recursive: true, withFileTypes: true }).reduce((s, f) => s + (f.isFile() ? fs.statSync(path.join(f.parentPath, f.name)).blocks * 512 : 0), 0);
async function ate(oque: string, fn: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  for (const fim = performance.now() + ms; !(await fn());) {
    if (performance.now() > fim) assert.fail(`não aconteceu: ${oque}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}
/** Um cabo entre dois registros, como o de duas pessoas conectadas. */
function liga(x: CoreHandle, y: CoreHandle): () => void {
  type Fio = NodeJS.ReadWriteStream & { destroy(): void };
  const fio = (Hypercore as unknown as { createProtocolStream(comeca: boolean): Fio }).createProtocolStream;
  const [p, q] = [fio(true), fio(false)];
  for (const f of [p, q]) f.on('error', () => {});
  p.pipe(q).pipe(p);
  x.replicate!(p);
  y.replicate!(q);
  return () => { p.destroy(); q.destroy(); };
}

describe('Loja', () => {
  it('guarda o meu e o dos outros lado a lado, e tudo está lá ao reabrir', async () => {
    const meu = par(); const dela = par();
    const casaDela = new Loja(path.join(dir, 'ela'), 'mensagens');
    const original = await casaDela.abre({ key: dela.publicKey, par: dela, dono: 'c1' });
    await original.append([b('oi'), b('tudo bem?')]);
    let l = new Loja(path.join(dir, 'eu'), 'mensagens');
    const m = await l.abre({ key: meu.publicKey, par: meu, dono: 'c1/self' });
    const copia = await l.abre({ key: dela.publicKey, dono: 'c1/peer' });
    await m.append([b('oi, tudo!')]);
    const solta = liga(original, copia);
    copia.download!();
    await ate('a cópia chegar', async () => (await le(copia, 1)) === 'tudo bem?');
    solta();
    assert.deepEqual([m.length, await le(m, 0), copia.length, await le(copia, 0)], [1, 'oi, tudo!', 2, 'oi']);
    await assert.rejects(copia.append([b('não é meu')]), 'na cópia do que é de outra pessoa não se escreve');
    await l.close();
    l = new Loja(path.join(dir, 'eu'), 'mensagens');
    const [m2, copia2] = await Promise.all([l.abre({ key: meu.publicKey, par: meu, dono: 'c1/self' }), l.abre({ key: dela.publicKey, dono: 'c1/peer' })]);
    assert.deepEqual([await le(m2, 0), await le(copia2, 1)], ['oi, tudo!', 'tudo bem?']);
    await m2.append([b('voltei')]);
    assert.equal(m2.length, 2);
    await Promise.all([l.close(), casaDela.close()]);
  });

  it('muitos abertos e escritos ocupam o disco de um só', async () => {
    const l = new Loja(dir, 'mensagens');
    for (let i = 0; i < 25; i++) {
      const p = par();
      await (await l.abre({ key: p.publicKey, par: p, dono: `c${i}` })).append([b('uma mensagem')]);
    }
    const mib = ocupa(dir) / MIB;
    assert.ok(mib < 24, `25 registros reservam ${mib.toFixed(1)} MiB`);
    await l.close();
  });

  it('a mesma chave dita por outro lugar é recusada, e o que é dela segue de pé', async () => {
    const p = par();
    const l = new Loja(dir, 'mensagens');
    const certo = await l.abre({ key: p.publicKey, par: p, dono: 'c1/peer' });
    await certo.append([b('só da c1')]);
    await assert.rejects(l.abre({ key: p.publicKey, dono: 'c2/peer' }), { code: 'E_WRONG_COMMUNITY' });
    await certo.append([b('e continua')]);
    assert.deepEqual([certo.length, await le(certo, 1)], [2, 'e continua']);
    await certo.close();
    await assert.rejects(l.abre({ key: p.publicKey, dono: 'c2/peer' }), { code: 'E_WRONG_COMMUNITY' }, 'com ele fechado também');
    assert.equal((await l.abre({ key: p.publicKey, par: p, dono: 'c1/peer' })).length, 2);
    await l.close();
  });

  it('o mesmo aberto duas vezes é um só, e fecha quando a última fecha', async () => {
    const p = par();
    const l = new Loja(dir, 'mensagens');
    const abre = (): ReturnType<Loja['abre']> => l.abre({ key: p.publicKey, par: p, dono: 'x' });
    const [um, dois] = await Promise.all([abre(), abre()]);
    await um.append([b('a')]);
    assert.equal(dois.length, 1);
    await um.close();
    await dois.append([b('b')]);
    assert.equal(await le(dois, 1), 'b');
    // Fechar e abrir na mesma hora: quem abre espera o de antes soltar os dados.
    for (let i = 0; i < 20; i++) { const x = await abre(); await x.append([b(`v${i}`)]); void x.close(); }
    await dois.close();
    const ultimo = await abre();
    assert.deepEqual([ultimo.length, await le(ultimo, 21)], [22, 'v19']);
    await l.close();
  });

  it('um registro bifurcado reabre sozinho, sem mexer nos vizinhos do mesmo banco', async () => {
    const meu = par(); const outro = par();
    const aqui = new Loja(path.join(dir, 'a'), 'mensagens');
    const la = new Loja(path.join(dir, 'b'), 'mensagens');
    const meio = new Loja(path.join(dir, 'm'), 'mensagens');
    const [x, y, vizinho, leitor] = await Promise.all([
      aqui.abre({ key: meu.publicKey, par: meu, dono: 'x' }), la.abre({ key: meu.publicKey, par: meu, dono: 'x' }),
      aqui.abre({ key: outro.publicKey, par: outro, dono: 'y' }), meio.abre({ key: meu.publicKey, dono: 'x' }),
    ]);
    for (const w of [x, y]) await w.append([b('início')]);
    // Com o mesmo tamanho, nenhum pede nada ao outro e ninguém percebe.
    await x.append([b('daqui'), b('e mais')]);
    await y.append([b('de lá')]);
    await vizinho.append([b('vizinho')]);
    let solta = liga(y, leitor);
    leitor.download!();
    await ate('quem lê ter o de lá', async () => (await le(leitor, 1)) === 'de lá');
    solta();
    const viu: number[] = [];
    let ouvidos = 0;
    x.onConflict!(({ length }) => { viu.push(length); });
    x.onAppend(() => { ouvidos++; });
    solta = liga(x, leitor);
    await ate('o conflito ser visto', () => viu.length === 1);
    solta();
    assert.equal(await le(x, 1), 'daqui', 'reaberto, com o que tinha');
    await x.append([b('depois')]);
    await ate('quem ouvia continuar ouvindo', () => ouvidos === 1);
    await vizinho.append([b('nem percebeu')]);
    assert.deepEqual([x.length, vizinho.length, await le(vizinho, 1)], [4, 2, 'nem percebeu']);
    await Promise.all([aqui.close(), la.close(), meio.close()]);
  });

  it('o que se apaga volta ao disco, e o resto continua lá', async () => {
    const l = new Loja(dir, 'anexos');
    const some = par(); const fica = par();
    const vai = await l.abre({ key: some.publicKey, par: some, dono: 'c1' });
    const resta = await l.abre({ key: fica.publicKey, par: fica, dono: 'c2' });
    const pedaco = (): Buffer => crypto.randomBytes(64 * 1024);
    const guardado = pedaco();
    // Misturados, como na vida: o que fica divide arquivo com o que sai.
    for (let i = 0; i < 40; i++) {
      await vai.append(Array.from({ length: 48 }, pedaco));
      if (i % 8 === 0) await resta.append([guardado]);
    }
    const cheio = ocupa(dir);
    assert.ok(cheio > 118 * MIB, `120 MiB escritos, ${(cheio / MIB).toFixed(1)} no disco`);
    await vai.close();
    await l.apaga(some.publicKey);
    await l.arruma();
    const depois = ocupa(dir);
    assert.ok(depois < cheio - 90 * MIB, `de ${(cheio / MIB).toFixed(1)} para ${(depois / MIB).toFixed(1)} MiB`);
    for (let i = 0; i < 5; i++) assert.ok(guardado.equals(Buffer.from((await resta.get(i))!)), 'o que ficou está inteiro');
    const denovo = await l.abre({ key: some.publicKey, dono: 'outro lugar' });
    assert.equal(denovo.length, 0, 'apagado de verdade: a chave volta a ser de quem chegar');
    await l.close();
  });

  it('apagar blocos de um arquivo também devolve o espaço', async () => {
    const l = new Loja(dir, 'anexos');
    const p = par();
    const c = await l.abre({ key: p.publicKey, par: p, dono: 'c' });
    for (let i = 0; i < 40; i++) await c.append(Array.from({ length: 48 }, () => crypto.randomBytes(64 * 1024)));
    const cheio = ocupa(dir);
    await c.clear!(0, 48 * 30 - 1);
    await l.arruma();
    const depois = ocupa(dir);
    assert.ok(depois < cheio - 60 * MIB, `de ${(cheio / MIB).toFixed(1)} para ${(depois / MIB).toFixed(1)} MiB`);
    assert.equal(await c.get(0), null);
    assert.equal((await c.get(48 * 40 - 1))!.length, 64 * 1024);
    await l.close();
  });

  it('a pasta copiada para outro lugar abre com tudo', async () => {
    const p = par();
    const l = new Loja(path.join(dir, 'antes'), 'mensagens');
    await (await l.abre({ key: p.publicKey, par: p, dono: 'c' })).append([b('veio junto')]);
    await l.close();
    fs.cpSync(path.join(dir, 'antes'), path.join(dir, 'depois'), { recursive: true });
    const copia = new Loja(path.join(dir, 'depois'), 'mensagens');
    const c = await copia.abre({ key: p.publicKey, par: p, dono: 'c' });
    assert.equal(await le(c, 0), 'veio junto');
    await c.append([b('e escreve')]);
    await copia.close();
  });

  it('um banco que não abre não condena os pedidos seguintes', async () => {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    fs.writeFileSync(dir, 'um arquivo no lugar da pasta');
    const l = new Loja(dir, 'mensagens');
    const p = par();
    await assert.rejects(l.abre({ key: p.publicKey, par: p, dono: 'c' }));
    fs.rmSync(dir);
    assert.equal((await l.abre({ key: p.publicKey, par: p, dono: 'c' })).length, 0);
    await l.close();
  });

  it('fechada, solta tudo e não abre mais nada', async () => {
    const l = new Loja(dir, 'mensagens');
    const p = par();
    await (await l.abre({ key: p.publicKey, par: p, dono: 'c' })).append([b('x')]);
    await l.close();
    await assert.rejects(l.abre({ key: p.publicKey, par: p, dono: 'c' }), { code: 'E_CANCELLED' });
    fs.rmSync(dir, { recursive: true });
    await new Loja(dir, 'mensagens').close();
  });

  it('o RocksDB responde pelos nomes que a arrumação lê', async () => {
    fs.mkdirSync(dir, { recursive: true });
    const banco = bancoDe(dir, 'anexos');
    await banco.ready();
    for (const nome of ['total-sst-files-size', 'live-blob-file-garbage-size', 'live-blob-file-size']) assert.match(String(await banco.db.getProperty(`rocksdb.${nome}`)), /^\d+$/, nome);
    await banco.close();
  });
});
