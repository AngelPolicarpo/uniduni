import assert from 'node:assert/strict';
import { it } from 'node:test';
import { aoMenosUm, chave, inteiro, le, lista, natural, numero, objeto, osQueServem, ouNada, sim, talvez, texto, textoLivre, um } from '../../src/l3/ipcRenderer/argumento.ts';

const forma = { id: chave, texto: textoLivre, dados: talvez(objeto({ ativo: sim, limite: ouNada(aoMenosUm) })) };
const id = 'ba'.repeat(32);

it('normaliza chaves, descarta extras e distingue omissão de null', () => {
  assert.deepEqual(le({ id: id.toUpperCase(), texto: '', extra: 1 }, forma), { id, texto: '' });
  assert.deepEqual(le({ id, texto: 'a', dados: { ativo: false, limite: null, extra: 1 } }, forma),
    { id, texto: 'a', dados: { ativo: false, limite: null } });
  for (const dados of [false, [], null, {}, { ativo: 1, limite: 1 }, { ativo: true, limite: '1' }, { ativo: true, limite: 0 }]) {
    assert.throws(() => le({ id, texto: 'a', dados }, forma), { code: 'E_VALIDATION', field: 'dados' });
  }
});

it('só aceita campos próprios e recusa chaves, números e opções malformados', () => {
  for (const v of [null, [], Object.create({ id }), { id: id.slice(2) }, { id: 'z'.repeat(64) }]) {
    assert.throws(() => le(v, forma), { code: 'E_VALIDATION', field: 'id' });
  }
  for (const x of [NaN, Infinity, -Infinity, '42', null]) assert.throws(() => le({ x }, { x: numero }), { field: 'x' });
  for (const x of [0.1, 2 ** 53]) assert.throws(() => le({ x }, { x: inteiro }), { field: 'x' });
  assert.throws(() => le({ x: -1 }, { x: natural }), { field: 'x' });
  assert.throws(() => le({ x: 'apagar' }, { x: um('open', 'folder') }), { field: 'x' });
});

it('uma lista obrigatória rejeita lacunas e itens inválidos, a filtrada aproveita os válidos', () => {
  for (const itens of [['a', 1], [''], new Array(2), ['a', , 'b'], 'x']) {
    assert.throws(() => le({ itens }, { itens: lista(texto) }), { code: 'E_VALIDATION', field: 'itens' });
  }
  assert.deepEqual(le({ itens: ['a', , false, 'b'] }, { itens: osQueServem(texto) }), { itens: ['a', 'b'] });
});
