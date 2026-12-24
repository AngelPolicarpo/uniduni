// Testes da fase 10 — sucessão de host: escrow, continuação, camada b e arbitragem
// (§18.8, A23, R-18/R-19; emendas registradas em sequenciamento-pos-fase-0.md §27).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import sodium from 'sodium-native';

import { deriveCommunityKeyPairs } from '../src/l0/corestore/index.ts';
import { avatarImageId, relayPossessionSigningHash, verifySignature } from '../src/l1/opCodec/index.ts';
import { HOST_INACTIVITY_MS } from '../src/l1/fold/constants.ts';
import {
  emptyState,
  foldRecord,
  newMetrics,
  type DecisionState,
} from '../src/l1/fold/index.ts';
import {
  InactivityWatch,
  chooseContinuation,
  dispositionFor,
  evaluateLayerB,
  openSealedSeed,
  planContinuation,
  sealSeedFor,
  type ContinuationClaim,
} from '../src/l2/succession/index.ts';
import { genesis, joinMember, joinProof, keypairFromSeed, makeRecord, T0, type Genesis } from './helpers/world.ts';

const SUCESSOR = keypairFromSeed('sucessor-p1');
const OUTRO = keypairFromSeed('sucessor-p3');
const SEED_NOVA = Buffer.alloc(32, 0xAB);
/** §13.1 — o core de blobs local do sucessor chega injetado; aqui basta ser determinístico. */
const BLOBS_DO_SUCESSOR = keypairFromSeed('blobs-do-sucessor').publicKey;

function keypairDe(hexKey: string): { publicKey: Buffer; secretKey: Buffer } | null {
  void hexKey;
  return null;
}
void keypairDe;

/**
 * Origem real: gênese + cargo customizado + categoria/canal próprios + dois membros
 * (um banido) + mensagem, convite e relay — o que NÃO migra (L-15) também precisa existir.
 */
function origem(): { g: Genesis; ana: ReturnType<typeof keypairFromSeed>; bruno: ReturnType<typeof keypairFromSeed>; estadoFinal: DecisionState; communitySeed: Buffer } {
  const g = genesis();
  const ana = joinMember(g, 'ana');
  const bruno = joinMember(g, 'bruno');

  // cargo customizado com permissão de gestão de canal
  const seqRole = g.world.next(g.founder);
  g.world.push(
    makeRecord(g.world.core, {
      kind: 'role.create',
      author: g.founder,
      authorSeq: seqRole,
      hostTs: T0 + 200,
      payload: { name: 'Moderação', color: 2, permissions: [1, 8], mentionable: false },
    }),
  );
  const roleIdCustom = g.world.id('role', g.founder, seqRole);
  g.world.submit({
    kind: 'member.setRoles',
    author: g.founder,
    hostTs: T0 + 210,
    payload: { targetKey: ana.publicKey, roleIds: [roleIdCustom] },
  });

  // categoria e canal próprios (além do geral da gênese)
  const seqCat = g.world.next(g.founder);
  g.world.push(
    makeRecord(g.world.core, {
      kind: 'category.create',
      author: g.founder,
      authorSeq: seqCat,
      hostTs: T0 + 300,
      payload: { name: 'PROJETOS' },
    }),
  );
  const catId = g.world.id('category', g.founder, seqCat);
  const seqChan = g.world.next(g.founder);
  g.world.push(
    makeRecord(g.world.core, {
      kind: 'channel.create',
      author: g.founder,
      authorSeq: seqChan,
      hostTs: T0 + 310,
      payload: { categoryId: catId, type: 0, name: 'dev', readOnlyForRoleIds: [] },
    }),
  );
  const chanDevId = g.world.id('channel', g.founder, seqChan);
  // canal sob a GERAL da gênese: é o caso que faz o lote estendido REUSAR a categoria da
  // gênese em vez de recriá-la, e o único que revela id previsto com `authorSeq` errado.
  const seqAvisos = g.world.next(g.founder);
  g.world.push(
    makeRecord(g.world.core, {
      kind: 'channel.create',
      author: g.founder,
      authorSeq: seqAvisos,
      hostTs: T0 + 320,
      payload: { categoryId: g.categoryId, type: 0, name: 'avisos', readOnlyForRoleIds: [] },
    }),
  );

  // moderação: bruno banido
  g.world.submit({ kind: 'mod.ban', author: g.founder, hostTs: T0 + 400, payload: { targetKey: bruno.publicKey, reason: 'teste' } });

  // conteúdo efêmero ao lote L-15: mensagem, convite e voluntariado de relay
  g.world.submit({ kind: 'message.send', author: ana, hostTs: T0 + 500, payload: { channelId: chanDevId, content: 'não migro', mentions: [] } });
  g.world.submit({ kind: 'invite.create', author: g.founder, hostTs: T0 + 510, payload: { invitePublicKey: keypairFromSeed('convite-x').publicKey } });
  const relayPk = keypairFromSeed('relay-x').publicKey;
  
  g.world.submit({
    kind: 'relay.volunteer',
    author: g.founder,
    hostTs: T0 + 520,
    payload: { relayPublicKey: relayPk, expiresAt: T0 + 86_400_000, possession: signDetachedOf(relayPossessionSigningHash(relayPk), g.founder.secretKey) },
  });

  return { g, ana, bruno, estadoFinal: g.world.state, communitySeed: Buffer.alloc(32, 0x42) };
}

function signDetachedOf(msg: Uint8Array, sk: Buffer): Buffer {
  const sig = Buffer.alloc(sodium.crypto_sign_BYTES);
  sodium.crypto_sign_detached(sig, msg, sk);
  return sig;
}

/** Aplica os registros do plano num estado novo via `foldRecord` REAL. */
function aplicar(plan: ReturnType<typeof planContinuation>): DecisionState {
  let state: DecisionState = emptyState(plan.newCoreKeyPair.publicKey);
  const metrics = newMetrics();
  plan.records.forEach((rec, i) => {
    const r = foldRecord(state, rec, i, metrics);
    state = r.next;
    assert.equal(r.decision, 'APPLIED', `seq ${i}: ${r.decision}/${'reason' in r ? r.reason : ''}`);
  });
  return state;
}

// ─── Escrow (§18.8) ─────────────────────────────────────────────────────────────────────

describe('escrow da semente', () => {
  it('só o sucessor alvo abre; chave errada e selo adulterado devolvem null', () => {
    const seed = Buffer.alloc(32, 7);
    const alvo = keypairFromSeed('escrow-alvo');
    const intruso = keypairFromSeed('escrow-intruso');
    const wrapped = sealSeedFor(alvo.publicKey, seed);

    const aberto = openSealedSeed(wrapped, alvo.publicKey, alvo.secretKey);
    assert.ok(aberto !== null && aberto.equals(seed));
    assert.equal(openSealedSeed(wrapped, intruso.publicKey, intruso.secretKey), null);
    const adulterado = Buffer.from(wrapped);
    adulterado[adulterado.length - 1] = (adulterado.at(-1) ?? 0) ^ 0xff;
    assert.equal(openSealedSeed(adulterado, alvo.publicKey, alvo.secretKey), null);
    assert.equal(openSealedSeed(Buffer.alloc(4), alvo.publicKey, alvo.secretKey), null);
  });
});

describe('relógio de inatividade (grace period)', () => {
  it('abre só depois de HOST_INACTIVITY_MS sem registro novo', () => {
    const w = new InactivityWatch({ ttlMs: HOST_INACTIVITY_MS });
    const lastTs = 1_000_000;
    assert.equal(w.isInactive(lastTs, lastTs + HOST_INACTIVITY_MS - 1), false);
    assert.equal(w.isInactive(lastTs, lastTs + HOST_INACTIVITY_MS), true);
    assert.equal(w.graceRemainingMs(lastTs, lastTs + 100), HOST_INACTIVITY_MS - 100);
    assert.equal(w.graceRemainingMs(lastTs, lastTs + HOST_INACTIVITY_MS + 5), 0);
  });
});

// ─── Continuação (§18.8 passos 2–6) ─────────────────────────────────────────────────────

describe('plano da continuação aplicado pelo fold REAL', () => {
  function planoDaOrigem() {
    const o = origem();
    // chaves do core ANTIGO derivadas da semente decifrada — aqui, a própria fixture
    const oldCoreSecretKey = o.g.world.core.secretKey;
    const plan = planContinuation({
      originState: o.estadoFinal,
      originCoreSecretKey: oldCoreSecretKey,
      successorIdentity: SUCESSOR,
      newCoreSeed: SEED_NOVA,
      successorBlobsCoreKey: BLOBS_DO_SUCESSOR,
      hostTs: T0 + 40 * 24 * 60 * 60 * 1000,
    });
    return { ...o, plan };
  }

  it('todos os registros são ACCEPTED; assumeHost valida R-18a na seq 6 e o host vira o sucessor', () => {
    const { plan, g } = planoDaOrigem();
    const novo = aplicar(plan);
    assert.equal(plan.records.length > 6, true);
    assert.notEqual(novo.communityId, g.world.state.communityId);
    assert.equal(novo.community.originCommunityId, g.world.state.communityId);
    assert.equal(novo.community.originFinalSeq, g.world.state.interpretedSeq);
    assert.ok(novo.community.hostKey.equals(SUCESSOR.publicKey));
    assert.ok(novo.community.blobsKey.equals(plan.newBlobsKey));
    // §5.3 itens 3 e 5 — a continuação é uma comunidade como qualquer outra: par do log e
    // de blobs derivados da semente pelos namespaces. É o que faz o boot reabri-la para
    // escrita e o que permite uma sucessão futura sair dela.
    const pares = deriveCommunityKeyPairs(SEED_NOVA);
    assert.ok(plan.newCoreKeyPair.publicKey.equals(pares.log.publicKey));
    assert.ok(plan.newBlobsKey.equals(pares.blobs.publicKey));
    // §13.1 — a chave de blobs do sucessor no `member.join` é a injetada, não uma inventada.
    const blobsDoSucessor = novo.members.get(SUCESSOR.publicKey.toString('hex'))?.blobsCoreKey;
    assert.ok(blobsDoSucessor !== undefined);
    assert.ok(Buffer.from(blobsDoSucessor).equals(BLOBS_DO_SUCESSOR));
  });

  it('a imagem da comunidade vai no lote; sem ela, o lote é o de antes (emenda de 2026-12-24)', () => {
    const { estadoFinal, g, plan } = planoDaOrigem();
    const imagem = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP', 'latin1'), Buffer.alloc(80, 3)]);
    const comImagem = planContinuation({
      originState: estadoFinal,
      originCoreSecretKey: g.world.core.secretKey,
      successorIdentity: SUCESSOR,
      newCoreSeed: SEED_NOVA,
      successorBlobsCoreKey: BLOBS_DO_SUCESSOR,
      originIconImage: imagem,
      hostTs: T0 + 40 * 24 * 60 * 60 * 1000,
    });
    assert.equal(comImagem.records.length, plan.records.length + 1);
    const novo = aplicar(comImagem);
    assert.equal(novo.community.iconImageId, avatarImageId(imagem));
    assert.equal(novo.community.iconColor, estadoFinal.community.iconColor);
    // Os ids previstos (§7.3) dependem do `authorSeq`: a op a mais não pode deslocá-los.
    for (const id of comImagem.channelIdByOld.values()) assert.ok(novo.channels.has(id));
    for (const id of comImagem.roleIdByOld.values()) assert.ok(novo.roles.has(id));
    assert.equal(aplicar(plan).community.iconImageId, undefined);
  });

  it('a prova é posse da chave de escrita ANTIGA, não da nova', () => {
    const { plan, g } = planoDaOrigem();
    const digestAntigo = Buffer.allocUnsafe(32);
    sodium.crypto_generichash_batch(digestAntigo, [
      Buffer.from('assume/1'),
      plan.newCoreKeyPair.publicKey,
      (() => {
        const b = Buffer.alloc(8);
        b.writeBigUInt64LE(BigInt(plan.originFinalSeq));
        return b;
      })(),
    ]);
    
    assert.equal(verifySignature(plan.proof, digestAntigo, g.world.core.publicKey), true);
    assert.equal(verifySignature(plan.proof, digestAntigo, plan.newCoreKeyPair.publicKey), false);
  });

  it('estrutura idêntica à origem (cargos, categorias, canais); o roster não migra — ACHADO-G12-01/L-23', () => {
    const { plan, estadoFinal } = planoDaOrigem();
    const novo = aplicar(plan);

    const nomesDe = <T extends { name: string; deletedAt?: number }>(m: Map<string, T>) =>
      [...m.values()].filter((r) => r.deletedAt === undefined).map((r) => r.name).sort();
    assert.deepEqual(nomesDe(novo.roles), nomesDe(estadoFinal.roles));
    assert.deepEqual(nomesDe(novo.categories), nomesDe(estadoFinal.categories));
    assert.deepEqual(nomesDe(novo.channels), nomesDe(estadoFinal.channels));

    // ACHADO-G12-01 (decidido em 2026-08-22 — §18.8.1, L-23): o roster não migra. A
    // continuação nasce só com o sucessor; `member.join` cria a membresia do PRÓPRIO autor
    // e a prova de convite vincula o communityId novo, então o sucessor não reconstrói
    // terceiros. A convergência de membros é por reentrada assistida.
    const ativosOrigem = [...estadoFinal.members.values()].filter((m) => m.state === 'active');
    const banidosOrigem = [...estadoFinal.members.values()].filter((m) => m.state === 'banned');
    assert.ok(ativosOrigem.length >= 2 && banidosOrigem.length >= 1);
    assert.equal(novoMembros(novo), 1, 'o roster da continuação é só o sucessor');
    assert.equal(novo.members.get(SUCESSOR.publicKey.toString('hex'))?.state, 'active');
  });

  it('§9.6 — as permissões por canal migram com os cargos remapeados', () => {
    const o = origem();
    const st = o.g.world.state;
    const idDe = <T extends { name: string }>(m: Map<string, T>, nome: string) =>
      [...m.entries()].find(([, v]) => v.name === nome)![0];
    const moderacao = idDe(st.roles, 'Moderação');
    const base = o.g.baseRoleId;
    const sobrescrever = (scope: number, scopeId: string, roleId: string, allow: number[], deny: number[], hostTs: number) => {
      const r = o.g.world.submit({ kind: 'overwrite.set', author: o.g.founder, hostTs, payload: { scope, scopeId, roleId, allow, deny } });
      assert.equal(r.decision, 'APPLIED', r.reason);
    };
    // PROJETOS nega envio à Moderação (o "dev" segue sincronizado); a GERAL permite fixar a
    // ela, e o "avisos" ganha lista própria — a cópia da GERAL mais a negação no cargo base.
    sobrescrever(1, idDe(st.categories, 'PROJETOS'), moderacao, [], [3], T0 + 600);
    sobrescrever(1, o.g.categoryId, moderacao, [7], [], T0 + 601);
    sobrescrever(0, idDe(o.g.world.state.channels, 'avisos'), base, [], [3], T0 + 602);
    // Numa categoria sem lista, o "solto" ganha e perde uma entrada: lista própria vazia, mas
    // não sincronizado.
    const seqCat = o.g.world.next(o.g.founder);
    o.g.world.submit({ kind: 'category.create', author: o.g.founder, authorSeq: seqCat, hostTs: T0 + 603, payload: { name: 'VAZIA' } });
    const seqCh = o.g.world.next(o.g.founder);
    o.g.world.submit({
      kind: 'channel.create',
      author: o.g.founder,
      authorSeq: seqCh,
      hostTs: T0 + 604,
      payload: { categoryId: o.g.world.id('category', o.g.founder, seqCat), type: 0, name: 'solto', readOnlyForRoleIds: [] },
    });
    const solto = o.g.world.id('channel', o.g.founder, seqCh);
    sobrescrever(0, solto, base, [7], [], T0 + 605);
    sobrescrever(0, solto, base, [], [], T0 + 606);

    const plan = planContinuation({
      originState: o.g.world.state,
      originCoreSecretKey: o.g.world.core.secretKey,
      successorIdentity: SUCESSOR,
      newCoreSeed: SEED_NOVA,
      successorBlobsCoreKey: BLOBS_DO_SUCESSOR,
      hostTs: T0 + 40 * 24 * 60 * 60 * 1000,
    });
    const novo = aplicar(plan);

    // Compara por nome: os ids de cargo, categoria e canal mudam na continuação.
    const porNome = (s: DecisionState) => {
      const cargo = (id: string) => s.roles.get(id)!.name;
      const lista = (l: readonly { roleId: string; allow: readonly number[]; deny: readonly number[] }[] | undefined) =>
        (l ?? []).map((e) => [cargo(e.roleId), [...e.allow], [...e.deny]]).sort();
      return {
        categorias: Object.fromEntries(
          [...s.categories.values()].filter((c) => c.deletedAt === undefined).map((c) => [c.name, lista(c.overwrites)]),
        ),
        canais: Object.fromEntries(
          [...s.channels.values()]
            .filter((c) => c.deletedAt === undefined)
            .map((c) => [c.name, { sincronizado: c.permissionsSynced !== false, lista: lista(c.overwrites) }]),
        ),
      };
    };
    const esperado = porNome(o.g.world.state);
    assert.deepEqual(esperado.canais['avisos'], {
      sincronizado: false,
      lista: [['Membro', [], [3]], ['Moderação', [7], []]],
    });
    assert.deepEqual(esperado.canais['solto'], { sincronizado: false, lista: [] });
    assert.deepEqual(esperado.canais['dev'], { sincronizado: true, lista: [] });
    assert.deepEqual(porNome(novo), esperado);
  });

  it('§18.8.1 — os bans migram: o banido da origem nasce banido na continuação (R-28)', () => {
    const { plan, bruno, estadoFinal } = planoDaOrigem();
    const novo = aplicar(plan);

    const banidosOrigem = [...estadoFinal.members]
      .filter(([, m]) => m.state === 'banned')
      .map(([hex]) => hex)
      .sort();
    assert.deepEqual(plan.bannedTargets.map((k) => k.toString('hex')).sort(), banidosOrigem);

    const brunoHex = bruno.publicKey.toString('hex');
    const naContinuacao = novo.members.get(brunoHex);
    assert.equal(naContinuacao?.state, 'banned');
    assert.equal(naContinuacao?.preBan, true, 'nunca foi membro da continuação — R-28');
    assert.equal(novoMembros(novo), 1, 'o banido não entra no roster');
  });

  it('§18.8.1 — a reentrada não lava o ban: o banido levaria `E_BANNED` na continuação', () => {
    const { plan, bruno } = planoDaOrigem();
    let st = aplicar(plan);

    // O sucessor, já host, publica o convite de reentrada de L-23 — e o banido tenta usá-lo.
    const convite = keypairFromSeed('convite-reentrada');
    const core = { publicKey: plan.newCoreKeyPair.publicKey, secretKey: plan.newCoreKeyPair.secretKey };
    let seq = plan.records.length;
    const conviteRec = makeRecord(core, {
      kind: 'invite.create',
      author: SUCESSOR,
      authorSeq: seq + 1,
      hostTs: T0 + 41 * 24 * 60 * 60 * 1000,
      payload: { invitePublicKey: convite.publicKey },
    });
    let r = foldRecord(st, conviteRec, seq, newMetrics());
    assert.equal(r.decision, 'APPLIED');
    st = r.next;
    seq += 1;

    const joinBanido = makeRecord(core, {
      kind: 'member.join',
      author: bruno,
      authorSeq: 1,
      hostTs: T0 + 41 * 24 * 60 * 60 * 1000,
      payload: {
        invitePublicKey: convite.publicKey,
        joinProof: joinProof(plan.newCoreKeyPair.publicKey, convite, bruno.publicKey),
        displayName: 'bruno',
        avatarColor: 1,
        blobsCoreKey: keypairFromSeed('mb-bruno').publicKey,
      },
    });
    const rr = foldRecord(st, joinBanido, seq, newMetrics());
    assert.equal(rr.decision, 'REJECTED');
    assert.equal('reason' in rr ? rr.reason : '', 'E_BANNED');
    assert.equal(novoMembros(rr.next), 1);
  });

  it('mensagens, convites e relays não migram (L-15)', () => {
    const { plan, estadoFinal } = planoDaOrigem();
    const novo = aplicar(plan);
    assert.equal(estadoFinal.messages.size > 0, true);
    assert.equal(novo.messages.size, 0);
    assert.equal(estadoFinal.invites.size > 0, true);
    assert.equal(novo.invites.size, 0);
    assert.equal(estadoFinal.relays.size > 0, true);
    assert.equal(novo.relays.size, 0);
  });

  it('a forma zerada continua restrita ao fundador em gênese — nem em continuação o host reconstrói terceiros', () => {
    // (a) comunidade NORMAL sem originCommunityId: zero-form pós-gênese é recusada
    const g = genesis();
    joinMember(g, 'extra');
    const antes = g.world.state;
    const zeroJoin = makeRecord(g.world.core, {
      kind: 'member.join',
      author: g.founder,
      authorSeq: g.world.next(g.founder),
      hostTs: T0 + 900,
      payload: {
        invitePublicKey: Buffer.alloc(32),
        joinProof: Buffer.alloc(64),
        displayName: 'Fantasma',
        avatarColor: 0,
        blobsCoreKey: Buffer.alloc(32, 1),
      },
    });
    const r = foldRecord(antes, zeroJoin, g.world.seq, newMetrics());
    assert.equal(r.decision, 'REJECTED');
    assert.equal('reason' in r ? r.reason : '', 'E_INVITE_INVALID');

    // (b) ACHADO-G12-01 na prática: na continuação, o join do host só cria a membresia
    // DELE (autoria = membresia). Um segundo zero-form não cria ninguém novo.
    const { plan } = planoDaOrigem();
    let st = emptyState(plan.newCoreKeyPair.publicKey);
    plan.records.forEach((rec, i) => {
      const rr = foldRecord(st, rec, i, newMetrics());
      st = rr.next;
    });
    const outroZeroForm = makeRecord(
      { publicKey: plan.newCoreKeyPair.publicKey, secretKey: plan.newCoreKeyPair.secretKey },
      {
        kind: 'member.join',
        author: SUCESSOR,
        authorSeq: plan.records.length + 1,
        hostTs: T0,
        payload: {
          invitePublicKey: Buffer.alloc(32),
          joinProof: Buffer.alloc(64),
          displayName: 'De Novo',
          avatarColor: 0,
          blobsCoreKey: Buffer.alloc(32, 2),
        },
      },
    );
    const r2 = foldRecord(st, outroZeroForm, plan.records.length, newMetrics());
    assert.equal(r2.decision, 'REJECTED');
    assert.equal(novoMembros(st), 1);
  });
});

/**
 * Roster da continuação: só quem está `active`. As linhas em `banned` do lote de bans (R-28)
 * existem no `DS`, mas fora do roster e do `memberCount` — é o que §18.8.1 pede.
 */
function novoMembros(state: DecisionState): number {
  return [...state.members.values()].filter((m) => m.state === 'active').length;
}

// ─── Camada b e arbitragem (L-16) ───────────────────────────────────────────────────────

const ORIGEM_FACTS = {
  communityIdHex: 'aa'.repeat(32),
  successorKeysHex: [SUCESSOR.publicKey.toString('hex'), 'bb'.repeat(32), OUTRO.publicKey.toString('hex')],
  lastHostTs: 1_000_000,
};

function claimDe(author: { readonly publicKey: Buffer }): ContinuationClaim {
  return {
    communityIdHex: 'cc'.repeat(32),
    originCommunityIdHex: ORIGEM_FACTS.communityIdHex,
    originFinalSeq: 42,
    assumedByHex: author.publicKey.toString('hex'),
  };
}

describe('camada b de R-18 e arbitragem de L-16', () => {
  const ttl = HOST_INACTIVITY_MS;

  it('não-sucedor, grace period aberto e origem encerrada recusam', () => {
    const agora = ORIGEM_FACTS.lastHostTs + ttl + 1;
    assert.equal(evaluateLayerB({ claim: claimDe(keypairFromSeed('estranho')), origin: ORIGEM_FACTS, ttlMs: ttl, now: agora }).ok, false);
    const dentro = evaluateLayerB({ claim: claimDe(SUCESSOR), origin: ORIGEM_FACTS, ttlMs: ttl, now: ORIGEM_FACTS.lastHostTs + ttl - 1 });
    assert.deepEqual(dentro, { ok: false, reason: 'grace-period' });
    const encerrada = evaluateLayerB({
      claim: claimDe(SUCESSOR),
      origin: { ...ORIGEM_FACTS, endedAt: ORIGEM_FACTS.lastHostTs },
      ttlMs: ttl,
      now: agora,
    });
    assert.deepEqual(encerrada, { ok: false, reason: 'origin-ended' });
  });

  it('prioridade vem da ordem da lista; escopo divergente é mismatch', () => {
    const agora = ORIGEM_FACTS.lastHostTs + ttl + 1;
    const p1 = evaluateLayerB({ claim: claimDe(SUCESSOR), origin: ORIGEM_FACTS, ttlMs: ttl, now: agora });
    const p3 = evaluateLayerB({ claim: claimDe(OUTRO), origin: ORIGEM_FACTS, ttlMs: ttl, now: agora });
    assert.deepEqual(p1, { ok: true, priorityIndex: 0 });
    assert.deepEqual(p3, { ok: true, priorityIndex: 2 });
    const outroEscopo = evaluateLayerB({
      claim: { ...claimDe(SUCESSOR), originCommunityIdHex: 'ff'.repeat(32) },
      origin: ORIGEM_FACTS,
      ttlMs: ttl,
      now: agora,
    });
    assert.deepEqual(outroEscopo, { ok: false, reason: 'scope-mismatch' });
  });

  it('L-16: réplica segue a de maior prioridade; as demais ficam órfãs', () => {
    const candidatos = [
      { claim: claimDe(OUTRO), priorityIndex: 2 }, // assumida primeiro
      { claim: claimDe(SUCESSOR), priorityIndex: 0 },
    ];
    const r = chooseContinuation(candidatos);
    assert.notEqual(r, null);
    if (r === null) return;
    assert.equal(r.chosen.claim.assumedByHex, SUCESSOR.publicKey.toString('hex'));
    assert.equal(r.orphans.length, 1);
  });

  it('disposition: com origem válida migra; falha marca disputed SEM migrar; sem origem segue a camada a', () => {
    const agora = ORIGEM_FACTS.lastHostTs + ttl + 1;
    assert.deepEqual(dispositionFor({ claim: claimDe(SUCESSOR), origin: ORIGEM_FACTS, ttlMs: ttl, now: agora }), { migrate: true });
    const invalida = dispositionFor({ claim: claimDe(keypairFromSeed('fora')), origin: ORIGEM_FACTS, ttlMs: ttl, now: agora });
    assert.deepEqual(invalida, { migrate: false, disputed: true, reason: 'not-successor' });
    assert.deepEqual(dispositionFor({ claim: claimDe(SUCESSOR), origin: null, ttlMs: ttl, now: agora }), { migrate: true });
  });
});
