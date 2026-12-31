// `invites` — L2. O convite de §12: o que há nele, como quem chega prova que o tem, e como quem já é de lá responde.
//
// Quem recebe é qualquer membro ligado. Ele não decide quem entra: grava o pedido, e a regra de todos confere o
// convite, a validade e quantas vezes ele já foi usado (R-9). O transporte é de quem monta o grafo.
import sodium from 'sodium-native';

import { computeHandle } from '../../l0/identity/index.ts';
import {
  KINDS, OP_VERSION, blake2b256, decodeEnvelope, decodeOp, decodePayload, encodeEnvelope, encodeOp, encodePayload, opSigningHash, verifySignature, type Op,
} from '../../l1/opCodec/index.ts';
import { authorSequenceKey, type DecisionState, type Invite } from '../../l1/fold/index.ts';
import { TAG, vinculo, type Par } from '../../l1/ordem/index.ts';

// ─── Constantes de §12 ────────────────────────────────────────────────────────

export const INVITE_SECRET_BYTES = 10;
export const INVITE_CODE_CHARS = 16;
export const INVITE_CHALLENGE_BYTES = 16;
export const INVITE_MARK_BYTES = 5;
export const INVITE_MARK_CHARS = 8;
export const MAX_ACTIVE_INVITES = 50;

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CROCKFORD_MAP = new Map<string, number>();
for (let i = 0; i < CROCKFORD_ALPHABET.length; i++) CROCKFORD_MAP.set(CROCKFORD_ALPHABET[i]!, i);
// Mapeamento Crockford case-insensitive: I,L → 1, O → 0
const CROCKFORD_ALIAS = new Map<string, string>([
  ['I', '1'],
  ['L', '1'],
  ['O', '0'],
]);

// ─── Código de convite: o segredo, e de que comunidade ele é ─────────────────

/** 10 bytes aleatórios (80 bits). */
export function generateInviteSecret(): Buffer {
  const b = Buffer.alloc(INVITE_SECRET_BYTES);
  sodium.randombytes_buf(b);
  return b;
}

/** Base32 Crockford em grupos de 4. Só serve para tamanhos sem sobra: múltiplos de 5 bytes. */
function crockford(b: Uint8Array): string {
  let out = '';
  let acc = 0;
  let bits = 0;
  for (const byte of b) {
    acc = ((acc << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD_ALPHABET[(acc >>> bits) & 31] as string;
    }
  }
  return (out.match(/.{4}/g) ?? []).join('-');
}
function deCrockford(s: string): Buffer | null {
  let acc = 0;
  let bits = 0;
  const bytes: number[] = [];
  for (const ch of s) {
    const v = CROCKFORD_MAP.get(ch);
    if (v === undefined) return null;
    acc = ((acc << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >>> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

/**
 * A comunidade a que o convite pertence. Vai no fim do código: qualquer pessoa ligada pode responder por ela, e sem
 * isto quem só tem o link poderia responder no lugar e levar quem chega para outra comunidade, com o mesmo nome.
 */
export function marcaDaComunidade(communityId: Uint8Array): Buffer {
  return blake2b256('invite-community/1', communityId as unknown as Buffer).subarray(0, INVITE_MARK_BYTES);
}

/** O código que a pessoa copia: 16 letras do segredo e 8 da comunidade, em grupos de 4. */
export function inviteCode(secret: Uint8Array, communityId: Uint8Array): string {
  if (secret.length !== INVITE_SECRET_BYTES) throw new Error('invite secret deve ter 10 bytes');
  return `${crockford(secret)}-${crockford(marcaDaComunidade(communityId))}`;
}

/**
 * Normaliza código ou link para as letras do código, ou `null` se não é um. Hífen e espaço não contam, maiúscula e
 * minúscula dão no mesmo, e I, L e O valem 1, 1 e 0. A marca da comunidade pode faltar em quem digita à mão.
 */
export function normalizeInviteCode(input: string): string | null {
  const s = input.trim();
  let cleaned = '';
  for (const ch of s.slice(s.lastIndexOf('/') + 1)) {
    if (/[-\s]/.test(ch)) continue;
    const up = ch.toUpperCase();
    cleaned += CROCKFORD_ALIAS.get(up) ?? up;
  }
  if (cleaned.length !== INVITE_CODE_CHARS && cleaned.length !== INVITE_CODE_CHARS + INVITE_MARK_CHARS) return null;
  for (const ch of cleaned) if (!CROCKFORD_MAP.has(ch)) return null;
  return cleaned;
}

/** O que há num código ou link (§15.4). */
export function parseCodeOrLink(input: string): { readonly secret: Buffer; readonly marca: Buffer | null; readonly normalized: string } | { readonly error: 'E_MALFORMED' } {
  const normalized = normalizeInviteCode(input);
  const secret = normalized === null ? null : deCrockford(normalized.slice(0, INVITE_CODE_CHARS));
  if (normalized === null || secret === null) return { error: 'E_MALFORMED' };
  return { secret, normalized, marca: normalized.length > INVITE_CODE_CHARS ? deCrockford(normalized.slice(INVITE_CODE_CHARS)) : null };
}

// ─── Derivação criptográfica — §12.1, §5.2 ────────────────────────────────────

export function deriveInviteSeed(secret: Uint8Array): Buffer {
  return blake2b256('invite-seed/1', secret as unknown as Buffer);
}

export function deriveInviteKeypair(secret: Uint8Array): { publicKey: Buffer; secretKey: Buffer } {
  const seed = deriveInviteSeed(secret);
  const publicKey = Buffer.alloc(sodium.crypto_sign_PUBLICKEYBYTES);
  const secretKey = Buffer.alloc(sodium.crypto_sign_SECRETKEYBYTES);
  sodium.crypto_sign_seed_keypair(publicKey, secretKey, seed);
  return { publicKey, secretKey };
}

export function deriveInviteTopic(invitePublicKey: Uint8Array): Buffer {
  return blake2b256('invite-topic/1', invitePublicKey as unknown as Buffer);
}

/**
 * Convite vivo: nem revogado, nem expirado, nem esgotado — os mesmos três desfechos que o
 * preview de §12.3 recusa como `invalid`. Fica aqui, e não em cada chamador, porque é uma
 * regra de domínio e ela decide **duas** coisas: o que o preview responde e o que quem
 * recebe anuncia na DHT (§22.2 `invite.topicSweep`).
 */
export function isInviteLive(
  invite: { readonly revokedAt?: number; readonly expiresAt?: number; readonly maxUses?: number; readonly uses: number },
  now: number,
): boolean {
  if (invite.revokedAt !== undefined) return false;
  if (invite.expiresAt !== undefined && invite.expiresAt <= now) return false;
  if (invite.maxUses !== undefined && invite.uses >= invite.maxUses) return false;
  return true;
}

export function deriveInviteTopicHex(invitePublicKey: Uint8Array): string {
  return deriveInviteTopic(invitePublicKey).toString('hex');
}

// ─── Provas — §5.2, §12.3, §12.4 ─────────────────────────────────────────────

export function liveAuthDigest(invitePublicKey: Uint8Array, serverPublicKey: Uint8Array, candidatePublicKey: Uint8Array, challenge: Uint8Array): Buffer {
  return blake2b256(
    'invite-auth/1',
    invitePublicKey as unknown as Buffer,
    serverPublicKey as unknown as Buffer,
    candidatePublicKey as unknown as Buffer,
    challenge as unknown as Buffer,
  );
}

export function createLiveProof(inviteSecretKey: Uint8Array, invitePublicKey: Uint8Array, serverPublicKey: Uint8Array, candidatePublicKey: Uint8Array, challenge: Uint8Array): Buffer {
  const digest = liveAuthDigest(invitePublicKey, serverPublicKey, candidatePublicKey, challenge);
  const sig = Buffer.alloc(sodium.crypto_sign_BYTES);
  sodium.crypto_sign_detached(sig, digest, inviteSecretKey as unknown as Buffer);
  return sig;
}

export function verifyLiveProof(
  invitePublicKey: Uint8Array,
  serverPublicKey: Uint8Array,
  candidatePublicKey: Uint8Array,
  challenge: Uint8Array,
  proof: Uint8Array,
): boolean {
  const digest = liveAuthDigest(invitePublicKey, serverPublicKey, candidatePublicKey, challenge);
  return verifySignature(proof as unknown as Buffer, digest, invitePublicKey as unknown as Buffer);
}

export function joinDigest(communityId: Uint8Array, invitePublicKey: Uint8Array, candidatePublicKey: Uint8Array): Buffer {
  return blake2b256(
    'invite-join/1',
    communityId as unknown as Buffer,
    invitePublicKey as unknown as Buffer,
    candidatePublicKey as unknown as Buffer,
  );
}

export function createJoinProof(inviteSecretKey: Uint8Array, communityId: Uint8Array, invitePublicKey: Uint8Array, candidatePublicKey: Uint8Array): Buffer {
  const digest = joinDigest(communityId, invitePublicKey, candidatePublicKey);
  const sig = Buffer.alloc(sodium.crypto_sign_BYTES);
  sodium.crypto_sign_detached(sig, digest, inviteSecretKey as unknown as Buffer);
  return sig;
}

export function verifyJoinProof(
  communityId: Uint8Array,
  invitePublicKey: Uint8Array,
  candidatePublicKey: Uint8Array,
  proof: Uint8Array,
): boolean {
  const digest = joinDigest(communityId, invitePublicKey, candidatePublicKey);
  return verifySignature(proof as unknown as Buffer, digest, invitePublicKey as unknown as Buffer);
}

// ─── O pedido de entrada — §12.4 ─────────────────────────────────────────────

/** entrada (1) | registro (32) | vínculo assinado (64) | envelope do member.join */
const INICIO_DO_ENVELOPE = 97;

/**
 * O que quem chega assina, e alguém de dentro grava por ele: "sou esta pessoa, escrevo neste registro, e tenho o
 * convite". Vale só para esta comunidade, este convite e este registro, e por isso pode ser apresentado de novo a outra
 * pessoa se a primeira não respondeu.
 */
export function montaPedido(a: {
  readonly comunidade: Buffer;
  readonly registro: Buffer;
  readonly par: Par;
  readonly invite: { readonly publicKey: Buffer; readonly secretKey: Buffer };
  readonly displayName: string;
  readonly avatarColor: number;
  readonly blobsCoreKey: Buffer;
  readonly ts: number;
  /** O último número que se sabe que esta pessoa usou aqui. */
  readonly ultimo?: number;
}): Buffer {
  const op = encodeOp({
    v: OP_VERSION, communityId: a.comunidade, kind: KINDS['member.join'], author: a.par.publicKey, sequenceScope: { kind: 'community' },
    // Quem volta já usou números aqui, e não tem mais com o que saber quais: o relógio está à frente de todos.
    authorSeq: Math.max(a.ts, (a.ultimo ?? 0) + 1), ts: a.ts,
    payload: encodePayload('member.join', {
      invitePublicKey: a.invite.publicKey, joinProof: createJoinProof(a.invite.secretKey, a.comunidade, a.invite.publicKey, a.par.publicKey),
      displayName: a.displayName, avatarColor: a.avatarColor, blobsCoreKey: a.blobsCoreKey,
    }),
  });
  return Buffer.concat([Buffer.from([TAG.entrada]), a.registro, a.par.assina(vinculo(a.comunidade, a.registro)), encodeEnvelope({ op, sig: a.par.assina(opSigningHash(op)) })]);
}

/** A ação e o convite que um pedido leva, ou `null` se não é um. Quem confere é a regra. */
export function lePedido(pedido: Buffer): { readonly op: Op; readonly invitePublicKey: Buffer } | null {
  if (pedido.length <= INICIO_DO_ENVELOPE || pedido[0] !== TAG.entrada) return null;
  const env = decodeEnvelope(pedido.subarray(INICIO_DO_ENVELOPE));
  const op = env === null ? null : decodeOp(env.op);
  const p = op === null || op.kind !== KINDS['member.join'] ? null : decodePayload('member.join', op.payload);
  return op === null || p === null ? null : { op, invitePublicKey: p.invitePublicKey };
}

// ─── Preview — 6 desfechos de §12.3 ───────────────────────────────────────────

export type InvitePreviewOk = {
  readonly status: 'ok';
  readonly community: { id: string; name: string; iconEmoji?: string; iconColor: number; memberCount: number; privateRoom?: true };
  readonly invitedBy: { key: string; displayName: string; handle: string };
  /** O último número que esta pessoa já usou aqui, se é alguém que volta. O pedido dela usa um maior. */
  readonly lastSeq?: number;
};
export type InvitePreview =
  | InvitePreviewOk
  | { readonly status: 'banned'; readonly communityName: string }
  | { readonly status: 'already-member'; readonly community: { id: string; name: string; iconEmoji?: string; iconColor: number; privateRoom?: true } }
  | { readonly status: 'invalid' }
  /** Já entrou por este convite uma vez, e saiu: para voltar é preciso outro (R-9). */
  | { readonly status: 'used'; readonly communityName: string }
  | { readonly status: 'ended'; readonly communityName: string }
  | { readonly status: 'unreachable'; readonly hint?: string };

/**
 * Avalia o preview na ordem normativa de §12.3 passo 5, **após** verificar liveProof.
 * `invite === undefined` → `invalid` (revogado/expirado/esgotado tratado aqui).
 * Devolve `InvitePreview` sem vazar contagem/ícone/convidante quando não deve (§12.5).
 */
export function evaluateInvitePreview(args: {
  readonly community: { id: string; name: string; iconEmoji?: string; iconColor: number; memberCount: number; endedAt?: number; privateRoom?: true };
  readonly invite: Invite | undefined;
  readonly createdByMember?: { publicKeyHex: string; displayName: string };
  readonly candidateIsBanned: boolean;
  readonly candidateIsMember: boolean;
  readonly candidateUsedIt: boolean;
  readonly now: number;
}): InvitePreview {
  const { community, invite, candidateIsBanned, candidateIsMember, candidateUsedIt, now } = args;
  // 1. comunidade ended?
  if (community.endedAt !== undefined) return { status: 'ended', communityName: community.name };
  // 2. candidato banido? (sem contagem, sem convidador — §12.5)
  if (candidateIsBanned) return { status: 'banned', communityName: community.name };
  // 3. já é membro?
  const resumo = {
    id: community.id, name: community.name, iconColor: community.iconColor,
    ...(community.iconEmoji !== undefined ? { iconEmoji: community.iconEmoji } : {}),
    ...(community.privateRoom ? { privateRoom: true as const } : {}),
  };
  if (candidateIsMember) return { status: 'already-member', community: resumo };
  // 4. convite revogado/expirado/esgotado → invalid
  if (invite === undefined || !isInviteLive(invite, now)) return { status: 'invalid' };
  if (candidateUsedIt) return { status: 'used', communityName: community.name };
  // 5. ok
  const invitedBy =
    args.createdByMember !== undefined
      ? {
          key: args.createdByMember.publicKeyHex,
          displayName: args.createdByMember.displayName,
          handle: computeHandle(Buffer.from(args.createdByMember.publicKeyHex, 'hex')),
        }
      : {
          key: invite.createdBy.toString('hex'),
          displayName: invite.createdBy.toString('hex').slice(0, 8),
          handle: computeHandle(invite.createdBy),
        };
  return {
    status: 'ok',
    community: { ...resumo, memberCount: community.memberCount },
    invitedBy,
  };
}

// ─── Challenge store — prova viva efêmera ────────────────────────────────────

/** Desafios de uso único: quem repete a resposta de outro não passa. */
export class ChallengeStore {
  readonly #validos = new Map<string, NodeJS.Timeout>();
  readonly #ttlMs: number;

  constructor(ttlMs = 60_000) {
    this.#ttlMs = ttlMs;
  }

  generate(): Buffer {
    const challenge = Buffer.alloc(INVITE_CHALLENGE_BYTES);
    sodium.randombytes_buf(challenge);
    const k = challenge.toString('hex');
    this.#validos.set(k, setTimeout(() => { this.#validos.delete(k); }, this.#ttlMs).unref());
    return challenge;
  }

  /** Falso se já foi usado, venceu ou não saiu daqui. */
  consume(challenge: Buffer): boolean {
    const k = challenge.toString('hex');
    clearTimeout(this.#validos.get(k));
    return this.#validos.delete(k);
  }

  size(): number {
    return this.#validos.size;
  }
}

// ─── Rate limiter pré-membro — §12.6 ──────────────────────────────────────────

export type RateLimitResult = { readonly allowed: true } | { readonly allowed: false; readonly retryAfterMs: number };

/**
 * §12.6 — o prefixo /24 do endereço observado, que é a metade "por rede" do rate limit.
 * IPv4 mapeado em IPv6 (`::ffff:a.b.c.d`) conta como o IPv4 que é; fora de IPv4 vale o
 * endereço inteiro. `undefined` quando o transporte não entregou endereço.
 */
export function prefixoDeRede(address: string | undefined): string | undefined {
  if (address === undefined || address.length === 0) return undefined;
  const ip = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address;
  const partes = ip.split('.');
  return partes.length === 4 ? partes.slice(0, 3).join('.') : ip;
}

/** A cada quantas consultas o limitador esquece as chaves paradas (B17: acumulador sem poda). */
const VARREDURA_A_CADA = 256;

export class PreMemberRateLimiter {
  // por remotePublicKey e por /24
  readonly #perPeer = new Map<string, number[]>();
  readonly #perSubnet = new Map<string, number[]>();
  readonly #peerLimit: number;
  readonly #peerWindowMs: number;
  /** `Infinity` = sem teto por rede — a coluna do par aceito de §31.18 ("—"). */
  readonly #subnetLimit: number;
  readonly #subnetWindowMs: number;
  #consultas = 0;

  constructor(opts: { perPeerMax?: number; perPeerWindowMs?: number; perSubnetMax?: number; perSubnetWindowMs?: number } = {}) {
    this.#peerLimit = opts.perPeerMax ?? 30; // §12.6
    this.#peerWindowMs = opts.perPeerWindowMs ?? 60_000;
    this.#subnetLimit = opts.perSubnetMax ?? 120;
    this.#subnetWindowMs = opts.perSubnetWindowMs ?? 60_000;
  }

  private prune(now: number, arr: number[], windowMs: number): number[] {
    const cutoff = now - windowMs;
    let i = 0;
    while (i < arr.length && (arr[i] as number) < cutoff) i++;
    return i === 0 ? arr : arr.slice(i);
  }

  /**
   * §12.6 (emenda de 2026-08-22): "quadro limitado **não existe para nós**" — os DOIS
   * tetos são avaliados ANTES de qualquer débito. Debitar o balde do par e só depois
   * descobrir que a recusa veio da /24 gastava a cota individual de quem não estourou teto
   * nenhum: um vizinho de sub-rede saturada esgotava o próprio balde sem nunca ser
   * atendido.
   */
  check(peerKeyHex: string, address: string | undefined, now = Date.now()): RateLimitResult {
    const nowMs = now;
    this.#varrerDeVezEmQuando(nowMs);
    // peer
    const peerArr = this.prune(nowMs, this.#perPeer.get(peerKeyHex) ?? [], this.#peerWindowMs);
    if (peerArr.length >= this.#peerLimit) {
      const retryAfterMs = peerArr[0] !== undefined ? this.#peerWindowMs - (nowMs - peerArr[0]) : 1000;
      return { allowed: false, retryAfterMs: Math.max(0, retryAfterMs) };
    }
    // subnet /24 — só quando a coluna tem teto por rede. Sem esta guarda, o par aceito de
    // §31.18 (que não tem) recusaria todo quadro no instante em que o transporte passasse a
    // entregar o endereço: `0 >= 0` (emenda de 2026-12-07).
    const subnet = Number.isFinite(this.#subnetLimit) ? prefixoDeRede(address) : undefined;
    const subArr =
      subnet === undefined ? undefined : this.prune(nowMs, this.#perSubnet.get(subnet) ?? [], this.#subnetWindowMs);
    if (subArr !== undefined && subArr.length >= this.#subnetLimit) {
      const retryAfterMs = subArr[0] !== undefined ? this.#subnetWindowMs - (nowMs - subArr[0]) : 1000;
      return { allowed: false, retryAfterMs: Math.max(0, retryAfterMs) };
    }
    peerArr.push(nowMs);
    this.#perPeer.set(peerKeyHex, peerArr);
    if (subnet !== undefined && subArr !== undefined) {
      subArr.push(nowMs);
      this.#perSubnet.set(subnet, subArr);
    }
    return { allowed: true };
  }

  /** Chaves rastreadas agora — para métrica e teste. */
  get tamanho(): { readonly pares: number; readonly redes: number } {
    return { pares: this.#perPeer.size, redes: this.#perSubnet.size };
  }

  /**
   * Cada par e cada /24 que já falou deixava uma entrada para sempre: a janela só era podada
   * quando a MESMA chave voltava. Um app que fica dias aberto, ou um par que gira identidades
   * (L-8), crescia sem teto. De tempos em tempos sai o que já não tem nada dentro da janela.
   */
  #varrerDeVezEmQuando(now: number): void {
    if (++this.#consultas % VARREDURA_A_CADA !== 0) return;
    for (const [k, arr] of this.#perPeer) {
      const ultimo = arr[arr.length - 1];
      if (ultimo === undefined || ultimo < now - this.#peerWindowMs) this.#perPeer.delete(k);
    }
    for (const [k, arr] of this.#perSubnet) {
      const ultimo = arr[arr.length - 1];
      if (ultimo === undefined || ultimo < now - this.#subnetWindowMs) this.#perSubnet.delete(k);
    }
  }

  reset(): void {
    this.#perPeer.clear();
    this.#perSubnet.clear();
  }
}

// ─── Quem já é de lá responde a quem chega ───────────────────────────────────

export type AdmissionPreviewRequest = {
  readonly invitePublicKey: Buffer;
  /** A identidade que a conexão provou, e não a que o pedido diz. */
  readonly candidatePublicKey: Buffer;
  readonly liveProof: Buffer;
  readonly challenge: Buffer;
};

export type Admissao = { readonly ok: true; readonly already: boolean } | { readonly ok: false; readonly code: string };

export class InviteManager {
  readonly #o: { readonly serverPublicKey: Buffer; readonly estado: () => DecisionState; readonly grava: (pedido: Buffer) => Promise<{ readonly ok: true } | { readonly ok: false; readonly code: string }>; readonly now: () => number };
  readonly #challenges = new ChallengeStore();

  constructor(o: {
    /** Quem responde. A prova de quem chega é feita para esta pessoa, e não serve com outra. */
    readonly serverPublicKey: Buffer;
    readonly estado: () => DecisionState;
    /** Grava o pedido no registro de quem responde, se a regra o aceitar. */
    readonly grava: (pedido: Buffer) => Promise<{ readonly ok: true } | { readonly ok: false; readonly code: string }>;
    readonly now: () => number;
  }) { this.#o = o; }

  createChallenge(): Buffer { return this.#challenges.generate(); }

  /** O que mostrar a quem abriu o convite (§12.3), ou `null` se a pessoa não provou que o tem. */
  preview(req: AdmissionPreviewRequest): InvitePreview | null {
    if (!this.#challenges.consume(req.challenge)) return null;
    if (!verifyLiveProof(req.invitePublicKey, this.#o.serverPublicKey, req.candidatePublicKey, req.challenge, req.liveProof)) return null;
    const ds = this.#o.estado();
    const invite = ds.invites.get(req.invitePublicKey.toString('hex'));
    const candidato = ds.members.get(req.candidatePublicKey.toString('hex'))?.state;
    const { community } = ds;
    const createdBy = invite?.createdBy.toString('hex');
    const criador = createdBy === undefined ? undefined : ds.members.get(createdBy);
    const previa = evaluateInvitePreview({
      community: {
        id: ds.communityId, name: community.name || 'Comunidade', iconColor: community.iconColor,
        memberCount: [...ds.members.values()].filter((m) => m.state === 'active').length,
        ...(community.privateRoom ? { privateRoom: true } : {}),
        ...(community.iconEmoji === undefined ? {} : { iconEmoji: community.iconEmoji }),
        ...(community.endedAt === undefined ? {} : { endedAt: community.endedAt }),
      },
      invite, candidateIsBanned: candidato === 'banned', candidateIsMember: candidato === 'active',
      candidateUsedIt: ds.joinedByInvite.has(`${req.invitePublicKey.toString('hex')}:${req.candidatePublicKey.toString('hex')}`),
      now: this.#o.now(),
      ...(criador === undefined ? {} : { createdByMember: { publicKeyHex: createdBy!, displayName: criador.displayName } }),
    });
    const lastSeq = ds.lastAuthorSeq.get(authorSequenceKey(req.candidatePublicKey.toString('hex'), { kind: 'community' }));
    return previa.status !== 'ok' || lastSeq === undefined ? previa : { ...previa, lastSeq };
  }

  /**
   * Alguém pede para entrar (§12.4). O pedido prova sozinho que a pessoa tem o convite e que o registro é dela; aqui só
   * se confere que quem o apresenta é ela mesma. Quem já é membro não entra de novo, o que lhe devolveria o cargo de
   * quem chega: só fica sabendo que já é.
   */
  async redeem(pedido: Buffer, candidatePublicKey: Buffer, invitePublicKey: Buffer): Promise<Admissao> {
    const p = lePedido(pedido);
    if (p === null) return { ok: false, code: 'E_MALFORMED' };
    if (!p.op.author.equals(candidatePublicKey)) return { ok: false, code: 'E_AUTHOR_MISMATCH' };
    if (!p.invitePublicKey.equals(invitePublicKey)) return { ok: false, code: 'E_INVITE_INVALID' };
    const ds = this.#o.estado();
    if (ds.community.endedAt !== undefined) return { ok: false, code: 'E_COMMUNITY_ENDED' };
    if (ds.members.get(candidatePublicKey.toString('hex'))?.state === 'active') return { ok: true, already: true };
    const r = await this.#o.grava(pedido);
    if (r.ok) return { ok: true, already: false };
    // Outro membro gravou o mesmo pedido enquanto este esperava a vez.
    return this.#o.estado().members.get(candidatePublicKey.toString('hex'))?.state === 'active' ? { ok: true, already: true } : r;
  }
}
