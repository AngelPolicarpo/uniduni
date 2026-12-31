// Arquivos numa comunidade e numa conversa direta: mandar, baixar, retomar, e recebê-los de quem não os escreveu.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Rede, ate, dorme, type Pessoa } from '../helpers/pessoas.ts';
import { formaCasa, le, type Casa } from '../helpers/comunidade.ts';

let rede: Rede;
let ana: Pessoa, bia: Pessoa, caio: Pessoa;
let casa: Casa;
const daqui = fs.mkdtempSync(path.join(os.tmpdir(), 'uniduni-arquivos-'));
/** O próximo arquivo que a pessoa vai escolher na janela do sistema. */
const escolhido = new Map<string, string>();
const mostrados: { path: string; mode: string }[] = [];
const arquivo = (nome: string, bytes: number): string => { const p = path.join(daqui, nome); fs.writeFileSync(p, crypto.randomBytes(bytes)); return p; };
const resumo = (p: string): string => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
type Anexo = { readonly name: string; readonly sizeBytes: number; readonly state: string; readonly localPath?: string; readonly blobId: unknown; readonly blobsCoreKey: string; readonly hash: string };

async function mandaArquivo(p: Pessoa, onde: string, caminho: string): Promise<Record<string, unknown>> {
  escolhido.set(p.nome, caminho);
  const t = await p.pede<{ ticketId: string }>('file.pickForAttachment', { communityId: onde });
  return p.pede<Record<string, unknown>>('blob.stage', { ticketId: t.ticketId });
}
/** Manda numa mensagem da comunidade e devolve o id dela. */
async function publica(p: Pessoa, caminho: string, texto: string): Promise<string> {
  escolhido.set(p.nome, caminho);
  const t = await p.pede<{ ticketId: string }>('file.pickForAttachment', { communityId: casa.communityId });
  await p.pede('blob.stage', { ticketId: t.ticketId });
  const r = await p.pede<{ opId: string }>('message.send', { communityId: casa.communityId, channelId: casa.canal, content: texto, attachment: { ticketId: t.ticketId } });
  return String((await p.aviso('message.accepted', (d) => d['opId'] === r.opId))['messageId']);
}
const anexo = async (p: Pessoa, m: string): Promise<Anexo> => (await le(p, casa, m)).attachment as unknown as Anexo;
/** Baixa e devolve o caminho do que chegou. */
async function baixa(p: Pessoa, m: string, ms = 30_000): Promise<string> {
  await ate(`${p.nome} ver a mensagem`, () => anexo(p, m));
  await p.pede('blob.download', { communityId: casa.communityId, messageId: m, ...referencia(await anexo(p, m)) });
  return (await ate(`${p.nome} ter o arquivo`, async () => { const a = await anexo(p, m); return a.state === 'downloaded' ? a.localPath : null; }, ms));
}
const referencia = (a: Anexo): Record<string, unknown> => ({ blobsCoreKey: a.blobsCoreKey, blobId: a.blobId, hash: a.hash });

before(async () => {
  rede = await Rede.abre();
  const nova = (nome: string): Promise<Pessoa> => rede.pessoa(nome, {
    vezes: 5,
    pickFile: () => { const p = escolhido.get(nome); return p === undefined ? null : { path: p, sizeBytes: fs.statSync(p).size }; },
    onReveal: (a) => { mostrados.push(a); },
  });
  [ana, bia, caio] = await Promise.all([nova('Ana'), nova('Bia'), nova('Caio')]) as [Pessoa, Pessoa, Pessoa];
  casa = await formaCasa(ana, [bia, caio]);
});
after(async () => {
  const ruins = rede.pessoas.flatMap((p) => p.linhas.filter((l) => l.nivel === 'error').map((l) => ({ quem: p.nome, ...l })));
  await rede.fecha();
  fs.rmSync(daqui, { recursive: true, force: true });
  assert.deepEqual(ruins, [], 'nenhum núcleo registrou erro');
});

describe('arquivos', () => {
  it('a colagem fornece só bytes. O núcleo confere o formato, escolhe o nome e o par recebe a mesma imagem', async () => {
    const { communityId, canal: channelId } = casa;
    const foto = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    assert.equal(await ana.recusa('file.stageImage', { communityId, path: 'foto.png' }), 'E_VALIDATION');
    assert.equal(await ana.recusa('file.stageImage', { communityId, bytes: new ArrayBuffer(32 * 1024 * 1024 + 1) }), 'E_IMAGE_TOO_LARGE');
    assert.equal(await ana.recusa('file.stageImage', { communityId, bytes: new Uint8Array([1, 2, 3]).buffer }), 'E_IMAGE_INVALID');
    const { ticketId, attachment } = await ana.pede<{ ticketId: string; attachment: Anexo }>('file.stageImage', {
      communityId, bytes: Uint8Array.from(foto).buffer, name: 'outro.exe', path: 'ignorado',
    });
    assert.equal(attachment.name, 'imagem-colada.png');
    assert.equal(attachment.localPath, undefined);
    assert.equal(attachment.sizeBytes, foto.length);
    assert.equal(await ana.recusa('blob.stage', { ticketId }), 'E_TICKET_INVALID');
    const { opId } = await ana.pede<{ opId: string }>('message.send', { communityId, channelId, content: 'Imagem', attachment: { ticketId } });
    const id = String((await ana.aviso('message.accepted', (d) => d['opId'] === opId))['messageId']);
    assert.deepEqual(fs.readFileSync(await baixa(bia, id)), foto);
  });

  it('a prévia valida escopo, conteúdo e alterações no cache. A retenção permite exceções por item', async () => {
    const p = arquivo('foto.png', 500_000);
    const foto = fs.readFileSync(p);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(foto);
    fs.writeFileSync(p, foto);
    const id = await publica(ana, p, 'foto');
    const a = await ate('Bia receber a foto', () => anexo(bia, id));
    const ref = { communityId: casa.communityId, ...referencia(a), offset: 0 };
    assert.equal(await bia.recusa('blob.preview', ref), 'E_NOT_DOWNLOADED');
    const copia = await baixa(bia, id);
    assert.equal(await bia.recusa('blob.preview', { ...ref, communityId: 'outro' }), 'E_NOT_FOUND');
    const primeira = await bia.pede<{ mime: string; base64: string }>('blob.preview', ref);
    assert.equal(primeira.mime, 'image/png');
    const inicio = Buffer.from(primeira.base64, 'base64');
    assert.ok(inicio.length < foto.length);
    const fim = await bia.pede<{ base64: string }>('blob.preview', { ...ref, offset: inicio.length });
    assert.deepEqual(Buffer.concat([inicio, Buffer.from(fim.base64, 'base64')]), foto);
    const lista = () => bia.pede<{ items: { id: string; name: string; type: string }[]; preferences: Record<string, boolean> }>('storage.resources', {});
    const item = (await lista()).items.find((x) => x.name === 'foto.png')!;
    assert.equal(item.type, 'image');
    assert.equal('path' in item, false);
    await bia.pede('storage.preserve', { id: 'image', keep: true });
    await bia.pede('storage.preserve', { id: item.id, keep: false });
    assert.deepEqual((await lista()).preferences, { image: true, [item.id]: false });
    await bia.pede('storage.preserve', { id: item.id, keep: null });
    assert.deepEqual((await lista()).preferences, { image: true });
    foto[50] = foto[50]! ^ 1;
    fs.writeFileSync(copia, foto);
    assert.equal(await bia.recusa('blob.preview', ref), 'E_BLOB_CORRUPT');
    const falso = await publica(ana, arquivo('falso.jpg', 100), 'sem cabeçalho');
    assert.equal(await ana.recusa('blob.preview', { ...ref, ...referencia(await anexo(ana, falso)) }), 'E_TYPE_NOT_OPENABLE');
  });
  let grande: string;
  let m: string;
  it('só o bilhete sai da seleção e o envio usa o arquivo que o núcleo preparou', async () => {
    const { communityId, canal: channelId } = casa;
    escolhido.delete(ana.nome);
    assert.equal(await ana.recusa('file.pickForAttachment', { communityId }), 'E_CANCELLED');
    const p = arquivo('relatorio.pdf', 256);
    escolhido.set(ana.nome, p);
    const t = await ana.pede<{ ticketId: string }>('file.pickForAttachment', { communityId });
    assert.match(t.ticketId, /^[a-f0-9]{32}$/);
    assert.deepEqual(Object.keys(t).sort(), ['kind', 'name', 'sizeBytes', 'ticketId']);
    const envia = { communityId, channelId, content: 'anexo conferido', attachment: { ticketId: t.ticketId, name: 'inventado.exe', sizeBytes: 100_000 } };
    assert.equal(await ana.recusa('message.send', envia), 'E_BLOB_NOT_STAGED');
    assert.equal(await ana.recusa('blob.stage', { ticketId: '0'.repeat(32) }), 'E_TICKET_INVALID');
    const preparado = await ana.pede<Anexo>('blob.stage', { ticketId: t.ticketId });
    assert.equal(preparado.name, 'relatorio.pdf');
    assert.equal(preparado.sizeBytes, 256);
    assert.equal(preparado.localPath, undefined);
    assert.equal(await ana.recusa('blob.stage', { ticketId: t.ticketId }), 'E_TICKET_INVALID');
    const { opId } = await ana.pede<{ opId: string }>('message.send', envia);
    const id = String((await ana.aviso('message.accepted', (d) => d['opId'] === opId))['messageId']);
    const a = await ate('Bia receber o registro do anexo', () => anexo(bia, id));
    assert.equal(a.hash, preparado.hash);
    assert.equal(a.name, preparado.name);
    assert.equal(a.sizeBytes, preparado.sizeBytes);
    assert.equal(await bia.recusa('blob.reveal', { ...referencia(a), mode: 'open' }), 'E_NOT_DOWNLOADED');
    assert.equal(await bia.recusa('blob.download', { communityId, ...referencia(a), blobId: {} }), 'E_VALIDATION');
  });

  it('executável só pode ser revelado na pasta e abrir um pacote exige confirmação', async () => {
    const id = await publica(ana, arquivo('programa.exe', 1200), 'programa');
    const a = await anexo(ana, id);
    assert.equal(await ana.recusa('blob.reveal', { ...referencia(a), mode: 'open' }), 'E_TYPE_NOT_OPENABLE');
    assert.equal(mostrados.length, 0);
    await ana.pede('blob.reveal', { ...referencia(a), mode: 'folder' });
    assert.deepEqual(mostrados.at(-1), { mode: 'folder', path: a.localPath });
    const zip = await publica(ana, arquivo('dados.zip', 2000), 'pacote');
    const abrir = { ...referencia(await anexo(ana, zip)), mode: 'open' };
    await assert.rejects(ana.tela.request('blob.reveal', abrir), { code: 'E_PERMISSION_DENIED' });
    await ana.pede('blob.reveal', abrir);
    assert.equal(mostrados.at(-1)?.mode, 'open');
  });

  it('vai de um computador a outro, igual byte a byte', async () => {
    grande = arquivo('filme.mp4', 12 * 1024 * 1024);
    m = await publica(ana, grande, 'o filme');
    const chegou = await baixa(bia, m);
    assert.equal(resumo(chegou), resumo(grande));
    assert.equal(path.basename(chegou), 'filme.mp4');
    await bia.pede('blob.reveal', { ...referencia(await anexo(bia, m)), mode: 'folder' });
    await ate('a pasta abrir', () => mostrados.some((x) => x.mode === 'folder' && x.path === chegou));
  });
  it('com quem o mandou desligado, vem de quem já o baixou', async () => {
    await ana.fecha();
    const chegou = await baixa(caio, m);
    assert.equal(resumo(chegou), resumo(grande));
    await ana.abre();
  });
  it('um download interrompido pelo fechamento do app continua de onde parou', async () => {
    const outro = arquivo('aula.zip', 40 * 1024 * 1024);
    const id = await publica(caio, outro, 'a aula');
    await ate('Bia ver', () => anexo(bia, id));
    await bia.pede('blob.download', { communityId: casa.communityId, messageId: id, ...referencia(await anexo(bia, id)) });
    await bia.aviso('blob.progress', () => true, 20_000);
    await bia.reabre();
    await ate('Bia ter a comunidade de volta', () => bia.core.comunidades.de(casa.communityId)?.ligacao.status === 'connected');
    const chegou = await ate('terminar sozinho', async () => { const a = await anexo(bia, id); return a.state === 'downloaded' ? a.localPath : null; }, 40_000);
    assert.equal(resumo(chegou), resumo(outro));
  });
  it('cancelar para, e pedir de novo termina', async () => {
    const outro = arquivo('disco.iso', 30 * 1024 * 1024);
    const id = await publica(ana, outro, 'o disco');
    await ate('Bia ver', () => anexo(bia, id));
    const r = referencia(await anexo(bia, id));
    await bia.pede('blob.download', { communityId: casa.communityId, messageId: id, ...r });
    await bia.pede('blob.cancel', r);
    await dorme(300);
    assert.notEqual((await anexo(bia, id)).state, 'downloading');
    assert.equal(resumo(await baixa(bia, id)), resumo(outro));
  });
  it('sem ninguém que o tenha, avisa; e começa sozinho quando alguém aparece', async () => {
    const outro = arquivo('raro.bin', 300 * 1024);
    const id = await publica(ana, outro, 'raro');
    await ate('Bia e Caio verem', async () => (await anexo(bia, id)) !== undefined && (await anexo(caio, id)) !== undefined);
    await ana.fecha();
    await bia.pede('blob.download', { communityId: casa.communityId, messageId: id, ...referencia(await anexo(bia, id)) });
    await dorme(1000);
    assert.notEqual((await anexo(bia, id)).state, 'downloaded');
    await ana.abre();
    await ate('Bia receber', async () => (await anexo(bia, id)).state === 'downloaded', 40_000);
  });
  it('numa conversa direta também, e esquecer a conversa leva os arquivos dela', async () => {
    const { conversationId } = await ana.pede<{ conversationId: string }>('dm.open', { peerKey: bia.key });
    await ana.pede('dm.send', { conversationId, content: 'vou mandar' });
    await bia.aviso('dm.requested', () => true, 30_000);
    await bia.pede('dm.accept', { conversationId });
    const foto = arquivo('foto.png', 700 * 1024);
    const { ticketId: _t, ...attachment } = await mandaArquivo(ana, conversationId, foto);
    const { messageId } = await ana.pede<{ messageId: string }>('dm.send', { conversationId, content: 'olha', attachment });
    const ve = async (): Promise<Anexo & { ownerKey: string }> => (await bia.pede<{ attachment: Anexo & { ownerKey: string } }>('query.dmMessage', { conversationId, messageId })).attachment;
    await ate('Bia ver', ve);
    await bia.pede('blob.download', { communityId: conversationId, messageId, ...referencia(await ve()) });
    const chegou = await ate('Bia ter', async () => { const a = await ve(); return a.state === 'downloaded' ? a.localPath : null; }, 30_000);
    assert.equal(resumo(chegou), resumo(foto));
    await bia.pede('dm.forget', { conversationId });
    await ate('o arquivo sumir', () => !fs.existsSync(chegou));
  });
});
