/**
 * §5.5 (emenda de 2026-12-25) — `ConfirmacaoDoLog`: quando o host que restaurou o backup sabe
 * que o log que voltou dos membros é o mais novo.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ConfirmacaoDoLog, type ObservacaoDoLog } from '../src/l2/communityHost/index.ts';

const ESPERA = 60_000;

function rig() {
  const relogio = { t: 1_000 };
  const c = new ConfirmacaoDoLog({ agora: () => relogio.t, esperaMs: ESPERA });
  const ver = (o: Partial<ObservacaoDoLog>): boolean =>
    c.observar({ comprimento: 10, naCabeca: true, pares: [], membros: ['ana', 'bia'], ...o });
  return { c, ver, passar: (ms: number) => void (relogio.t += ms) };
}

const par = (keyHex: string, length: number) => ({ keyHex, length });

describe('§5.5 — o host restaurado espera saber até onde os membros vão', () => {
  it('confirma na hora quando todos os outros membros ativos já disseram o que têm', () => {
    const { ver } = rig();
    assert.equal(ver({ pares: [par('ana', 10)] }), false, 'falta a bia');
    assert.equal(ver({ pares: [par('bia', 7)] }), true, 'a ana já foi ouvida, mesmo tendo saído');
  });

  it('com alguém ausente, confirma depois do prazo — e só se alguém respondeu', () => {
    const { ver, passar } = rig();
    assert.equal(ver({}), false);
    passar(10 * ESPERA);
    assert.equal(ver({}), false, 'ninguém respondeu: o prazo nem começou');
    assert.equal(ver({ pares: [par('ana', 10)] }), false);
    passar(ESPERA - 1);
    assert.equal(ver({}), false);
    passar(1);
    assert.equal(ver({}), true);
    assert.equal(ver({ comprimento: 11, pares: [par('bia', 99)] }), true, 'confirmado não volta atrás');
  });

  it('quem anuncia mais segura a escrita, e continua segurando se cair no meio', () => {
    const { ver, passar } = rig();
    assert.equal(ver({ pares: [par('ana', 10), par('bia', 12)] }), false);
    passar(ESPERA - 1);
    assert.equal(ver({ pares: [par('ana', 10)] }), false, 'a bia caiu devendo dois registros');
    assert.equal(ver({ comprimento: 12, pares: [] }), true, 'chegaram por outro caminho');
  });

  it('cada registro que chega recomeça o prazo', () => {
    const { ver, passar } = rig();
    ver({ pares: [par('ana', 10)] });
    passar(ESPERA - 1);
    assert.equal(ver({ comprimento: 11 }), false);
    passar(ESPERA - 1);
    assert.equal(ver({ comprimento: 11 }), false);
    passar(1);
    assert.equal(ver({ comprimento: 11 }), true);
  });

  it('um número que nunca se prova não prende a comunidade para sempre', () => {
    const { ver, passar } = rig();
    const mente = [par('ana', 10), par('bia', 1_000_000)];
    assert.equal(ver({ pares: mente }), false);
    passar(ESPERA);
    assert.equal(ver({ pares: mente }), true, 'a ana foi ouvida e a bia perdeu o crédito');
  });

  it('log vazio ou pela metade não confirma, com qualquer resposta e qualquer prazo', () => {
    const { ver, passar } = rig();
    const pares = [par('ana', 0), par('bia', 0)];
    for (const o of [{ comprimento: 0, pares, membros: [] }, { naCabeca: false, pares }]) {
      assert.equal(ver(o), false);
      passar(2 * ESPERA);
      assert.equal(ver(o), false);
    }
  });

  it('sem outro membro ativo no log, espera o prazo', () => {
    const { ver, passar } = rig();
    assert.equal(ver({ membros: [] }), false);
    passar(ESPERA);
    assert.equal(ver({ membros: [] }), true);
  });
});
