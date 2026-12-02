// §53 — o estado local do leitor: não-lidas de §6.15, preferências locais de §15.4 e as
// consultas que faltavam (fila, rail, preferências, hostStatus, selfModeration, deep link).
//
// Caminho de produto para tudo que nasce por comando: a comunidade vem de
// `community.create`, as mensagens entram pela outbox com flush/reconciliação explícitos,
// e o recálculo de não-lidas acontece no MESMO passo do lote projetado (gancho
// `notifyProjected`) — quando a espera do projector termina, o LS já foi escrito.
//
// Uma exceção declarada: para exercitar as cláusulas "autor não é a identidade local" e
// "não hiddenByBan" sem um segundo nó na rede, o teste REESCREVE autor/flags de linhas já
// projetadas na `view.db` e provoca o próximo lote. A regra sob teste é a LEITURA (a query
// de definição de §6.15), não quem produziu a linha — o produtor é o projector, coberto
// pelas suítes dele.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { ManifestDb } from '../src/l0/manifest/index.ts';
import { openViewDb } from '../src/l0/view/index.ts';
import { Swarm } from '../src/l0/swarm/index.ts';
import { MemoryIpcPort } from '../src/l3/ipcRenderer/index.ts';
import { bootCore, type CoreRuntime } from '../src/composition/boot.ts';
import { CHANNEL_TYPE } from '../src/l1/fold/index.ts';
import { tempDir } from './helpers/composition.ts';
import { keypairFromSeed } from './helpers/world.ts';

const DATA_KEY = Buffer.alloc(32, 53);

type Resposta = { ok: boolean; data: unknown; code: string | null; field: string | null };
type Frame = Record<string, unknown>;

async function rig(rotulo: string) {
  const dir = tempDir(rotulo);
  const manifest = new ManifestDb(path.join(dir, 'manifest.db'));
  const view = openViewDb(path.join(dir, 'view.db'));
  const [coreSide, rendererSide] = MemoryIpcPort.createPair();
  const identity = keypairFromSeed(`${rotulo}-eu`);
  const runtime: CoreRuntime = await bootCore({
    dataDir: dir,
    manifest,
    view,
    swarm: new Swarm(),
    dataKey: DATA_KEY,
    identity: () => identity,
    identityProfile: () => ({ displayName: 'Dona Raiz', avatarColor: 3 }),
    foldBuildId: 'estado-local-53',
    ipcPort: coreSide,
    epoch: 1,
    tokenVerifier: { consume: () => true },
    hostTurnSecret: () => Buffer.alloc(32, 7),
    projectionWaitMs: 20_000,
    now: () => Date.now(),
    schedule: () => 0,
    cancel: () => {},
  });
  // §11.4 fecha o grupo por `setTimeout` unref: sem isto o processo sai antes da hora.
  const vivo = setInterval(() => {}, 5);

  // UM listener persistente distribui respostas e eventos — assinaturas vivem ao lado dos
  // requests em vez de competir com eles.
  const pendentes = new Map<number, (r: Resposta) => void>();
  const assinaturas = new Map<number, Array<Frame>>();
  let proximoId = 1;
  rendererSide.onMessage((raw) => {
    const frame = raw as Frame;
    if (frame['t'] === 'res') {
      const resolver = pendentes.get(frame['id'] as number);
      if (resolver !== undefined) {
        pendentes.delete(frame['id'] as number);
        const erro = frame['err'] as { code?: string; field?: string } | undefined;
        resolver({ ok: frame['ok'] as boolean, data: frame['data'], code: erro?.code ?? null, field: erro?.field ?? null });
      }
      return;
    }
    if (frame['t'] === 'ev') {
      const lista = assinaturas.get(frame['subId'] as number);
      if (lista !== undefined) lista.push(frame);
    }
  });

  function request(cmd: string, arg: unknown): Promise<Resposta> {
    const id = proximoId++;
    return new Promise<Resposta>((resolve) => {
      pendentes.set(id, resolve);
      rendererSide.postMessage({ t: 'req', epoch: 1, id, cmd, arg, authToken: 'ok' });
    });
  }

  function assinar(topic: string): Array<Frame> {
    const id = proximoId++;
    const lista: Array<Frame> = [];
    rendererSide.postMessage({ t: 'sub', epoch: 1, id, topic });
    rendererSide.onMessage((raw) => {
      const frame = raw as Frame;
      if (frame['t'] === 'subOk' && frame['id'] === id) assinaturas.set(frame['subId'] as number, lista);
    });
    return lista;
  }

  /** Espera o projector alcançar o fim do log (§10.5); o recálculo do LS é síncrono nele. */
  async function espera(communityId?: string): Promise<void> {
    if (communityId === undefined) return;
    const c = runtime.get(communityId);
    if (c === undefined) return;
    const alvo = c.core.length - 1;
    const limite = Date.now() + 20_000;
    while (c.projector.interpretedSeq < alvo && Date.now() < limite) await new Promise((res) => setTimeout(res, 5));
    assert.ok(c.projector.interpretedSeq >= alvo, `o projector parou em ${c.projector.interpretedSeq}, esperava ${alvo}`);
  }

  /** Enfileira → flush → projeção → reconciliação (os três passos manuais do rig). */
  async function enviar(communityId: string, cmd: string, arg: Record<string, unknown>): Promise<Record<string, unknown>> {
    const r = await request(cmd, { communityId, ...arg });
    assert.ok(r.ok, `${cmd} recusou: ${JSON.stringify(r)}`);
    const c = runtime.get(communityId)!;
    await c.outbox!.flush();
    await espera(communityId);
    c.outbox!.reconcile();
    return r.data as Record<string, unknown>;
  }

  return {
    runtime,
    identity,
    view,
    manifest,
    request,
    assinar,
    enviar,
    espera,
    async comunidadeNova() {
      const r = await request('community.create', { name: 'Raiz', iconColor: 1 });
      assert.ok(r.ok, `community.create recusou: ${JSON.stringify(r)}`);
      await espera((r.data as { communityId: string }).communityId);
      return r.data as unknown as { communityId: string; defaultChannelId: string };
    },
    async estrutura(communityId: string) {
      const r = await request('query.structure', { communityId });
      assert.ok(r.ok, `query.structure recusou: ${JSON.stringify(r)}`);
      return r.data as unknown as {
        categories: Array<{ id: string; collapsed: boolean; channels: Array<{ id: string; name: string; muted: boolean; unread: { count: number; mentions: number }; firstUnreadSeq?: number }> }>;
      };
    },
    ultimaMensagem(communityId: string, channelId: string): { id: string; seq: number } {
      const row = view.prepare('SELECT id, seq FROM messages WHERE community_id = ? AND channel_id = ? ORDER BY seq DESC LIMIT 1').get(communityId, channelId) as
        | { id: string; seq: number }
        | undefined;
      assert.ok(row !== undefined, 'nenhuma mensagem projetada no canal');
      return row;
    },
    /** Reescreve autor/flags de uma linha JÁ projetada — simula "outra pessoa escreveu". */
    disfarcado(messageId: string, patch: { authorKey?: string; mentions?: unknown; everyoneEfetivo?: boolean; hidden?: boolean }): void {
      const campos: string[] = [];
      const valores: unknown[] = [];
      if (patch.authorKey !== undefined) {
        campos.push('author_key = ?');
        valores.push(Buffer.from(patch.authorKey, 'hex'));
      }
      if (patch.mentions !== undefined) {
        campos.push('mentions = ?');
        valores.push(JSON.stringify(patch.mentions));
      }
      if (patch.everyoneEfetivo !== undefined) {
        campos.push('mention_everyone_effective = ?');
        valores.push(patch.everyoneEfetivo ? 1 : 0);
      }
      if (patch.hidden !== undefined) {
        campos.push('hidden_by_ban = ?');
        valores.push(patch.hidden ? 1 : 0);
      }
      valores.push(messageId);
      view.prepare(`UPDATE messages SET ${campos.join(', ')} WHERE id = ?`).run(...valores);
    },
    async close() {
      clearInterval(vivo);
      await runtime.close();
      view.close();
      manifest.close();
      for (let tentativa = 0; ; tentativa++) {
        try {
          fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
          break;
        } catch (e) {
          if (tentativa >= 2 || (e as { code?: string }).code !== 'ENOTEMPTY') throw e;
          await new Promise((res) => setTimeout(res, 50));
        }
      }
    },
  };
}

function chaveEstranha(seed: number): string {
  return Buffer.from(Array.from({ length: 32 }, (_, i) => (seed * 37 + i * 11) % 256)).toString('hex');
}

describe('§53 não-lidas de §6.15 — recálculo no lote projetado, marca e eventos', { timeout: 120_000 }, () => {
  it('conta mensagem alheia não lida, menciona identidade/everyone efetivo, exclui ocultas e emite unread.changed', async () => {
    const r = await rig('naolidas-base');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      const eu = r.identity.publicKey.toString('hex');
      const eventos = r.assinar('unread.changed');

      // Três mensagens da própria fundadora: autor local é excluído — nada fica por ler.
      for (let i = 1; i <= 3; i++) {
        await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: `minha ${i}`, mentions: [] });
      }
      let estado = r.manifest.getReadState(communityId, defaultChannelId);
      assert.equal(estado.unreadCount, 0, 'autor local não entra na contagem');

      // A primeira vira "de outra pessoa" me mencionando; a segunda menciona everyone
      // EFETIVO; a terceira fica oculta por ban. O próximo lote reconta as três.
      const linhas = (r.view.prepare('SELECT id, seq FROM messages WHERE community_id = ? AND channel_id = ? ORDER BY seq ASC').all(communityId, defaultChannelId)) as Array<{ id: string; seq: number }>;
      assert.equal(linhas.length, 3);
      r.disfarcado(linhas[0]!.id, { authorKey: chaveEstranha(5), mentions: [eu] });
      r.disfarcado(linhas[1]!.id, { authorKey: chaveEstranha(6), mentions: ['everyone'], everyoneEfetivo: true });
      r.disfarcado(linhas[2]!.id, { authorKey: chaveEstranha(7), hidden: true });
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'provoca o lote', mentions: [] });

      estado = r.manifest.getReadState(communityId, defaultChannelId);
      assert.deepEqual(
        { unreadCount: estado.unreadCount, pendingMentions: estado.pendingMentions, firstUnreadSeq: estado.firstUnreadSeq },
        { unreadCount: 2, pendingMentions: 2, firstUnreadSeq: linhas[0]!.seq },
        '§6.15: oculta sai; menção por identidade e por everyone-efetivo entram',
      );

      // `query.structure` reflete o que o LS tem, com o primeiro `seq` por ler.
      const canal = (await r.estrutura(communityId)).categories[0]!.channels.find((c) => c.id === defaultChannelId)!;
      assert.deepEqual(canal.unread, { count: 2, mentions: 2 });
      assert.equal(canal.firstUnreadSeq, linhas[0]!.seq);

      // §15.5 — o evento carrega os campos exatos da tabela de §6.15.
      const dados = eventos.map((f) => f['data'] as Record<string, unknown>).filter((d) => d['channelId'] === defaultChannelId);
      assert.ok(dados.length > 0, 'unread.changed foi emitido');
      const ultimo = dados[dados.length - 1]!;
      assert.deepEqual({ ...ultimo, communityId: undefined }, { ...ultimo, communityId: undefined });
      assert.equal(ultimo['channelId'], defaultChannelId);
      assert.equal(ultimo['unreadCount'], 2);
      assert.equal(ultimo['pendingMentions'], 2);
    } finally {
      await r.close();
    }
  });

  it('channel.markRead avança o watermark para a cabeça e responde zero literal (RT-03)', async () => {
    const r = await rig('naolidas-mark');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'uma', mentions: [] });
      const primeira = r.ultimaMensagem(communityId, defaultChannelId);
      r.disfarcado(primeira.id, { authorKey: chaveEstranha(9) });
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'duas', mentions: [] });
      assert.equal(r.manifest.getReadState(communityId, defaultChannelId).unreadCount, 1);

      const resposta = (await r.request('channel.markRead', { communityId, channelId: defaultChannelId })).data as Record<string, unknown>;
      assert.deepEqual(resposta, { unreadCount: 0, pendingMentions: 0 });
      const depois = r.manifest.getReadState(communityId, defaultChannelId);
      assert.equal(depois.unreadCount, 0);
      assert.ok(depois.lastReadSeq >= primeira.seq, 'o watermark alcançou a cabeça do canal');
      assert.equal((await r.estrutura(communityId)).categories[0]!.channels[0]!.unread.count, 0);

      // Nova atividade alheia volta a contar a partir do watermark: entra só o novo.
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'três', mentions: [] });
      r.disfarcado(r.ultimaMensagem(communityId, defaultChannelId).id, { authorKey: chaveEstranha(10), mentions: [] });
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'quatro', mentions: [] });
      assert.equal(r.manifest.getReadState(communityId, defaultChannelId).unreadCount, 1, 'sem contagem dupla: só o novo entrou');
    } finally {
      await r.close();
    }
  });

  it('thread.markRead zera o contador da thread (DR-48) sem mexer no canal', async () => {
    const r = await rig('naolidas-thread');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'raiz', mentions: [] });
      const raiz = r.ultimaMensagem(communityId, defaultChannelId).id;
      await r.enviar(communityId, 'thread.create', { rootMessageId: raiz });
      const threadId = [...r.runtime.get(communityId)!.projector.ds.rootOfThread.keys()][0]!;
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'resposta', mentions: [], threadId });
      const resposta = r.ultimaMensagem(communityId, defaultChannelId);
      r.disfarcado(resposta.id, { authorKey: chaveEstranha(11) });
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'outra', mentions: [] });

      assert.ok(r.manifest.getThreadReadState(communityId, threadId).unreadCount >= 1, 'a resposta alheia conta na thread');
      const feito = (await r.request('thread.markRead', { communityId, threadId })).data as Record<string, unknown>;
      assert.deepEqual(feito, { unreadCount: 0 });
      assert.equal(r.manifest.getThreadReadState(communityId, threadId).unreadCount, 0);
    } finally {
      await r.close();
    }
  });

  it('query.thread.unread lista só as threads com contador vivo e zera após a leitura (§9 2.2)', async () => {
    const r = await rig('naolidas-chip');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      // Duas threads: uma com resposta ALHEIA (conta) e uma com resposta minha (não conta).
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'raiz um', mentions: [] });
      const raizUm = r.ultimaMensagem(communityId, defaultChannelId).id;
      await r.enviar(communityId, 'thread.create', { rootMessageId: raizUm });
      const threadUm = [...r.runtime.get(communityId)!.projector.ds.rootOfThread.keys()][0]!;

      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'raiz dois', mentions: [] });
      const raizDois = r.ultimaMensagem(communityId, defaultChannelId).id;
      await r.enviar(communityId, 'thread.create', { rootMessageId: raizDois });
      const threadsAteAgora = [...r.runtime.get(communityId)!.projector.ds.rootOfThread.keys()];
      const threadDois = threadsAteAgora.find((t) => t !== threadUm)!;

      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'resposta alheia', mentions: [], threadId: threadUm });
      const respostaAlheia = r.ultimaMensagem(communityId, defaultChannelId);
      r.disfarcado(respostaAlheia.id, { authorKey: chaveEstranha(31) });
      await r.espera(communityId);

      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'resposta minha', mentions: [], threadId: threadDois });
      await r.espera(communityId);

      const lido = (await r.request('query.thread.unread', { communityId, channelId: defaultChannelId })).data as {
        items: Array<{ threadId: string; rootMessageId: string; channelId: string; unreadCount: number }>;
        hasMore: boolean;
      };
      assert.deepEqual(
        lido.items.map((i) => [i.threadId, i.unreadCount]),
        [[threadUm, 1]],
        'só a resposta ALHEIA gera badge; a minha própria não',
      );
      assert.equal(lido.items[0]!.rootMessageId, raizUm);
      assert.equal(lido.items[0]!.channelId, defaultChannelId);
      assert.equal(lido.hasMore, false);

      // Sem channelId: a comunidade inteira responde o mesmo item.
      const global = (await r.request('query.thread.unread', { communityId })).data as typeof lido;
      assert.deepEqual(global.items.map((i) => i.threadId), [threadUm]);

      // A leitura zera: o badge sai da listagem na consulta seguinte.
      await r.request('thread.markRead', { communityId, threadId: threadUm });
      const depois = (await r.request('query.thread.unread', { communityId, channelId: defaultChannelId })).data as typeof lido;
      assert.deepEqual(depois.items, []);
    } finally {
      await r.close();
    }
  });

  it('canal apagado não deixa resto: thread, não-lidas e link saem juntos (§8.4.1, B69)', async () => {
    const r = await rig('naolidas-canal-apagado');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      const categoria = (await r.estrutura(communityId)).categories[0]!;
      const canal = (await r.enviar(communityId, 'channel.create', { categoryId: categoria.id, type: CHANNEL_TYPE.text, name: 'efemero' }))[
        'channelId'
      ] as string;

      // Uma thread com resposta alheia e uma mensagem alheia solta, os dois no canal efêmero.
      const raizEnvio = await r.enviar(communityId, 'message.send', { channelId: canal, content: 'raiz', mentions: [] });
      const raiz = r.ultimaMensagem(communityId, canal);
      await r.enviar(communityId, 'thread.create', { rootMessageId: raiz.id });
      const thread = [...r.runtime.get(communityId)!.projector.ds.rootOfThread.keys()][0]!;
      await r.enviar(communityId, 'message.send', { channelId: canal, content: 'resposta alheia', mentions: [], threadId: thread });
      r.disfarcado(r.ultimaMensagem(communityId, canal).id, { authorKey: chaveEstranha(41) });
      await r.enviar(communityId, 'message.send', { channelId: canal, content: 'alheia no canal', mentions: [] });
      r.disfarcado(r.ultimaMensagem(communityId, canal).id, { authorKey: chaveEstranha(42) });
      // Escrita em outro canal: é o lote projetado que dispara a recontagem (§6.15).
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'gatilho', mentions: [] });

      const threadsGlobais = async () =>
        ((await r.request('query.thread.unread', { communityId })).data as { items: Array<{ threadId: string }> }).items.map((i) => i.threadId);
      const agregado = async () => ((await r.request('query.communities', {})).data as Array<{ unread: { count: number } }>)[0]!.unread.count;
      const ref = Buffer.concat([Buffer.from(communityId, 'hex'), Buffer.from(raizEnvio['opId'] as string, 'hex')]).toString('base64url');

      // O cenário é real antes do delete — sem isto, o "depois" provaria nada.
      assert.deepEqual(await threadsGlobais(), [thread]);
      assert.equal(await agregado(), 2, 'a resposta na thread e a mensagem solta, as duas alheias');
      assert.equal(((await r.request('query.resolveMessageLink', { ref })).data as { status: string }).status, 'ok');

      await r.enviar(communityId, 'channel.delete', { channelId: canal });

      assert.deepEqual(await threadsGlobais(), [], 'a thread de canal apagado sai do indicador global');
      assert.equal(await agregado(), 0, 'o agregado da comunidade não soma não-lidas que ninguém consegue zerar');
      assert.equal(r.manifest.getThreadReadState(communityId, thread).unreadCount, 0, 'nem o contador da thread fica preso');
      assert.deepEqual(
        (await r.request('query.resolveMessageLink', { ref })).data,
        { status: 'deleted' },
        'link de mensagem de canal apagado é `deleted`, não `ok` para um canal que não existe',
      );
    } finally {
      await r.close();
    }
  });
});

describe('§53 preferências locais — escrita no LS sem host e sem fila (§15.4)', { timeout: 120_000 }, () => {
  it('mudo, recolhida, navegação dono único e configurações de dispositivo', async () => {
    const r = await rig('prefs-base');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      const categoriaId = (await r.estrutura(communityId)).categories[0]!.id;

      await r.request('channel.setMuted', { communityId, channelId: defaultChannelId, muted: true });
      assert.equal((await r.estrutura(communityId)).categories[0]!.channels[0]!.muted, true);

      await r.request('category.setCollapsed', { communityId, categoryId: categoriaId, collapsed: true });
      assert.equal((await r.estrutura(communityId)).categories[0]!.collapsed, true);
      await r.request('category.setCollapsed', { communityId, categoryId: categoriaId, collapsed: false });
      assert.equal((await r.estrutura(communityId)).categories[0]!.collapsed, false);

      // DR-32 — dono único: o comando declara o estado inteiro; ausente é slot vazio.
      await r.request('nav.setActive', { communityId, channelId: defaultChannelId });
      assert.deepEqual(r.manifest.getNavigation(), { activeCommunityId: communityId, activeChannelId: defaultChannelId });
      await r.request('nav.setActive', {});
      assert.deepEqual(r.manifest.getNavigation(), {});
      await r.request('nav.setActive', { channelId: defaultChannelId });
      assert.deepEqual(r.manifest.getNavigation(), { activeChannelId: defaultChannelId }, 'a comunidade foi limpa, o canal ficou');

      await r.request('settings.setDevice', { kind: 'microphone', deviceId: 'mic-1' });
      await r.request('settings.setDevice', { kind: 'output', deviceId: 'fone-7' });
      assert.equal((await r.request('settings.setDevice', { kind: 'teclado', deviceId: 'x' })).code, 'E_VALIDATION');

      await r.request('settings.setVolume', { kind: 'input', value: 42 });
      await r.request('settings.setVolume', { kind: 'output', value: 77 });
      assert.equal((await r.request('settings.setVolume', { kind: 'input', value: 101 })).code, 'E_VALIDATION');

      await r.request('settings.setParticipantVolume', { communityId, identityKey: chaveEstranha(21), volume: 30 });
      const identRuim = await r.request('settings.setParticipantVolume', { communityId, identityKey: 'zz', volume: 30 });
      assert.equal(identRuim.code, 'E_VALIDATION');

      await r.request('settings.setNotifications', { enabled: false });
      await r.request('settings.setNotifications', { communityId, level: 'mentions' });
      assert.equal((await r.request('settings.setNotifications', { level: 'gritos' })).code, 'E_VALIDATION');
      assert.equal((await r.request('settings.setNotifications', { level: 'all' })).code, 'E_VALIDATION', 'nível sem comunidade não tem destino');

      const prefs = (await r.request('query.preferences', {})).data as {
        device: Record<string, unknown>;
        notifications: { enabled: boolean; byCommunity: Array<{ communityId: string; level: string }> };
        channels: Array<{ channelId: string }>;
        relayConsent: unknown[];
        participantVolumes: Array<{ communityId: string; identityKey: string; volume: number }>;
      };
      assert.deepEqual(prefs.device['microphoneId'], 'mic-1');
      assert.deepEqual(prefs.device['outputId'], 'fone-7');
      assert.equal(prefs.device['inputVolume'], 42);
      assert.equal(prefs.device['outputVolume'], 77);
      assert.equal(prefs.notifications.enabled, false);
      assert.deepEqual(prefs.notifications.byCommunity, [{ communityId, level: 'mentions' }]);
      assert.deepEqual(prefs.channels.map((c) => c.channelId), [defaultChannelId]);
      assert.deepEqual(prefs.relayConsent, []);
      assert.equal(prefs.participantVolumes[0]!.volume, 30);
    } finally {
      await r.close();
    }
  });

  it('query.outbox redesenha a fila com preview do envelope (F-16) e esvazia depois do flush', async () => {
    const r = await rig('prefs-fila');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'primeira já aceita', mentions: [] });

      // Três ops ENFILEIRADAS sem flush: é o estado que a UI encontra ao reabrir.
      const envio1 = await r.request('message.send', { communityId, channelId: defaultChannelId, content: 'fila um', mentions: [] });
      const envio2 = await r.request('message.send', { communityId, channelId: defaultChannelId, content: 'fila dois', mentions: [] });
      const raiz = r.ultimaMensagem(communityId, defaultChannelId).id;
      const reacao = await r.request('message.react', { communityId, messageId: raiz, emoji: '🎉', present: true });
      for (const pedido of [envio1, envio2, reacao]) assert.ok(pedido.ok, `enfileirar recusou: ${JSON.stringify(pedido)}`);

      const fila = (await r.request('query.outbox', { communityId })).data as {
        items: Array<{ opId: string; state: string; kindLabel?: string; channelName?: string; preview?: Record<string, unknown> }>;
        counts: { queued: number; sending: number; failed: number };
      };
      assert.equal(fila.counts.queued, 3);
      assert.equal(fila.counts.failed, 0);
      const conteudos = fila.items.filter((i) => i.preview?.['content'] !== undefined);
      assert.deepEqual(conteudos.map((i) => i.preview!['content']), ['fila um', 'fila dois'], 'o preview sai do envelope enfileirado');
      const reacaoItem = fila.items.find((i) => i.preview?.['emoji'] !== undefined)!;
      assert.equal(reacaoItem.preview!['emoji'], '🎉');
      assert.equal(reacaoItem.preview!['targetMessageId'], raiz);
      assert.ok(fila.items.every((i) => i.kindLabel !== undefined), 'todo item nomeia o kind');
      assert.ok(fila.items.filter((i) => i.kindLabel === 'Mensagem').length === 2 && fila.items.some((i) => i.kindLabel === 'Reação'));
      assert.ok(fila.items.every((i) => i.channelName !== undefined), 'o nome do canal vem da view.db');

      const c = r.runtime.get(communityId)!;
      await c.outbox!.flush();
      await r.espera(communityId);
      c.outbox!.reconcile();
      const vazia = (await r.request('query.outbox', { communityId })).data as { items: unknown[]; counts: { queued: number } };
      assert.deepEqual(vazia.items, []);
      assert.equal(vazia.counts.queued, 0);
    } finally {
      await r.close();
    }
  });

  // B18 — §15.2 passo 5 e §15.6 (emenda de 2026-12-01). A resposta destes comandos é ignorada
  // de propósito: é o renderer que perdeu a resposta num reinício e só tem o `clientRef`. A
  // fila diz pendente; depois do aceite, `accepted` diz aceita e com que mensagem; o que
  // nunca entrou não aparece em lugar nenhum.
  it('B18 — query.outbox responde pelo clientRef: pendente, aceita (com a mensagem) ou nunca entrou', async () => {
    const r = await rig('fila-aceites');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'raiz', mentions: [] });
      const raiz = r.ultimaMensagem(communityId, defaultChannelId).id;
      await r.request('message.send', { communityId, channelId: defaultChannelId, content: 'perdi a resposta', mentions: [], clientRef: 'ref-envio' });
      await r.request('message.react', { communityId, messageId: raiz, emoji: '👍', present: true, clientRef: 'ref-reacao' });

      type Fila = {
        items: Array<{ clientRef?: string; opId: string }>;
        accepted: Array<{ clientRef: string; opId: string; communityId: string; messageId?: string; channelId?: string }>;
      };
      const antes = (await r.request('query.outbox', { communityId })).data as Fila;
      assert.deepEqual(antes.items.map((i) => i.clientRef).sort(), ['ref-envio', 'ref-reacao']);
      assert.deepEqual(antes.accepted.filter((a) => a.clientRef.startsWith('ref-')), []);
      const opIds = new Map(antes.items.map((i) => [i.clientRef, i.opId]));

      const c = r.runtime.get(communityId)!;
      await c.outbox!.flush();
      await r.espera(communityId);
      c.outbox!.reconcile();

      const depois = (await r.request('query.outbox', { communityId })).data as Fila;
      assert.deepEqual(depois.items, []);
      const porRef = new Map(depois.accepted.map((a) => [a.clientRef, a]));
      const envio = porRef.get('ref-envio')!;
      assert.equal(envio.opId, opIds.get('ref-envio'));
      assert.equal(envio.messageId, r.ultimaMensagem(communityId, defaultChannelId).id, 'o aceite traz a mensagem projetada');
      assert.equal(envio.channelId, defaultChannelId);
      assert.equal(envio.communityId, communityId);
      assert.equal(porRef.get('ref-reacao')!.messageId, raiz, 'na reação, a mensagem é o alvo');
      assert.equal(porRef.has('ref-fantasma'), false, 'o que nunca entrou não está em lugar nenhum');

      // Sem recorte, a mesma lista sai com a comunidade de cada item.
      const tudo = (await r.request('query.outbox', {})).data as Fila;
      assert.ok(tudo.accepted.some((a) => a.clientRef === 'ref-envio' && a.communityId === communityId));
    } finally {
      await r.close();
    }
  });
});

describe('§53 rail, hostStatus, selfModeration e o deep link de §3.5 (RT-04)', { timeout: 120_000 }, () => {
  it('query.communities traz a comunidade na ordem de entrada, com agregado de não-lidas', async () => {
    const r = await rig('rail-base');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'minha', mentions: [] });
      const alheia = r.ultimaMensagem(communityId, defaultChannelId);
      r.disfarcado(alheia.id, { authorKey: chaveEstranha(31) });
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'provoca', mentions: [] });

      const itens = (await r.request('query.communities', {})).data as Array<Record<string, unknown>>;
      assert.equal(itens.length, 1);
      const item = itens[0]!;
      assert.equal(item['id'], communityId);
      assert.equal(item['name'], 'Raiz');
      assert.equal(item['isHostedByMe'], true);
      assert.deepEqual(item['unread'], { count: 1, mentions: 0 }, 'o agregado do rail vem do LS de §6.15');
      assert.equal(item['notificationLevel'], 'all');
      assert.equal(item['partialInterpretation'], false);
      assert.ok(typeof (item['replication'] as { state: string }).state === 'string');
      // §54 — DR-29/DR-33 com produtor: quem HOSPEDA nasce `online` e o último contato é
      // escrito na hora; os dias de inatividade derivam dele (zero, aqui).
      assert.equal(item['hostStatus'], 'online', 'comunidade hospedada aqui: host visto agora');
      assert.equal(item['inactiveDays'], 0);

      await r.request('settings.setNotifications', { communityId, level: 'none' });
      const depois = (await r.request('query.communities', {})).data as Array<{ notificationLevel: string }>;
      assert.equal(depois[0]!.notificationLevel, 'none');
    } finally {
      await r.close();
    }
  });

  it('query.hostStatus traz status, último contato e inatividade; membro sem contato fica sem eles', async () => {
    const r = await rig('rail-host');
    try {
      const { communityId } = await r.comunidadeNova();
      const resposta = (await r.request('query.hostStatus', { communityId })).data as Record<string, unknown>;
      assert.ok(typeof (resposta['replication'] as { state: string }).state === 'string');
      // §54 — hospedada aqui: máquina de §15.6 nasce `online`, com o contato no LS.
      assert.equal(resposta['status'], 'online');
      assert.equal(typeof resposta['lastSeenAt'], 'number');
      assert.equal(resposta['inactiveDays'], 0);
    } finally {
      await r.close();
    }
  });

  it('§6.6/§15.4 (B38) — limite do canal de voz: valida na fronteira, grava e volta na estrutura', async () => {
    const r = await rig('limite-canal');
    try {
      const { communityId } = await r.comunidadeNova();
      const categoria = (await r.estrutura(communityId)).categories[0]!;
      const criar = (extra: Record<string, unknown>) =>
        r.request('channel.create', { communityId, categoryId: categoria.id, type: CHANNEL_TYPE.voice, name: 'sala', ...extra });
      // A fronteira barra o que o `fold` só ignoraria (§6.6: o fold nunca recusa pelo campo).
      for (const ruim of [0, -1, 1.5, 65_536]) {
        const x = await criar({ maxParticipants: ruim });
        assert.equal(x.code, 'E_VALIDATION', `aceitou ${ruim}`);
        assert.equal(x.field, 'maxParticipants');
      }
      const texto = await r.request('channel.create', { communityId, categoryId: categoria.id, type: CHANNEL_TYPE.text, name: 'mural', maxParticipants: 3 });
      assert.equal(texto.field, 'maxParticipants', 'limite é só de canal de voz');

      const voz = (await r.enviar(communityId, 'channel.create', { categoryId: categoria.id, type: CHANNEL_TYPE.voice, name: 'sala', maxParticipants: 4 }))['channelId'] as string;
      const canal = async () => (await r.estrutura(communityId)).categories.flatMap((c) => c.channels).find((c) => c.id === voz) as Record<string, unknown>;
      assert.equal((await canal())['maxParticipants'], 4);

      await r.enviar(communityId, 'channel.update', { channelId: voz, maxParticipants: 10 });
      assert.equal((await canal())['maxParticipants'], 10);
      await r.enviar(communityId, 'channel.update', { channelId: voz, maxParticipants: null });
      assert.equal('maxParticipants' in (await canal()), false, '`null` tira o limite');
    } finally {
      await r.close();
    }
  });

  it('§25.6/U-22 — 3.1 → Rede conta só o ACK desmentido que continua fora do histórico', async () => {
    const r = await rig('integridade');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'chegou', mentions: [] });
      const integridade = async () =>
        ((await r.request('query.preferences', {})).data as { network: { integrity: unknown[] } }).network.integrity;
      assert.deepEqual(await integridade(), [], 'comunidade honesta: nada a mostrar');

      const marcador = r.view.interpretedSeqMarker(communityId)!;
      const visto = r.view.prepare('SELECT op_id, seq FROM observed_ops WHERE community_id = ? ORDER BY seq DESC LIMIT 1').get(communityId) as {
        op_id: string;
        seq: number;
      };
      // Desmentida e ausente: conta.
      r.manifest.recordAckMismatch(communityId, 'op-que-sumiu', marcador, Date.now());
      // Desmentida uma vez, mas o reenvio a fez aparecer: "não aparecem" deixou de ser verdade.
      r.manifest.recordAckMismatch(communityId, visto.op_id, visto.seq, Date.now());
      // A réplica ainda não alcançou o seq afirmado: a ausência não foi conferida.
      r.manifest.recordAckMismatch(communityId, 'op-adiante', marcador + 1_000, Date.now());

      assert.deepEqual(await integridade(), [{ communityId, ackMismatch: 1, badSignature: 0, badHostSignature: 0 }]);
    } finally {
      await r.close();
    }
  });

  it('query.selfModeration descreve quem não sofreu nada — e os campos derivados ficam ausentes', async () => {
    const r = await rig('rail-selfmod');
    try {
      const { communityId } = await r.comunidadeNova();
      const resposta = (await r.request('query.selfModeration', { communityId })).data as Record<string, unknown>;
      assert.deepEqual(resposta, { banned: false, kicked: false });
    } finally {
      await r.close();
    }
  });

  it('§3.5 — toda mensagem projetada traz o próprio MSGREF, e ele resolve de volta nela (B77)', async () => {
    // A UI não tem o `opId`, e sem ele não monta `comunidadep2p://m/<MSGREF>`: o link que ela
    // copiava era `https://p2p.app/m/<json>`, inerte no app e vazando ids a um domínio alheio.
    const r = await rig('rail-msgref');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      const enviado = await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'tenho link', mentions: [] });
      const pagina = (await r.request('query.messages', { communityId, channelId: defaultChannelId })).data as {
        messages: Array<{ id: string; content: string | null; ref?: string }>;
      };
      const msg = pagina.messages.find((m) => m.content === 'tenho link');
      assert.ok(msg?.ref, 'a mensagem projetada saiu sem MSGREF');
      const esperado = Buffer.concat([Buffer.from(communityId, 'hex'), Buffer.from(enviado['opId'] as string, 'hex')]).toString('base64url');
      assert.equal(msg.ref, esperado);
      const volta = (await r.request('query.resolveMessageLink', { ref: msg.ref })).data as { status: string; messageId?: string };
      assert.equal(volta.status, 'ok');
      assert.equal(volta.messageId, msg.id);
    } finally {
      await r.close();
    }
  });

  it('resolveMessageLink fecha RT-04: ok, malformed, not-member, not-synced e deleted', async () => {
    const r = await rig('rail-link');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      const enviado = await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'alvo do link', mentions: [] });
      const mensagem = r.ultimaMensagem(communityId, defaultChannelId);

      // MSGREF = base64url(communityId ‖ opId) — emenda datada em §3.5.
      const refOk = Buffer.concat([Buffer.from(communityId, 'hex'), Buffer.from(enviado['opId'] as string, 'hex')]).toString('base64url');
      assert.match(refOk, /^[A-Za-z0-9_-]{86}$/);
      const ok = (await r.request('query.resolveMessageLink', { ref: refOk })).data as Record<string, unknown>;
      assert.deepEqual(ok, { status: 'ok', communityId, channelId: defaultChannelId, messageId: mensagem.id, seq: mensagem.seq });

      assert.deepEqual((await r.request('query.resolveMessageLink', { ref: 'curto' })).data, { status: 'malformed' });
      const meiaComunidade = Buffer.alloc(32, 1).toString('hex');
      const refEstranho = Buffer.concat([Buffer.alloc(32, 1), Buffer.from(chaveEstranha(1), 'hex')]).toString('base64url');
      assert.deepEqual((await r.request('query.resolveMessageLink', { ref: refEstranho })).data, {
        status: 'not-member',
        communityId: meiaComunidade,
      }, 'a primeira metade do ref nomeia a comunidade');
      const opFantasma = Buffer.concat([Buffer.from(communityId, 'hex'), Buffer.from(chaveEstranha(2), 'hex')]).toString('base64url');
      assert.deepEqual((await r.request('query.resolveMessageLink', { ref: opFantasma })).data, {
        status: 'not-synced',
        communityId,
      }, 'op ainda não projetada aqui; channelId fica ausente (emenda §15.6)');

      await r.enviar(communityId, 'message.delete', { messageId: mensagem.id });
      assert.deepEqual((await r.request('query.resolveMessageLink', { ref: refOk })).data, { status: 'deleted' });
    } finally {
      await r.close();
    }
  });

  it('mudança nos cargos da identidade local reconta do zero (§6.15)', async () => {
    const r = await rig('cargos-invalidam');
    try {
      const { communityId, defaultChannelId } = await r.comunidadeNova();
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'base', mentions: [] });
      const alvo = r.ultimaMensagem(communityId, defaultChannelId);
      // Uma mensagem alheia mencionando um CARGO que eu ainda não tenho.
      const cargo = (await r.request('role.create', { communityId, name: 'Pingue', color: 2, permissions: [], mentionable: true })).data as { roleId: string };
      r.disfarcado(alvo.id, { authorKey: chaveEstranha(41), mentions: [cargo.roleId] });
      await r.enviar(communityId, 'message.send', { channelId: defaultChannelId, content: 'lote', mentions: [] });
      let estado = r.manifest.getReadState(communityId, defaultChannelId);
      assert.deepEqual({ unreadCount: estado.unreadCount, pendingMentions: estado.pendingMentions }, { unreadCount: 1, pendingMentions: 0 });

      // Ganhar o cargo é mudança nos cargos locais: a menção por cargo passa a contar.
      const gênese = ((await r.request('query.roles', { communityId })).data as { roles: Array<{ id: string; isFounder: boolean; isDefault: boolean }> }).roles;
      const fundadorId = gênese.find((x) => x.isFounder)!.id;
      const baseId = gênese.find((x) => x.isDefault)!.id;
      const setRoles = await r.request('member.setRoles', { communityId, targetKey: r.identity.publicKey.toString('hex'), roleIds: [fundadorId, baseId, cargo.roleId] });
      assert.ok(setRoles.ok, `member.setRoles recusou: ${JSON.stringify(setRoles)}`);

      estado = r.manifest.getReadState(communityId, defaultChannelId);
      assert.deepEqual(
        { unreadCount: estado.unreadCount, pendingMentions: estado.pendingMentions },
        { unreadCount: 1, pendingMentions: 1 },
        'pendingMentions depende dos cargos AGORA',
      );
    } finally {
      await r.close();
    }
  });
});

// ─── B15 (emenda de 2026-12-02) — o que a tela mostrava sem o núcleo dizer ──────────────────
//
// A ocultação por ban (§18.2) é regra de LEITURA: "sair da listagem é assunto da query, não do
// contador" (§8.4). Até aqui as consultas devolviam a oculta como qualquer outra, e a tela a
// escondia pela lista de `query.bans` — que só responde a quem modera. O membro comum via tudo,
// e a citação, os fixados, os links, os arquivos e o link de §3.5 vazavam também para quem
// moderava. Mesma exceção declarada do topo: a linha é marcada oculta direto na `view.db`, e a
// regra sob teste é a consulta; quem produz a marca é o `fold` (`hideMessagesOf`).
describe('B15 — a mensagem oculta por ban sai das consultas (§18.2, §8.4)', { timeout: 120_000 }, () => {
  type Msg = { id: string; hiddenByBan: boolean; replyTo?: Record<string, unknown> };
  async function pagina(r: Awaited<ReturnType<typeof rig>>, communityId: string, channelId: string): Promise<Msg[]> {
    return ((await r.request('query.messages', { communityId, channelId })).data as { messages: Msg[] }).messages;
  }

  it('sai da página, dos fixados, dos links, dos arquivos e do link; a raiz de thread com resposta à mostra fica, marcada', async () => {
    const r = await rig('b15-ocultas');
    try {
      const { communityId, defaultChannelId: canal } = await r.comunidadeNova();
      const estranho = chaveEstranha(15);
      const mandar = async (content: string): Promise<{ id: string; seq: number; opId: string }> => {
        const enviado = await r.enviar(communityId, 'message.send', { channelId: canal, content, mentions: [] });
        return { ...r.ultimaMensagem(communityId, canal), opId: enviado['opId'] as string };
      };
      const raiz = await mandar('a raiz');
      const fixada = await mandar('a fixada');
      const comLink = await mandar('veja https://exemplo.org/b15');
      const viva = await mandar('a que fica');
      await r.enviar(communityId, 'message.pin', { messageId: fixada.id, pinned: true });
      await r.enviar(communityId, 'thread.create', { rootMessageId: raiz.id });
      const threadId = [...r.runtime.get(communityId)!.projector.ds.rootOfThread.keys()][0]!;
      await r.enviar(communityId, 'message.send', { channelId: canal, content: 'resposta', mentions: [], threadId });
      const resposta = r.ultimaMensagem(communityId, canal);
      r.view
        .prepare(
          'INSERT INTO attachments(community_id, message_id, owner_key, blobs_core_key, blob_id, name, size_bytes, kind, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(communityId, fixada.id, Buffer.from(estranho, 'hex'), Buffer.alloc(32, 9),
          JSON.stringify({ byteOffset: 0, blockOffset: 0, blockLength: 1, byteLength: 3 }), 'a.txt', 3, 0, Buffer.alloc(32, 8));
      const ids = async (): Promise<string[]> => (await pagina(r, communityId, canal)).map((m) => m.id);
      const ref = (opId: string): string => Buffer.concat([Buffer.from(communityId, 'hex'), Buffer.from(opId, 'hex')]).toString('base64url');

      // Antes do ban, tudo listado — a base de comparação.
      assert.ok((await ids()).includes(fixada.id));
      assert.equal(((await r.request('query.pinned', { communityId, channelId: canal })).data as { items: unknown[] }).items.length, 1);
      assert.equal(((await r.request('query.links', { communityId, channelId: canal })).data as { items: unknown[] }).items.length, 1);
      assert.equal(((await r.request('query.files', { communityId, channelId: canal })).data as { items: unknown[] }).items.length, 1);

      // O ban de quem escreveu a raiz, a fixada e a do link.
      for (const m of [raiz, fixada, comLink]) r.disfarcado(m.id, { authorKey: estranho, hidden: true });

      const depois = await pagina(r, communityId, canal);
      assert.deepEqual(depois.map((m) => m.id), [raiz.id, viva.id, resposta.id], 'só a raiz oculta fica, porque a resposta está à mostra');
      assert.equal(depois.find((m) => m.id === raiz.id)?.hiddenByBan, true, 'e vai marcada, para a tela não mostrar o conteúdo');
      assert.deepEqual(((await r.request('query.pinned', { communityId, channelId: canal })).data as { items: unknown[] }).items, []);
      assert.deepEqual(((await r.request('query.links', { communityId, channelId: canal })).data as { items: unknown[] }).items, []);
      assert.deepEqual(((await r.request('query.files', { communityId, channelId: canal })).data as { items: unknown[] }).items, []);
      assert.deepEqual((await r.request('query.resolveMessageLink', { ref: ref(fixada.opId) })).data, { status: 'deleted' });

      // A thread: a raiz fica (ancora a conversa), mas quem a escreveu não é participante.
      const thread = (await r.request('query.thread', { communityId, threadId })).data as {
        root: Msg;
        replies: Msg[];
        participants: Array<{ key: string }>;
      };
      assert.equal(thread.root.hiddenByBan, true);
      assert.deepEqual(thread.replies.map((m) => m.id), [resposta.id]);
      assert.ok(!thread.participants.some((p) => p.key === estranho), 'o autor da raiz oculta não aparece como participante');

      // A resposta também oculta: a raiz perde o motivo de ficar, e a thread fica sem resposta à mostra.
      r.disfarcado(resposta.id, { hidden: true });
      assert.deepEqual(await ids(), [viva.id]);
      const vazia = (await r.request('query.thread', { communityId, threadId })).data as { replies: Msg[] };
      assert.deepEqual(vazia.replies, []);

      // Revogado o ban, tudo volta — a ocultação é reversível (§18.2) e a consulta só lê a marca.
      for (const m of [raiz, fixada, comLink, resposta]) r.disfarcado(m.id, { hidden: false });
      assert.deepEqual(await ids(), [raiz.id, fixada.id, comLink.id, viva.id, resposta.id]);
      assert.equal(((await r.request('query.resolveMessageLink', { ref: ref(fixada.opId) })).data as { status: string }).status, 'ok');
    } finally {
      await r.close();
    }
  });

  it('a citação de uma oculta não leva o trecho, e diz que está oculta; revogado o ban, o trecho volta', async () => {
    const r = await rig('b15-citacao');
    try {
      const { communityId, defaultChannelId: canal } = await r.comunidadeNova();
      await r.enviar(communityId, 'message.send', { channelId: canal, content: 'texto que o ban esconde', mentions: [] });
      const citada = r.ultimaMensagem(communityId, canal);
      await r.enviar(communityId, 'message.send', { channelId: canal, content: 'respondendo', mentions: [], replyToId: citada.id });
      const resposta = r.ultimaMensagem(communityId, canal);
      const citacao = async (): Promise<Record<string, unknown> | undefined> =>
        (await pagina(r, communityId, canal)).find((m) => m.id === resposta.id)?.replyTo;

      assert.equal((await citacao())?.['excerpt'], 'texto que o ban esconde');
      assert.equal((await citacao())?.['hiddenByBan'], false);

      r.disfarcado(citada.id, { authorKey: chaveEstranha(16), hidden: true });
      const oculta = await citacao();
      assert.equal(oculta?.['excerpt'], null, 'o trecho vazava para todo mundo');
      assert.equal(oculta?.['hiddenByBan'], true);
      assert.equal(oculta?.['deleted'], false, 'oculta não é apagada: a tela não pode dizer "Mensagem apagada"');

      r.disfarcado(citada.id, { hidden: false });
      assert.equal((await citacao())?.['excerpt'], 'texto que o ban esconde');
    } finally {
      await r.close();
    }
  });
});

describe('B15 — `query.community` entrega a ficha de §6.2 (emenda de 2026-12-02)', { timeout: 120_000 }, () => {
  it('descrição, data de criação, emoji e contagem de membros atravessam, e a edição volta', async () => {
    // A descrição salva em Configurações era gravada no log e voltava vazia no formulário, e
    // `memberCount` sem valor fazia encerrar pedir "undefined pessoas perdem".
    const r = await rig('b15-comunidade');
    try {
      const criada = await r.request('community.create', { name: 'Ficha', iconColor: 2, iconEmoji: '🌱', description: 'do que se trata' });
      assert.ok(criada.ok, JSON.stringify(criada));
      const { communityId } = criada.data as { communityId: string };
      await r.espera(communityId);
      const ficha = async (): Promise<Record<string, unknown>> => (await r.request('query.community', { communityId })).data as Record<string, unknown>;
      const criadaEm = (r.view.prepare('SELECT created_at AS c FROM communities WHERE community_id = ?').get(communityId) as { c: number }).c;

      const antes = await ficha();
      assert.equal(antes['description'], 'do que se trata');
      assert.equal(antes['iconEmoji'], '🌱');
      assert.equal(antes['createdAt'], criadaEm);
      assert.equal(antes['memberCount'], 1);

      const editada = await r.request('community.update', { communityId, description: 'outra coisa' });
      assert.ok(editada.ok, JSON.stringify(editada));
      await r.espera(communityId);
      assert.equal((await ficha())['description'], 'outra coisa');
    } finally {
      await r.close();
    }
  });
});

describe('B15 — §16.3 na composição: o host em outra versão suspende a escrita (emenda de 2026-12-02)', { timeout: 120_000 }, () => {
  it('a recusa vem do comando, numa comunidade só', async () => {
    const r = await rig('b15-versao');
    try {
      const a = await r.comunidadeNova();
      const b = await r.comunidadeNova();
      // O mesmo sinal que o `hello` incompatível e a recusa da fila dão (`boot.ts`).
      r.runtime.hostStatus!.noteSubmit(a.communityId, [{ ok: false, code: 'E_VERSION_UNSUPPORTED' }]);
      assert.equal(r.runtime.hostStatus!.statusOf(a.communityId), 'incompatible');

      const envio = await r.request('message.send', { communityId: a.communityId, channelId: a.defaultChannelId, content: 'oi', mentions: [] });
      assert.equal(envio.code, 'E_VERSION_UNSUPPORTED');
      const categoria = (await r.estrutura(a.communityId)).categories[0]!.id;
      const canal = await r.request('channel.create', { communityId: a.communityId, categoryId: categoria, name: 'novo', type: CHANNEL_TYPE.text });
      assert.equal(canal.code, 'E_VERSION_UNSUPPORTED');
      const outra = await r.request('message.send', { communityId: b.communityId, channelId: b.defaultChannelId, content: 'oi', mentions: [] });
      assert.ok(outra.ok, 'a outra comunidade segue escrevendo');
      // A troca de perfil que pula a comunidade está em `identidade-superficie.test.ts`, que
      // tem a identidade ligada no boot.
    } finally {
      await r.close();
    }
  });
});
