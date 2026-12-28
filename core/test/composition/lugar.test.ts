// A mesma pasta de sempre, ou uma cópia dela.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { confereOLugar } from '../../src/composition/lugar.ts';

let raiz: string;
let dir: string;
let n = 0;
let copias = 0;
const confere = (d = dir): Promise<string> => confereOLugar(d, () => { copias++; });
/** O app já rodou aqui. */
const usada = (d = dir): void => { fs.mkdirSync(path.join(d, 'cores'), { recursive: true }); };

before(() => { raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'uniduni-lugar-')); });
after(() => { fs.rmSync(raiz, { recursive: true, force: true }); });
beforeEach(() => { dir = path.join(raiz, String(n++)); copias = 0; });

describe('o lugar dos dados', () => {
  it('na primeira vez não há de onde copiar, e reabrir é o mesmo lugar', async () => {
    const lugar = await confere();
    usada();
    for (let i = 0; i < 3; i++) assert.equal(await confere(), lugar);
    assert.equal(copias, 0);
  });
  it('a pasta copiada é percebida uma vez só, e a original continua sendo a dela', async () => {
    const lugar = await confere();
    usada();
    fs.cpSync(dir, `${dir}-copia`, { recursive: true });
    const outro = await confere(`${dir}-copia`);
    assert.notEqual(outro, lugar);
    assert.equal(await confere(`${dir}-copia`), outro);
    assert.equal(copias, 1);
    assert.equal(await confere(), lugar);
    assert.equal(copias, 1);
  });
  it('também quando a cópia guarda as horas dos arquivos', async () => {
    await confere();
    usada();
    fs.cpSync(dir, `${dir}-copia`, { recursive: true, preserveTimestamps: true });
    await confere(`${dir}-copia`);
    assert.equal(copias, 1);
  });
  it('mudar a pasta de nome no mesmo disco não é copiar', async () => {
    const lugar = await confere();
    usada();
    fs.renameSync(dir, `${dir}-outra`);
    assert.equal(await confere(`${dir}-outra`), lugar);
    assert.equal(copias, 0);
  });
  it('a cópia que voltou para o nome de antes também é percebida', async () => {
    await confere();
    usada();
    fs.cpSync(dir, `${dir}-guardada`, { recursive: true });
    fs.rmSync(dir, { recursive: true });
    fs.renameSync(`${dir}-guardada`, dir);
    await confere();
    assert.equal(copias, 1);
  });
  for (const [como, estraga] of [
    ['sumiu', (f: string) => { fs.rmSync(f); }],
    ['não se lê', (f: string) => { fs.writeFileSync(f, '{"arqui'); }],
    ['é de outra coisa', (f: string) => { fs.writeFileSync(f, '[]'); }],
  ] as const) it(`com registros e a marca que ${como}, vale como cópia`, async () => {
    await confere();
    usada();
    estraga(path.join(dir, 'lugar.json'));
    await confere();
    assert.equal(copias, 1);
    await confere();
    assert.equal(copias, 1);
  });
  it('se não deu para tratar a cópia, na próxima vez tenta de novo', async () => {
    usada();
    await assert.rejects(confereOLugar(dir, () => { throw new Error('o banco está ocupado'); }));
    await confere();
    assert.equal(copias, 1);
  });
});
