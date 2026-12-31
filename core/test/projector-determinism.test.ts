// A ordem pode confirmar só um prefixo e mudar o resto milhares de vezes. O banco que
// desfez e refez precisa acabar com as mesmas linhas de um que só viu a ordem final.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dumpHash } from '../src/l0/view/index.ts';
import { KINDS } from '../src/l1/opCodec/index.ts';
import { Projector } from '../src/l1/projector/index.ts';
import { buildCorpus } from './helpers/corpus.ts';
import { BUILD_A, BUILD_B, inicio, interpreta, projeta, setup } from './helpers/projector.ts';
import { genesis, joinMember, makeRecord, T0 } from './helpers/world.ts';

const opcoes = { foldBuildId: BUILD_A, now: () => 1_800_000_000_000 };
describe('projeção e retomada da ordem', () => {
  const corpus = buildCorpus();
  it('o conjunto de referência cobre as operações atuais e inclui recusas', () => {
    assert.ok(corpus.size >= 5_000);
    assert.ok(corpus.invalidCount >= 200);
    assert.deepEqual(corpus.kindsCovered, new Set(Object.values(KINDS)));
    assert.ok(corpus.applied > 4_000);
  });

  it('o mesmo banco do zero, de um ponto salvo e depois de trocar a versão das regras', () => {
    const completo = setup(corpus.log);
    const outro = setup(corpus.log.slice(0, 2500));
    try {
      const final = projeta(completo, opcoes);
      const esperado = dumpHash(completo.view, completo.communityId);
      projeta(outro, opcoes);
      const volta = new Projector(outro.view, outro.communityId, opcoes);
      const de = volta.abre();
      assert.equal(de?.n, 2500);
      assert.ok(de);
      const resto = interpreta(corpus.log.slice(de.n), de);
      volta.sincroniza(resto);
      volta.fecha();
      assert.equal(resto.ponto.e.ds.interpretedSeq, final.interpretedSeq);
      assert.deepEqual(dumpHash(outro.view, outro.communityId), esperado);
      const novo = new Projector(outro.view, outro.communityId, { foldBuildId: BUILD_B });
      assert.equal(novo.abre(), null);
      novo.fecha();
      projeta({ ...outro, log: corpus.log }, { ...opcoes, foldBuildId: BUILD_B });
      assert.deepEqual(dumpHash(outro.view, outro.communityId), esperado);
    } finally { completo.close(); outro.close(); }
  });

  it('dois mil rearranjos, fechamento e volta ao último ponto firme preservam mensagens e busca', () => {
    const g = genesis();
    const autores = ['Ana', 'Bia', 'Caio', 'Duda'].map((nome) => joinMember(g, nome));
    const grupos = autores.map((author, j) => Array.from({ length: 4 }, (_, i) => makeRecord(g.world.core, {
      kind: 'message.send', author, authorSeq: i + 2, hostTs: T0 + 1000,
      payload: { channelId: g.channelId, content: `teste ${j} número ${i}`, mentions: [] },
    })));
    const h = setup(g.world.log);
    const deZero = setup(g.world.log);
    const p = new Projector(h.view, h.communityId, opcoes);
    try {
      const base = interpreta(g.world.log);
      p.sincroniza(base);
      p.salva();
      const esperado = dumpHash(h.view, h.communityId);
      let sorteio = 142873;
      for (let i = 0; i < 2_000; i++) {
        const filas = grupos.map((v) => [...v]);
        const ordem = [];
        while (filas.length > 0) {
          sorteio = (Math.imul(1664525, sorteio) + 1013904223) >>> 0;
          const j = Math.floor(sorteio * filas.length / 2 ** 32);
          ordem.push(filas[j]!.shift()!);
          if (!filas[j]!.length) filas.splice(j, 1);
        }
        const lote = interpreta(ordem, base.ponto);
        p.sincroniza({ ...lote, ponto: base.ponto, firmes: 0 });
        if (i % 200 === 0 || i === 1999) {
          projeta({ ...deZero, log: [...g.world.log, ...ordem] }, { foldBuildId: String(i) });
          assert.deepEqual(dumpHash(h.view, h.communityId), dumpHash(deZero.view, deZero.communityId), `rodada ${i}`);
          assert.equal((h.view.prepare("SELECT count(*) AS n FROM messages_fts WHERE messages_fts MATCH 'teste'").get() as {n: number}).n, 16);
        }
      }
      p.fecha();
      const volta = new Projector(h.view, h.communityId, opcoes);
      assert.equal(volta.abre()?.n, base.ponto.n);
      assert.deepEqual(dumpHash(h.view, h.communityId), esperado);
      volta.fecha();
    } finally { p.fecha(); h.close(); deZero.close(); }
  });

  it('uma falha no meio do lote não adianta a posição, nem avisa a tela antes do commit', () => {
    const g = genesis();
    const h = setup(g.world.log);
    let eventos = 0;
    const p = new Projector(h.view, h.communityId, { ...opcoes, aoMudar: () => { eventos++; } });
    try {
      const lote = interpreta(h.log, inicio());
      const antes = dumpHash(h.view, h.communityId);
      h.view.prepare("CREATE TRIGGER falha BEFORE INSERT ON channels BEGIN SELECT RAISE(ABORT, 'disco'); END").run();
      assert.throws(() => p.sincroniza(lote), /disco/);
      assert.equal(p.posicoes, 0);
      assert.equal(eventos, 0);
      assert.deepEqual(dumpHash(h.view, h.communityId), antes);
      h.view.prepare('DROP TRIGGER falha').run();
      p.sincroniza(lote);
      assert.equal(p.posicoes, lote.itens.length);
      assert.equal(eventos, 1);
      p.fecha();
      assert.equal(p.volta(0), false);
    } finally { p.fecha(); h.close(); }
  });
});
