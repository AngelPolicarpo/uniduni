import { it } from 'node:test';
import assert from 'node:assert/strict';
import { FILA_VAZIA, anda, entra, escolhe, leFila, modera, sai, sobra, type Fila } from '../../src/l2/sala/fila.ts';

const [a, b, c] = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)] as const;
const d = 30_000;
const valida = (f: Fila | string): Fila => {
  assert.ok(typeof f === 'object');
  assert.deepEqual(leFila(JSON.parse(JSON.stringify(f))), f);
  return f;
};
const apresenta = (...ids: string[]): Fila => ids.reduce((f, id) => valida(entra(f, id, 0, d)), FILA_VAZIA);
const ordem = (f: Fila) => [f.vez?.keyHex, ...f.itens.map(i => i.keyHex)];

it('mover a espera preserva a vez e o relógio, inclusive se o alvo mudou', () => {
  const f = apresenta(a,b,c);
  const movida = valida(modera(f, 'move', c, undefined, 100, d, 0));
  assert.deepEqual(ordem(movida), [a,c,b]);
  assert.equal(movida.vez, f.vez);
  assert.deepEqual(ordem(valida(modera(movida, 'move', c, undefined, 100, d, 1))), [a,b,c]);
  for (const i of [-1, 0.5, 2, Infinity]) assert.equal(modera(f, 'move', b, undefined, 100, d, i), 'invalida');
  assert.equal(modera(f, 'skip', b, undefined, 10, d), 'invalida');
  assert.equal(modera(f, 'remove', a, undefined, 10, d), 'invalida');
});

it('pausar congela o turno corrente e retomar preserva o saldo mesmo depois do prazo original', () => {
  const inicio = apresenta(a, b);
  const f = valida(modera(inicio, 'pause', a, undefined, 7_800, d));
  assert.equal(f.vez?.pausaEm, 7_800);
  assert.equal(anda(f, 4 * d, d), f);
  assert.equal(modera(f, 'pause', a, undefined, d, d), f);
  assert.equal(modera(inicio, 'pause', b, undefined, 200, d), 'invalida');
  const retomada = valida(modera(f, 'resume', undefined, undefined, 4 * d, d));
  const fim = 4 * d + d - 7_800;
  assert.equal(retomada.vez?.endsAt, fim);
  assert.equal(retomada.vez?.inicio, fim - d);
  assert.equal(modera(retomada, 'resume', undefined, undefined, fim - 1, d), retomada);
  assert.equal(anda(retomada, fim - 1, d), retomada);
  assert.deepEqual(ordem(anda(retomada, fim, d)), [b]);
  assert.equal(leFila({ ...f, pausada: false }), null);
  assert.equal(leFila({ ...f, vez: { ...f.vez, pausaEm: d } }), null);
});

it('o tempo extra durante uma pausa soma ao saldo e o relógio aceita novas pausas', () => {
  const pausa = valida(modera(apresenta(a, b), 'pause', a, undefined, d - 1, d));
  const mais = valida(modera(pausa, 'addTime', a, 60, 2 * d, d));
  const ativa = valida(modera(mais, 'resume', undefined, undefined, 3 * d, d));
  assert.equal(ativa.vez?.endsAt, 3 * d + 60_001);
  const outra = valida(modera(ativa, 'pause', a, undefined, 4 * d, d));
  assert.equal(valida(modera(outra, 'resume', undefined, undefined, 5 * d, d)).vez?.endsAt, 6 * d + 1);
});

it('sair ou pular durante a pausa mantém o próximo na espera, e fechar só bloqueia inscrições', () => {
  const f = valida(modera(apresenta(a, b), 'pause', undefined, undefined, 100, d));
  const parada = valida(sai(f, a, d, d));
  assert.deepEqual(ordem(parada), [undefined, b]);
  assert.deepEqual(modera(f, 'skip', a, undefined, d, d), parada);
  assert.deepEqual(sobra(f, new Set([b]), 300, d), parada);
  const comC = valida(entra(parada, c, d, d));
  const fechada = valida(modera(comC, 'close', undefined, undefined, d, d));
  assert.equal(entra(fechada, a, d, d), 'fechada');
  assert.deepEqual(ordem(valida(modera(fechada, 'resume', undefined, undefined, d, d))), [b, c]);
});

it('o retorno é opcional e nunca repete sozinho nem desfaz a moderação ou a saída', () => {
  const f = valida(escolhe(apresenta(a,b,c), a, 'repeat', 0, d));
  assert.deepEqual(ordem(valida(anda(f,d,d))), [b,c,a]);
  assert.deepEqual(ordem(valida(escolhe(f,a,'pass',100,d))), [b,c,a]);
  assert.deepEqual(ordem(valida(sai(f,a,100,d))), [b,c]);
  assert.deepEqual(ordem(valida(modera(f, 'skip', a, undefined, 100,d))), [b,c]);
  assert.deepEqual(ordem(anda(valida(escolhe(f,a,'once',0,d)),d,d)), [b,c]);
  assert.deepEqual(ordem(anda(valida(escolhe(apresenta(a),a,'repeat',0,d)),d,d)), [undefined]);
  assert.equal(escolhe(f,b,'pass',0,d), 'invalida');
});

it('a moderação acrescenta tempo apenas ao turno que está vendo', () => {
  const f = apresenta(a, b);
  const mais = valida(modera(f, 'addTime', a, 60, 120, d));
  assert.equal(mais.vez?.endsAt, d + 60000);
  assert.equal(modera(anda(f, d, d), 'addTime', a, 60, d, d), 'invalida');
  assert.equal(modera(f, 'addTime', a, 601, 120, d), 'invalida');
});

it('descarta cópias ambíguas da fila', () => {
  const f = apresenta(a,b);
  assert.equal(leFila({ ...f, itens: [...f.itens,...f.itens] }), null);
  assert.equal(leFila({ ...f, itens: [{ keyHex:a,queuedAt:1 }] }), null);
  assert.equal(leFila({ ...f, vez: { ...f.vez, endsAt: 0 } }), null);
});
