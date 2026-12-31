import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { queryUserRef } from '../src/composition/ports.ts';
import { T0, World, genesis, joinMember, keypairFromSeed } from './helpers/world.ts';
describe('§58.8 L-5 — a marca do fold CHEGA ao `UserRef` de §15.6', () => {
  it('`queryUserRef` lê `displayNameCollision`; sem marca é false, e sem membro também', () => {
    // O `fold` marcava desde §57, mas `queryUserRef` devolvia `collision: false` fixo — a
    // marca morria na fronteira e a UI nunca via o desempate de L-5. Este é o elo.
    const comMarca = queryUserRef('aa'.repeat(32), { displayName: 'ana', avatarColor: 1, displayNameCollision: true });
    assert.equal(comMarca.collision, true);

    const semMarca = queryUserRef('bb'.repeat(32), { displayName: 'outro', avatarColor: 2 });
    assert.equal(semMarca.collision, false);

    // Quem não está no roster não colide com ninguém — e o `handle` continua derivado.
    const semMembro = queryUserRef('cc'.repeat(32));
    assert.equal(semMembro.collision, false);
    assert.equal(typeof semMembro.handle, 'string');
  });
});

describe('§57.4 L-5 — displayNameCollision no fold (§6.1)', () => {
  it('nomes equivalentes por NFKC+casefold+colapso colidem; rename e saída desmarcam', () => {
    const g = genesis(new World(keypairFromSeed('l5-core')), keypairFromSeed('l5-fundador'));
    const ana = joinMember(g, 'ana');
    const ana2 = joinMember(g, 'Ana');
    const outro = joinMember(g, 'outro');
    const hex = (k: { publicKey: Buffer }): string => k.publicKey.toString('hex');

    assert.equal(g.world.state.members.get(hex(ana))?.displayNameCollision, true, 'ana deveria colidir');
    assert.equal(g.world.state.members.get(hex(ana2))?.displayNameCollision, true, 'Ana deveria colidir');
    assert.notEqual(g.world.state.members.get(hex(outro))?.displayNameCollision, true);

    // Casefold + colapso: mais um nome equivalente entra e também colide.
    const ana3 = joinMember(g, '  ANA  ');
    assert.equal(g.world.state.members.get(hex(ana3))?.displayNameCollision, true);

    // Rename de um deles descola os demais.
    g.world.submit({
      kind: 'identity.update',
      author: ana3,
      hostTs: T0 + 200,
      payload: { displayName: 'Ana Clara' },
    });
    assert.equal(g.world.state.members.get(hex(ana3))?.displayNameCollision, undefined);
    assert.equal(g.world.state.members.get(hex(ana))?.displayNameCollision, true, 'ana e Ana seguem colidindo');

    // A saída de uma delas descola a outra.
    g.world.submit({ kind: 'member.leave', author: ana2, hostTs: T0 + 300, payload: {} });
    assert.equal(g.world.state.members.get(hex(ana))?.displayNameCollision, undefined, 'sobrando uma, não há colisão');

    // Determinismo: reprojeção do log inteiro produz as MESMAS marcas.
    const rp = g.world.reproject();
    assert.equal(rp.state.members.get(hex(ana))?.displayNameCollision, undefined);
  });
});
