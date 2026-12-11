/**
 * `category.move` (17) — emenda de 2026-12-11 a R-20, §7.4.2 e §15.4.
 *
 * O `fold` recalcula o `rank` da categoria no escopo de categorias, sem ela mesma, pelos
 * vizinhos **reais** do `DS` (§6.4.1); a renormalização vale igual; quem não tem
 * `manage_channels` é recusado no estágio 11; e a reprojeção do `seq` 0 decide o mesmo.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { RANK_MAX_LEN } from '../src/l1/permissions/index.ts';
import { genesis, joinMember, T0, type Genesis } from './helpers/world.ts';

let ts = T0 + 1_000;
const TS = () => ++ts;

function criarCategoria(g: Genesis, nome: string, afterRank?: string): string {
  const seq = g.world.next(g.founder);
  const id = g.world.id('category', g.founder, seq);
  const r = g.world.submit({
    kind: 'category.create',
    author: g.founder,
    authorSeq: seq,
    hostTs: TS(),
    payload: { name: nome, ...(afterRank !== undefined ? { afterRank } : {}) },
  });
  assert.equal(r.decision, 'APPLIED', `category.create ${nome}: ${r.reason}`);
  return id;
}

/** A ordem exibida: `rank` crescente (§23.2), desempate por id. */
function ordem(g: Genesis): string[] {
  return [...g.world.state.categories]
    .filter(([, c]) => c.deletedAt === undefined)
    .sort(([ia, a], [ib, b]) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : ia < ib ? -1 : 1))
    .map(([, c]) => c.name);
}

const rank = (g: Genesis, id: string) => g.world.state.categories.get(id)!.rank;

describe('category.move (R-20, emenda de 2026-12-11)', () => {
  it('vai para entre os vizinhos pedidos, para o topo sem dica, e o canal vai junto', () => {
    const g = genesis();
    const b = criarCategoria(g, 'B', rank(g, g.categoryId));
    const c = criarCategoria(g, 'C', rank(g, b));
    assert.deepEqual(ordem(g), ['GERAL', 'B', 'C']);

    // C para entre GERAL e B.
    let r = g.world.submit({
      kind: 'category.move',
      author: g.founder,
      hostTs: TS(),
      payload: { categoryId: c, afterRank: rank(g, g.categoryId), beforeRank: rank(g, b) },
    });
    assert.equal(r.decision, 'APPLIED');
    assert.deepEqual(ordem(g), ['GERAL', 'C', 'B']);

    // Sem dica: o topo, que em `rank ASC` é o piso da escala (§6.4.1, emenda de 2026-12-11).
    r = g.world.submit({ kind: 'category.move', author: g.founder, hostTs: TS(), payload: { categoryId: b } });
    assert.equal(r.decision, 'APPLIED');
    assert.deepEqual(ordem(g), ['B', 'GERAL', 'C']);

    // O canal da gênese continua na GERAL: o `rank` dele é dentro da categoria.
    assert.equal(g.world.state.channels.get(g.channelId)!.categoryId, g.categoryId);
  });

  it('dica velha é ignorada pelo fold, nunca recusada (§8.5)', () => {
    const g = genesis();
    const b = criarCategoria(g, 'B', rank(g, g.categoryId));
    // `afterRank` que não existe no DS: sem dica utilizável, vai para o topo.
    const r = g.world.submit({
      kind: 'category.move',
      author: g.founder,
      hostTs: TS(),
      payload: { categoryId: b, afterRank: 'zy', beforeRank: 'zz' },
    });
    assert.equal(r.decision, 'APPLIED');
    assert.deepEqual(ordem(g), ['B', 'GERAL']);
  });

  it('categoria que não existe ou foi apagada é E_CATEGORY_NOT_FOUND', () => {
    const g = genesis();
    const b = criarCategoria(g, 'B');
    const apagou = g.world.submit({
      kind: 'category.delete',
      author: g.founder,
      hostTs: TS(),
      payload: { categoryId: b, deleteChannels: true },
    });
    assert.equal(apagou.decision, 'APPLIED');
    for (const categoryId of [b, 'ca-naoexiste']) {
      const r = g.world.submit({ kind: 'category.move', author: g.founder, hostTs: TS(), payload: { categoryId } });
      assert.equal(r.reason, 'E_CATEGORY_NOT_FOUND');
    }
  });

  it('sem manage_channels é E_PERMISSION_DENIED (estágio 11)', () => {
    const g = genesis();
    const b = criarCategoria(g, 'B');
    const membro = joinMember(g, 'membro-sem-gestao', TS());
    const r = g.world.submit({ kind: 'category.move', author: membro, hostTs: TS(), payload: { categoryId: b } });
    assert.equal(r.reason, 'E_PERMISSION_DENIED');
  });

  it('mover para o topo sem parar renormaliza o escopo, preservando a ordem (§6.4.1)', () => {
    const g = genesis();
    const ids = [g.categoryId];
    for (const nome of ['B', 'C', 'D']) ids.push(criarCategoria(g, nome, rank(g, ids[ids.length - 1]!)));
    // Revezar as duas de baixo no topo encolhe o espaço até o piso a cada movimento.
    for (let i = 0; i < 600; i++) {
      const r = g.world.submit({
        kind: 'category.move',
        author: g.founder,
        hostTs: TS(),
        payload: { categoryId: ids[2 + (i % 2)]! },
      });
      assert.equal(r.decision, 'APPLIED');
    }
    for (const [, c] of g.world.state.categories) assert.ok(c.rank.length <= RANK_MAX_LEN);
    assert.deepEqual(ordem(g), ['D', 'C', 'GERAL', 'B']);

    // A reprojeção do `seq` 0 decide exatamente o mesmo.
    const { state } = g.world.reproject();
    for (const [id, c] of g.world.state.categories) assert.equal(state.categories.get(id)!.rank, c.rank);
  });
});
