// Sair, voltar e encerrar.
// Pessoas inteiras: cada uma com a própria pasta, a própria rede e a própria tela.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Rede, ate, type Pessoa } from '../helpers/pessoas.ts';
import { entra, formaCasa, manda, todosLeem, type Casa } from '../helpers/comunidade.ts';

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

describe('sair e encerrar', () => {
  it('quem sai deixa de ser membro para os outros, e a cópia dela some', async () => {
    await manda(bia, casa, 'bom dia');
    const leo = await rede.pessoa('Leo', { vezes: 5 });
    await entra(leo, casa.codigo);
    await leo.pede('community.leave', id());
    await ate('os outros saberem', () => ana.core.comunidades.de(casa.communityId)!.ds.members.get(leo.key)?.state === 'left');
    await ate('a lista ficar vazia', async () => (await leo.pede<unknown[]>('query.communities')).length === 0);
    await ate('nada ficar no disco', () => leo.core.comunidades.linha(casa.communityId) === null);
    // Pelo mesmo convite não volta, e fica sabendo por quê; por um novo, sim.
    assert.equal((await leo.pede<{ status: string }>('invite.resolve', { codeOrLink: casa.codigo })).status, 'used');
    assert.equal(await leo.recusa('invite.redeem', { codeOrLink: casa.codigo }), 'E_INVITE_INVALID');
    const { code } = await ana.pede<{ code: string }>('invite.create', id());
    await entra(leo, code);
    await todosLeem([leo], casa, 'bom dia');
  });
  it('só quem criou encerra, e então ninguém mais escreve', async () => {
    const outra = await formaCasa(ana, [bia], 'Provisória');
    assert.equal(await bia.recusa('community.end', { communityId: outra.communityId }), 'E_NOT_FOUNDER');
    const r = await ana.pede<{ delivered: boolean }>('community.end', { communityId: outra.communityId });
    assert.equal(r.delivered, true);
    await ate('Bia saber', async () => (await bia.pede<{ status: string }>('query.connection', { communityId: outra.communityId })).status === 'ended');
    assert.ok(await bia.recusa('message.send', { communityId: outra.communityId, channelId: outra.canal, content: 'oi?' }) !== null);
    await bia.pede('community.forget', { communityId: outra.communityId });
    assert.equal((await bia.pede<{ id: string }[]>('query.communities')).some((c) => c.id === outra.communityId), false);
  });
});
