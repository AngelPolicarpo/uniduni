// A pasta do app copiada para outro disco, ou trazida de uma cópia de segurança que parou antes do que os outros já sabem.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Rede, ate, type OpcoesDaPessoa, type Pessoa } from '../helpers/pessoas.ts';
import { formaCasa, iguais, le, manda, todosLeem, type Casa } from '../helpers/comunidade.ts';

let rede: Rede;
let ana: Pessoa, bia: Pessoa, caio: Pessoa;
let casa: Casa;
/** A conversa direta de Ana com Bia. */
let c: string;
/** Ana, na pasta copiada. */
let volta: Pessoa;
const daqui = fs.mkdtempSync(path.join(os.tmpdir(), 'uniduni-copia-'));
const escolhido = new Map<string, string>();
const arquivo = (nome: string, bytes = 300 * 1024): string => { const p = path.join(daqui, nome); fs.writeFileSync(p, crypto.randomBytes(bytes)); return p; };
const resumo = (p: string): string => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const opcoes = (nome: string): OpcoesDaPessoa => ({ vezes: 5, pickFile: () => { const p = escolhido.get(nome); return p === undefined ? null : { path: p, sizeBytes: fs.statSync(p).size }; } });

type Anexo = { readonly state: string; readonly localPath?: string; readonly blobId: unknown; readonly blobsCoreKey: string; readonly hash: string };
const textos = async (p: Pessoa, id = c): Promise<(string | null)[]> => (await p.pede<{ messages: { content: string | null }[] }>('query.dmMessages', { conversationId: id })).messages.map((m) => m.content);
/** A conversa tem isto, nesta ordem, e nada mais. */
const tem = (p: Pessoa, esperado: readonly string[], id = c): Promise<true> => ate(`${p.nome} ter a conversa inteira`, async () => {
  const t = (await textos(p, id)).join(' · ');
  if (t !== esperado.join(' · ')) throw new Error(t);
  return true;
}, 30_000) as Promise<true>;
const diz = (p: Pessoa, content: string, id = c): Promise<{ messageId: string }> => p.pede('dm.send', { conversationId: id, content });
const situacao = async (p: Pessoa, id = c): Promise<string> => (await p.pede<{ sync: string }>('query.dmConversation', { conversationId: id })).sync;

async function guarda(p: Pessoa, onde: string, caminho: string): Promise<Record<string, unknown>> {
  escolhido.set(p.nome, caminho);
  const { ticketId } = await p.pede<{ ticketId: string }>('file.pickForAttachment', { communityId: onde });
  const { ticketId: _t, ...attachment } = await p.pede<Record<string, unknown>>('blob.stage', { ticketId });
  return onde === casa.communityId ? { ticketId } : attachment;
}
const publica = async (p: Pessoa, caminho: string, texto: string): Promise<string> => manda(p, casa, texto, { attachment: await guarda(p, casa.communityId, caminho) });
const anexaNaConversa = async (p: Pessoa, caminho: string, content: string): Promise<string> => (await p.pede<{ messageId: string }>('dm.send', { conversationId: c, content, attachment: await guarda(p, c, caminho) })).messageId;
/** Baixa o que veio numa mensagem, daqui ou de lá, e confere com o que foi mandado. */
async function recebe(p: Pessoa, onde: string, messageId: string, original: string): Promise<void> {
  const ve = async (): Promise<Anexo | undefined> => (onde === casa.communityId ? await le(p, casa, messageId) : await p.pede('query.dmMessage', { conversationId: onde, messageId })).attachment as Anexo | undefined;
  const { blobsCoreKey, blobId, hash } = await ate(`${p.nome} ver ${path.basename(original)}`, ve, 30_000);
  await p.pede('blob.download', { communityId: onde, messageId, blobsCoreKey, blobId, hash });
  const chegou = await ate(`${p.nome} ter ${path.basename(original)}`, async () => { const a = await ve(); return a?.state === 'downloaded' ? a.localPath : null; }, 30_000);
  assert.equal(resumo(chegou), resumo(original));
}

before(async () => {
  rede = await Rede.abre();
  [ana, bia, caio] = await Promise.all(['Ana', 'Bia', 'Caio'].map((nome) => rede.pessoa(nome, opcoes(nome)))) as [Pessoa, Pessoa, Pessoa];
  casa = await formaCasa(ana, [bia, caio]);
  c = (await ana.pede<{ conversationId: string }>('dm.open', { peerKey: bia.key })).conversationId;
  await diz(ana, 'oi, Bia');
  await bia.aviso('dm.requested', () => true, 30_000);
  // Quem responde sem ter lido escreveu ao mesmo tempo, e não depois.
  await tem(bia, ['oi, Bia']);
  await bia.pede('dm.accept', { conversationId: c });
  await diz(bia, 'oi, Ana');
  await tem(ana, ['oi, Bia', 'oi, Ana']);
});
after(async () => {
  const ruins = rede.pessoas.flatMap((p) => p.linhas.filter((l) => l.nivel === 'error').map((l) => ({ quem: p.nome, ...l })));
  await rede.fecha();
  fs.rmSync(daqui, { recursive: true, force: true });
  assert.deepEqual(ruins, [], 'nenhum núcleo registrou erro');
});

describe('a pasta copiada', () => {
  let antigo: string, antigoNaCasa: string;
  let caiosada: string;
  it('de antes: o app original segue usando a dele, e escreve muita coisa depois', async () => {
    antigo = arquivo('antigo.png');
    antigoNaCasa = await publica(ana, antigo, 'uma foto antiga');
    await recebe(bia, c, await anexaNaConversa(ana, antigo, 'só para você'), antigo);
    await ana.fecha();
    fs.cpSync(ana.dir, path.join(daqui, 'pasta'), { recursive: true });
    await ana.abre();
    for (const n of [1, 2, 3]) { await diz(ana, `depois ${n}`); await manda(ana, casa, `na casa, depois ${n}`); }
    const novo = arquivo('novo.png');
    await recebe(bia, c, await anexaNaConversa(ana, novo, 'mais uma'), novo);
    await recebe(bia, casa.communityId, await publica(ana, novo, 'e outra na casa'), novo);
    // Uma conversa que a cópia nem sabe que existe.
    caiosada = (await ana.pede<{ conversationId: string }>('dm.open', { peerKey: caio.key })).conversationId;
    await diz(ana, 'oi, Caio', caiosada);
    await caio.aviso('dm.requested', (d) => d['conversationId'] === caiosada, 30_000);
    await caio.pede('dm.accept', { conversationId: caiosada });
    await tem(caio, ['oi, Caio'], caiosada);
    await todosLeem([bia, caio], casa, 'e outra na casa');
    await Promise.all([ana.fecha(), bia.fecha(), caio.fecha()]);
  });
  it('abre com o que tinha, e na conversa direta espera a outra pessoa antes de escrever', async () => {
    volta = await rede.instalacao('Ana de volta', { ...opcoes('Ana de volta'), dir: path.join(daqui, 'pasta') });
    assert.equal(volta.key, ana.key);
    assert.ok(volta.linhas.some((l) => l.texto === 'a pasta é uma cópia'));
    const a = (await le(volta, casa, antigoNaCasa)).attachment as Anexo;
    assert.ok(a.localPath?.startsWith(volta.dir + path.sep));
    assert.equal(resumo(a.localPath!), resumo(antigo));
    await tem(volta, ['oi, Bia', 'oi, Ana', 'só para você']);
    assert.equal(await situacao(volta), 'desynced');
    await assert.rejects(diz(volta, 'cedo demais'), { code: 'E_DM_FORKED' });
    assert.equal(await volta.recusa('message.send', { communityId: casa.communityId, channelId: casa.canal, content: 'na casa posso' }), null);
  });
  it('ao falar com ela, recebe de volta o que faltava e continua, sem partir a conversa', async () => {
    await bia.abre();
    await ate('voltar a escrever', async () => (await volta.recusa('dm.send', { conversationId: c, content: 'voltei' })) === null, 40_000);
    for (const p of [bia, volta]) await tem(p, ['oi, Bia', 'oi, Ana', 'só para você', 'depois 1', 'depois 2', 'depois 3', 'mais uma', 'voltei']);
    await diz(bia, 'que bom');
    await ate('Ana ler', async () => (await textos(volta)).includes('que bom'));
    assert.equal(await situacao(volta), 'synced');
    for (const p of [bia, volta]) assert.equal(p.quantos('dm.forked'), 0, `${p.nome}: a conversa segue uma só`);
  });
  it('na comunidade também: nada se perde, nem do que foi escrito antes de achar alguém', async () => {
    await caio.abre();
    await todosLeem([bia, caio], casa, 'na casa posso', 40_000);
    await todosLeem([volta], casa, 'na casa, depois 3', 40_000);
    await iguais([volta, bia, caio], casa);
    const t = await caio.textos(casa.communityId, casa.canal);
    for (const x of ['na casa posso', 'na casa, depois 1', 'na casa, depois 3']) assert.equal(t.filter((y) => y === x).length, 1, x);
  });
  it('os arquivos novos chegam inteiros, e os de antes continuam sendo entregues', async () => {
    const outro = arquivo('outro.png');
    await recebe(caio, casa.communityId, await publica(volta, outro, 'uma foto nova'), outro);
    const particular = arquivo('particular.png');
    const id = await ate('poder anexar', () => anexaNaConversa(volta, particular, 'olha esta').catch(() => null), 30_000);
    await recebe(bia, c, id, particular);
    await bia.fecha();
    await recebe(caio, casa.communityId, antigoNaCasa, antigo);
    await bia.abre();
  });
  it('a conversa que a cópia não conhecia também volta inteira', async () => {
    assert.equal((await volta.pede<{ conversationId: string }>('dm.open', { peerKey: caio.key })).conversationId, caiosada);
    await ate('poder escrever', async () => (await volta.recusa('dm.send', { conversationId: caiosada, content: 'ainda sou eu' })) === null, 40_000);
    for (const p of [volta, caio]) await tem(p, ['oi, Caio', 'ainda sou eu'], caiosada);
    assert.equal(caio.quantos('dm.forked') + volta.quantos('dm.forked'), 0);
  });
  it('se a pasta original também abre, só uma das duas escreve, e o que se escreveu nela chega uma vez', async () => {
    const manda = (p: Pessoa, content: string): Promise<{ state: string }> => p.pede('message.send', { communityId: casa.communityId, channelId: casa.canal, content });
    const situacaoNaCasa = async (p: Pessoa): Promise<string> => (await p.pede<{ status: string }>('query.connection', { communityId: casa.communityId })).status;
    await ana.abre();
    await manda(ana, 'da original');
    await ate('a original parar', async () => (await situacaoNaCasa(ana)) === 'elsewhere', 40_000);
    await manda(volta, 'da cópia');
    await todosLeem([volta, bia, caio], casa, 'da cópia', 30_000);
    await todosLeem([bia, caio], casa, 'da original', 40_000);
    await iguais([volta, bia, caio], casa);
    const t = await caio.textos(casa.communityId, casa.canal);
    for (const x of ['da cópia', 'da original']) assert.equal(t.filter((y) => y === x).length, 1, x);
    await ana.fecha();
  });
  it('quem está sozinho na comunidade continua escrevendo na cópia, sem esperar ninguém', async () => {
    const eva = await rede.pessoa('Eva', { vezes: 5 });
    const { communityId, defaultChannelId: canal } = await eva.pede<{ communityId: string; defaultChannelId: string }>('community.create', { name: 'Só minha', iconColor: 3 });
    const minha: Casa = { communityId, canal, codigo: '' };
    await manda(eva, minha, 'um');
    await eva.fecha();
    fs.cpSync(eva.dir, path.join(daqui, 'de-eva'), { recursive: true });
    const copia = await rede.instalacao('Eva na cópia', { vezes: 5, dir: path.join(daqui, 'de-eva') });
    await ate('abrir', () => copia.core.comunidades.de(communityId)?.ordem.carregado === true);
    assert.equal((await copia.pede<{ state: string }>('message.send', { communityId, channelId: canal, content: 'dois' })).state, 'accepted');
    assert.deepEqual(await copia.textos(communityId, canal), ['um', 'dois']);
  });
});
