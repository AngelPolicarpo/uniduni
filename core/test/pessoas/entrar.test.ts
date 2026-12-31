// Entrar numa comunidade: o convite, a prévia, os limites dele.
// Pessoas inteiras: cada uma com a própria pasta, a própria rede e a própria tela.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Rede, ate, type Pessoa } from '../helpers/pessoas.ts';
import { entra, formaCasa, iguais, manda, todosLeem, type Casa } from '../helpers/comunidade.ts';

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

describe('entrar', () => {
  it('a prévia do convite mostra a comunidade antes de entrar', async () => {
    const dora = await rede.pessoa('Dora', { vezes: 5 });
    const p = await dora.pede<{ status: string; community: { name: string; memberCount: number }; invitedBy: { displayName: string } }>('invite.resolve', { codeOrLink: casa.codigo });
    assert.equal(p.status, 'ok');
    assert.equal(p.community.name, 'Casa');
    assert.equal(p.community.memberCount, 3);
    assert.equal(p.invitedBy.displayName, 'Ana');
    // Olhar não é entrar.
    assert.deepEqual(await dora.pede('query.communities'), []);
    assert.equal((await bia.pede<{ status: string }>('invite.resolve', { codeOrLink: casa.codigo })).status, 'already-member');
  });
  it('um código que não existe não acha ninguém', async () => {
    const r = await bia.pede<{ status: string }>('invite.resolve', { codeOrLink: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA' }).catch((e: { code: string }) => ({ status: e.code }));
    assert.ok(['invalid', 'unreachable', 'E_INVITE_INVALID', 'E_INVITE_MALFORMED', 'E_VALIDATION', 'E_PEER_UNREACHABLE'].includes(r.status), r.status);
  });
  it('um convite de um uso serve a uma pessoa só', async () => {
    const { code } = await ana.pede<{ code: string }>('invite.create', { ...id(), maxUses: 1, label: 'só um' });
    const eva = await rede.pessoa('Eva', { vezes: 5 });
    const fabio = await rede.pessoa('Fabio', { vezes: 5 });
    await entra(eva, code);
    const r = await fabio.recusa('invite.redeem', { codeOrLink: code });
    assert.ok(r !== null, 'o segundo não entra');
    assert.equal(ana.core.comunidades.de(casa.communityId)!.ds.members.has(fabio.key), false);
  });
  it('revogado, o convite deixa de valer', async () => {
    const { code, invitePublicKey } = await ana.pede<{ code: string; invitePublicKey: string }>('invite.create', id());
    await ana.pede('invite.revoke', { ...id(), invitePublicKey });
    const gil = await rede.pessoa('Gil', { vezes: 5 });
    assert.ok(await gil.recusa('invite.redeem', { codeOrLink: code }) !== null);
    assert.equal(ana.core.comunidades.de(casa.communityId)!.ds.members.has(gil.key), false);
  });
});

/** Cada caso com a própria comunidade: quem recebe some logo depois. */
describe('quem me recebeu fechou o app', () => {
  it('os outros me aceitam mesmo sem ela, e tudo se junta quando ela volta', async () => {
    const [hugo, iris, joca] = (await Promise.all(['Hugo', 'Iris', 'Joca'].map((n) => rede.pessoa(n, { vezes: 5 })))) as [Pessoa, Pessoa, Pessoa];
    const casa = await formaCasa(hugo, [iris]);
    await iris.fecha();
    await entra(joca, casa.codigo);
    await manda(joca, casa, 'cheguei');
    await hugo.fecha();
    await iris.abre();
    await todosLeem([iris], casa, 'cheguei', 10_000);
    await manda(iris, casa, 'oi, Joca');
    await todosLeem([joca], casa, 'oi, Joca');
    await hugo.abre();
    await manda(hugo, casa, 'voltei');
    await todosLeem([hugo, iris, joca], casa, 'voltei');
    await iguais([hugo, iris, joca], casa);
    assert.equal((await hugo.textos(casa.communityId, casa.canal)).filter((x) => x === 'cheguei').length, 1);
    await ate('a entrada se confirmar', () => joca.manifest.getCommunity(casa.communityId)?.pedido === null);
    assert.deepEqual(await hugo.recusa('mod.kick', { communityId: casa.communityId, targetKey: joca.key }), null);
    await joca.aviso('community.accessRevoked');
  });
  it('se o convite era de um uso só, ele serve à mesma pessoa de novo, e a mais ninguém', async () => {
    const [hugo, iris, joca, lia] = (await Promise.all(['Hugo', 'Iris', 'Joca', 'Lia'].map((n) => rede.pessoa(n, { vezes: 5 })))) as [Pessoa, Pessoa, Pessoa, Pessoa];
    const casa = await formaCasa(hugo, [iris]);
    const { code } = await hugo.pede<{ code: string }>('invite.create', { communityId: casa.communityId, maxUses: 1 });
    await ate('Iris ter o convite confirmado', () => iris.core.comunidades.de(casa.communityId)?.ordem.firme.ds.invites.size === 2);
    await iris.fecha();
    // Hugo recebe Joca, mas sai antes de votar. Se conseguir confirmar a
    // entrada antes de fechar, não há disputa pela vaga neste cenário.
    hugo.core.comunidades.de(casa.communityId)!.ordem.ensaio.cala = true;
    await entra(joca, code);
    assert.equal(joca.core.comunidades.de(casa.communityId)!.porConfirmar, true);
    await hugo.fecha();
    await joca.fecha();
    // Sem saber de Joca, quem ficou recebe outra pessoa pela mesma vaga: só uma das duas entradas vale.
    await iris.abre();
    await entra(lia, code);
    await joca.abre();
    await ate('Joca encontrar quem ainda não conhece sua entrada', () => {
      const ordem = joca.core.comunidades.de(casa.communityId)?.ordem;
      return ordem?.carregado && ordem.estranho && !ordem.conhecido;
    });
    // Quem ficou não sabe que ela já tinha sido recebida: ainda não dá para dizer quem fica com a vaga.
    assert.equal((await joca.pede<{ status: string }>('query.connection', { communityId: casa.communityId })).status, 'joining');
    await hugo.abre();
    const dentro = (p: Pessoa): boolean => p.core.comunidades.de(casa.communityId)?.estado === 'dentro';
    await ate('um dos dois ficar de fora, e saber por quê', () => [joca, lia].filter((p) => p.avisos.some((a) => a.topic === 'community.joinFailed' && a.data['code'] === 'E_INVITE_EXHAUSTED')).length === 1, 30_000);
    const [fica, sai] = dentro(joca) ? [joca, lia] : [lia, joca];
    assert.deepEqual(await sai.pede('query.communities'), []);
    await manda(fica, casa, 'fiquei com a vaga');
    await todosLeem([hugo, iris, fica], casa, 'fiquei com a vaga');
    for (const p of [hugo, iris, fica]) assert.equal(p.core.comunidades.de(casa.communityId)!.ds.members.get(sai.key)?.state === 'active', false);
  });
});
