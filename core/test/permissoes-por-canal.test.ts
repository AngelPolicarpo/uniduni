/**
 * §9.6 (emenda de 2026-12-11) — permissões por canal: o cálculo, as duas ops novas
 * (`overwrite.set`, `channel.syncPermissions`), a cobrança no `fold` e no host da voz, os
 * efeitos em cadeia e a persistência (snapshot e reprojeção do `seq` 0).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { MEDIA_TICKET_TTL_MS } from '../src/l1/fold/constants.ts';
import { overwritesOfChannel, type FoldResult } from '../src/l1/fold/index.ts';
import { deserializeDs, serializeDs } from '../src/l1/projector/snapshot.ts';
import {
  PERMISSIONS,
  channelPermissions,
  type OverwriteEntry,
  type Permission,
  type RoleView,
} from '../src/l1/permissions/index.ts';
import { VoiceHostSessions, memberHasChannelPermission, type RevokedTarget } from '../src/l2/voiceCoordinator/index.ts';
import { genesis, joinMember, keypairFromSeed, T0, ZERO32, type Genesis, type Keypair } from './helpers/world.ts';

const N = PERMISSIONS;
let relogio = T0 + 1_000;
const TS = (): number => ++relogio;

const ok = (r: FoldResult): void => assert.equal(r.decision, 'APPLIED', `${r.reason ?? ''} ${r.field ?? ''}`);
const hex = (k: Keypair): string => k.publicKey.toString('hex');

/** Cargo logo acima de `afterRank` (o base, por padrão). */
function cargo(g: Genesis, nome: string, perms: number[], afterRank = '1'): string {
  const seq = g.world.next(g.founder);
  ok(
    g.world.submit({
      kind: 'role.create',
      author: g.founder,
      authorSeq: seq,
      hostTs: TS(),
      payload: { name: nome, color: 1, permissions: perms, mentionable: true, afterRank },
    }),
  );
  return g.world.id('role', g.founder, seq);
}

const rankDe = (g: Genesis, roleId: string): string => g.world.state.roles.get(roleId)!.rank;

function membro(g: Genesis, nome: string, cargos: string[] = []): Keypair {
  const k = joinMember(g, nome, TS());
  if (cargos.length > 0) {
    ok(
      g.world.submit({
        kind: 'member.setRoles',
        author: g.founder,
        hostTs: TS(),
        payload: { targetKey: k.publicKey, roleIds: [g.baseRoleId, ...cargos] },
      }),
    );
  }
  return k;
}

function categoria(g: Genesis, nome: string): string {
  const seq = g.world.next(g.founder);
  ok(g.world.submit({ kind: 'category.create', author: g.founder, authorSeq: seq, hostTs: TS(), payload: { name: nome } }));
  return g.world.id('category', g.founder, seq);
}

function canal(g: Genesis, nome: string, categoryId = g.categoryId, type = 0): string {
  const seq = g.world.next(g.founder);
  ok(
    g.world.submit({
      kind: 'channel.create',
      author: g.founder,
      authorSeq: seq,
      hostTs: TS(),
      payload: { categoryId, type, name: nome, readOnlyForRoleIds: [] },
    }),
  );
  return g.world.id('channel', g.founder, seq);
}

function sobrescrever(
  g: Genesis,
  autor: Keypair,
  scope: number,
  scopeId: string,
  roleId: string,
  allow: number[],
  deny: number[],
): FoldResult {
  return g.world.submit({ kind: 'overwrite.set', author: autor, hostTs: TS(), payload: { scope, scopeId, roleId, allow, deny } });
}

function sincronizar(g: Genesis, autor: Keypair, channelId: string): FoldResult {
  return g.world.submit({ kind: 'channel.syncPermissions', author: autor, hostTs: TS(), payload: { channelId } });
}

/** Envia e devolve o resultado e o id da mensagem. */
function enviar(
  g: Genesis,
  autor: Keypair,
  channelId: string,
  extra: Record<string, unknown> = {},
): { r: FoldResult; id: string } {
  const seq = g.world.next(autor);
  const r = g.world.submit({
    kind: 'message.send',
    author: autor,
    authorSeq: seq,
    hostTs: TS(),
    payload: { channelId, content: 'oi', mentions: [], ...extra } as never,
  });
  return { r, id: g.world.id('message', autor, seq) };
}

const ANEXO = {
  blob: { blobsCoreKey: ZERO32, byteOffset: 0, blockOffset: 0, blockLength: 1, byteLength: 1 },
  name: 'a.bin',
  sizeBytes: 1,
  kind: 0,
  hash: ZERO32,
};

// ─── O cálculo ────────────────────────────────────────────────────────────────────────

describe('§9.6 — o efetivo por canal (channelPermissions)', () => {
  const cargos = new Map<string, RoleView>([
    ['base', { id: 'base', rank: '1', permissions: ['send_messages', 'add_reactions'], isFounder: false, isDefault: true }],
    ['mod', { id: 'mod', rank: 'M', permissions: ['send_messages'], isFounder: false, isDefault: false }],
    ['dj', { id: 'dj', rank: 'P', permissions: [], isFounder: false, isDefault: false }],
    ['fund', { id: 'fund', rank: 'zz', permissions: Object.keys(N) as Permission[], isFounder: true, isDefault: false }],
  ]);
  const lookup = (id: string) => cargos.get(id);
  const entrada = (roleId: string, allow: Permission[], deny: Permission[]): OverwriteEntry => ({
    roleId,
    allow: allow.map((p) => N[p]),
    deny: deny.map((p) => N[p]),
  });

  it('negar no cargo base tira de todos; permitir noutro cargo devolve a quem o tem', () => {
    const lista = [entrada('base', [], ['send_messages']), entrada('mod', ['send_messages'], [])];
    assert.equal(channelPermissions(['base'], lookup, lista).has('send_messages'), false);
    assert.equal(channelPermissions(['base', 'mod'], lookup, lista).has('send_messages'), true);
    // O resto do efetivo não muda.
    assert.equal(channelPermissions(['base'], lookup, lista).has('add_reactions'), true);
  });

  it('negar num cargo e permitir noutro: permitir vence (os cargos entram juntos)', () => {
    const lista = [entrada('mod', [], ['send_messages']), entrada('dj', ['send_messages'], [])];
    assert.equal(channelPermissions(['base', 'mod', 'dj'], lookup, lista).has('send_messages'), true);
    assert.equal(channelPermissions(['base', 'mod'], lookup, lista).has('send_messages'), false);
  });

  it('o Fundador é imune, e permissão de comunidade numa lista não faz nada', () => {
    const lista = [entrada('base', [], ['send_messages', 'voice_speak'])];
    assert.equal(channelPermissions(['base', 'fund'], lookup, lista).has('send_messages'), true);
    const comunidade: OverwriteEntry[] = [{ roleId: 'base', allow: [N.manage_channels, N.ban_members], deny: [] }];
    const ef = channelPermissions(['base'], lookup, comunidade);
    assert.equal(ef.has('manage_channels'), false);
    assert.equal(ef.has('ban_members'), false);
  });
});

// ─── A cobrança no `fold` ─────────────────────────────────────────────────────────────

describe('§9.6 — o fold decide as ops de mensagem pelo efetivo do canal', () => {
  it('o cargo base negado num canal não envia ali, e envia nos outros', () => {
    const g = genesis();
    const avisos = canal(g, 'avisos');
    ok(sobrescrever(g, g.founder, 0, avisos, g.baseRoleId, [], [N.send_messages]));
    const ana = membro(g, 'ana');
    assert.equal(enviar(g, ana, avisos).r.reason, 'E_PERMISSION_DENIED');
    ok(enviar(g, ana, g.channelId).r);
  });

  it('permitir num cargo vence negar no cargo base', () => {
    const g = genesis();
    const avisos = canal(g, 'avisos');
    const falante = cargo(g, 'Falante', []);
    ok(sobrescrever(g, g.founder, 0, avisos, g.baseRoleId, [], [N.send_messages]));
    ok(sobrescrever(g, g.founder, 0, avisos, falante, [N.send_messages], []));
    const ana = membro(g, 'ana', [falante]);
    const bia = membro(g, 'bia');
    ok(enviar(g, ana, avisos).r);
    assert.equal(enviar(g, bia, avisos).r.reason, 'E_PERMISSION_DENIED');
  });

  it('anexo, reação, fixar, thread e apagar de outro seguem o canal', () => {
    const g = genesis();
    const mural = canal(g, 'mural');
    const faxina = cargo(g, 'Faxina', []);
    ok(sobrescrever(g, g.founder, 0, mural, g.baseRoleId, [N.pin_messages], [N.attach_files, N.add_reactions]));
    ok(sobrescrever(g, g.founder, 0, mural, faxina, [N.manage_messages], []));
    const ana = membro(g, 'ana');
    const caio = membro(g, 'caio', [faxina]);

    // anexo: negado no mural, aceito na geral
    assert.equal(enviar(g, ana, mural, { attachment: ANEXO }).r.reason, 'E_PERMISSION_DENIED');
    ok(enviar(g, ana, g.channelId, { attachment: ANEXO }).r);

    const noMural = enviar(g, ana, mural);
    ok(noMural.r);
    const naGeral = enviar(g, ana, g.channelId);
    ok(naGeral.r);

    // reação: negada no mural
    const reagir = (messageId: string) =>
      g.world.submit({ kind: 'reaction.set', author: ana, hostTs: TS(), payload: { messageId, emoji: '👍', present: true } });
    assert.equal(reagir(noMural.id).reason, 'E_PERMISSION_DENIED');
    ok(reagir(naGeral.id));

    // fixar: o cargo base não tem `pin_messages`, mas o mural permite
    const fixar = (messageId: string) =>
      g.world.submit({ kind: 'message.pin', author: ana, hostTs: TS(), payload: { messageId, pinned: true } });
    ok(fixar(noMural.id));
    assert.equal(fixar(naGeral.id).reason, 'E_PERMISSION_DENIED');

    // apagar a de outro: `manage_messages` só no mural
    const apagar = (messageId: string) =>
      g.world.submit({ kind: 'message.delete', author: caio, hostTs: TS(), payload: { messageId } });
    ok(apagar(noMural.id));
    assert.equal(apagar(naGeral.id).reason, 'E_PERMISSION_DENIED');

    // thread: é `send_messages` do canal da raiz
    const fechado = canal(g, 'fechado');
    const raiz = enviar(g, ana, fechado);
    ok(raiz.r);
    ok(sobrescrever(g, g.founder, 0, fechado, g.baseRoleId, [], [N.send_messages]));
    const thread = g.world.submit({ kind: 'thread.create', author: ana, hostTs: TS(), payload: { rootMessageId: raiz.id } });
    assert.equal(thread.reason, 'E_PERMISSION_DENIED');
  });

  it('R-13: `mention_everyone` permitido só no canal acende a flag só nele', () => {
    const g = genesis();
    const avisos = canal(g, 'avisos');
    const arauto = cargo(g, 'Arauto', []);
    ok(sobrescrever(g, g.founder, 0, avisos, arauto, [N.mention_everyone], []));
    const ana = membro(g, 'ana', [arauto]);
    const flag = (channelId: string): unknown => {
      const { r } = enviar(g, ana, channelId, { content: 'oi @everyone', mentions: ['everyone'] });
      ok(r);
      const linha = r.effects.find((e) => e.t === 'upsert' && e.table === 'messages');
      return linha?.t === 'upsert' ? linha.row['mention_everyone_effective'] : undefined;
    };
    assert.equal(flag(avisos), 1);
    assert.equal(flag(g.channelId), 0);
  });
});

// ─── Herança e efeitos em cadeia ──────────────────────────────────────────────────────

describe('§9.6 — herança da categoria e efeitos em cadeia', () => {
  it('sincronizado herda; editar copia a lista e dessincroniza só aquele; sincronizar volta', () => {
    const g = genesis();
    const jogos = categoria(g, 'JOGOS');
    const lobby = canal(g, 'lobby', jogos);
    const chat = canal(g, 'chat', jogos);
    const falante = cargo(g, 'Falante', []);
    const ana = membro(g, 'ana', [falante]);
    ok(sobrescrever(g, g.founder, 1, jogos, g.baseRoleId, [], [N.send_messages]));
    assert.equal(enviar(g, ana, lobby).r.reason, 'E_PERMISSION_DENIED');
    assert.equal(enviar(g, ana, chat).r.reason, 'E_PERMISSION_DENIED');

    ok(sobrescrever(g, g.founder, 0, lobby, falante, [N.send_messages], []));
    const l = g.world.state.channels.get(lobby)!;
    assert.equal(l.permissionsSynced, false);
    assert.deepEqual(
      [...(l.overwrites ?? [])].map((o) => o.roleId).sort(),
      [g.baseRoleId, falante].sort(),
      'a lista da categoria foi copiada antes da mudança',
    );
    assert.equal(g.world.state.channels.get(chat)!.permissionsSynced, undefined, 'o outro canal segue sincronizado');
    ok(enviar(g, ana, lobby).r);
    assert.equal(enviar(g, ana, chat).r.reason, 'E_PERMISSION_DENIED');

    ok(sincronizar(g, g.founder, lobby));
    const depois = g.world.state.channels.get(lobby)!;
    assert.equal(depois.permissionsSynced, undefined);
    assert.equal(depois.overwrites, undefined);
    assert.equal(enviar(g, ana, lobby).r.reason, 'E_PERMISSION_DENIED');
  });

  it('canal sincronizado movido segue a categoria nova; o de lista própria a leva junto', () => {
    const g = genesis();
    const fechada = categoria(g, 'FECHADA');
    const aberta = categoria(g, 'ABERTA');
    ok(sobrescrever(g, g.founder, 1, fechada, g.baseRoleId, [], [N.send_messages]));
    const sinc = canal(g, 'sinc', fechada);
    const proprio = canal(g, 'proprio', fechada);
    ok(sobrescrever(g, g.founder, 0, proprio, g.baseRoleId, [], [N.send_messages]));
    const ana = membro(g, 'ana');
    for (const channelId of [sinc, proprio]) {
      ok(g.world.submit({ kind: 'channel.move', author: g.founder, hostTs: TS(), payload: { channelId, categoryId: aberta } }));
    }
    ok(enviar(g, ana, sinc).r);
    assert.equal(enviar(g, ana, proprio).r.reason, 'E_PERMISSION_DENIED');
  });

  it('category.delete com moveChannelsTo: o sincronizado passa a seguir o destino', () => {
    const g = genesis();
    const fechada = categoria(g, 'FECHADA');
    ok(sobrescrever(g, g.founder, 1, fechada, g.baseRoleId, [], [N.send_messages]));
    const sala = canal(g, 'sala', fechada);
    const ana = membro(g, 'ana');
    assert.equal(enviar(g, ana, sala).r.reason, 'E_PERMISSION_DENIED');
    ok(
      g.world.submit({
        kind: 'category.delete',
        author: g.founder,
        hostTs: TS(),
        payload: { categoryId: fechada, moveChannelsTo: g.categoryId, deleteChannels: false },
      }),
    );
    ok(enviar(g, ana, sala).r);
  });

  it('role.delete tira a entrada do cargo de todo canal e toda categoria', () => {
    const g = genesis();
    const jogos = categoria(g, 'JOGOS');
    const sala = canal(g, 'sala');
    const dj = cargo(g, 'DJ', []);
    ok(sobrescrever(g, g.founder, 1, jogos, dj, [N.pin_messages], []));
    ok(sobrescrever(g, g.founder, 0, sala, dj, [N.pin_messages], []));
    ok(sobrescrever(g, g.founder, 0, sala, g.baseRoleId, [], [N.add_reactions]));
    const r = g.world.submit({ kind: 'role.delete', author: g.founder, hostTs: TS(), payload: { roleId: dj } });
    ok(r);
    assert.equal(g.world.state.categories.get(jogos)!.overwrites, undefined);
    assert.deepEqual(g.world.state.channels.get(sala)!.overwrites?.map((o) => o.roleId), [g.baseRoleId]);
    assert.ok(r.effects.some((e) => e.t === 'notify' && e.topic === 'structure.changed'));
  });
});

// ─── Autorização das ops novas ────────────────────────────────────────────────────────

describe('§9.6 — quem pode mudar uma sobrescrita', () => {
  /** Moderador com `manage_roles` e as de texto, acima de "Abaixo" e abaixo de "Acima". */
  function cena() {
    const g = genesis();
    const sala = canal(g, 'sala');
    const abaixo = cargo(g, 'Abaixo', []);
    const mod = cargo(
      g,
      'Moderador',
      [N.manage_roles, N.send_messages, N.add_reactions, N.pin_messages],
      rankDe(g, abaixo),
    );
    const acima = cargo(g, 'Acima', [], rankDe(g, mod));
    const moderador = membro(g, 'moderador', [mod]);
    return { g, sala, abaixo, mod, acima, moderador };
  }

  it('sem `manage_roles` é E_PERMISSION_DENIED', () => {
    const { g, sala, abaixo } = cena();
    const ana = membro(g, 'ana');
    assert.equal(sobrescrever(g, ana, 0, sala, abaixo, [], [N.send_messages]).reason, 'E_PERMISSION_DENIED');
  });

  it('hierarquia: Fundador é imutável; o próprio topo e acima dele são E_HIERARCHY', () => {
    const { g, sala, mod, acima, moderador } = cena();
    assert.equal(sobrescrever(g, g.founder, 0, sala, g.founderRoleId, [], [N.send_messages]).reason, 'E_FOUNDER_IMMUTABLE');
    assert.equal(sobrescrever(g, moderador, 0, sala, mod, [], [N.send_messages]).reason, 'E_HIERARCHY');
    assert.equal(sobrescrever(g, moderador, 0, sala, acima, [], [N.send_messages]).reason, 'E_HIERARCHY');
  });

  it('R-5 por canal: não se concede nem se nega o que não se tem ali', () => {
    const { g, sala, abaixo, mod, moderador } = cena();
    // `voice_mute_others` o moderador não tem em lugar nenhum.
    assert.equal(sobrescrever(g, moderador, 0, sala, abaixo, [N.voice_mute_others], []).reason, 'E_PERMISSION_ESCALATION');
    assert.equal(sobrescrever(g, moderador, 0, sala, abaixo, [], [N.voice_mute_others]).reason, 'E_PERMISSION_ESCALATION');
    // `send_messages` ele tem — até o Fundador negá-lo ao cargo dele na sala.
    ok(sobrescrever(g, moderador, 0, sala, abaixo, [N.send_messages], []));
    ok(sobrescrever(g, g.founder, 0, sala, mod, [], [N.send_messages]));
    assert.equal(sobrescrever(g, moderador, 0, sala, abaixo, [], [N.send_messages]).reason, 'E_PERMISSION_ESCALATION');
    // Manter o que já estava não é conceder: mudar só `add_reactions` passa.
    ok(sobrescrever(g, moderador, 0, sala, abaixo, [N.send_messages, N.add_reactions], []));
  });

  it('R-11: o cargo base não ganha permissão proibida a ele, mas pode perdê-la', () => {
    const { g, sala } = cena();
    assert.equal(
      sobrescrever(g, g.founder, 0, sala, g.baseRoleId, [N.mention_everyone], []).reason,
      'E_BASE_ROLE_RESTRICTED',
    );
    ok(sobrescrever(g, g.founder, 0, sala, g.baseRoleId, [], [N.mention_everyone]));
    ok(sobrescrever(g, g.founder, 0, sala, g.baseRoleId, [N.pin_messages], []));
  });

  it('forma: escopo, permissão de comunidade, número fora de §9.1, allow ∩ deny', () => {
    const { g, sala, abaixo } = cena();
    const r = (scope: number, allow: number[], deny: number[]) => sobrescrever(g, g.founder, scope, sala, abaixo, allow, deny);
    assert.deepEqual([r(2, [], [N.send_messages]).reason, r(2, [], []).field], ['E_VALIDATION', 'scope']);
    assert.equal(r(0, [N.manage_channels], []).field, 'allow');
    assert.equal(r(0, [], [99]).field, 'deny');
    assert.equal(r(0, [N.send_messages], [N.send_messages]).field, 'allow');
  });

  it('alvo que não existe', () => {
    const { g, sala, abaixo } = cena();
    assert.equal(sobrescrever(g, g.founder, 0, 'ch-nada', abaixo, [], []).reason, 'E_CHANNEL_NOT_FOUND');
    assert.equal(sobrescrever(g, g.founder, 1, 'ca-nada', abaixo, [], []).reason, 'E_CATEGORY_NOT_FOUND');
    assert.equal(sobrescrever(g, g.founder, 0, sala, 'ro-nada', [], []).reason, 'E_NOT_FOUND');
  });

  it('channel.syncPermissions: a entrada descartada passa pela hierarquia; já sincronizado não audita', () => {
    const { g, sala, acima, moderador } = cena();
    ok(sobrescrever(g, g.founder, 0, sala, acima, [], [N.send_messages]));
    assert.equal(sincronizar(g, moderador, sala).reason, 'E_HIERARCHY');
    const r = sincronizar(g, g.founder, sala);
    ok(r);
    assert.ok(r.effects.some((e) => e.t === 'audit' && e.entry.type === 'syncPermissions'));
    const denovo = sincronizar(g, g.founder, sala);
    ok(denovo);
    assert.equal(denovo.effects.some((e) => e.t === 'audit'), false);
  });

  it('auditoria: setOverwrite com o canal como alvo e o nome dele como rótulo', () => {
    const { g, sala, abaixo } = cena();
    const r = sobrescrever(g, g.founder, 0, sala, abaixo, [], [N.send_messages]);
    ok(r);
    const entrada = r.effects.find((e) => e.t === 'audit');
    assert.ok(entrada?.t === 'audit');
    assert.equal(entrada.entry.type, 'setOverwrite');
    assert.equal(entrada.entry.targetId, sala);
    assert.equal(entrada.entry.targetLabel, 'sala');
  });
});

// ─── Persistência ─────────────────────────────────────────────────────────────────────

describe('§9.6 — snapshot e reprojeção', () => {
  it('o snapshot preserva as listas, e a reprojeção do seq 0 dá os mesmos bytes', () => {
    const g = genesis();
    const jogos = categoria(g, 'JOGOS');
    const sala = canal(g, 'sala', jogos);
    const dj = cargo(g, 'DJ', []);
    ok(sobrescrever(g, g.founder, 1, jogos, g.baseRoleId, [], [N.send_messages]));
    ok(sobrescrever(g, g.founder, 0, sala, dj, [N.pin_messages], [N.add_reactions]));
    const bytes = serializeDs(g.world.state);
    assert.ok(serializeDs(deserializeDs(bytes)).equals(bytes));
    assert.ok(serializeDs(g.world.reproject().state).equals(bytes));
    const lido = deserializeDs(bytes);
    assert.equal(lido.channels.get(sala)!.permissionsSynced, false);
    assert.equal(overwritesOfChannel(lido, sala).length, 2);
  });

  it('snapshot de antes da emenda: todo canal lê sincronizado e sem lista', () => {
    const g = genesis();
    const lido = deserializeDs(serializeDs(g.world.state));
    const geral = lido.channels.get(g.channelId)!;
    assert.equal('permissionsSynced' in geral, false);
    assert.equal('overwrites' in geral, false);
    assert.deepEqual(overwritesOfChannel(lido, g.channelId), []);
  });
});

// ─── Host da voz ──────────────────────────────────────────────────────────────────────

describe('§9.6 — o host da voz lê o efetivo da sala', () => {
  function rig() {
    const revoked: RevokedTarget[] = [];
    let n = 0;
    const sessions = new VoiceHostSessions({
      hostSecretKey: keypairFromSeed('host-canal').secretKey,
      hostTurnSecret: Buffer.alloc(32, 5),
      clock: { now: () => T0 + 500_000 },
      ttlMs: MEDIA_TICKET_TTL_MS,
      isVoiceChannelType: (type) => type === 1,
      sessionIdFactory: () => `sess-${++n}`,
      iceServers: () => [],
      onRevoked: (t) => revoked.push(...t),
      onRosterChanged: () => {},
    });
    return { sessions, revoked };
  }

  it('voice_speak negado numa sala barra a entrada nela e não nas outras', () => {
    const g = genesis();
    const palco = canal(g, 'Palco', g.categoryId, 1);
    const lounge = canal(g, 'Lounge', g.categoryId, 1);
    ok(sobrescrever(g, g.founder, 0, palco, g.baseRoleId, [], [N.voice_speak]));
    const ana = membro(g, 'ana');
    const { sessions } = rig();
    const noPalco = sessions.join({ state: g.world.state, channelId: palco, memberKeyHex: hex(ana) });
    assert.equal(noPalco.ok ? 'ok' : noPalco.code, 'E_PERMISSION_DENIED');
    assert.ok(sessions.join({ state: g.world.state, channelId: lounge, memberKeyHex: hex(ana) }).ok);
  });

  it('negar voice_speak na categoria tira quem já está na sala, na varredura', () => {
    const g = genesis();
    const palco = canal(g, 'Palco', g.categoryId, 1);
    const ana = membro(g, 'ana');
    const { sessions, revoked } = rig();
    assert.ok(sessions.join({ state: g.world.state, channelId: palco, memberKeyHex: hex(ana) }).ok);
    ok(sobrescrever(g, g.founder, 1, g.categoryId, g.baseRoleId, [], [N.voice_speak]));
    const saiu = sessions.sweepAgainst(g.world.state);
    assert.deepEqual(
      saiu.map((t) => [t.targetKeyHex, t.channelId]),
      [[hex(ana), palco]],
      'ana saiu da sala na varredura',
    );
    void revoked;
  });

  it('silenciar outro e compartilhar tela seguem a sala', () => {
    const g = genesis();
    const palco = canal(g, 'Palco', g.categoryId, 1);
    const lounge = canal(g, 'Lounge', g.categoryId, 1);
    const tecnico = cargo(g, 'Técnico', []);
    const streamer = cargo(g, 'Streamer', [N.voice_share_screen]);
    ok(sobrescrever(g, g.founder, 0, palco, tecnico, [N.voice_mute_others], []));
    // Negar no cargo base tira de todos, inclusive de quem tem a permissão por outro cargo,
    // a menos que esse cargo a permita de novo ali (o passo 4 de §9.6, como no Discord).
    ok(sobrescrever(g, g.founder, 0, lounge, g.baseRoleId, [], [N.voice_share_screen]));
    const ana = membro(g, 'ana', [tecnico]);
    const bia = membro(g, 'bia', [streamer]);
    const { sessions } = rig();
    const s = sessions.join({ state: g.world.state, channelId: palco, memberKeyHex: hex(ana) });
    assert.ok(s.ok);
    if (!s.ok) return;
    assert.ok(sessions.join({ state: g.world.state, channelId: palco, memberKeyHex: hex(bia) }).ok);
    const mutar = sessions.muteParticipant({
      state: g.world.state,
      sessionId: s.sessionId,
      actorKeyHex: hex(ana),
      targetKeyHex: hex(bia),
      muted: true,
    });
    assert.ok(mutar.ok);
    assert.equal(memberHasChannelPermission(g.world.state, hex(ana), lounge, 'voice_mute_others'), false);
    assert.equal(memberHasChannelPermission(g.world.state, hex(bia), lounge, 'voice_share_screen'), false);
    assert.equal(memberHasChannelPermission(g.world.state, hex(bia), palco, 'voice_share_screen'), true);
  });
});
