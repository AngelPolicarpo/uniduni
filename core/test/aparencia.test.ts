// §6.4.2 (emenda de 2026-12-08) — cor livre e foto de perfil, como extensão de layout.
//
// O que este arquivo trava:
//   1. **O registro antigo continua legível.** `identity.update`, `role.create`, `role.update` e
//      `dm.profile` ganharam campos no fim (§7.2 regra 1, B38). Um registro escrito antes deles
//      decodifica com os campos ausentes; truncar a forma ORIGINAL continua malformado.
//   2. **A extensão nunca muda uma decisão.** Um binário anterior lê o registro sem ela; se o
//      novo recusasse por causa dela, as duas versões divergiriam sobre o mesmo log.
//   3. **As regras do `fold`.** A cor livre só vale ao lado do campo base, o campo base sem ela
//      a limpa, valor fora da faixa é ignorado; a foto ausente não muda, vazia remove, WebP
//      dentro do teto define, o resto é ignorado. Iguais na comunidade e na conversa direta.
//   4. **O estado sobrevive ao snapshot**, e um snapshot sem os campos continua carregando.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { avatarImageId, decodePayload, encodePayload, KINDS, PAYLOAD_EXTENSIONS } from '../src/l1/opCodec/index.ts';
import { AVATAR_IMAGE_MAX_BYTES, COLOR_RGB_MAX, foldRecord, type DecisionState } from '../src/l1/fold/index.ts';
import { deserializeDs, serializeDs } from '../src/l1/projector/index.ts';
import {
  decodeDmPayload,
  dmAvatarImageId,
  DM_PAYLOAD_EXTENSIONS,
  encodeDmPayload,
} from '../src/l1/dmCodec/index.ts';
import { DM_AVATAR_IMAGE_MAX_BYTES, DM_COLOR_RGB_MAX, dmFoldRecord, type DmState } from '../src/l1/dmFold/index.ts';
import { corteDoEstado, estadoDoCorte, lerCorte, serializarCorte } from '../src/l1/dmProjector/corte.ts';
import { genesis, joinMember, joinProof, keypairFromSeed, makeRecord, T0, type Genesis } from './helpers/world.ts';
import { dmHello, dmRecord, dmWorld, type DmWorld } from './helpers/dm.ts';

/** Um WebP mínimo: o `fold` confere só o cabeçalho RIFF/WEBP e o tamanho. */
function webp(tamanho = 64, semente = 1): Buffer {
  const b = Buffer.alloc(tamanho, semente);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(tamanho - 8, 4);
  b.write('WEBP', 8, 'latin1');
  return b;
}

const hex = (k: { publicKey: Buffer }) => k.publicKey.toString('hex');

describe('§7.2 regra 1 — as extensões novas no fim do payload', () => {
  it('as listas de extensão são as da spec', () => {
    assert.deepEqual(PAYLOAD_EXTENSIONS['identity.update'], ['avatarRgb', 'avatarImage']);
    assert.deepEqual(PAYLOAD_EXTENSIONS['role.create'], ['colorRgb']);
    assert.deepEqual(PAYLOAD_EXTENSIONS['role.update'], ['colorRgb']);
    assert.deepEqual(PAYLOAD_EXTENSIONS['community.update'], ['iconImage']);
    assert.deepEqual(DM_PAYLOAD_EXTENSIONS['dm.profile'], ['avatarRgb', 'avatarImage']);
  });

  it('identity.update escrito antes da extensão decodifica, com os campos ausentes', () => {
    const v = { displayName: 'Ana', avatarColor: 3 };
    const novo = encodePayload('identity.update', v);
    // Os dois últimos bytes são as presenças de `avatarRgb` e `avatarImage`.
    assert.deepEqual(decodePayload('identity.update', novo.subarray(0, novo.length - 2)), v);
    // Só com `avatarRgb` (um escritor intermediário que não existe, mas a regra é por campo).
    assert.deepEqual(decodePayload('identity.update', novo.subarray(0, novo.length - 1)), v);
  });

  it('identity.update com as extensões faz round-trip', () => {
    const v = { avatarColor: 1, avatarRgb: 0x12_34_56, avatarImage: webp() };
    assert.deepEqual(decodePayload('identity.update', encodePayload('identity.update', v)), v);
  });

  it('role.create e role.update antigos decodificam; truncar a forma original é malformado', () => {
    const cria = { name: 'mod', color: 2, permissions: [1], mentionable: false };
    const novo = encodePayload('role.create', cria);
    assert.deepEqual(decodePayload('role.create', novo.subarray(0, novo.length - 1)), cria);
    // Tira a extensão E o `beforeRank`: falta campo original.
    assert.equal(decodePayload('role.create', novo.subarray(0, novo.length - 2)), null);
    const upd = encodePayload('role.update', { roleId: 'r-1', color: 4 });
    assert.deepEqual(decodePayload('role.update', upd.subarray(0, upd.length - 1)), { roleId: 'r-1', color: 4 });
    const comRgb = { ...cria, colorRgb: 0xab_cd_ef };
    assert.deepEqual(decodePayload('role.create', encodePayload('role.create', comRgb)), comRgb);
  });

  it('community.update antigo decodifica; com a imagem faz round-trip (emenda de 2026-12-24)', () => {
    const v = { name: 'Oficina', iconColor: 3 };
    const novo = encodePayload('community.update', v);
    assert.deepEqual(decodePayload('community.update', novo.subarray(0, novo.length - 1)), v);
    // Tira a extensão E a `description`: falta campo original.
    assert.equal(decodePayload('community.update', novo.subarray(0, novo.length - 2)), null);
    const comImagem = { iconColor: 3, iconImage: webp() };
    assert.deepEqual(decodePayload('community.update', encodePayload('community.update', comImagem)), comImagem);
  });

  it('a extensão presente mas cortada no meio é malformada, não ausente', () => {
    const cheio = encodePayload('identity.update', { avatarColor: 1, avatarImage: webp(40) });
    assert.equal(decodePayload('identity.update', cheio.subarray(0, cheio.length - 1)), null);
  });

  it('dm.profile antigo decodifica; com extensão faz round-trip', () => {
    const v = { displayName: 'Bia', avatarColor: 5 };
    const novo = encodeDmPayload('dm.profile', v);
    assert.deepEqual(decodeDmPayload('dm.profile', novo.subarray(0, novo.length - 2)), v);
    const ext = { avatarColor: 2, avatarRgb: 0xff_00_00, avatarImage: webp() };
    assert.deepEqual(decodeDmPayload('dm.profile', encodeDmPayload('dm.profile', ext)), ext);
    const cortado = encodeDmPayload('dm.profile', { avatarColor: 2, avatarImage: webp(40) });
    assert.equal(decodeDmPayload('dm.profile', cortado.subarray(0, cortado.length - 1)), null);
  });

  it('os tetos e o id são os mesmos nos dois codecs', () => {
    assert.equal(COLOR_RGB_MAX, 0xff_ff_ff);
    assert.equal(DM_COLOR_RGB_MAX, COLOR_RGB_MAX);
    assert.equal(AVATAR_IMAGE_MAX_BYTES, 16_384);
    assert.equal(DM_AVATAR_IMAGE_MAX_BYTES, AVATAR_IMAGE_MAX_BYTES);
    const b = webp(100, 7);
    assert.equal(avatarImageId(b), dmAvatarImageId(b));
    assert.match(avatarImageId(b), /^[0-9a-f]{64}$/);
    assert.notEqual(avatarImageId(b), avatarImageId(webp(100, 8)));
  });

  it('KINDS não mudou: extensão não é kind novo', () => {
    assert.equal(KINDS['identity.update'], 29);
    assert.equal(KINDS['role.create'], 20);
    assert.equal(KINDS['role.update'], 21);
  });
});

/** Um `identity.update` de `quem`, com o `DS` avançando. */
function perfil(g: Genesis, quem: { publicKey: Buffer; secretKey: Buffer }, payload: Record<string, unknown>) {
  return g.world.submit({ kind: 'identity.update', author: quem, hostTs: T0 + 200, payload: payload as never });
}

function membro(g: Genesis, quem: { publicKey: Buffer }) {
  return g.world.state.members.get(hex(quem));
}

describe('§6.4.2 — identity.update no fold', () => {
  it('cor livre com a curada grava; a curada sozinha limpa; a livre sozinha é ignorada', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    let r = perfil(g, ana, { avatarColor: 2, avatarRgb: 0x33_66_99 });
    assert.equal(r.decision, 'APPLIED');
    assert.equal(membro(g, ana)?.avatarRgb, 0x33_66_99);
    const patch = r.effects.find((e) => e.t === 'patch' && e.table === 'members');
    assert.ok(patch !== undefined && patch.t === 'patch');
    assert.equal(patch.fields['avatar_rgb'], 0x33_66_99);

    // Sem o campo base, a extensão não tem efeito (e o registro não é recusado).
    r = perfil(g, ana, { avatarRgb: 0x11_11_11 });
    assert.equal(r.decision, 'APPLIED');
    assert.equal(membro(g, ana)?.avatarRgb, 0x33_66_99);

    // A curada sem a livre: quem escolhe cor do catálogo, mesmo num binário anterior.
    r = perfil(g, ana, { avatarColor: 4 });
    assert.equal(r.decision, 'APPLIED');
    assert.equal(membro(g, ana)?.avatarRgb, undefined);
    assert.equal(membro(g, ana)?.avatarColor, 4);
  });

  it('cor livre fora da faixa é ignorada, nunca recusada', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    perfil(g, ana, { avatarColor: 2, avatarRgb: 0x00_00_10 });
    const r = perfil(g, ana, { avatarColor: 3, avatarRgb: COLOR_RGB_MAX + 1 });
    assert.equal(r.decision, 'APPLIED');
    assert.equal(membro(g, ana)?.avatarColor, 3);
    assert.equal(membro(g, ana)?.avatarRgb, undefined, 'fora da faixa vale como ausente: a curada limpa');
  });

  it('a foto: WebP define, vazia remove, o resto é ignorado', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    const foto = webp(300);
    let r = perfil(g, ana, { avatarColor: 1, avatarImage: foto });
    assert.equal(r.decision, 'APPLIED');
    assert.equal(membro(g, ana)?.avatarImageId, avatarImageId(foto));
    const patch = r.effects.find((e) => e.t === 'patch' && e.table === 'members');
    assert.ok(patch !== undefined && patch.t === 'patch');
    assert.deepEqual(patch.fields['avatar_image'], foto);

    // Não-WebP e acima do teto: ignorados, a foto anterior fica.
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    for (const ruim of [png, webp(AVATAR_IMAGE_MAX_BYTES + 1)]) {
      r = perfil(g, ana, { avatarColor: 1, avatarImage: ruim });
      assert.equal(r.decision, 'APPLIED');
      assert.equal(membro(g, ana)?.avatarImageId, avatarImageId(foto));
    }

    // No teto exato, define.
    const noTeto = webp(AVATAR_IMAGE_MAX_BYTES);
    perfil(g, ana, { avatarColor: 1, avatarImage: noTeto });
    assert.equal(membro(g, ana)?.avatarImageId, avatarImageId(noTeto));

    r = perfil(g, ana, { avatarColor: 1, avatarImage: Buffer.alloc(0) });
    assert.equal(r.decision, 'APPLIED');
    assert.equal(membro(g, ana)?.avatarImageId, undefined);
    const remove = r.effects.find((e) => e.t === 'patch' && e.table === 'members');
    assert.ok(remove !== undefined && remove.t === 'patch');
    assert.equal(remove.fields['avatar_image'], null);
    assert.equal(remove.fields['avatar_image_id'], null);
  });

  it('trocar só a cor não toca na foto', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    const foto = webp(80);
    perfil(g, ana, { avatarColor: 1, avatarImage: foto });
    const r = perfil(g, ana, { avatarColor: 5, avatarRgb: 0x10_20_30 });
    const patch = r.effects.find((e) => e.t === 'patch' && e.table === 'members');
    assert.ok(patch !== undefined && patch.t === 'patch');
    assert.equal('avatar_image' in patch.fields, false);
    assert.equal(membro(g, ana)?.avatarImageId, avatarImageId(foto));
  });

  it('cada variante decide igual com e sem a extensão — o que um binário anterior veria', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    const casos: Array<Record<string, unknown>> = [
      {},
      { displayName: 'Ana Nova' },
      { displayName: 'x' }, // curto demais: REJECTED nas duas versões
      { avatarColor: 7 },
      { avatarColor: 9 }, // fora do catálogo: REJECTED nas duas versões
    ];
    const extensoes: Array<Record<string, unknown>> = [
      { avatarRgb: 0 },
      { avatarRgb: COLOR_RGB_MAX },
      { avatarRgb: 0xffff_ffff },
      { avatarImage: Buffer.alloc(0) },
      { avatarImage: webp() },
      { avatarImage: Buffer.from('lixo') },
      { avatarRgb: 0x12, avatarImage: webp(AVATAR_IMAGE_MAX_BYTES + 10) },
    ];
    for (const ext of extensoes) {
      for (const c of casos) {
        const authorSeq = g.world.next(ana);
        const rec = (extra: Record<string, unknown>) =>
          makeRecord(g.world.core, {
            kind: 'identity.update',
            author: ana,
            authorSeq,
            hostTs: T0 + 300,
            payload: { ...c, ...extra } as never,
          });
        const sem = foldRecord(g.world.state, rec({}), g.world.seq);
        const com = foldRecord(g.world.state, rec(ext), g.world.seq);
        assert.equal(com.decision, sem.decision, `${JSON.stringify(c)} com ${Object.keys(ext).join('+')}`);
        assert.equal(com.reason, sem.reason);
      }
    }
  });

  it('quem entra de novo começa sem cor livre nem foto', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    perfil(g, ana, { avatarColor: 1, avatarRgb: 0x40_40_40, avatarImage: webp() });
    assert.equal(g.world.submit({ kind: 'member.leave', author: ana, hostTs: T0 + 400, payload: {} as never }).decision, 'APPLIED');
    // Reentrar exige convite novo (§12.6).
    const convite = keypairFromSeed('invite-ana-de-novo');
    g.world.submit({ kind: 'invite.create', author: g.founder, hostTs: T0 + 500, payload: { invitePublicKey: convite.publicKey } });
    const r = g.world.submit({
      kind: 'member.join',
      author: ana,
      hostTs: T0 + 500,
      payload: {
        invitePublicKey: convite.publicKey,
        joinProof: joinProof(g.world.core.publicKey, convite, ana.publicKey),
        displayName: 'ana',
        avatarColor: 1,
        blobsCoreKey: keypairFromSeed('mb-ana').publicKey,
      },
    });
    assert.equal(r.decision, 'APPLIED', `member.join recusou: ${r.reason}`);
    const linha = r.effects.find((e) => e.t === 'upsert' && e.table === 'members');
    assert.ok(linha !== undefined && linha.t === 'upsert');
    assert.equal(linha.row['avatar_image'], null, 'a linha da view zera a foto de antes da saída');
    assert.equal(membro(g, ana)?.avatarRgb, undefined);
    assert.equal(membro(g, ana)?.avatarImageId, undefined);
  });
});

describe('§6.4.2 — colorRgb de cargo no fold', () => {
  function criarCargo(g: Genesis, payload: Record<string, unknown>): string {
    const seq = g.world.next(g.founder);
    const r = g.world.push(
      makeRecord(g.world.core, {
        kind: 'role.create',
        author: g.founder,
        authorSeq: seq,
        hostTs: T0 + 50,
        payload: { name: 'cargo', color: 1, permissions: [], mentionable: false, ...payload } as never,
      }),
    );
    assert.equal(r.decision, 'APPLIED', `role.create recusou: ${r.reason}`);
    return g.world.id('role', g.founder, seq);
  }

  it('create grava; update com color sem colorRgb limpa; colorRgb sem color é ignorado', () => {
    const g = genesis();
    const id = criarCargo(g, { colorRgb: 0xaa_bb_cc });
    assert.equal(g.world.state.roles.get(id)?.colorRgb, 0xaa_bb_cc);

    let r = g.world.submit({ kind: 'role.update', author: g.founder, hostTs: T0 + 60, payload: { roleId: id, colorRgb: 0x01 } as never });
    assert.equal(r.decision, 'APPLIED');
    assert.equal(g.world.state.roles.get(id)?.colorRgb, 0xaa_bb_cc);

    r = g.world.submit({ kind: 'role.update', author: g.founder, hostTs: T0 + 61, payload: { roleId: id, color: 2, colorRgb: 0x02 } as never });
    assert.equal(g.world.state.roles.get(id)?.colorRgb, 0x02);

    r = g.world.submit({ kind: 'role.update', author: g.founder, hostTs: T0 + 62, payload: { roleId: id, color: 3 } as never });
    assert.equal(r.decision, 'APPLIED');
    assert.equal(g.world.state.roles.get(id)?.colorRgb, undefined);
    assert.equal(g.world.state.roles.get(id)?.color, 3);
  });

  it('fora da faixa: o cargo nasce sem cor livre, sem recusa', () => {
    const g = genesis();
    const id = criarCargo(g, { colorRgb: COLOR_RGB_MAX + 1 });
    assert.equal(g.world.state.roles.get(id)?.colorRgb, undefined);
  });
});

describe('§6.4.2 — a imagem da comunidade no fold (emenda de 2026-12-24)', () => {
  const mudar = (g: Genesis, payload: Record<string, unknown>) =>
    g.world.submit({ kind: 'community.update', author: g.founder, hostTs: T0 + 200, payload: payload as never });
  const camposDe = (r: ReturnType<typeof mudar>) => {
    const p = r.effects.find((e) => e.t === 'patch' && e.table === 'communities');
    assert.ok(p !== undefined && p.t === 'patch');
    return p.fields;
  };

  it('WebP define, ausente não muda, vazia remove; o DS guarda só o id', () => {
    const g = genesis();
    const imagem = webp(200);
    let r = mudar(g, { iconColor: 2, iconImage: imagem });
    assert.equal(r.decision, 'APPLIED');
    assert.equal(g.world.state.community.iconImageId, avatarImageId(imagem));
    assert.deepEqual(camposDe(r)['icon_image'], imagem);
    assert.equal(camposDe(r)['icon_image_id'], avatarImageId(imagem));
    const aviso = r.effects.find((e) => e.t === 'notify' && e.topic === 'community.changed');
    assert.ok(aviso !== undefined && aviso.t === 'notify');
    assert.deepEqual(aviso.data, { fields: ['iconColor', 'iconImage'] });

    r = mudar(g, { name: 'Outro nome' });
    assert.equal(g.world.state.community.iconImageId, avatarImageId(imagem));
    assert.equal('icon_image' in camposDe(r), false);

    r = mudar(g, { iconColor: 2, iconImage: Buffer.alloc(0) });
    assert.equal(r.decision, 'APPLIED');
    assert.equal(g.world.state.community.iconImageId, undefined);
    assert.equal(camposDe(r)['icon_image'], null);
    assert.equal(camposDe(r)['icon_image_id'], null);
  });

  it('fora da forma é ignorada, nunca recusada: a cor ao lado dela vale', () => {
    const g = genesis();
    const imagem = webp(80);
    mudar(g, { iconColor: 1, iconImage: imagem });
    for (const ruim of [Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), webp(AVATAR_IMAGE_MAX_BYTES + 1), Buffer.alloc(4, 1)]) {
      const r = mudar(g, { iconColor: 5, iconImage: ruim });
      assert.equal(r.decision, 'APPLIED');
      assert.equal(g.world.state.community.iconColor, 5);
      assert.equal(g.world.state.community.iconImageId, avatarImageId(imagem));
      assert.equal('icon_image' in camposDe(r), false);
    }
  });

  it('sem `manage_community` ninguém troca a imagem', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    const r = g.world.submit({ kind: 'community.update', author: ana, hostTs: T0 + 200, payload: { iconColor: 1, iconImage: webp() } as never });
    assert.equal(r.decision, 'REJECTED');
    assert.equal(g.world.state.community.iconImageId, undefined);
  });

  it('o snapshot leva o id, e o de antes da emenda continua carregando', () => {
    const g = genesis();
    assert.equal(serializeDs(g.world.state).toString('utf8').includes('iconImageId'), false);
    assert.equal(deserializeDs(serializeDs(g.world.state)).community.iconImageId, undefined);
    const imagem = webp(90);
    mudar(g, { iconColor: 1, iconImage: imagem });
    assert.equal(deserializeDs(serializeDs(g.world.state)).community.iconImageId, avatarImageId(imagem));
  });
});

describe('§10.6 — o snapshot leva a aparência, e o antigo continua carregando', () => {
  it('round-trip com cor livre, foto e cor de cargo', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    const foto = webp(120);
    perfil(g, ana, { avatarColor: 1, avatarRgb: 0x0a_0b_0c, avatarImage: foto });
    g.world.submit({
      kind: 'role.update',
      author: g.founder,
      hostTs: T0 + 210,
      payload: { roleId: g.baseRoleId, color: 2, colorRgb: 0x0d_0e_0f } as never,
    });
    const volta: DecisionState = deserializeDs(serializeDs(g.world.state));
    assert.equal(volta.members.get(hex(ana))?.avatarRgb, 0x0a_0b_0c);
    assert.equal(volta.members.get(hex(ana))?.avatarImageId, avatarImageId(foto));
    assert.equal(volta.roles.get(g.baseRoleId)?.colorRgb, 0x0d_0e_0f);
  });

  it('sem os campos, o snapshot é o de antes', () => {
    const g = genesis();
    const ana = joinMember(g, 'ana');
    const json = JSON.parse(serializeDs(g.world.state).toString('utf8')) as Record<string, unknown>;
    const texto = JSON.stringify(json);
    assert.equal(/avatarRgb|avatarImageId|colorRgb/.test(texto), false);
    const volta = deserializeDs(Buffer.from(texto));
    assert.equal(volta.members.get(hex(ana))?.avatarRgb, undefined);
  });
});

describe('§31.5/§6.4.2 — dm.profile no dmFold', () => {
  function aberta(w: DmWorld): DmState {
    let s = w.state();
    s = dmFoldRecord(s, dmHello(w, w.lo), 'lo', 0, w.ctx).next;
    s = dmFoldRecord(s, dmHello(w, w.hi), 'hi', 0, w.ctx).next;
    return s;
  }

  it('as mesmas regras: cor livre com a base, base sozinha limpa, foto define e remove', () => {
    const w = dmWorld();
    let s = aberta(w);
    const foto = webp(200);
    let r = dmFoldRecord(
      s,
      dmRecord(w, w.lo, { kind: 'dm.profile', authorSeq: 2, ack: 1, payload: { avatarColor: 2, avatarRgb: 0x55_66_77, avatarImage: foto } }),
      'lo',
      1,
      w.ctx,
    );
    assert.equal(r.decision, 'APPLIED');
    s = r.next;
    assert.equal(s.sides.lo.avatarRgb, 0x55_66_77);
    assert.equal(s.sides.lo.avatarImageId, dmAvatarImageId(foto));
    const bytes = r.effects.find((e) => e.t === 'patch' && e.table === 'dm_participants');
    assert.ok(bytes !== undefined && bytes.t === 'patch');
    assert.deepEqual(bytes.fields['avatar_image'], foto);

    r = dmFoldRecord(s, dmRecord(w, w.lo, { kind: 'dm.profile', authorSeq: 3, ack: 1, payload: { avatarColor: 4 } }), 'lo', 2, w.ctx);
    s = r.next;
    assert.equal(s.sides.lo.avatarRgb, undefined);
    assert.equal(s.sides.lo.avatarImageId, dmAvatarImageId(foto), 'a cor não toca na foto');

    r = dmFoldRecord(
      s,
      dmRecord(w, w.lo, { kind: 'dm.profile', authorSeq: 4, ack: 1, payload: { avatarColor: 4, avatarImage: Buffer.alloc(0) } }),
      'lo',
      3,
      w.ctx,
    );
    s = r.next;
    assert.equal(s.sides.lo.avatarImageId, undefined);
  });

  it('cada variante decide igual com e sem a extensão', () => {
    const w = dmWorld();
    const s = aberta(w);
    const casos: Array<Record<string, unknown>> = [{}, { displayName: 'Nome Novo' }, { avatarColor: 3 }, { avatarColor: 99 }];
    const extensoes: Array<Record<string, unknown>> = [
      { avatarRgb: 0x10 },
      { avatarRgb: 0xffff_ffff },
      { avatarImage: webp() },
      { avatarImage: Buffer.alloc(0) },
      { avatarImage: Buffer.from('nao-e-webp') },
    ];
    for (const ext of extensoes) {
      for (const c of casos) {
        const rec = (extra: Record<string, unknown>) =>
          dmRecord(w, w.lo, { kind: 'dm.profile', authorSeq: 2, ack: 1, payload: { ...c, ...extra } as never });
        const sem = dmFoldRecord(s, rec({}), 'lo', 1, w.ctx);
        const com = dmFoldRecord(s, rec(ext), 'lo', 1, w.ctx);
        assert.equal(com.decision, sem.decision, `${JSON.stringify(c)} com ${Object.keys(ext).join('+')}`);
        assert.equal(com.reason, sem.reason);
      }
    }
  });

  it('o corte de §31.19 leva a aparência e lê o corte antigo', () => {
    const w = dmWorld();
    let s = aberta(w);
    const foto = webp(90);
    s = dmFoldRecord(
      s,
      dmRecord(w, w.hi, { kind: 'dm.profile', authorSeq: 2, ack: 1, payload: { avatarColor: 1, avatarRgb: 0x0f_0f_0f, avatarImage: foto } }),
      'hi',
      1,
      w.ctx,
    ).next;
    const id = { conversationId: w.conversationId, conversationKey: w.conversationKey, loKey: w.ctx.loKey, hiKey: w.ctx.hiKey };
    const texto = serializarCorte(corteDoEstado(s, { lo: 1, hi: 2 }));
    const corte = lerCorte(texto);
    assert.ok(corte !== null);
    const volta = estadoDoCorte(corte, id);
    assert.equal(volta.sides.hi.avatarRgb, 0x0f_0f_0f);
    assert.equal(volta.sides.hi.avatarImageId, dmAvatarImageId(foto));

    const antigo = lerCorte(texto.replace(/,?"avatarRgb":\d+/g, '').replace(/,?"avatarImageId":"[0-9a-f]+"/g, ''));
    assert.ok(antigo !== null, 'corte sem os campos novos continua válido');
    assert.equal(estadoDoCorte(antigo, id).sides.hi.avatarRgb, undefined);
  });
});
