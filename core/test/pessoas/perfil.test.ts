// O perfil e a presença, vistos pelos outros.
// Pessoas inteiras: cada uma com a própria pasta, a própria rede e a própria tela.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Rede, ate, dorme, type Pessoa } from '../helpers/pessoas.ts';
import { formaCasa, type Casa } from '../helpers/comunidade.ts';

let rede: Rede;
let ana: Pessoa, bia: Pessoa, caio: Pessoa;
let casa: Casa;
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

describe('o perfil', () => {
  it('nome, cor livre e apelido chegam a quem está na comunidade', async () => {
    await bia.pede('identity.update', { displayName: 'Beatriz', avatarColor: 4, avatarRgb: 0x336699 });
    await ate('Ana ver o nome novo', async () => JSON.stringify(await ana.pede('query.member', { ...id(), identityKey: bia.key })).includes('Beatriz'));
    await bia.pede('member.setNickname', { ...id(), nickname: 'Bibi' });
    await ate('Ana ver o apelido', async () => JSON.stringify(await ana.pede('query.member', { ...id(), identityKey: bia.key })).includes('Bibi'));
  });
  it('invisível, ninguém a vê ligada; e assim fica depois de fechar o app', async () => {
    const ligada = async (): Promise<string | undefined> => { const m = ana.core.comunidades.de(casa.communityId)!.gente.presencas().get(caio.key); return m?.status; };
    await ate('Ana ver Caio', async () => (await ligada()) === 'online');
    await caio.pede('identity.setPresence', { presence: 'invisible' });
    await ate('Ana deixar de ver', async () => (await ligada()) === undefined);
    await caio.reabre();
    await ate('Caio voltar à rede', () => caio.core.comunidades.de(casa.communityId)?.ligacao.status === 'connected');
    await dorme(500);
    assert.equal(await ligada(), undefined);
    await caio.pede('identity.setPresence', { presence: 'online' });
    await ate('Ana ver de novo', async () => (await ligada()) === 'online');
  });
});
