// `escrita`: o que a pessoa faz não some, não sai duas vezes, e o que não valeu é dito. A ordem é a de verdade, de uma
// comunidade com uma pessoa só; quando é preciso, ela finge que ainda está sendo lida, ou que não dá para gravar.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { setTimeout as dorme } from 'node:timers/promises';
import { No } from '../../ensaios/apoio/no.ts';
import { ManifestDb } from '../../src/l0/manifest/index.ts';
import { entityId } from '../../src/l1/idgen/index.ts';
import { decodeEnvelope, decodeOp, encodePayload, kindName, sequenceScopeKey } from '../../src/l1/opCodec/index.ts';
import { TAG, decodifica, inicial } from '../../src/l1/ordem/index.ts';
import { Escrita, FILA_MAX, type EventoDaEscrita, type OpcoesDaEscrita, type Posto } from '../../src/l2/escrita/index.ts';
import type { Ordem } from '../../src/l2/consenso/index.ts';

let dir: string;
let no: No;
let manifest: ManifestDb;
let canal: string;
let avisos: EventoDaEscrita[];
const abertas: Escrita[] = [];

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escrita-'));
  no = await No.abre(dir, { nome: 'Ana' });
  await no.cria();
  canal = [...(await no.estado()).ds.channels.keys()][0]!;
  manifest = new ManifestDb(':memory:');
  avisos = [];
});
afterEach(async () => {
  await Promise.all(abertas.splice(0).map((e) => e.fecha()));
  await no.fecha();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A ordem, com alguma coisa por acontecer: `falta` diz o que ela ainda não é. `quieta`: ninguém escreve nada, e ela não muda. */
function comFalta(ordem: Ordem, falta: { lida: boolean; grava: boolean; quieta?: boolean }): Ordem {
  const vazia = inicial(ordem.key);
  return new Proxy(ordem, {
    get(o, k) {
      if (k === 'carregado' && !falta.lida) return false;
      if (k === 'ultimo' && !falta.lida) return vazia;
      if (k === 'writable' && !(falta.lida && falta.grava)) return false;
      const v: unknown = Reflect.get(o, k, o);
      if (k === 'on' && falta.quieta === true) return (ev: string, f: () => void) => { if (ev !== 'update') o.on(ev, f); };
      return typeof v === 'function' ? v.bind(o) : v;
    },
  });
}
const abre = (o: Partial<OpcoesDaEscrita> = {}): Escrita => {
  const e = new Escrita({ ordem: no.base, communityId: no.base.chave, par: no.par, manifest, aoMudar: (ev) => { avisos.push(ev); }, ...o });
  abertas.push(e);
  return e;
};
const diz = (e: Escrita, content: string, ref: string | null = null): ReturnType<Escrita['poe']> => e.poe('message.send', { channelId: canal, content, mentions: [] }, ref);
const os_ = <T extends EventoDaEscrita['topic']>(topic: T): Extract<EventoDaEscrita, { topic: T }>['data'][] => avisos.filter((a) => a.topic === topic).map((a) => a.data) as never;
/** O que está no meu registro, na ordem. */
async function gravadas(): Promise<string[]> {
  const v: string[] = [];
  const { local, writer } = no.base;
  for (let i = 0; i < local.length; i++) {
    const { valor } = decodifica(writer, i, (await local.get(i)) as Buffer);
    const op = valor[0] === TAG.op ? decodeOp(decodeEnvelope(valor.subarray(1))!.op) : null;
    if (op !== null && kindName(op.kind) === 'message.send') v.push(entityId('message', no.chave, op.author, op.authorSeq, sequenceScopeKey(op.sequenceScope)));
  }
  return v;
}
const conteudos = (): string[] => [...no.base.ultimo.ds.messages.keys()];

describe('escrever numa comunidade', () => {
  it('grava na hora, diz que mensagem é, e não deixa nada na fila', async () => {
    const e = abre();
    const r = await diz(e, 'oi', 'a');
    assert.ok(r.ok);
    assert.equal(r.state, 'accepted');
    assert.deepEqual(os_('message.accepted'), [{ opId: r.opId, clientRef: 'a', messageId: (await gravadas())[0], seq: no.base.ultimo.seq - 1, channelId: canal }]);
    assert.deepEqual(e.fila(), { queued: 0, failed: 0 });
    assert.deepEqual(conteudos(), await gravadas());
  });

  it('o que a regra recusa é dito na resposta, e não fica nada para trás', async () => {
    const e = abre();
    assert.deepEqual(await e.poe('message.send', { channelId: 'não existe', content: 'oi', mentions: [] }, 'a'), { ok: false, code: 'E_CHANNEL_NOT_FOUND' });
    assert.deepEqual(await e.poe('message.edit', { messageId: 'não existe', content: 'oi' }, 'b'), { ok: false, code: 'E_NOT_FOUND' });
    assert.deepEqual(e.fila(), { queued: 0, failed: 0 });
    assert.deepEqual(avisos, []);
    assert.deepEqual(await gravadas(), []);
  });

  it('o mesmo pedido, com o mesmo nome, é uma vez só; com outro nome é outro', async () => {
    const e = abre();
    const [a, b] = await Promise.all([diz(e, 'oi', 'a'), diz(e, 'oi', 'a')]);
    assert.deepEqual(b, a);
    assert.equal((await gravadas()).length, 1);
    const ditos = os_('message.accepted').map((d) => d.messageId);
    assert.deepEqual(ditos, [ditos[0], ditos[0]], 'quem repetiu também fica sabendo');
    await diz(e, 'oi', 'b');
    await diz(e, 'oi');
    await diz(e, 'oi');
    assert.equal((await gravadas()).length, 4);
  });

  describe('com a comunidade ainda sendo lida', () => {
    it('a mensagem vai para a fila, e o que se faz numa mensagem espera; depois, tudo na ordem', async () => {
      const m = await no.manda('de antes');
      const falta = { lida: false, grava: true };
      const e = abre({ ordem: comFalta(no.base, falta) });
      const desde = performance.now();
      const antes = await diz(e, 'primeira', 'a');
      assert.ok(performance.now() - desde < 500, 'de que canal é uma mensagem nova, ela mesma diz');
      assert.equal((antes as Posto).state, 'queued');
      let respondeu = false;
      const reage = e.poe('reaction.set', { messageId: m, emoji: '👍', present: true }, 'r').then((r) => { respondeu = true; return r; });
      const depois = diz(e, 'segunda', 'b');
      const repetida = diz(e, 'primeira', 'a');
      await dorme(60);
      assert.equal(respondeu, false, 'ainda não se sabe de que canal ela é');
      assert.equal((await gravadas()).length, 1);
      falta.lida = true;
      no.base.emit('carregou');
      const r = (await reage) as Posto;
      assert.equal(r.ok, true);
      assert.deepEqual([(await depois as Posto).ok, (await repetida as Posto).opId], [true, (antes as Posto).opId]);
      for (let i = 0; e.fila().queued > 0 && i < 100; i++) await dorme(10);
      assert.deepEqual(e.fila(), { queued: 0, failed: 0 });
      assert.equal((await gravadas()).length, 3);
      const refs = os_('message.accepted').map((d) => d.clientRef);
      assert.deepEqual([...new Set(refs)], ['a', 'r', 'b'], 'na ordem em que a pessoa fez');
      assert.equal(no.base.ultimo.ds.messages.get(m)!.reactions.size, 1);
    });
    it('se a leitura não acaba, a resposta é que ainda não dá, e não que a mensagem não existe', async () => {
      const m = await no.manda('de antes');
      const e = abre({ ordem: comFalta(no.base, { lida: false, grava: true }), prazos: { le: 30 } });
      assert.deepEqual(await e.poe('message.edit', { messageId: m, content: 'outra' }), { ok: false, code: 'E_NOT_READY' });
    });
    it('fechar não espera por ela', async () => {
      const m = await no.manda('de antes');
      const e = abre({ ordem: comFalta(no.base, { lida: false, grava: true }) });
      const r = e.poe('message.edit', { messageId: m, content: 'outra' });
      await dorme(10);
      const desde = performance.now();
      await e.fecha();
      assert.ok(performance.now() - desde < 500);
      assert.deepEqual(await r, { ok: false, code: 'E_NOT_FOUND' });
    });
  });

  describe('o app que morre no meio', () => {
    /** Outra vida do mesmo app: a fila e o registro são o que ficou no disco. */
    const outraVida = async (): Promise<Escrita> => {
      const e = abre();
      for (let i = 0; e.fila().queued > 0 && i < 200; i++) await dorme(10);
      return e;
    };
    const anota = (numero: number, clientRef: string, payload: Uint8Array): void => {
      manifest.enfileira({ opId: 'op-1', communityId: no.base.chave, channelId: canal, kind: 'message.send', payload: Buffer.from(payload), clientRef, createdAt: Date.now(), numero });
    };

    it('entre anotar e gravar: grava uma vez, e o pedido repetido é o mesmo', async () => {
      // Já há outra gravada, com um número maior: não é a que se procura.
      const numero = Date.now() - 1000;
      await no.manda('outra');
      anota(numero, 'a', encodePayload('message.send', { channelId: canal, content: 'por gravar', mentions: [] } as never));
      const novo = await outraVida();
      assert.equal((await gravadas()).length, 2);
      assert.deepEqual(await diz(novo, 'por gravar', 'a'), { ok: true, opId: 'op-1', state: 'accepted' });
      assert.equal((await gravadas()).length, 2);
    });
    it('entre gravar e tirar da fila: não grava outra vez, e diz que mensagem é', async () => {
      const e = abre();
      const r = (await diz(e, 'gravada', 'x')) as Posto;
      const [id] = await gravadas();
      await e.fecha();
      const { local, writer } = no.base;
      const op = decodeOp(decodeEnvelope(decodifica(writer, local.length - 1, (await local.get(local.length - 1)) as Buffer).valor.subarray(1))!.op)!;
      anota(op.authorSeq, 'y', op.payload);
      avisos = [];
      const novo = await outraVida();
      assert.deepEqual(await gravadas(), [id]);
      assert.deepEqual(os_('message.accepted').map((d) => [d.clientRef, d.messageId]), [['y', id]]);
      assert.equal(((await diz(novo, 'gravada', 'x')) as Posto).opId, r.opId, 'e o de antes continua conhecido');
    });
  });

  describe('a fila', () => {
    it('guarda enquanto não dá para gravar, grava na ordem quando dá, e o que a regra recusa fica com o motivo', async () => {
      const falta = { lida: true, grava: false };
      const e = abre({ ordem: comFalta(no.base, falta), prazos: { repete: 20 } });
      const postas = [await diz(e, 'um', 'a'), await e.poe('message.send', { channelId: 'não existe', content: 'x', mentions: [] }, 'b'), await diz(e, 'dois', 'c')] as Posto[];
      assert.deepEqual(postas.map((p) => p.state), ['queued', 'queued', 'queued']);
      assert.deepEqual(e.fila(), { queued: 3, failed: 0 });
      falta.grava = true;
      for (let i = 0; e.fila().queued > 0 && i < 100; i++) await dorme(10);
      assert.deepEqual(e.fila(), { queued: 0, failed: 1 });
      assert.deepEqual(os_('message.accepted').map((d) => d.clientRef), ['a', 'c']);
      assert.deepEqual(os_('message.failed'), [{ opId: postas[1]!.opId, clientRef: 'b', code: 'E_CHANNEL_NOT_FOUND', terminal: true }]);
      // Repetido com o nome da que foi recusada: é a mesma, e a tela relê a fila para saber o motivo.
      avisos = [];
      assert.deepEqual(await e.poe('message.send', { channelId: 'não existe', content: 'x', mentions: [] }, 'b'), { ok: true, opId: postas[1]!.opId, state: 'queued' });
      assert.deepEqual(os_('outbox.changed').at(-1), { communityId: no.base.chave, queued: 0, failed: 1 });
      assert.equal(e.repete(postas[1]!.opId), true);
      for (let i = 0; e.fila().queued > 0 && i < 100; i++) await dorme(10);
      assert.equal(os_('message.failed').length, 1, 'tentada de novo, e recusada de novo');
      assert.equal(await e.desiste(postas[1]!.opId), true);
      assert.deepEqual(e.fila(), { queued: 0, failed: 0 });
      assert.equal(await e.desiste(postas[1]!.opId), false);
    });
    it('com a comunidade quieta, tenta sozinha de tempos em tempos; e tentar de novo, a pedido, é na hora', async () => {
      const falta = { lida: true, grava: false, quieta: true };
      const e = abre({ ordem: comFalta(no.base, falta), prazos: { repete: 20 } });
      await diz(e, 'um', 'a');
      falta.grava = true;
      for (let i = 0; e.fila().queued > 0 && i < 100; i++) await dorme(10);
      assert.deepEqual(e.fila(), { queued: 0, failed: 0 });
      falta.grava = false;
      const recusada = (await e.poe('message.send', { channelId: 'não existe', content: 'x', mentions: [] }, 'b')) as Posto;
      falta.grava = true;
      for (let i = 0; e.fila().queued > 0 && i < 100; i++) await dorme(10);
      await e.fecha();
      const calma = abre({ ordem: comFalta(no.base, falta), prazos: { repete: 60_000 } });
      await dorme(50);
      assert.equal(calma.repete(recusada.opId), true);
      for (let i = 0; calma.fila().queued > 0 && i < 30; i++) await dorme(10);
      assert.deepEqual(calma.fila(), { queued: 0, failed: 1 });
    });
    it('tem um limite, e quem não coube fica sabendo', async () => {
      const e = abre({ ordem: comFalta(no.base, { lida: true, grava: false }) });
      for (let i = 0; i < FILA_MAX; i++) assert.ok((await diz(e, `n${i}`)).ok);
      assert.deepEqual(await diz(e, 'a mais'), { ok: false, code: 'E_OUTBOX_FULL' });
    });
    it('o disco que falha não perde nada: guarda e tenta de novo', async () => {
      const falhas: unknown[] = [];
      const e = abre({ aoFalhar: async (x) => { falhas.push(x); return 'E_STORAGE_FULL'; }, prazos: { repete: 20 } });
      const { escreve } = no.base;
      let cheio = true;
      no.base.escreve = async (v) => { if (!cheio) return escreve.call(no.base, v); (v as () => unknown)(); throw new Error('sem espaço'); };
      assert.equal(((await diz(e, 'um', 'a')) as Posto).state, 'queued');
      await dorme(60);
      assert.deepEqual(e.fila(), { queued: 1, failed: 0 });
      assert.ok(falhas.length > 0);
      cheio = false;
      for (let i = 0; e.fila().queued > 0 && i < 200; i++) await dorme(10);
      assert.equal((await gravadas()).length, 1);
    });
  });

  it('o que valeu aqui e a ordem de todos recusou é dito, com o texto; e mandado de novo é outra mensagem', async () => {
    const e = abre();
    await diz(e, 'lá se foi', 'a');
    const [id] = await gravadas();
    const i = no.base.local.length - 1;
    const minha = no.base.prov.find((y) => y.x?.i === i) ?? { x: { i }, w: no.base.writer };
    no.base.emit('corte', [{ ...minha, w: no.base.writer, motivo: 'recusada', res: { reason: 'E_PERMISSION_DENIED' } }]);
    for (let k = 0; os_('op.undone').length === 0 && k < 50; k++) await dorme(10);
    assert.deepEqual(os_('op.undone'), [{ communityId: no.base.chave, kind: 'message.send', messageId: id, channelId: canal, code: 'E_PERMISSION_DENIED', written: { content: 'lá se foi', mentions: [], hasAttachment: false } }]);
    await diz(e, 'lá se foi', 'a');
    assert.equal((await gravadas()).length, 2);
  });
});
