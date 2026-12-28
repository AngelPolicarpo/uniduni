// O que acontece com o app ao longo do tempo: reabrir, ficar sem ninguém, trocar de computador, restaurar e apagar tudo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Rede, ate, dorme, type Pessoa } from '../helpers/pessoas.ts';
import { entra, formaCasa, iguais, manda, todosLeem, type Casa } from '../helpers/comunidade.ts';

let rede: Rede;
let ana: Pessoa, bia: Pessoa, caio: Pessoa;
let casa: Casa;
const id = (): { communityId: string } => ({ communityId: casa.communityId });
const ligada = (p: Pessoa): Promise<true> => ate(`${p.nome} se ligar`, () => p.core.comunidades.de(casa.communityId)?.ligacao.status === 'connected', 30_000) as Promise<true>;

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

describe('ao longo do tempo', () => {
  it('escrito sem ninguém ligado, fica guardado e chega a todos depois', async () => {
    await bia.fecha();
    await caio.fecha();
    const r = await ana.pede<{ opId: string; state: string }>('message.send', { ...id(), channelId: casa.canal, content: 'alguém aí?' });
    assert.equal(r.state, 'accepted', 'gravada na hora, mesmo sozinha');
    await ate('a tela saber que ainda não chegou a ninguém', () => ana.avisos.some((a) => a.topic === 'community.delivery' && (a.data['pending'] as unknown[]).length > 0));
    await ana.fecha();
    await Promise.all([ana.abre(), bia.abre(), caio.abre()]);
    await todosLeem([ana, bia, caio], casa, 'alguém aí?', 30_000);
    await ate('e que chegou', async () => (await ana.pede<{ undelivered: string[] }>('query.connection', id())).undelivered.length === 0);
  });
  it('quem reabre sem ninguém ligado ainda sabe tudo o que já estava confirmado', async () => {
    const ordem = (p: Pessoa) => p.core.comunidades.de(casa.communityId)!.ordem;
    await ate('tudo ficar confirmado', () => [ana, bia, caio].every((p) => ordem(p).h > 0 && ordem(p).n === ordem(p).length), 30_000);
    const sabe = (p: Pessoa) => ({ altura: ordem(p).h, confirmados: ordem(p).n, registro: ordem(p).writer, resumo: ordem(p).resumoFirme.toString('hex') });
    const antes = [ana, bia, caio].map(sabe);
    await Promise.all([ana.fecha(), bia.fecha(), caio.fecha()]);
    // Duas vezes: o que some ao abrir só faz falta na vez seguinte.
    for (let vez = 0; vez < 2; vez++) {
      for (const [i, p] of [ana, bia, caio].entries()) {
        await p.abre();
        await ate(`${p.nome} carregar`, () => p.core.comunidades.de(casa.communityId)?.ordem.carregado === true);
        assert.deepEqual(sabe(p), antes[i], `${p.nome}, sem ninguém ligado`);
        await p.fecha();
      }
    }
    await Promise.all([ana.abre(), bia.abre(), caio.abre()]);
    await iguais([ana, bia, caio], casa);
  });
  it('quem procura e acha diz na hora que achou', async () => {
    await Promise.all([ana.fecha(), bia.fecha(), caio.fecha()]);
    await ana.abre();
    await ana.aviso('connection.changed', (d) => d['status'] === 'searching');
    await dorme(300);
    await bia.abre();
    await ligada(ana);
    await ana.aviso('connection.changed', (d) => d['status'] === 'connected' && d['peers'] === 1, 400);
    await caio.abre();
    await ligada(caio);
  });
  it('escritas ao mesmo tempo com as pessoas separadas, terminam na mesma ordem para todos', async () => {
    await caio.fecha();
    await manda(ana, casa, 'a1');
    await manda(bia, casa, 'b1');
    await bia.fecha();
    await caio.abre();
    await manda(caio, casa, 'c1');
    await manda(ana, casa, 'a2');
    await bia.abre();
    await iguais([ana, bia, caio], casa);
    await todosLeem([ana, bia, caio], casa, 'c1');
  });
  it('quem entra com ninguém ligado fica com o pedido guardado, e entra sozinho quando alguém aparece', async () => {
    const dora = await rede.pessoa('Dora', { vezes: 5 });
    assert.equal((await dora.pede<{ status: string }>('invite.resolve', { codeOrLink: casa.codigo })).status, 'ok');
    await Promise.all([ana.fecha(), bia.fecha(), caio.fecha()]);
    const r = await dora.pede<{ communityId: string; pending: boolean }>('invite.redeem', { codeOrLink: casa.codigo });
    assert.equal(r.pending, true);
    const [linha] = await dora.pede<{ name: string; connection: { status: string } }[]>('query.communities');
    assert.equal(linha!.name, 'Casa');
    assert.equal(linha!.connection.status, 'joining');
    // Também depois de fechar e abrir o app.
    await dora.reabre();
    await bia.abre();
    await ate('Dora entrar', () => dora.core.comunidades.de(casa.communityId)?.estado === 'dentro', 40_000);
    await todosLeem([dora], casa, 'alguém aí?', 30_000);
    await Promise.all([ana.abre(), caio.abre()]);
    await Promise.all([ligada(ana), ligada(caio)]);
  });
  it('o backup leva a pessoa a outro computador, com as comunidades, e o de antes para sem estragar nada', async () => {
    const senha = 'uma senha comprida';
    let copia: Buffer | null = null;
    const eva = await rede.pessoa('Eva', { vezes: 5, saveFile: ({ data }) => { copia = data; return Promise.resolve({ ok: true }); } });
    await entra(eva, casa.codigo);
    await manda(eva, casa, 'do computador velho');
    await todosLeem([bia], casa, 'do computador velho');
    await eva.pede('identity.export', { passphrase: senha });
    assert.ok(copia !== null);
    const nova = await rede.instalacao('Eva nova', { vezes: 5, readFile: () => Promise.resolve(copia) });
    await nova.pede('identity.acceptInsecureKeystore', { accept: true });
    assert.equal(await nova.recusa('identity.import', { passphrase: 'senha errada' }), 'E_BAD_PASSPHRASE');
    await nova.pede('identity.import', { passphrase: senha });
    await nova.fecha();
    await nova.abre();
    assert.equal(nova.key, eva.key);
    await todosLeem([nova], casa, 'do computador velho', 40_000);
    await ate('Eva nova poder escrever', async () => (await nova.recusa('message.send', { ...id(), channelId: casa.canal, content: 'do computador novo' })) === null, 40_000);
    await todosLeem([ana, bia, caio], casa, 'do computador novo', 30_000);
    // O velho percebe que o lugar agora é do outro, e oferece trazê-lo de volta.
    await ate('o velho saber', async () => (await eva.pede<{ status: string }>('query.connection', id())).status === 'elsewhere', 40_000);
    // O que se escreve no que está parado fica guardado, e só sai se a pessoa voltar a usá-lo.
    assert.equal((await eva.pede<{ state: string }>('message.send', { ...id(), channelId: casa.canal, content: 'e eu?' })).state, 'queued');
    await dorme(1000);
    assert.equal((await ana.textos(casa.communityId, casa.canal)).includes('e eu?'), false);
    await eva.pede('community.useHere', id());
    await todosLeem([ana, bia, caio], casa, 'e eu?', 40_000);
    await ate('o velho voltar a escrever', async () => (await eva.recusa('message.send', { ...id(), channelId: casa.canal, content: 'voltei ao velho' })) === null, 40_000);
    await todosLeem([ana, bia, caio], casa, 'voltei ao velho', 30_000);
    await iguais([ana, bia, caio], casa);
  });
  it('apagar tudo não deixa nada da pessoa no disco', async () => {
    const zeca = await rede.pessoa('Zeca', { vezes: 5 });
    await entra(zeca, casa.codigo);
    await manda(zeca, casa, 'já vou');
    await todosLeem([ana], casa, 'já vou');
    await zeca.pede('identity.wipe');
    await ate('o app pedir para sair', () => zeca.saiu > 0 || zeca.resumos.at(-1) === null);
    await zeca.fecha().catch(() => {});
    const sobrou: string[] = [];
    const anda = (d: string): void => { for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) { const p = path.join(d, e.name); if (e.isDirectory()) anda(p); else sobrou.push(path.relative(zeca.dir, p)); } };
    anda(zeca.dir);
    const comConteudo = sobrou.filter((f) => /cores|anexos|view\.db|identity/.test(f));
    assert.deepEqual(comConteudo, [], `sobrou: ${sobrou.join(', ')}`);
  });
  it('fechar e abrir muitas vezes seguidas não perde nem repete nada', async () => {
    for (let i = 0; i < 4; i++) {
      await manda(bia, casa, `volta ${i}`);
      await bia.reabre();
      await dorme(50 * i);
    }
    await todosLeem([ana, bia, caio], casa, 'volta 3', 30_000);
    await iguais([ana, bia, caio], casa);
    const t = await ana.textos(casa.communityId, casa.canal);
    for (let i = 0; i < 4; i++) assert.equal(t.filter((x) => x === `volta ${i}`).length, 1);
  });
});
