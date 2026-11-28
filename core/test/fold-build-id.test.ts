/**
 * §10.6 — `foldBuildId` é o hash do binário do `fold`, e é o que descarta um snapshot herdado
 * de outra interpretação. O defeito que este arquivo trava: até 2026-11-28 o shell passava uma
 * constante, então o valor era o mesmo em toda versão e nenhum snapshot era descartado numa
 * atualização. A propriedade normativa não é "o valor tem tal forma", é "o valor muda quando
 * a interpretação muda, e só então".
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { calcularFoldBuildId } from '../src/composition/foldBuildId.ts';

function l1Falso(arquivos: Record<string, string>): string {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'fold-build-id-'));
  for (const [rel, conteudo] of Object.entries(arquivos)) {
    fs.mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true });
    fs.writeFileSync(path.join(raiz, rel), conteudo);
  }
  return raiz;
}

describe('§10.6 foldBuildId — hash do L1 compilado', () => {
  it('o L1 real deste build produz um id estável, que não é a constante antiga', () => {
    const a = calcularFoldBuildId();
    const b = calcularFoldBuildId();
    assert.match(a, /^fold-[0-9a-f]{16}$/);
    assert.equal(a, b, 'mesmo build, mesmo id');
    assert.notEqual(a, 'comunidade-app');
  });

  it('muda quando o código de interpretação muda', () => {
    const raiz = l1Falso({ 'fold/index.js': 'export const a = 1;', 'opCodec/index.js': 'export const b = 2;' });
    const antes = calcularFoldBuildId(raiz);
    fs.writeFileSync(path.join(raiz, 'fold/index.js'), 'export const a = 3;');
    assert.notEqual(calcularFoldBuildId(raiz), antes);
  });

  it('muda quando um arquivo é criado ou renomeado, mesmo com o conteúdo igual', () => {
    const raiz = l1Falso({ 'fold/index.js': 'x' });
    const antes = calcularFoldBuildId(raiz);
    fs.renameSync(path.join(raiz, 'fold/index.js'), path.join(raiz, 'fold/apply.js'));
    const renomeado = calcularFoldBuildId(raiz);
    assert.notEqual(renomeado, antes);
    fs.writeFileSync(path.join(raiz, 'fold/novo.js'), '');
    assert.notEqual(calcularFoldBuildId(raiz), renomeado);
  });

  it('não muda por mapa de fonte nem por declaração de tipo', () => {
    const raiz = l1Falso({ 'fold/index.js': 'x', 'fold/index.js.map': '{}', 'fold/index.d.ts': 'export {}' });
    const antes = calcularFoldBuildId(raiz);
    fs.writeFileSync(path.join(raiz, 'fold/index.js.map'), '{"mudou":true}');
    fs.writeFileSync(path.join(raiz, 'fold/index.d.ts'), 'export declare const a: number;');
    assert.equal(calcularFoldBuildId(raiz), antes);
  });

  it('não depende da ordem em que o sistema de arquivos lista os diretórios', () => {
    const a = l1Falso({ 'a/x.js': '1', 'b/y.js': '2' });
    const b = l1Falso({ 'b/y.js': '2', 'a/x.js': '1' });
    assert.equal(calcularFoldBuildId(a), calcularFoldBuildId(b));
  });

  it('sem nenhum módulo compilado, recusa em vez de devolver um id que casaria com qualquer coisa', () => {
    const raiz = l1Falso({ 'fold/index.js.map': '{}' });
    assert.throws(() => calcularFoldBuildId(raiz), (e: unknown) => (e as { code?: string }).code === 'E_BOOT');
  });
});
