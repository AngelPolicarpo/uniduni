// O número anunciado nas conexões protege a ordem que todos precisam calcular igual.
// Uma alteração nestes arquivos pede revisão. Se mudar o resultado de qualquer registro,
// suba a versão em passo.ts e acrescente o resumo novo à tabela. Em mudanças de forma
// sem efeito na interpretação, basta atualizar o resumo após conferir os ensaios.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { it } from 'node:test';
import { VERSAO_DAS_REGRAS } from '../../../src/l1/ordem/index.ts';

const versoes: Readonly<Record<number, string>> = {
  2: 'cbed9663cf045c9619944d0314f8d5358815834af313e33c0718098353e67a95',
  1: 'b4a295d21a0d450388404d5eac2acef57b4e694a19e364c3d393b8d8b0537a94',
};

it('o conjunto de regras tem uma versão conhecida pelos participantes', () => {
  const raiz = new URL(existsSync(new URL('../../../src/l1/ordem/passo.ts', import.meta.url))
    ? '../../../src/l1/' : '../../../../src/l1/', import.meta.url);
  const hash = createHash('sha256');
  for (const grupo of ['ordem', 'fold', 'idgen', 'permissions', 'opCodec']) {
    const dir = new URL(grupo + '/', raiz);
    for (const arquivo of readdirSync(dir).filter((f) => f.endsWith('.ts')).sort()) {
      const fonte = readFileSync(new URL(arquivo, dir), 'utf8').replaceAll('\r\n', '\n');
      hash.update(grupo + '/' + arquivo + '\0').update(fonte).update('\0');
    }
  }
  assert.equal(hash.digest('hex'), versoes[VERSAO_DAS_REGRAS], 'Revise a compatibilidade das regras da comunidade');
});
