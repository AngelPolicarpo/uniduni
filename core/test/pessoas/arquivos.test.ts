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
  let grande: string;
  let m: string;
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
