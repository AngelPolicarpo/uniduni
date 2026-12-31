// Voz, tela e karaokê, entre pessoas inteiras. O som e a imagem são da tela de cada uma; aqui se vê tudo o que os leva até lá:
// quem está na sala, os recados entre as telas, os caminhos de rede, quem apresenta, quem assiste e de quem é a vez.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Rede, ate, dorme, type Pessoa } from '../helpers/pessoas.ts';
import { formaCasa, type Casa } from '../helpers/comunidade.ts';

let rede: Rede;
let ana: Pessoa, bia: Pessoa, caio: Pessoa;
let casa: Casa;
let sala: string, palco: string;
const id = (): { communityId: string } => ({ communityId: casa.communityId });
type Gente = { keyHex: string; muted: boolean; deafened: boolean; sharing: boolean; cameraOn: boolean; speaking: boolean; semVez?: boolean; calado?: boolean };
const ultimo = (p: Pessoa, topic: string): Record<string, unknown> | undefined => p.avisos.filter((a) => a.topic === topic).at(-1)?.data as Record<string, unknown> | undefined;
/** Quantos avisos cada uma tinha quando entrou na sala em que está: a lista de antes não conta. */
const desde = new Map<Pessoa, number>();
const naSala = (p: Pessoa): Gente[] => (p.avisos.slice(desde.get(p)).filter((a) => a.topic === 'voice.roster').at(-1)?.data['participants'] ?? []) as Gente[];
const vejo = (p: Pessoa, quem: Pessoa): Gente | undefined => naSala(p).find((x) => x.keyHex === quem.key);
const entraNaSala = (p: Pessoa, channelId: string, mais: Record<string, unknown> = {}): Promise<{ sessionId: string; roster: Gente[] }> => {
  desde.set(p, p.avisos.length);
  return p.pede('voice.join', { ...id(), channelId, ...mais });
};

before(async () => {
  rede = await Rede.abre();
  [ana, bia, caio] = await Promise.all([rede.pessoa('Ana', { vezes: 5 }), rede.pessoa('Bia', { vezes: 5 }), rede.pessoa('Caio', { vezes: 5 })]) as [Pessoa, Pessoa, Pessoa];
  casa = await formaCasa(ana, [bia, caio]);
  const { categories } = await ana.pede<{ categories: { id: string }[] }>('query.structure', id());
  const categoryId = categories[0]!.id;
  sala = (await ana.pede<{ channelId: string }>('channel.create', { ...id(), categoryId, type: 1, name: 'sala' })).channelId;
  palco = (await ana.pede<{ channelId: string }>('channel.create', { ...id(), categoryId, type: 1, name: 'palco', speechMode: 1, queueTurnSeconds: 30 })).channelId;
  for (const p of [bia, caio]) await ate('ver as salas', () => p.core.comunidades.de(casa.communityId)!.ds.channels.has(palco));
});
after(async () => {
  const ruins = rede.pessoas.flatMap((p) => p.linhas.filter((l) => l.nivel === 'error').map((l) => ({ quem: p.nome, ...l })));
  await rede.fecha();
  assert.deepEqual(ruins, [], 'nenhum núcleo registrou erro');
});

describe('uma sala de voz', () => {
  it('quem entra aparece para os de dentro e para os de fora', async () => {
    const a = await entraNaSala(ana, sala);
    const b = await entraNaSala(bia, sala);
    assert.equal(a.sessionId, b.sessionId, 'é a mesma sala para os dois');
    await ate('Ana e Bia se verem', () => vejo(ana, bia) !== undefined && vejo(bia, ana) !== undefined);
    await ate('Caio ver a sala cheia', () => ultimo(caio, 'voice.occupancyChanged')?.['count'] === 2);
    const s = await caio.pede<{ categories: { channels: { id: string; voice?: { count: number; firstKeys: string[] } }[] }[] }>('query.structure', id());
    assert.equal(s.categories.flatMap((x) => x.channels).find((x) => x.id === sala)!.voice!.count, 2);
  });
  it('os recados entre as telas chegam à pessoa certa, e a mais ninguém', async () => {
    await entraNaSala(caio, sala);
    await ate('os três se verem', () => [ana, bia, caio].every((p) => naSala(p).length === 3));
    await ana.pede('voice.signal', { peerKey: bia.key, sdp: 'oferta' });
    const d = await bia.aviso('voice.signal', (x) => x['sdp'] === 'oferta');
    assert.equal(d['peerKey'], ana.key);
    await dorme(200);
    assert.equal(caio.quantos('voice.signal', (x) => x['sdp'] === 'oferta'), 0);
  });
  it('há caminhos para cada um: o do próprio computador e o do outro', async () => {
    const { iceServers } = await ana.pede<{ iceServers: { urls: string; username?: string; credential?: string }[] }>('voice.iceFor', { peerKey: bia.key });
    const turn = iceServers.filter((s) => s.urls.startsWith('turn:'));
    assert.ok(iceServers.some((s) => s.urls.startsWith('stun:')), JSON.stringify(iceServers));
    assert.ok(turn.length > 0 && turn.every((s) => s.username !== undefined && s.credential !== undefined), JSON.stringify(iceServers));
    // A quem não está na sala, não há caminho a dar.
    const fora = await rede.pessoa('Davi', { vezes: 5 });
    assert.ok(await ana.recusa('voice.iceFor', { peerKey: fora.key }) !== null);
    assert.equal(await fora.recusa('voice.iceFor', { peerKey: ana.key }), 'E_SESSION_GONE');
  });
  it('mudo, câmera e fala chegam aos outros', async () => {
    await bia.pede('voice.setSelf', { cameraOn: true, speaking: true });
    await ate('Ana ver', () => vejo(ana, bia)?.cameraOn === true && vejo(ana, bia)?.speaking === true);
    await bia.pede('voice.setSelf', { muted: true, cameraOn: false });
    await ate('Ana ver', () => { const b = vejo(ana, bia); return b?.muted === true && !b.cameraOn && !b.speaking; });
  });
  it('quem modera cala, e a pessoa pode voltar a abrir o microfone', async () => {
    assert.equal(await caio.recusa('voice.muteParticipant', { identityKey: bia.key, muted: true }), 'E_PERMISSION_DENIED');
    await caio.pede('voice.setSelf', { muted: false });
    await ana.pede('voice.muteParticipant', { identityKey: caio.key, muted: true });
    await ate('Caio ficar mudo para todos', () => vejo(bia, caio)?.muted === true && vejo(caio, caio)?.muted === true);
    assert.equal(vejo(caio, caio)?.calado, true, 'a tela dele sabe que não foi ele');
    assert.equal(await ana.recusa('voice.muteParticipant', { identityKey: caio.key, muted: false }), 'E_PERMISSION_DENIED');
    assert.equal(await ana.recusa('voice.muteParticipant', { identityKey: bia.key, muted: false }), 'E_PERMISSION_DENIED');
    assert.equal(vejo(ana, bia)?.muted, true);
    assert.equal(vejo(bia, caio)?.calado, undefined, 'e isso é só dele');
    await caio.pede('voice.setSelf', { muted: false });
    await ate('voltar', () => vejo(bia, caio)?.muted === false);
  });
  it('a moderação move com a mídia fechada e desconecta de fora da sala', async () => {
    const mover = { ...id(), channelId: sala, identityKey: caio.key, action: 'move', destination: palco };
    assert.equal(await bia.recusa('voice.moderate', mover), 'E_PERMISSION_DENIED');
    assert.equal(await ana.recusa('voice.moderate', { ...mover, identityKey: ana.key }), 'E_PERMISSION_DENIED');
    assert.equal(await ana.recusa('voice.moderate', { ...mover, destination: sala }), 'E_PERMISSION_DENIED');
    await caio.pede('voice.setSelf', { muted: false, cameraOn: true });
    await ana.pede('voice.moderate', mover);
    await caio.aviso('voice.moved', (d) => d['channelId'] === palco);
    await ate('Caio chegar em silêncio', () => vejo(caio, caio)?.muted === true && !vejo(caio, caio)?.cameraOn);
    await ate('Ana ver a troca', () => vejo(ana, caio) === undefined);
    assert.equal(await ana.recusa('voice.moderate', mover), 'E_SESSION_GONE');
    await ana.pede('voice.moderate', { ...id(), channelId: palco, identityKey: caio.key, action: 'disconnect' });
    await caio.aviso('voice.revoked', (d) => d['code'] === 'E_VOICE_DISCONNECTED');
    await entraNaSala(caio, sala);
    await ate('Caio voltar', () => vejo(ana, caio) !== undefined && vejo(caio, ana) !== undefined);
  });
  it('compartilhar a tela: os outros sabem, assistem, e o fim chega a todos', async () => {
    const { sessionId } = await ana.pede<{ sessionId: string }>('share.start', { channelId: sala, quality: 'balanced' });
    await bia.aviso('share.started', (d) => d['sessionId'] === sessionId && d['presenterKey'] === ana.key);
    const captura = (await ana.core.authorizeCapture({ sessionId, kind: 'screen', audio: true } as never)) as { allowed: boolean };
    assert.equal(captura.allowed, true);
    assert.equal(((await bia.core.authorizeCapture({ sessionId, kind: 'screen', audio: true } as never)) as { allowed: boolean }).allowed, false, 'só quem apresenta captura');
    assert.equal((await bia.pede<{ presenterKey: string }>('share.join', { sessionId })).presenterKey, ana.key);
    await ate('Ana ver quem assiste', () => (ultimo(ana, 'share.health')?.['viewers'] as { key: string }[] | undefined)?.some((v) => v.key === bia.key));
    await ana.pede('share.report', { sessionId, samples: [{ viewerKey: bia.key, rttMs: 40, lossPct: 12 }] });
    await ate('a qualidade de quem está mal descer', () => (ultimo(ana, 'share.health')?.['viewers'] as { key: string; quality: string }[]).find((v) => v.key === bia.key)?.quality === 'low');
    await bia.pede('share.leave', { sessionId });
    await ate('Ana ver que saiu', () => (ultimo(ana, 'share.health')?.['viewers'] as unknown[]).length === 0);
    await ana.pede('share.stop', { sessionId });
    await caio.aviso('share.stopped', (d) => d['sessionId'] === sessionId);
  });
  it('a chamada que recomeça na mesma sala ouve tudo outra vez, e o que mostrava acaba', async () => {
    const { roleId } = await ana.pede<{ roleId: string }>('role.create', { ...id(), name: 'Apresenta', color: 1, permissions: ['voice_share_screen'], mentionable: false });
    const base = [...ana.core.comunidades.de(casa.communityId)!.ds.members.get(bia.key)!.roleIds];
    await ana.pede('member.setRoles', { ...id(), targetKey: bia.key, roleIds: [...base, roleId] });
    await ate('Bia poder mostrar a tela', async () => (await bia.recusa('music.start', {})) === null);
    const daAna = await ana.pede<{ sessionId: string }>('share.start', { channelId: sala });
    const contou = (): number => bia.quantos('share.started', (d) => d['sessionId'] === daAna.sessionId);
    await ate('Bia saber da tela da Ana', () => contou() === 1);
    const daBia = await bia.pede<{ sessionId: string }>('share.start', { channelId: sala });
    await bia.pede('voice.setSelf', { cameraOn: true, muted: false });
    await ate('Ana ver a câmera e a tela da Bia', () => vejo(ana, bia)?.cameraOn === true && vejo(ana, bia)?.sharing === true);
    const { roster } = await entraNaSala(bia, sala, { muted: true });
    const eu = roster.find((x) => x.keyHex === bia.key)!;
    assert.deepEqual([eu.muted, eu.cameraOn, eu.sharing], [true, false, false]);
    await ate('a tela da Ana ser contada de novo', () => contou() === 2);
    await ana.aviso('share.stopped', (d) => d['sessionId'] === daBia.sessionId);
    await ate('Ana ver o que Bia é agora', () => { const b = vejo(ana, bia); return b?.muted === true && !b.cameraOn && !b.sharing; });
    const outra = await bia.pede<{ sessionId: string }>('share.start', { channelId: sala });
    assert.notEqual(outra.sessionId, daBia.sessionId);
    await bia.pede('share.stop', { sessionId: outra.sessionId });
    await ana.pede('share.stop', { sessionId: daAna.sessionId });
    await bia.aviso('share.stopped', (d) => d['sessionId'] === daAna.sessionId);
  });
  it('quem fecha o app some da sala na hora', async () => {
    await caio.fecha();
    await ate('Ana não ver mais Caio', () => vejo(ana, caio) === undefined, 300);
    await caio.abre();
    await ate('Caio voltar', () => caio.core.comunidades.de(casa.communityId)?.ligacao.status === 'connected');
    assert.equal(naSala(ana).length, 2, 'e não volta sozinho para a sala');
  });
  it('quem fica de castigo no meio da conversa sai dela, e pode voltar quando ele acaba', async () => {
    await entraNaSala(caio, sala);
    await ate('Ana ver Caio', () => vejo(ana, caio) !== undefined);
    await ana.pede('mod.timeout', { ...id(), targetKey: caio.key, until: Date.now() + 120_000 });
    await caio.aviso('voice.revoked', (d) => d['code'] === 'E_TIMED_OUT');
    await ate('Ana não ver mais Caio', () => vejo(ana, caio) === undefined);
    await ana.pede('mod.removeTimeout', { ...id(), targetKey: caio.key });
    await ate('Caio poder voltar', async () => (await caio.recusa('voice.join', { ...id(), channelId: sala })) === null);
  });
  it('sem quem criou a comunidade, a sala segue', async () => {
    await ana.fecha();
    await ate('Bia não ver mais Ana', () => vejo(bia, ana) === undefined);
    await caio.pede('voice.signal', { peerKey: bia.key, ice: 'candidato' });
    await bia.aviso('voice.signal', (x) => x['ice'] === 'candidato');
    await ana.abre();
    await ate('Ana voltar', () => ana.core.comunidades.de(casa.communityId)?.ligacao.status === 'connected');
  });
});

describe('o palco, em que se fala por vez', () => {
  type Fila = { paused: boolean; turn: { keyHex: string; pausedRemainingMs?: number; endsAt: number } | null; items: { keyHex: string }[] };
  const fila = (p: Pessoa): Fila | undefined => ultimo(p, 'voice.queueChanged') as Fila | undefined;
  it('a vez passa de um para o outro, e só quem está nela é ouvido', async () => {
    for (const p of [ana, bia, caio]) await entraNaSala(p, palco);
    await ate('todos se verem', () => [ana, bia, caio].every((p) => naSala(p).length === 3));
    await bia.pede('voice.queueJoin', { ...id(), channelId: palco });
    await ate('ser a vez da Bia', () => fila(ana)?.turn?.keyHex === bia.key);
    await caio.pede('voice.queueJoin', { ...id(), channelId: palco });
    await ate('Caio esperar', () => fila(ana)?.items.some((x) => x.keyHex === caio.key));
    await ate('Caio sem vez', () => vejo(ana, caio)?.semVez === true && vejo(ana, bia)?.semVez !== true);
    const { sessionId } = await ate('a Bia pode ligar a música', () => bia.pede<{ sessionId: string }>('music.start'));
    const captura = () => bia.core.authorizeCapture({ sessionId, kind: 'music' }).allowed;
    assert.equal(captura(), true);
    assert.equal(await caio.recusa('music.start', {}), 'E_PERMISSION_DENIED');
    assert.equal(await caio.recusa('voice.queueModerate', { ...id(), channelId: palco, action: 'skip' }), 'E_PERMISSION_DENIED');
    await ana.pede('voice.queueModerate', { ...id(), channelId: palco, action: 'skip' });
    await ate('ser a vez do Caio', () => fila(bia)?.turn?.keyHex === caio.key);
    assert.equal(captura(), false, 'a troca de turno revoga a autorização anterior');
    assert.equal(await bia.recusa('music.start', {}), 'E_PERMISSION_DENIED');
    assert.equal((await bia.pede<Fila>('query.voiceQueue', { ...id(), channelId: palco })).turn!.keyHex, caio.key);
  });
  it('todos veem o mesmo tempo parado e só o saldo é contado depois da retomada', async () => {
    const canal = { ...id(), channelId: palco };
    await ana.pede('voice.queueModerate', { ...canal, action: 'pause', targetKey: caio.key });
    await ate('todos em pausa', () => [ana, bia, caio].every(p => fila(p)?.paused));
    const saldo = fila(ana)!.turn!.pausedRemainingMs!;
    assert.ok(saldo > 0);
    await dorme(320);
    for (const p of [bia, caio]) {
      const atual = await p.pede<Fila>('query.voiceQueue', canal);
      assert.equal(atual.turn?.pausedRemainingMs, saldo);
      assert.equal(atual.turn?.keyHex, caio.key);
    }
    await ana.pede('voice.queueModerate', { ...canal, action: 'resume' });
    await ate('todos retomaram', () => [ana, bia, caio].every(p => fila(p)?.paused === false));
    assert.ok(Math.abs(fila(ana)!.turn!.endsAt - Date.now() - saldo) < 250);
  });
  it('quem pede a vez no instante em que entra não a perde para quem conduz', async () => {
    for (const p of [ana, bia, caio]) await p.recusa('voice.leave');
    await entraNaSala(ana, palco);
    await entraNaSala(bia, palco);
    await bia.pede('voice.queueJoin', { ...id(), channelId: palco });
    await ate('ser a vez da Bia para quem conduz', () => fila(ana)?.turn?.keyHex === bia.key);
    await entraNaSala(caio, palco);
    await caio.pede('voice.queueJoin', { ...id(), channelId: palco });
    await ate('Caio esperar', () => fila(ana)?.items.some((x) => x.keyHex === caio.key));
    await bia.pede('voice.queueLeave', { ...id(), channelId: palco });
    await ate('ser a vez do Caio', () => fila(bia)?.turn?.keyHex === caio.key);
  });
  it('se quem conduz a fila some, ela segue de onde estava', async () => {
    await bia.pede('voice.queueJoin', { ...id(), channelId: palco });
    await ate('Bia esperar', () => fila(caio)?.items.some((x) => x.keyHex === bia.key));
    const canal = { ...id(), channelId: palco };
    await ana.pede('voice.queueModerate', { ...canal, action: 'pause' });
    await ate('pausa propagada', () => fila(bia)?.paused && fila(caio)?.paused);
    const saldo = fila(bia)!.turn!.pausedRemainingMs;
    await ana.fecha();
    await ate('Ana sair', () => vejo(bia, ana) === undefined);
    await dorme(500);
    assert.equal(fila(bia)?.turn?.keyHex, caio.key, 'a vez continua do Caio');
    assert.equal((await caio.pede<Fila>('query.voiceQueue', canal)).turn?.pausedRemainingMs, saldo);
    await ana.abre();
    await ate('Ana voltar', () => ana.core.comunidades.de(casa.communityId)?.ligacao.peers === 2);
    await entraNaSala(ana, palco);
    await ate('Ana recuperar a pausa', () => fila(ana)?.paused && fila(ana)?.turn?.keyHex === caio.key);
    await ana.pede('voice.queueModerate', { ...canal, action: 'resume' });
    await ate('Caio retomar', () => fila(caio)?.paused === false);
    await caio.pede('voice.queueLeave', { ...id(), channelId: palco });
    await ate('passar à Bia', () => fila(caio)?.turn?.keyHex === bia.key);
  });
});

describe('duas pessoas que não se alcançam direto', () => {
  type Servidor = { urls: string; ajuda?: string };
  const caminhos = async (p: Pessoa, para: Pessoa): Promise<Servidor[]> => (await p.pede<{ iceServers: Servidor[] }>('voice.iceFor', { peerKey: para.key })).iceServers;
  it('conversam por quem está na sala e alcança as duas, desde a primeira pergunta', async () => {
    for (const p of [ana, bia, caio]) await p.recusa('voice.leave');
    bia.separa(caio);
    caio.separa(bia);
    await ate('a ligação direta cair', () => [bia, caio].every((p) => p.core.comunidades.de(casa.communityId)!.ligacao.peers === 1), 30_000);
    // Ana acabou de voltar: a notícia de a quem ela está ligada ainda pode vir a caminho.
    const porAna = (p: Pessoa, para: Pessoa): boolean => p.core.comunidades.de(casa.communityId)!.viva.entre(para.key).includes(ana.key);
    await ate('cada uma saber que a Ana alcança a outra', () => porAna(bia, caio) && porAna(caio, bia));
    // Quem ajuda ouve a pergunta logo atrás do aviso de que a pessoa entrou.
    await entraNaSala(ana, sala);
    await entraNaSala(bia, sala);
    await entraNaSala(caio, sala);
    await ate('Bia e Caio se verem', () => vejo(bia, caio) !== undefined && vejo(caio, bia) !== undefined);
    for (const [p, para] of [[bia, caio], [caio, bia]] as const) assert.deepEqual((await caminhos(p, para)).flatMap((s) => s.ajuda ?? []), [ana.key]);
  });
  it('quem foi perguntada antes de entrar na sala serve assim que entra, e as telas sabem que há um caminho novo', async () => {
    for (let vez = 0; vez < 3; vez++) {
      await ana.pede('voice.leave');
      await ate('Ana sair para as duas', () => vejo(bia, ana) === undefined && vejo(caio, ana) === undefined);
      // Ligada às duas, ela é perguntada; de fora da sala, responde que não ajuda.
      for (const [p, para] of [[bia, caio], [caio, bia]] as const) assert.deepEqual((await caminhos(p, para)).flatMap((s) => s.ajuda ?? []), []);
      const antes = [bia, caio].map((p) => p.quantos('voice.paths'));
      const desde = performance.now();
      await entraNaSala(ana, sala);
      await ate('as duas telas saberem', () => [bia, caio].every((p, i) => p.quantos('voice.paths') > antes[i]!), 3_000);
      const levou = performance.now() - desde;
      assert.ok(levou < 1_500, `${Math.round(levou)} ms`);
      for (const [p, para] of [[bia, caio], [caio, bia]] as const) assert.deepEqual((await caminhos(p, para)).flatMap((s) => s.ajuda ?? []), [ana.key]);
    }
  });
  it('quem ajuda pode parar de ajudar, e voltar', async () => {
    await ana.pede('settings.setCallHelp', { mode: 'nunca' });
    await ate('Bia ficar sem ajuda', async () => (await caminhos(bia, caio)).every((s) => s.ajuda === undefined), 20_000);
    await ana.pede('settings.setCallHelp', { mode: 'sala' });
    await ate('a ajuda voltar', async () => (await caminhos(bia, caio)).some((s) => s.ajuda === ana.key), 20_000);
  });
  it('os recados entre elas passam por quem alcança as duas', async () => {
    await bia.pede('voice.signal', { peerKey: caio.key, sdp: 'por outro caminho' });
    assert.equal((await caio.aviso('voice.signal', (x) => x['sdp'] === 'por outro caminho'))['peerKey'], bia.key);
  });
});
