// Conversar: mandar, editar, reagir, fixar, apagar, responder à parte, não lidas, busca, link e quem digita.
// Pessoas inteiras: cada uma com a própria pasta, a própria rede e a própria tela.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Rede, ate, dorme, type Pessoa } from '../helpers/pessoas.ts';
import { formaCasa, iguais, le, manda, todosLeem, type Casa } from '../helpers/comunidade.ts';

let rede: Rede;
let ana: Pessoa, bia: Pessoa, caio: Pessoa;
let casa: Casa;
const todos = (): Pessoa[] => [ana, bia, caio];
const id = (): { communityId: string } => ({ communityId: casa.communityId });

before(async () => {
  rede = await Rede.abre();
  [ana, bia, caio] = await Promise.all([rede.pessoa('Ana', { vezes: 5 }), rede.pessoa('Bia', { vezes: 5 }), rede.pessoa('Caio', { vezes: 5 })]) as [Pessoa, Pessoa, Pessoa];
  casa = await formaCasa(ana, [bia, caio]);
});
after(async () => {
  const ruins = rede.pessoas.flatMap((p) => p.linhas.filter((l) => l.nivel === 'error').map((l) => ({ quem: p.nome, ...l })));
  await rede.fecha();
  assert.deepEqual(ruins, [], 'nenhum núcleo registrou erro');
});

describe('mensagens', () => {
  it('chegam a todos, e a resposta de quem manda é na hora', async () => {
    const antes = performance.now();
    const r = await bia.pede<{ state: string }>('message.send', { ...id(), channelId: casa.canal, content: 'bom dia', clientRef: 'r1' });
    assert.ok(performance.now() - antes < 500, 'sem esperar por ninguém');
    assert.equal(r.state, 'accepted');
    await todosLeem(todos(), casa, 'bom dia');
    const d = await bia.aviso('message.accepted', (x) => x['clientRef'] === 'r1');
    assert.equal(typeof d['messageId'], 'string');
  });
  it('editar, reagir, fixar e apagar valem para todos', async () => {
    const m = await manda(caio, casa, 'com um erro de digitasão');
    await todosLeem(todos(), casa, 'com um erro de digitasão');
    await caio.pede('message.edit', { ...id(), messageId: m, content: 'sem erro de digitação' });
    await bia.pede('message.react', { ...id(), messageId: m, emoji: '👍', present: true });
    await ana.pede('message.react', { ...id(), messageId: m, emoji: '👍', present: true });
    await ana.pede('message.pin', { ...id(), messageId: m, pinned: true });
    for (const p of todos()) {
      const v = await ate(`${p.nome} ver tudo`, async () => { const x = await le(p, casa, m); return x.content === 'sem erro de digitação' && x.pinned && x.reactions[0]?.count === 2 ? x : null; });
      assert.equal(v.reactions[0]!.mine, p !== caio);
      assert.ok(v.editedAt !== undefined);
    }
    assert.equal((await bia.pede<{ items: { id: string }[] }>('query.pinned', { ...id(), channelId: casa.canal })).items[0]!.id, m);
    // Só quem escreveu, ou quem modera, apaga.
    assert.equal(await bia.recusa('message.delete', { ...id(), messageId: m }), 'E_PERMISSION_DENIED');
    await caio.pede('message.delete', { ...id(), messageId: m });
    for (const p of todos()) await ate(`${p.nome} ver apagada`, async () => { const x = await le(p, casa, m); return x.deleted && x.content === null; });
  });
  it('conversa à parte: a resposta conta, e quem não leu sabe quantas são', async () => {
    const raiz = await manda(ana, casa, 'quem vem no sábado?');
    await bia.aviso('messages.appended', (d) => d['channelId'] === casa.canal);
    await ate('Bia ter a raiz', () => le(bia, casa, raiz));
    await bia.pede('thread.create', { ...id(), rootMessageId: raiz });
    const { threadId } = (await ate('o fio existir', async () => (await le(bia, casa, raiz)).thread))!;
    await bia.pede('message.send', { ...id(), channelId: casa.canal, content: 'eu vou', threadId });
    await ate('Caio ver a resposta', async () => (await le(caio, casa, raiz)).thread?.replyCount === 1);
    const fio = await caio.pede('query.thread', { ...id(), threadId });
    assert.ok(JSON.stringify(fio).includes('eu vou'));
    // A mensagem de onde a conversa saiu não é uma resposta: uma por ler, e não duas.
    const porLer = async (p: Pessoa): Promise<number> => (await p.pede<{ items: { threadId: string; unreadCount: number }[] }>('query.thread.unread', { ...id(), channelId: casa.canal })).items.find((x) => x.threadId === threadId)?.unreadCount ?? 0;
    for (const p of [ana, caio]) await ate(`${p.nome} ter uma por ler`, async () => (await porLer(p)) === 1);
    assert.equal(await porLer(bia), 0, 'a própria não conta');
    await caio.pede('thread.markRead', { ...id(), threadId });
    assert.equal(await porLer(caio), 0);
    await dorme(400);
    assert.deepEqual([await porLer(ana), await porLer(caio)], [1, 0]);
  });
  it('não lidas: contam para quem não viu, e a menção é contada à parte', async () => {
    await caio.pede('channel.markRead', { ...id(), channelId: casa.canal });
    await manda(ana, casa, 'uma');
    await manda(ana, casa, `duas, @Caio`, { mentions: [caio.key] });
    const conta = async (): Promise<{ count: number; mentions: number }> => (await caio.pede<{ id: string; unread: { count: number; mentions: number } }[]>('query.communities'))[0]!.unread;
    await ate('Caio ter duas por ler', async () => { const c = await conta(); return c.count === 2 && c.mentions === 1; });
    await caio.pede('channel.markRead', { ...id(), channelId: casa.canal });
    assert.deepEqual(await conta(), { count: 0, mentions: 0 });
    // As próprias não contam.
    await manda(caio, casa, 'minha');
    await dorme(400);
    assert.equal((await conta()).count, 0);
  });
  it('a busca acha, com e sem acento', async () => {
    await manda(bia, casa, 'o pão de açúcar está no armário');
    await todosLeem([ana], casa, 'o pão de açúcar está no armário');
    const r = JSON.stringify(await ana.pede('query.search', { ...id(), query: 'acucar' }));
    assert.ok(r.includes('armário'));
  });
  it('o link de uma mensagem leva até ela, e diz quando não dá', async () => {
    const m = await manda(ana, casa, 'guarde isto');
    const { ref } = await le(ana, casa, m);
    assert.match(ref, /^[A-Za-z0-9_-]{43}[0-9A-HJKMNP-TV-Z]{26}$/);
    const r = await ate('Bia achar', async () => { const x = await bia.pede<{ status: string; messageId?: string }>('query.resolveMessageLink', { ref }); return x.status === 'ok' ? x : null; });
    assert.equal(r.messageId, m);
    const fora = await rede.pessoa('Hugo', { vezes: 5 });
    assert.equal((await fora.pede<{ status: string }>('query.resolveMessageLink', { ref })).status, 'not-member');
    assert.equal((await fora.pede<{ status: string }>('query.resolveMessageLink', { ref: 'x' })).status, 'malformed');
  });
  it('página por página, para trás e para a frente, é o mesmo canal; e o fio, as fixadas e os arquivos também', async () => {
    type Pagina = { messages?: { id: string }[]; replies?: { id: string }[]; items?: { id: string }[]; nextCursor?: string; hasMore: boolean };
    const raiz = await manda(ana, casa, 'um fio comprido');
    await ana.pede('thread.create', { ...id(), rootMessageId: raiz });
    const { threadId } = (await ate('o fio existir', async () => (await le(ana, casa, raiz)).thread))!;
    for (let i = 1; i <= 5; i++) await ana.pede('message.send', { ...id(), channelId: casa.canal, content: `no fio, ${i}`, threadId });
    for (let i = 1; i <= 4; i++) await ana.pede('message.pin', { ...id(), messageId: await manda(ana, casa, `fixada ${i}`), pinned: true });
    const folheia = async (comando: string, arg: Record<string, unknown>, limit: number): Promise<string[][]> => {
      const paginas: string[][] = [];
      let cursor: string | undefined;
      do {
        const p = await ana.pede<Pagina>(comando, { ...id(), ...arg, limit, ...(cursor === undefined ? {} : { cursor }) });
        paginas.push((p.messages ?? p.replies ?? p.items)!.map((m) => m.id));
        cursor = p.nextCursor;
      } while (cursor !== undefined);
      return paginas;
    };
    const canal = { channelId: casa.canal };
    await ate('as quatro estarem fixadas', async () => (await folheia('query.pinned', canal, 25)).flat().length === 4);
    const [inteiro] = await folheia('query.messages', canal, 50);
    assert.ok(inteiro!.length > 12);
    assert.deepEqual((await folheia('query.messages', canal, 4)).reverse().flat(), inteiro);
    for (const [comando, arg] of [['query.pinned', canal], ['query.thread', { threadId }]] as const) {
      assert.deepEqual((await folheia(comando, arg, 2)).flat(), (await folheia(comando, arg, 25)).flat(), comando);
    }
    // Do meio para a frente: o cursor que veio de uma página para trás serve para os dois lados.
    const { nextCursor } = await ana.pede<Pagina>('query.messages', { ...id(), ...canal, limit: 4 });
    const adiante = await ana.pede<Pagina>('query.messages', { ...id(), ...canal, limit: 50, cursor: nextCursor, direction: 'after' });
    assert.deepEqual(adiante.messages!.map((m) => m.id), inteiro!.slice(-3));
  });
  it('o pedido repetido com o mesmo nome, porque a resposta se perdeu, é a mesma mensagem', async () => {
    const pede = (): Promise<{ opId: string; state: string }> => bia.pede('message.send', { ...id(), channelId: casa.canal, content: 'só uma vez', clientRef: 'uma-vez' });
    const [r, junto] = await Promise.all([pede(), pede()]);
    assert.deepEqual(junto, r, 'mesmo pedido enquanto o primeiro ainda grava');
    const { messageId } = await bia.aviso('message.accepted', (x) => x['clientRef'] === 'uma-vez');
    const reage = (): Promise<{ opId: string }> => bia.pede('message.react', { ...id(), messageId, emoji: '🎉', present: true, clientRef: 'festa' });
    const f = await reage();
    // O núcleo reinicia, e a tela repete o que ficou sem resposta.
    await bia.reabre();
    bia.avisos.length = 0;
    assert.deepEqual(await pede(), { opId: r.opId, state: r.state });
    assert.equal((await bia.aviso('message.accepted', (x) => x['clientRef'] === 'uma-vez'))['messageId'], messageId, 'e a tela sabe outra vez qual é a mensagem');
    assert.equal((await reage()).opId, f.opId);
    await todosLeem(todos(), casa, 'só uma vez');
    await dorme(500);
    for (const p of todos()) assert.equal((await p.textos(casa.communityId, casa.canal)).filter((t) => t === 'só uma vez').length, 1, p.nome);
  });
  it('com a comunidade ainda abrindo, o que se escreve espera, e o que se faz numa mensagem também', async () => {
    const m = await manda(caio, casa, 'logo ao abrir');
    const nomes = [0, 1, 2, 3, 4].map((vez) => `abrindo ${vez}`);
    for (const [vez, nome] of nomes.entries()) {
      await caio.reabre();
      assert.notEqual(caio.core.comunidades.de(casa.communityId)?.ordem.carregado, true, 'ainda abrindo');
      const escreve = (): Promise<{ opId: string }> => caio.pede('message.send', { ...id(), channelId: casa.canal, content: nome, clientRef: nome });
      // A reação vai na frente: é ela que precisa saber de que canal é a mensagem.
      const reage = caio.pede('message.react', { ...id(), messageId: m, emoji: '👀', present: vez % 2 === 0, clientRef: `olho ${vez}` });
      const [r, deNovo] = await Promise.all([escreve(), escreve()]);
      assert.equal(deNovo.opId, r.opId);
      await reage;
      await ate('a reação valer', async () => (await le(caio, casa, m)).reactions.some((x) => x.emoji === '👀') === (vez % 2 === 0));
    }
    for (const nome of nomes) await todosLeem(todos(), casa, nome, 30_000);
    const lidas = (await caio.textos(casa.communityId, casa.canal)).filter((t) => t !== null && nomes.includes(t));
    assert.deepEqual(lidas, nomes, 'cada uma uma vez, na ordem');
  });
  it('quem digita aparece para os outros, e some sozinho', async () => {
    await bia.pede('channel.typing', { ...id(), channelId: casa.canal });
    await ana.aviso('typing.changed', (d) => (d['identityKeys'] as string[]).includes(bia.key));
    await ate('parar', () => ana.avisos.filter((a) => a.topic === 'typing.changed').at(-1)!.data['identityKeys'] instanceof Array && (ana.avisos.filter((a) => a.topic === 'typing.changed').at(-1)!.data['identityKeys'] as string[]).length === 0);
  });
  it('ao juntar duas conversas offline, o que entrou antes da marca também fica por ler', async () => {
    const { communityId, canal: channelId } = casa;
    const canal = { communityId, channelId };
    const antes = new Map([ana, bia].map((p) => [p, p.avisos.length]));
    const recebida = new Map<Pessoa, string>();
    bia.corta();
    try {
      for (const [p, outra] of [[ana, bia], [bia, ana]] as const) {
        recebida.set(outra, await manda(p, casa, `offline da ${p.nome}`, { mentions: [outra.key] }));
        await p.pede('channel.markRead', canal);
        assert.equal(p.manifest.getReadState(communityId, channelId).unreadCount, 0);
        assert.ok(!(await p.textos(communityId, channelId)).includes(`offline da ${outra.nome}`));
      }
    } finally {
      bia.religa();
    }
    for (const p of [ana, bia]) await todosLeem(todos(), casa, `offline da ${p.nome}`, 30_000);
    await iguais(todos(), casa);
    // A ordem entre as duas autoras depende das chaves. A última já tinha
    // lido até a própria mensagem antes de receber a que entrou no meio.
    const mensagens = (await ana.textos(communityId, channelId)).filter((t) => t?.startsWith('offline da '));
    assert.equal(mensagens.length, 2);
    for (const p of [ana, bia]) {
      const estado = () => p.manifest.getReadState(communityId, channelId);
      await ate(`${p.nome} ter uma não lida e uma menção`, () => estado().unreadCount === 1 && estado().pendingMentions === 1);
      const visivel = estado();
      const atrasada = mensagens.at(-1) === `offline da ${p.nome}`;
      assert.notEqual(visivel.firstUnreadSeq, null);
      assert.equal(visivel.firstUnreadSeq! < visivel.lastReadSeq, atrasada);
      const tarde = p.avisos.slice(antes.get(p)).filter((a) => a.topic === 'messages.late' && a.data['channelId'] === channelId)
        .flatMap((a) => a.data['messageIds'] as string[]);
      assert.deepEqual(tarde, atrasada ? [recebida.get(p)] : []);
      assert.deepEqual(p.manifest.atrasadas(communityId).map((m) => m.messageId), tarde);
      await p.pede('channel.markRead', canal);
      assert.equal(estado().unreadCount, 0);
      assert.equal(estado().pendingMentions, 0);
      assert.deepEqual(p.manifest.atrasadas(communityId), []);
    }
  });
});
