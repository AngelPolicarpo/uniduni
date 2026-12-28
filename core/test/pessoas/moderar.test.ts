// Canais, cargos e moderação, vistos de quem faz e de quem sofre.
// Pessoas inteiras: cada uma com a própria pasta, a própria rede e a própria tela.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Rede, ate, type Pessoa } from '../helpers/pessoas.ts';
import { entra, formaCasa, iguais, manda, todosLeem, type Casa } from '../helpers/comunidade.ts';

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

describe('a estrutura e quem manda', () => {
  it('categorias e canais: criar, mudar de lugar, renomear e apagar', async () => {
    const cat = await ana.pede<{ categoryId: string }>('category.create', { ...id(), name: 'Jogos' });
    const ch = await ana.pede<{ channelId: string }>('channel.create', { ...id(), categoryId: cat.categoryId, type: 0, name: 'cartas' });
    await ana.pede('channel.update', { ...id(), channelId: ch.channelId, name: 'baralho', topic: 'só cartas' });
    type Estrutura = { categories: { id: string; name: string; channels: { id: string; name: string; topic?: string }[] }[] };
    const ve = async (p: Pessoa): Promise<Estrutura> => p.pede<Estrutura>('query.structure', id());
    await ate('Caio ver o canal novo', async () => (await ve(caio)).categories.some((c) => c.name === 'Jogos' && c.channels.some((x) => x.name === 'baralho' && x.topic === 'só cartas')));
    assert.equal(await caio.recusa('channel.create', { ...id(), categoryId: cat.categoryId, type: 0, name: 'xadrez' }), 'E_PERMISSION_DENIED');
    await ana.pede('channel.delete', { ...id(), channelId: ch.channelId });
    await ana.pede('category.delete', { ...id(), categoryId: cat.categoryId, deleteChannels: true });
    await ate('Caio ver sumir', async () => !(await ve(caio)).categories.some((c) => c.name === 'Jogos'));
  });
  it('um cargo dá o poder, e tirá-lo o recolhe', async () => {
    const base = [...ana.core.comunidades.de(casa.communityId)!.ds.members.get(bia.key)!.roleIds];
    const { roleId } = await ana.pede<{ roleId: string }>('role.create', { ...id(), name: 'Ajudante', color: 3, permissions: ['manage_channels', 'kick_members', 'timeout_members'], mentionable: true });
    await ana.pede('member.setRoles', { ...id(), targetKey: bia.key, roleIds: [...base, roleId] });
    const { categories } = await bia.pede<{ categories: { id: string }[] }>('query.structure', id());
    const cria = (name: string): Promise<string | null> => bia.recusa('channel.create', { ...id(), categoryId: categories[0]!.id, type: 0, name });
    await ate('Bia poder criar', async () => (await cria('da-bia')) === null);
    await iguais(todos(), casa);
    await ana.pede('member.setRoles', { ...id(), targetKey: bia.key, roleIds: base });
    await ate('Bia não poder mais', async () => (await cria('de-novo')) === 'E_PERMISSION_DENIED');
    await ana.pede('role.delete', { ...id(), roleId });
  });
  it('quem está de castigo não escreve, e volta a escrever quando ele acaba', async () => {
    await ana.pede('mod.timeout', { ...id(), targetKey: caio.key, until: Date.now() + 60_000, reason: 'calma' });
    await ate('Caio saber', async () => (await caio.recusa('message.send', { ...id(), channelId: casa.canal, content: 'de castigo' })) !== null);
    await ana.pede('mod.removeTimeout', { ...id(), targetKey: caio.key });
    await ate('Caio poder', async () => (await caio.recusa('message.send', { ...id(), channelId: casa.canal, content: 'voltei a falar' })) === null);
    await todosLeem(todos(), casa, 'voltei a falar');
  });
  it('banido sai na hora, não volta pelo convite, e volta se o ban é desfeito', async () => {
    const iara = await rede.pessoa('Iara', { vezes: 5 });
    await entra(iara, casa.codigo);
    await manda(iara, casa, 'spam spam');
    await todosLeem([ana], casa, 'spam spam');
    await ana.pede('mod.ban', { ...id(), targetKey: iara.key, reason: 'spam' });
    await iara.aviso('community.accessRevoked', () => true, 30_000);
    await ate('o que ela escreveu sair da vista', async () => !(await bia.textos(casa.communityId, casa.canal)).includes('spam spam'));
    assert.ok(['E_NOT_MEMBER', 'E_BANNED'].includes(String(await iara.recusa('message.send', { ...id(), channelId: casa.canal, content: 'ainda aqui?' }))));
    assert.ok(await iara.recusa('invite.redeem', { codeOrLink: casa.codigo }) !== null, 'o convite não serve a quem foi banido');
    assert.equal((await ana.pede<{ items: unknown[] }>('query.bans', id())).items.length, 1);
    await ana.pede('mod.revokeBan', { ...id(), targetKey: iara.key });
    const { code } = await ana.pede<{ code: string }>('invite.create', id());
    await entra(iara, code);
    await todosLeem([bia], casa, 'spam spam');
  });
  it('quem é expulso sabe logo, e que foi expulso, por mais que volte', async () => {
    const lia = await rede.pessoa('Lia', { vezes: 5 });
    const motivos = (): unknown[] => lia.avisos.filter((a) => a.topic === 'community.accessRevoked').map((a) => a.data['cause']);
    for (let vez = 1; vez <= 4; vez++) {
      const { code } = await ana.pede<{ code: string }>('invite.create', id());
      await entra(lia, code);
      await manda(lia, casa, `Lia, vez ${vez}`);
      await todosLeem([ana, bia], casa, `Lia, vez ${vez}`);
      // Nem sempre a notícia chega a ela antes de a porta se fechar.
      await ana.pede('mod.kick', { ...id(), targetKey: lia.key });
      await ate('Lia saber', () => motivos().length === vez, 3_000);
    }
    assert.deepEqual(motivos(), ['kicked', 'kicked', 'kicked', 'kicked']);
  });
  it('quem é tirado enquanto está longe sabe assim que volta', async () => {
    const [mia, nina] = await Promise.all([rede.pessoa('Mia', { vezes: 5 }), rede.pessoa('Nina', { vezes: 5 })]) as [Pessoa, Pessoa];
    const { code } = await ana.pede<{ code: string }>('invite.create', id());
    for (const p of [mia, nina]) {
      await entra(p, code);
      await ate('a entrada se confirmar', () => p.manifest.getCommunity(casa.communityId)?.pedido === null);
      await p.fecha();
    }
    await ana.pede('mod.kick', { ...id(), targetKey: mia.key });
    await ana.pede('mod.ban', { ...id(), targetKey: nina.key });
    const firme = (p: Pessoa, k: string): string | undefined => p.core.comunidades.de(casa.communityId)!.ordem.firme.ds.members.get(k)?.state;
    await ate('estar confirmado', () => firme(ana, mia.key) === 'left' && firme(ana, nina.key) === 'banned');
    await Promise.all([mia.abre(), nina.abre()]);
    const motivo = async (p: Pessoa): Promise<unknown> => (await p.aviso('community.accessRevoked', () => true, 6_000))['cause'];
    assert.deepEqual(await Promise.all([motivo(mia), motivo(nina)]), ['unauthorized', 'banned']);
  });
  it('a auditoria conta o que foi feito', async () => {
    const r = JSON.stringify(await ana.pede('query.auditLog', { ...id(), limit: 50 }));
    assert.ok(r.includes(ana.key));
    assert.equal(await caio.recusa('query.auditLog', id()), 'E_PERMISSION_DENIED');
  });
});
