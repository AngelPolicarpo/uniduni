import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Rede, ate, type Pessoa } from '../helpers/pessoas.ts';
import { entra, manda, todosLeem } from '../helpers/comunidade.ts';

it('sala por convite, conversa em grupo, silêncios independentes e transferência de liderança', async () => {
  const rede = await Rede.abre();
  try {
    const pessoas = await Promise.all(['Ana', 'Bia', 'Caio'].map(nome => rede.pessoa(nome, { vezes: 5 })));
    const [ana, bia, caio] = pessoas as [Pessoa, Pessoa, Pessoa];
    const { communityId, defaultChannelId: canal } = await ana.pede<{ communityId: string; defaultChannelId: string }>('community.create', { name: 'Viagem', privateRoom: true });
    const ref = { communityId };
    const { code: codigo } = await ana.pede<{ code: string }>('invite.create', { ...ref, maxUses: 9 });
    const casa = { communityId, canal, codigo };
    const ds = (p: Pessoa) => p.core.comunidades.de(communityId)!.ds;
    assert.equal(ds(ana).community.privateRoom, true);
    const voz = [...ds(ana).channels].find(([, ch]) => ch.type === 1);
    assert.equal(voz?.[1].maxParticipants, 10);
    await entra(bia, codigo);
    await entra(caio, codigo);
    await ate('ver todos', () => pessoas.every(p => ds(p).members.size === 3));
    const acao = (roomAction: string, alvo = bia) => ({ ...ref, roomAction, roomTarget: alvo.key });
    assert.equal(await bia.recusa('community.update', acao('transfer', caio)), 'E_PERMISSION_DENIED');
    await manda(bia, casa, 'oi');
    await todosLeem(pessoas, casa, 'oi');
    await ana.pede('community.update', acao('muteVoice'));
    await ate('silêncio no grupo', () => pessoas.every(p => ds(p).members.get(bia.key)?.roomVoiceMuted));
    await manda(bia, casa, 'ainda escrevo');
    await todosLeem(pessoas, casa, 'ainda escrevo');
    await ana.pede('community.update', acao('muteText'));
    await ana.pede('community.update', acao('unmuteVoice'));
    await ate('só texto', () => pessoas.every(p => !ds(p).members.get(bia.key)?.roomVoiceMuted && ds(p).members.get(bia.key)?.roomTextMuted));
    const registro = await bia.pede<{ sessionId: string }>('voice.join', { ...ref, channelId: voz![0] });
    await bia.pede('voice.leave', registro);
    await ana.pede('community.update', acao('transfer'));
    await ate('outra líder', () => pessoas.every(p => ds(p).community.founderKey.toString('hex') === bia.key));
    assert.equal(await ana.recusa('invite.create', ref), 'E_PERMISSION_DENIED');
    assert.equal(await ana.recusa('community.update', acao('muteText', caio)), 'E_PERMISSION_DENIED');
    await manda(bia, casa, 'voltei');
    await todosLeem(pessoas, casa, 'voltei');
    await bia.pede('invite.create', ref);
    await bia.pede('mod.kick', { ...ref, targetKey: ana.key });
    await ate('expulsão da antiga líder', () => ds(caio).members.get(ana.key)?.state === 'left');
    await bia.reabre();
    await ate('liderança sobrevive ao reinício', () => bia.core.comunidades.de(communityId)?.ds.community.founderKey.toString('hex') === bia.key);
  } finally { await rede.fecha(); }
});
