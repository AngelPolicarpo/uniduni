// Conversas diretas, entre pessoas inteiras.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Rede, ate, dorme, type Pessoa } from '../helpers/pessoas.ts';
import { formaCasa } from '../helpers/comunidade.ts';

let rede: Rede;
let ana: Pessoa, bia: Pessoa, caio: Pessoa;
let c: string;

type Msg = {
  id: string; content: string | null; deleted: boolean; author: { key: string }; authorSeq: number;
  reactions: { emoji: string; count: number; mine: boolean }[]; replyTo?: { messageId: string; excerpt: string | null; deleted: boolean };
};
const pagina = (p: Pessoa, arg: Record<string, unknown> = {}): Promise<{ messages: Msg[]; readUpTo: number; deliveredUpTo: number; nextCursor?: string; hasMore: boolean }> => p.pede('query.dmMessages', { conversationId: c, ...arg });
const porLer = async (p: Pessoa): Promise<number> => (await p.pede<{ conversations: { conversationId: string; unread: { count: number } }[] }>('query.dmConversations')).conversations.find((x) => x.conversationId === c)!.unread.count;
const mensagens = async (p: Pessoa, id = c): Promise<Msg[]> => (await p.pede<{ messages: Msg[] }>('query.dmMessages', { conversationId: id })).messages;
const textos = async (p: Pessoa, id = c): Promise<(string | null)[]> => (await mensagens(p, id)).map((m) => m.content);
const entregue = async (p: Pessoa, texto: string): Promise<boolean> => {
  const { messages, deliveredUpTo } = await pagina(p);
  return messages.find((m) => m.content === texto)!.authorSeq <= deliveredUpTo;
};
/** Uma pessoa que nunca abre o app. */
const ninguem = (): string => Buffer.from(crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('hex');
const conversa = (p: Pessoa, id = c): Promise<{ state: string }> => p.pede('query.dmConversation', { conversationId: id });
const nomeDela = async (p: Pessoa, id: string): Promise<string> => (await p.pede<{ conversations: { conversationId: string; peer: { displayName: string } }[] }>('query.dmConversations')).conversations.find((x) => x.conversationId === id)!.peer.displayName;

before(async () => {
  rede = await Rede.abre();
  [ana, bia, caio] = await Promise.all([rede.pessoa('Ana', { vezes: 5 }), rede.pessoa('Bia', { vezes: 5 }), rede.pessoa('Caio', { vezes: 5 })]) as [Pessoa, Pessoa, Pessoa];
});
after(async () => {
  const ruins = rede.pessoas.flatMap((p) => p.linhas.filter((l) => l.nivel === 'error').map((l) => ({ quem: p.nome, ...l })));
  await rede.fecha();
  assert.deepEqual(ruins, [], 'nenhum núcleo registrou erro');
});

describe('uma conversa direta', () => {
  it('o pedido chega a quem nunca se falou, e só vira conversa se for aceito', async () => {
    const r = await ana.pede<{ conversationId: string; state: string }>('dm.open', { peerKey: bia.key });
    c = r.conversationId;
    await ana.pede('dm.send', { conversationId: c, content: 'oi, é a Ana' });
    await bia.aviso('dm.requested', () => true, 30_000);
    assert.equal((await conversa(bia)).state, 'pending-in');
    await ate('ler antes de aceitar', async () => (await textos(bia))[0] === 'oi, é a Ana');
    await dorme(300);
    assert.equal(await entregue(ana, 'oi, é a Ana'), false, 'um pedido não aceito não conta a ninguém que chegou');
    await bia.pede('dm.accept', { conversationId: c });
    await bia.pede('dm.send', { conversationId: c, content: 'oi, Ana' });
    await ate('Ana ler', async () => (await textos(ana)).includes('oi, Ana'));
    // Aceitar e responder na mesma hora: a resposta vem depois da pergunta, dos dois lados.
    for (const p of [ana, bia]) assert.deepEqual(await textos(p), ['oi, é a Ana', 'oi, Ana'], p.nome);
    await ate('e aceito, conta', () => entregue(ana, 'oi, é a Ana'));
  });
  it('a que chegou aparece como entregue', async () => {
    const avisos = ana.quantos('dm.appended');
    await ana.pede('dm.send', { conversationId: c, content: 'chegou?' });
    // Quem escreve já se encontra na conversa quando a resposta chega, e o aviso veio antes dela.
    assert.equal(ana.quantos('dm.appended'), avisos + 1);
    assert.equal((await textos(ana)).at(-1), 'chegou?');
    await ate('entregue', () => entregue(ana, 'chegou?'));
    await dorme(1_200);
    await ana.pede('dm.send', { conversationId: c, content: 'e esta?' });
    await ate('depois de um tempo parados também', () => entregue(ana, 'e esta?'));
    await bia.fecha();
    await ana.reabre();
    assert.equal(await entregue(ana, 'chegou?'), true, 'e continua, com a outra pessoa fora');
    await bia.abre();
  });
  it('um pedido comprido chega aos pedaços; aceito, chega todo, e a conversa não para', async () => {
    const [ivo, noa] = await Promise.all([rede.pessoa('Ivo'), rede.pessoa('Noa')]) as [Pessoa, Pessoa];
    const { conversationId: k } = await ivo.pede<{ conversationId: string }>('dm.open', { peerKey: noa.key });
    const tem = (p: Pessoa, de: Pessoa): number => (p.view.prepare('SELECT COUNT(*) AS n FROM dm_messages WHERE conversation_id = ? AND author_key = ?').get(k, Buffer.from(de.key, 'hex')) as { n: number }).n;
    for (let i = 0; i < 40; i++) await ivo.pede('dm.send', { conversationId: k, content: `antes ${i}` });
    await noa.aviso('dm.requested', () => true, 30_000);
    await ate('ler o começo', () => tem(noa, ivo) === 31);
    await dorme(300);
    assert.equal(tem(noa, ivo), 31, 'quem não foi aceito não enche o disco de ninguém');
    await noa.pede('dm.accept', { conversationId: k });
    await ate('vir o resto', () => tem(noa, ivo) === 40);
    for (let i = 0; i < 40; i++) { await ivo.pede('dm.send', { conversationId: k, content: `depois ${i}` }); await noa.pede('dm.send', { conversationId: k, content: `resposta ${i}` }); }
    await ate('continuarem', () => tem(noa, ivo) === 80 && tem(ivo, noa) === 40);
    await Promise.all([ivo.fecha(), noa.fecha()]);
  });
  it('editar, reagir e apagar chegam ao outro lado', async () => {
    const { messageId } = await bia.pede<{ messageId: string }>('dm.send', { conversationId: c, content: 'errei' });
    await bia.pede('dm.edit', { conversationId: c, messageId, content: 'acertei' });
    await ate('Ana ver a edição', async () => (await textos(ana)).includes('acertei'));
    await ana.pede('dm.react', { conversationId: c, messageId, emoji: '❤️', present: true });
    const daPagina = async (p: Pessoa, id = messageId): Promise<Msg | undefined> => (await mensagens(p)).find((m) => m.id === id);
    await ate('Bia ver a reação', async () => (await daPagina(bia))?.reactions.length === 1);
    const { emoji, count, mine } = (await daPagina(bia))!.reactions[0]!;
    assert.deepEqual([emoji, count, mine, (await daPagina(ana))!.reactions[0]!.mine], ['❤️', 1, false, true]);
    const { messageId: resposta } = await ana.pede<{ messageId: string }>('dm.send', { conversationId: c, content: 'viu?', replyToId: messageId });
    await ate('Bia ver a citação', async () => (await daPagina(bia, resposta))?.replyTo?.excerpt === 'acertei');
    await bia.pede('dm.delete', { conversationId: c, messageId });
    await ate('Ana ver apagada', async () => (await daPagina(ana))?.deleted === true);
    assert.deepEqual((await daPagina(ana))!.reactions, [], 'da apagada fica só o lugar');
    assert.deepEqual((await daPagina(ana, resposta))!.replyTo, { ...(await daPagina(bia, resposta))!.replyTo, messageId, excerpt: null, deleted: true });
    await assert.rejects(ana.pede('dm.edit', { conversationId: c, messageId, content: 'eu não' }));
  });
  it('o pedido repetido com o mesmo nome, porque a resposta se perdeu, é a mesma mensagem', async () => {
    const pede = (clientRef: string, content: string): Promise<{ messageId: string; ordSum: number }> => ana.pede('dm.send', { conversationId: c, content, clientRef });
    const [r, junto] = await Promise.all([pede('uma-vez', 'só uma vez'), pede('uma-vez', 'só uma vez')]);
    assert.deepEqual(junto, r);
    await ana.pede('dm.send', { conversationId: c, content: 'e outra' });
    // Morreu antes de gravar: o nome ficou anotado, e o lugar dele no registro nunca existiu.
    const morreAntesDeGravar = (clientRef: string): void => { ana.manifest.dmVouGravar(c, ana.core.dm!.dm.coreDe(c)!.length, clientRef); };
    morreAntesDeGravar('morreu');
    await ana.reabre();
    assert.deepEqual(await pede('uma-vez', 'só uma vez'), r, 'depois de reiniciar também');
    await pede('morreu', 'renasceu');
    morreAntesDeGravar('morreu outra vez');
    await ana.pede('dm.send', { conversationId: c, content: 'no lugar dela' });
    await pede('morreu outra vez', 'agora sim');
    await pede('morreu outra vez', 'agora sim');
    for (const p of [ana, bia]) await ate(`${p.nome} ler`, async () => (await textos(p)).includes('agora sim'), 30_000);
    for (const p of [ana, bia]) {
      const v = await textos(p);
      for (const t of ['só uma vez', 'e outra', 'renasceu', 'no lugar dela', 'agora sim']) assert.equal(v.filter((x) => x === t).length, 1, `${p.nome}: "${t}"`);
    }
  });
  it('quem digita aparece do outro lado', async () => {
    await ana.pede('dm.setTyping', { conversationId: c, on: true });
    await bia.aviso('dm.typing', (d) => d['conversationId'] === c && d['on'] === true);
  });
  it('escrita com o outro desligado, chega quando ele volta', async () => {
    await bia.fecha();
    await ana.pede('dm.send', { conversationId: c, content: 'para depois' });
    await dorme(300);
    assert.equal(await entregue(ana, 'para depois'), false);
    await bia.abre();
    await ate('Bia ler', async () => (await textos(bia)).includes('para depois'), 30_000);
    await ate('Ana saber', () => entregue(ana, 'para depois'));
  });
  it('quem está noutro lugar sabe do que chega', async () => {
    await bia.pede('dm.activate', { conversationId: c });
    await bia.pede('dm.markRead', { conversationId: c });
    const { conversationId: outra } = await bia.pede<{ conversationId: string }>('dm.open', { peerKey: ninguem() });
    await bia.pede('dm.activate', { conversationId: outra });
    const chegaram = (): number => bia.quantos('dm.appended', (d) => d['conversationId'] === c && d['hasIncoming'] === true);
    const antes = chegaram();
    await ana.pede('dm.send', { conversationId: c, content: 'enquanto você olhava outra conversa' });
    await ate('contar', async () => (await porLer(bia)) === 1, 3_000);
    assert.equal(chegaram(), antes + 1);
    await bia.pede('dm.activate', { conversationId: c });
    await bia.pede('dm.markRead', { conversationId: c });
    assert.equal(await porLer(bia), 0);
  });
  it('escritas ao mesmo tempo, longe uma da outra: a mesma ordem nas duas, e o que entrou no meio não passa por lido', async () => {
    for (const p of [ana, bia]) await p.pede('dm.markRead', { conversationId: c });
    const volta = await cortaARede(ana);
    const manda = (p: Pessoa, content: string): Promise<{ messageId: string }> => p.pede('dm.send', { conversationId: c, content });
    for (let i = 1; i <= 5; i++) await manda(ana, `Ana, longe, ${i}`);
    const dela = [await manda(bia, 'Bia, longe, 1'), await manda(bia, 'Bia, longe, 2')].map((m) => m.messageId);
    const avisos = (topico: string): number => ana.quantos(topico, (d) => d['conversationId'] === c && d['hasIncoming'] !== false);
    const antes = avisos('dm.appended');
    await volta();
    const longe = async (p: Pessoa): Promise<string[]> => (await textos(p)).filter((t): t is string => t?.includes(', longe, ') === true);
    await ate('as duas lerem tudo', async () => (await longe(ana)).length === 7 && (await longe(bia)).length === 7, 30_000);
    assert.deepEqual(await longe(ana), await longe(bia));
    assert.ok((await longe(ana)).at(-1) === 'Ana, longe, 5', 'as da Bia entraram antes das últimas da Ana');
    const tarde = ana.avisos.filter((a) => a.topic === 'dm.late' && a.data['conversationId'] === c).flatMap((a) => a.data['messageIds'] as string[]);
    assert.deepEqual(tarde, dela, 'e a Ana é avisada de quais são');
    assert.equal(await porLer(ana), 2);
    assert.ok(avisos('dm.appended') - antes <= 2, 'um aviso por chegada');
    const { messages, readUpTo } = await pagina(ana);
    assert.deepEqual(messages.filter((m) => m.author.key === bia.key && m.authorSeq > readUpTo).map((m) => m.id), dela, 'o divisor sabe onde elas estão');
    await ana.pede('dm.markRead', { conversationId: c });
    assert.equal(await porLer(ana), 0);
    // E de trás para a frente, página por página, é a mesma conversa.
    const tudo: string[] = [];
    for (let cursor: string | undefined, mais = true; mais; ) {
      const p = await pagina(ana, { limit: 3, ...(cursor === undefined ? {} : { cursor }) });
      tudo.unshift(...p.messages.map((m) => m.id));
      cursor = p.nextCursor;
      mais = p.hasMore;
    }
    assert.deepEqual(tudo, (await mensagens(ana)).map((m) => m.id));
  });
  it('recusado assim que chega, o pedido não volta sozinho', async () => {
    const [duda, edu] = await Promise.all([rede.pessoa('Duda', { vezes: 5 }), rede.pessoa('Edu', { vezes: 5 })]) as [Pessoa, Pessoa];
    // Antes de chegar qualquer coisa do que ela escreveu.
    const emite = edu.core.fanout.emit;
    let recusado: Promise<unknown> | null = null;
    edu.core.fanout.emit = (ev, rota) => {
      if (ev.topic === 'dm.requested') recusado ??= edu.pede('dm.forget', { conversationId: ev.data['conversationId'] });
      emite(ev, rota);
    };
    const { conversationId: k } = await duda.pede<{ conversationId: string }>('dm.open', { peerKey: edu.key });
    await ate('chegar e ser recusado', () => recusado !== null, 30_000);
    await recusado;
    const estado = (): string | undefined => edu.manifest.getDmConversation(k)?.state;
    await dorme(2_000);
    assert.equal(estado(), 'left', 'com ela ligada');
    await edu.reabre();
    await ate('as duas se acharem', () => edu.core.dm!.transport.channelCount() > 0, 30_000);
    await dorme(1_000);
    assert.equal(estado(), 'left', 'e depois de reabrir o app');
    await duda.pede('dm.send', { conversationId: k, content: 'oi, Edu!' });
    await edu.aviso('dm.requested', (d) => d['conversationId'] === k);
    await ate('voltar, com o que ela escreveu', async () => estado() === 'pending-in' && (await textos(edu, k)).join() === 'oi, Edu!');
    assert.equal(await nomeDela(edu, k), 'Duda');
    await edu.pede('dm.accept', { conversationId: k });
    await ate('ela saber que chegou', async () => {
      const { messages, deliveredUpTo } = await duda.pede<{ messages: Msg[]; deliveredUpTo: number }>('query.dmMessages', { conversationId: k });
      return messages.at(-1)!.authorSeq <= deliveredUpTo;
    });
  });
  it('recusado antes de se saber de quem era, quem volta a escrever volta com o nome, e fica sabendo que chegou', async () => {
    await Promise.all(['com a apresentação já aqui', 'com ela a caminho', 'com ele também esquecendo'].map(async (como) => {
      const [gil, lia] = await Promise.all([rede.pessoa('Gil', { vezes: 5 }), rede.pessoa('Lia', { vezes: 5 })]) as [Pessoa, Pessoa];
      const { dm } = lia.core.dm!;
      let recusa: Promise<void> | null = null;
      const emite = lia.core.fanout.emit;
      lia.core.fanout.emit = (ev, rota) => {
        if (ev.topic === 'dm.requested') recusa ??= (async () => {
          const k = ev.data['conversationId'] as string;
          const copia = dm.coreDoPar(k)!;
          // Assim que se sabe que ele escreveu, e antes de se ler o quê.
          while (copia.length === 0) await new Promise<void>((f) => { copia.onAppend(f); });
          await dm.esquecer(k);
          if (como !== 'com a apresentação já aqui') await copia.clear!(0, 0);
        })();
        emite(ev, rota);
      };
      const { conversationId: k } = await gil.pede<{ conversationId: string }>('dm.open', { peerKey: lia.key });
      await gil.pede('dm.send', { conversationId: k, content: 'a primeira' });
      await ate('chegar e ser recusado', () => recusa !== null, 30_000);
      await recusa;
      const corte = JSON.parse(lia.manifest.getDmConversation(k)!.forget_cut!) as { sides: Record<string, { length: number; coreKey: string | null }> };
      assert.ok(Object.values(corte.sides).some((l) => l.length > 0 && l.coreKey === null), `${como}: recusado sem se saber de quem era`);
      if (como === 'com ele também esquecendo') { await gil.pede('dm.forget', { conversationId: k }); await gil.pede('dm.open', { peerKey: lia.key }); }
      await gil.pede('dm.send', { conversationId: k, content: 'a segunda' });
      await ate('voltar', async () => lia.manifest.getDmConversation(k)?.state === 'pending-in' && (await textos(lia, k)).join() === 'a segunda', 30_000);
      await ate(`o nome, ${como}`, async () => await nomeDela(lia, k) === 'Gil');
      await lia.pede('dm.accept', { conversationId: k });
      await ate('ele saber que chegou', async () => {
        const { messages, deliveredUpTo } = await gil.pede<{ messages: Msg[]; deliveredUpTo: number }>('query.dmMessages', { conversationId: k });
        return messages.at(-1)!.authorSeq <= deliveredUpTo;
      });
      await lia.reabre();
      assert.equal(await nomeDela(lia, k), 'Gil', 'e continua com o nome');
      await Promise.all([gil.fecha(), lia.fecha()]);
    }));
  });
  const nela = (p: Pessoa, on: boolean): number => p.quantos('dm.callState', (d) => d['conversationId'] === c && d['on'] === on);
  const chama = (p: Pessoa): Promise<{ peerOnCall: boolean; sessionId: string }> => p.pede('dm.callJoin', { conversationId: c });
  const desliga = (p: Pessoa): Promise<unknown> => p.pede('dm.callLeave', { conversationId: c });
  const servidores = async (p: Pessoa): Promise<{ urls: string; username?: string }[]> => (await p.pede<{ iceServers: { urls: string; username?: string }[] }>('dm.callIceFor', { conversationId: c })).iceServers;
  /** Corta a rede entre as duas, e só a devolve quando `volta` for chamada. */
  const cortaARede = async (p: Pessoa): Promise<() => Promise<void>> => {
    p.corta();
    await ate('o cabo cair dos dois lados', () => [ana, bia].every((x) => x.core.dm!.transport.channelCount() === 0));
    return async () => { p.religa(); await ate('o cabo voltar', () => [ana, bia].every((x) => x.core.dm!.transport.channelCount() > 0), 30_000); };
  };
  it('uma chamada entre os dois: um sabe do outro, os sinais passam, e quem sai é visto saindo', async () => {
    assert.equal(await ana.recusa('dm.callIceFor', { conversationId: c }), 'E_SESSION_GONE', 'fora da chamada não há caminho a dar');
    const a = await chama(ana);
    assert.deepEqual([a.peerOnCall, a.sessionId], [false, c]);
    assert.equal((await servidores(ana)).filter((s) => s.urls.startsWith('turn:127.0.0.1:')).length, 1, 'antes de ela atender, só o meu');
    await bia.aviso('dm.callState', (d) => d['conversationId'] === c && d['on'] === true);
    assert.equal((await chama(bia)).peerOnCall, true);
    await ate('Ana saber que ela atendeu', () => nela(ana, true) === 1);
    for (const p of [ana, bia]) {
      const turn = (await servidores(p)).filter((s) => s.urls.startsWith('turn:127.0.0.1:'));
      assert.equal(turn.length, 2, 'o meu computador e o da outra pessoa');
      assert.notEqual(turn[0]!.urls, turn[1]!.urls);
    }
    await ana.pede('dm.signal', { conversationId: c, sdp: JSON.stringify({ type: 'offer', sdp: 'v=0' }) });
    await bia.aviso('dm.signal', (d) => typeof d['sdp'] === 'string');
    assert.equal(nela(bia, true), 1, 'repetir o aviso não toca de novo');
    await desliga(bia);
    await ate('Ana ver que ela saiu', () => nela(ana, false) === 1);
    assert.equal(await bia.recusa('dm.signal', { conversationId: c, ice: '{}' }), 'E_SESSION_GONE');
    await desliga(ana);
    await dorme(300);
    assert.equal(nela(bia, false), 0, 'quem já saiu não precisa saber que a outra também saiu');
  });
  it('cada um vê se o microfone do outro está fechado, desde o começo e a cada mudança', async () => {
    const entra = (p: Pessoa, muted: boolean): Promise<{ peerMuted: boolean }> => p.pede('dm.callJoin', { conversationId: c, muted });
    const muda = (p: Pessoa, muted: boolean): Promise<unknown> => p.pede('dm.callSetSelf', { conversationId: c, muted });
    const visto = (p: Pessoa): unknown[] => p.avisos.filter((a) => ['dm.callState', 'dm.callMuted'].includes(a.topic) && a.data['conversationId'] === c && a.data['on'] !== false).map((a) => a.data['muted']);
    await entra(ana, true);
    await ate('tocar, e a Bia já saber', () => visto(bia).at(-1) === true && nela(bia, true) === 2);
    assert.equal((await entra(bia, false)).peerMuted, true);
    await ate('Ana saber que o dela está aberto', () => visto(ana).at(-1) === false && nela(ana, true) === 2);
    await muda(ana, false);
    await ate('a Bia ver que abriu', () => visto(bia).at(-1) === false, 1_500);
    // Quem clica sem parar não enche a rede, e vale o último clique.
    const antes = visto(bia).length;
    for (let i = 0; i < 11; i++) await muda(ana, i % 2 === 0);
    await ate('ficar fechado', () => visto(bia).at(-1) === true, 3_000);
    await dorme(1_500);
    assert.ok(visto(bia).length - antes <= 4, `${visto(bia).length - antes} avisos para 11 cliques`);
    assert.equal(visto(bia).at(-1), true);
    await Promise.all([desliga(ana), desliga(bia)]);
    assert.equal(await ana.recusa('dm.callSetSelf', { conversationId: c, muted: false }), 'E_SESSION_GONE');
    await dorme(300);
  });
  it('a conexão que pisca no meio da chamada não desliga ninguém', async () => {
    const [t, a, sa, sb] = [nela(bia, true), nela(ana, true), nela(ana, false), nela(bia, false)];
    await chama(ana);
    await ate('tocar', () => nela(bia, true) === t + 1);
    await chama(bia);
    await ate('Ana saber', () => nela(ana, true) === a + 1);
    const volta = await cortaARede(bia);
    assert.equal(await ana.recusa('dm.signal', { conversationId: c, ice: '{}' }), 'E_PEER_UNREACHABLE');
    await dorme(1_000);
    assert.deepEqual([nela(ana, false), nela(bia, false)], [sa, sb], 'ninguém foi dado por desligado');
    await volta();
    await ate('os dois se reencontrarem na chamada', () => nela(ana, true) === a + 2 && nela(bia, true) === t + 2);
    await dorme(500);
    assert.deepEqual([nela(ana, true), nela(bia, true)], [a + 2, t + 2], 'e param de se avisar');
    assert.equal((await servidores(ana)).filter((s) => s.urls.startsWith('turn:127.0.0.1:')).length, 2);
  });
  it('quem desliga com a conexão caída é ouvido quando ela volta, e não é chamado de novo', async () => {
    const volta = await cortaARede(bia);
    await desliga(bia);
    const [tocou, saiu] = [nela(bia, true), nela(ana, false)];
    await volta();
    await ate('Ana ver que ela saiu', () => nela(ana, false) === saiu + 1);
    await dorme(500);
    assert.equal(nela(bia, true), tocou, 'a chamada que ela desligou não toca outra vez');
    await desliga(ana);
  });
  it('recusar não conta nada a quem ligou, e só uma ligação nova toca', async () => {
    const [tocou, caiu] = [nela(bia, true), nela(ana, false)];
    await chama(ana);
    await ate('tocar', () => nela(bia, true) === tocou + 1);
    await desliga(bia);
    const volta = await cortaARede(bia);
    await volta();
    await dorme(500);
    assert.equal(nela(bia, true), tocou + 1, 'a mesma ligação, de volta com a conexão, não toca outra vez');
    assert.equal(nela(ana, false), caiu, 'e a Ana não fica sabendo da recusa');
    await desliga(ana);
    await dorme(200);
    await chama(ana);
    await ate('a ligação nova tocar', () => nela(bia, true) === tocou + 2);
    await desliga(ana);
    await ate('parar de tocar', () => nela(bia, false) > 0);
  });
  it('quem fecha o app no meio da chamada é visto saindo na hora, e quem só reabriu o núcleo volta a ela', async () => {
    await chama(ana);
    await chama(bia);
    await dorme(500);
    const [entrou, saiu] = [nela(ana, true), nela(ana, false)];
    await bia.fecha();
    await ate('Ana ver', () => nela(ana, false) === saiu + 1, 1_000);
    await bia.abre();
    await ate('o cabo voltar', () => bia.core.dm!.transport.channelCount() > 0, 30_000);
    assert.equal((await chama(bia)).sessionId, c);
    await ate('Ana ver de volta', () => nela(ana, true) === entrou + 1);
    await Promise.all([desliga(ana), desliga(bia)]);
  });
  it('estranho não faz este computador tocar', async () => {
    const { conversationId: k } = await caio.pede<{ conversationId: string }>('dm.open', { peerKey: bia.key });
    assert.equal(await caio.recusa('dm.callJoin', { conversationId: k }), 'E_DM_NOT_AUTHORIZED');
    await ate('o cabo abrir', () => caio.core.dm!.transport.channelCount() > 0, 30_000);
    // O app modificado que manda o aviso assim mesmo.
    assert.equal(caio.core.dm!.transport.diz(k, 'dm.call', { on: true, id: 'ab'.repeat(8), stun: null, turn: null }), true);
    await dorme(500);
    assert.equal(bia.quantos('dm.callState', (d) => d['conversationId'] === k), 0);
  });
  it('quem apresenta o registro de outra pessoa como se fosse o dele é recusado', async () => {
    const eva = await rede.pessoa('Eva', { vezes: 5 });
    eva.corta();
    const { conversationId: k } = await eva.pede<{ conversationId: string }>('dm.open', { peerKey: ana.key });
    await eva.pede('dm.send', { conversationId: k, content: 'sou eu' });
    // O app modificado dela diz que é seu o registro da Bia, e depois o da própria Ana.
    const { dm } = eva.core.dm!;
    const verdade = dm.coreDe(k)!;
    const pedidos = (): number => ana.quantos('dm.requested', (d) => d['conversationId'] === k);
    for (const alheio of [ana.core.dm!.dm.coreDoPar(c)!, ana.core.dm!.dm.coreDe(c)!]) {
      dm.coreDe = () => Object.create(verdade, { key: { value: alheio.key }, length: { value: 50 } });
      eva.religa();
      await ate('ela se apresentar', () => eva.core.dm!.transport.channelCount() > 0, 30_000);
      await dorme(600);
      assert.equal(pedidos(), 0);
      eva.corta();
    }
    dm.coreDe = () => verdade;
    eva.religa();
    await ate('com o dela, o pedido chega', () => pedidos() === 1, 30_000);
    assert.ok((await textos(ana)).includes('oi, Ana'), 'e a conversa com a Bia continua a mesma');
  });
  it('bloquear cala, e desbloquear devolve a conversa', async () => {
    await bia.pede('dm.block', { conversationId: c });
    await ana.pede('dm.send', { conversationId: c, content: 'está aí?' });
    await dorme(800);
    assert.equal((await textos(bia)).includes('está aí?'), false);
    await bia.pede('dm.unblock', { conversationId: c });
    if ((await conversa(bia)).state !== 'accepted') await bia.pede('dm.accept', { conversationId: c });
    await ate('Bia ler', async () => (await textos(bia)).includes('está aí?'), 30_000);
  });
  it('bloquear e esquecer impede pedidos mesmo ao reiniciar. Um desbloqueio basta para os dois voltarem a conversar', async () => {
    const [sol, leo] = await Promise.all([rede.pessoa('Sol'), rede.pessoa('Leo')]) as [Pessoa, Pessoa];
    const { conversationId } = await sol.pede<{ conversationId: string }>('dm.open', { peerKey: leo.key });
    const ref = { conversationId };
    const envia = (p: Pessoa, content: string) => p.pede('dm.send', { ...ref, content });
    await envia(sol, 'antiga');
    await ate('pedido inicial', async () => (await textos(leo, conversationId).catch(() => [] as string[])).includes('antiga'));
    await leo.pede('dm.accept', ref);
    await envia(leo, 'recebi');
    await ate('a resposta', async () => (await textos(sol, conversationId)).includes('recebi'));
    await leo.pede('dm.block', ref);
    await leo.reabre();
    await leo.pede('dm.forget', ref);
    assert.equal((await conversa(leo, conversationId)).state, 'blocked');
    // Simula uma instalação antiga com o estado inconsistente.
    leo.manifest.raw.prepare("UPDATE dm_conversations SET state='left' WHERE conversation_id=?").run(conversationId);
    await leo.reabre();
    const pedidos = leo.quantos('dm.requested');
    await envia(sol, 'durante');
    await dorme(900);
    assert.equal(leo.quantos('dm.requested'), pedidos);
    assert.equal((await conversa(leo, conversationId)).state, 'blocked');
    assert.equal(await leo.recusa('dm.accept', ref), 'E_DM_BLOCKED');
    assert.deepEqual(await textos(leo, conversationId), []);
    await leo.pede('dm.unblock', ref);
    await envia(leo, 'voltei');
    await envia(sol, 'nova');
    await ate('entrega nos dois sentidos', async () => (await textos(sol, conversationId)).includes('voltei') && (await textos(leo, conversationId)).includes('nova'), 30_000);
    assert.ok(!(await textos(leo, conversationId)).includes('antiga'));
  });
  it('quem só recebe de conhecidos não vê pedido de estranho; e vê o de quem está na mesma comunidade', async () => {
    await caio.pede('dm.setContactPolicy', { policy: 'shared-community' });
    const { conversationId: k } = await ana.pede<{ conversationId: string }>('dm.open', { peerKey: caio.key });
    await ana.pede('dm.send', { conversationId: k, content: 'oi, Caio' });
    await dorme(1500);
    assert.equal(caio.quantos('dm.requested'), 0);
    await formaCasa(ana, [caio], 'Em comum');
    await caio.aviso('dm.requested', (d) => d['conversationId'] === k, 30_000);
  });
  it('esquecer apaga daqui, e só volta, como pedido, se a outra pessoa escrever de novo', async () => {
    const lista = async (): Promise<{ conversationId: string; state: string }[]> => (await bia.pede<{ conversations: { conversationId: string; state: string }[] }>('query.dmConversations')).conversations.filter((x) => x.conversationId === c && x.state !== 'left');
    await bia.pede('dm.forget', { conversationId: c });
    await dorme(1000);
    assert.deepEqual(await lista(), [], 'com a outra pessoa ligada, continua esquecida');
    await bia.reabre();
    await ate('as duas se acharem', () => bia.core.dm!.transport.channelCount() > 0, 30_000);
    await dorme(500);
    assert.deepEqual(await lista(), [], 'e depois de reabrir o app também');
    assert.ok((await textos(ana)).includes('oi, Ana'), 'a cópia dela é dela');
    await ana.pede('dm.send', { conversationId: c, content: 'sumiu?' });
    await ate('voltar como pedido', async () => (await lista())[0]?.state === 'pending-in');
    await ate('ler só o novo', async () => (await textos(bia)).join() === 'sumiu?');
    await bia.pede('dm.accept', { conversationId: c });
    await ate('e, aceita outra vez, a outra pessoa sabe que chegou', () => entregue(ana, 'sumiu?'));
    const copia = bia.core.dm!.dm.coreDoPar(c)!;
    const { length } = copia;
    await bia.pede('dm.setContactPolicy', { policy: 'shared-community' });
    await bia.pede('dm.forget', { conversationId: c });
    await ana.pede('dm.send', { conversationId: c, content: 'e agora?' });
    await dorme(800);
    assert.equal(copia.length, length, 'esquecida outra vez, nada do que ela escreve entra neste disco');
    assert.equal((await copia.rangeStatus!(1, length - 1)).blocksHave, 0, 'e o de antes saiu');
  });
});
