import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  generateInviteSecret,
  inviteCode,
  parseCodeOrLink,
  normalizeInviteCode,
  deriveInviteKeypair,
  deriveInviteSeed,
  deriveInviteTopic,
  deriveInviteTopicHex,
  liveAuthDigest,
  createLiveProof,
  verifyLiveProof,
  joinDigest,
  createJoinProof,
  verifyJoinProof,
  INVITE_SECRET_BYTES,
  PreMemberRateLimiter,
} from '../src/l2/invites/index.ts';

describe('invites helpers — código e derivação (§12.1)', () => {
  it('o código leva o segredo de 10 bytes e a marca da comunidade', () => {
    for (let i = 0; i < 20; i++) {
      const secret = generateInviteSecret();
      assert.equal(secret.length, INVITE_SECRET_BYTES);
      const code = inviteCode(secret, Buffer.alloc(32, 7));
      assert.match(code, /^(?:[0-9A-Z]{4}-){5}[0-9A-Z]{4}$/);
      const recovered = parseCodeOrLink(code);
      assert.ok('secret' in recovered && secret.equals(recovered.secret));
      assert.equal(recovered.marca?.length, 5);
      const curto = parseCodeOrLink(recovered.normalized.slice(0, 16));
      assert.ok('secret' in curto && curto.secret.equals(secret));
      assert.equal(curto.marca, null);
      assert.deepEqual(parseCodeOrLink(code.slice(1)), { error: 'E_MALFORMED' });
    }
  });

  it('decodificação tolera minúsculas, `-` e espaço, e aliases I→1 L→1 O→0 (§15.4)', () => {
    const secret = Buffer.alloc(10, 0xab);
    const code = inviteCode(secret, Buffer.alloc(32, 7));
    const lower = code.toLowerCase();
    const spaced = code.replace(/-/g, ' ');
    assert.deepEqual(parseCodeOrLink(lower), parseCodeOrLink(code));
    assert.deepEqual(parseCodeOrLink(spaced), parseCodeOrLink(code));
    // aliases: troca 1→I→L, 0→O e volta
    const aliased = lower.replace(/1/g, 'I').replace(/0/g, 'O');
    assert.deepEqual(parseCodeOrLink(aliased), parseCodeOrLink(code));
  });

  it('link com esquema extrai o código do último segmento', () => {
    const secret = generateInviteSecret();
    const code = inviteCode(secret, Buffer.alloc(32));
    const codeBare = code.replace(/-/g, '');
    const link = `https://example.com/invite/${codeBare}`;
    const norm = normalizeInviteCode(link);
    assert.equal(norm, codeBare);
    assert.deepEqual(parseCodeOrLink(link), parseCodeOrLink(code));
  });

  it('inviteSeed e keypair são determinísticos do segredo (§12.1)', () => {
    const secret = Buffer.from('0102030405060708090a', 'hex');
    const kp1 = deriveInviteKeypair(secret);
    const kp2 = deriveInviteKeypair(secret);
    assert.ok(kp1.publicKey.equals(kp2.publicKey));
    assert.ok(kp1.secretKey.equals(kp2.secretKey));
    const seed = deriveInviteSeed(secret);
    assert.equal(seed.length, 32);
  });

  it('inviteTopic deriva de invitePk (§12.1)', () => {
    const secret = Buffer.alloc(10, 0x01);
    const { publicKey } = deriveInviteKeypair(secret);
    const topic = deriveInviteTopic(publicKey);
    assert.equal(topic.length, 32);
    assert.equal(deriveInviteTopicHex(publicKey), topic.toString('hex'));
  });

  it('liveProof amarra hostPk + candidatePk + challenge (T-06)', () => {
    const secret = generateInviteSecret();
    const { publicKey: invitePk, secretKey: inviteSk } = deriveInviteKeypair(secret);
    const hostPk = Buffer.alloc(32, 0x02);
    const candPk = Buffer.alloc(32, 0x03);
    const otherCand = Buffer.alloc(32, 0x04);
    const challenge = Buffer.alloc(16, 0x05);
    const proof = createLiveProof(inviteSk, invitePk, hostPk, candPk, challenge);
    assert.ok(verifyLiveProof(invitePk, hostPk, candPk, challenge, proof));
    // mesmo proof não vale para outro candidato (terceiro observando tópico)
    assert.equal(verifyLiveProof(invitePk, hostPk, otherCand, challenge, proof), false);
    // nem para outro host
    const otherHost = Buffer.alloc(32, 0x06);
    assert.equal(verifyLiveProof(invitePk, otherHost, candPk, challenge, proof), false);
    // nem para outro challenge (replay com challenge repetido falha por store, mas cripto tb falha)
    const otherChal = Buffer.alloc(16, 0x07);
    assert.equal(verifyLiveProof(invitePk, hostPk, candPk, otherChal, proof), false);
  });

  it('joinProof amarra communityId + invitePk + candidatePk e é verificável para sempre (§12.4)', () => {
    const secret = generateInviteSecret();
    const { publicKey: invitePk, secretKey: inviteSk } = deriveInviteKeypair(secret);
    const communityId = Buffer.alloc(32, 0x11);
    const candPk = Buffer.alloc(32, 0x22);
    const proof = createJoinProof(inviteSk, communityId, invitePk, candPk);
    assert.ok(verifyJoinProof(communityId, invitePk, candPk, proof));
    assert.equal(verifyJoinProof(Buffer.alloc(32, 0x99), invitePk, candPk, proof), false);
    assert.equal(verifyJoinProof(communityId, invitePk, Buffer.alloc(32, 0x33), proof), false);
    // digest determinístico
    const d1 = joinDigest(communityId, invitePk, candPk);
    const d2 = joinDigest(communityId, invitePk, candPk);
    assert.ok(d1.equals(d2));
    const live = liveAuthDigest(invitePk, Buffer.alloc(32, 0x02), candPk, Buffer.alloc(16, 0x05));
    assert.ok(!d1.equals(live));
  });

  it('§12.6 — recusa pela /24 não consome a cota individual do par ("quadro limitado não existe")', () => {
    const lim = new PreMemberRateLimiter({ perPeerMax: 5, perSubnetMax: 2 });
    // A sub-rede satura com dois pares distintos.
    assert.equal(lim.check('a'.repeat(64), '10.0.0.1', 1000).allowed, true);
    assert.equal(lim.check('b'.repeat(64), '10.0.0.2', 1000).allowed, true);
    // Um terceiro par da mesma /24 é barrado — e o balde DELE não pode ter sido debitado.
    const vizinho = 'c'.repeat(64);
    for (let i = 0; i < 4; i++) assert.equal(lim.check(vizinho, '10.0.0.3', 1000).allowed, false);
    // Fora da sub-rede saturada, o mesmo par ainda tem as 5 tentativas inteiras.
    for (let i = 0; i < 5; i++) {
      assert.equal(lim.check(vizinho, undefined, 1000).allowed, true, `tentativa ${i}`);
    }
    assert.equal(lim.check(vizinho, undefined, 1000).allowed, false, 'aí sim, teto do par');
  });
});
