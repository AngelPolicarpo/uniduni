import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { dmTurnSecretFrom } from '../src/l0/corestore/index.ts';
import { issueTurnCredential, turnCredentialPassword } from '../src/l2/relay/stunTurn.ts';
import { DmCall } from '../src/composition/dmCall.ts';

describe('§31.15 — credenciais do serviço de mídia de cada conversa', () => {
  const dataKey = Buffer.alloc(32, 7);
  const conversa = 'a'.repeat(64);
  const outra = 'b'.repeat(64);

  it('é determinístico: o mesmo par (dataKey, conversationId) dá o mesmo segredo', () => {
    assert.deepEqual(dmTurnSecretFrom(dataKey, conversa), dmTurnSecretFrom(dataKey, conversa));
  });

  it('é POR CONVERSA — sem isso, a credencial que emito a um par valeria contra o serviço que presto a outro', () => {
    assert.notDeepEqual(dmTurnSecretFrom(dataKey, conversa), dmTurnSecretFrom(dataKey, outra));
  });

  it('é POR INSTALAÇÃO — o serviço é simétrico, e cada lado assina com a própria `dataKey`', () => {
    assert.notDeepEqual(dmTurnSecretFrom(dataKey, conversa), dmTurnSecretFrom(Buffer.alloc(32, 8), conversa));
  });

  it('a credencial em si é a de §17.3 sem alteração: mesmo `turn-cred/1`, mesmo `username`', () => {
    const segredo = dmTurnSecretFrom(dataKey, conversa);
    const par = Buffer.alloc(32, 3);
    const expira = 1_700_000_000_000;
    const cred = issueTurnCredential(segredo, conversa, par, expira);
    assert.equal(cred.username, `${conversa}:${expira}`);
    assert.equal(cred.password, turnCredentialPassword(segredo, conversa, par, expira));
  });
});


function chamada() {
  const id = 'aa'.repeat(32);
  const par = Buffer.alloc(32, 2);
  const mensagens: Record<string, unknown>[] = [];
  const eventos: string[] = [];
  const servicos = new Set<string>();
  const linha: boolean[] = [];
  const d = new DmCall({
    transport: { diz: (_id, _topic, msg) => { mensagens.push(msg); return true; }, procura() {} },
    dataKey: Buffer.alloc(32, 7),
    identity: () => ({ publicKey: Buffer.alloc(32, 1) }),
    parDe: (x) => x === id ? par : null,
    midia: {
      registrar(e) { servicos.add(e.escopo); },
      esquecer(x) { servicos.delete(x); },
      ofereco: () => null,
      async paraQuemConversa(chave, minha, dela, sem) {
        assert.equal(chave, par.toString('hex'));
        assert.ok(minha.username.startsWith(id + ':'));
        assert.equal(dela, null);
        assert.equal(sem, true);
        return [];
      },
    },
    emite: (topico) => eventos.push(topico),
    naLinha: (sim) => linha.push(sim),
    now: Date.now,
  });
  return { d, id, mensagens, eventos, servicos, linha };
}

it('só uma conversa aceita pode iniciar mídia. Sair encerra o serviço e a autorização da captura', async () => {
  const { d, id, servicos, linha, mensagens } = chamada();
  try {
    assert.deepEqual(d.join('outra', false), { ok: false, code: 'E_NOT_FOUND' });
    assert.deepEqual(await d.iceFor(id), { ok: false, code: 'E_SESSION_GONE' });
    assert.equal(d.join(id, true).ok, true);
    assert.equal(d.join(id, true).ok, true);
    assert.deepEqual(d.ativas(), new Set([id]));
    assert.ok(servicos.has(id));
    assert.deepEqual(await d.iceFor(id, true), { ok: true, iceServers: [] });
    d.leave(id);
    d.leave(id);
    assert.equal(servicos.size, 0);
    assert.deepEqual(linha, [true, false]);
    assert.equal(d.ativas().size, 0);
    assert.equal(mensagens.filter((m) => m['on'] === false).length, 1);
    assert.deepEqual(d.signal(id, { ice: 'x' }), { ok: false, code: 'E_SESSION_GONE' });
  } finally { d.close(); }
});

it('recusar é silencioso, e a mesma ligação atrasada não volta a tocar', () => {
  const { d, id, mensagens, eventos } = chamada();
  try {
    const atende = { id: 'a'.repeat(16), on: true, muted: false };
    d.chegou('outra', 'dm.call', atende);
    d.chegou(id, 'dm.call', { on: true, id: 'inválido' });
    d.chegou(id, 'dm.signal', { sdp: 'antes de entrar' });
    assert.deepEqual(eventos, []);
    d.chegou(id, 'dm.call', atende);
    d.chegou(id, 'dm.call', atende);
    d.chegou(id, 'dm.call', { ...atende, muted: true });
    assert.deepEqual(eventos, ['dm.callState', 'dm.callMuted']);
    d.leave(id);
    const antes = eventos.length;
    d.chegou(id, 'dm.call', atende);
    assert.equal(eventos.length, antes);
    assert.equal(mensagens.length, 0);
    d.chegou(id, 'dm.call', { ...atende, id: 'b'.repeat(16) });
    assert.equal(eventos.length, antes + 1);
  } finally { d.close(); }
});
