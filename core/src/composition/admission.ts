// A entrada por convite, dos dois lados.
//
//   · Quem chega procura o ponto de encontro do convite e pergunta a quem aparecer o que há do outro lado (a prévia). Se
//     a pessoa quiser entrar, a comunidade já abre aqui, e um pedido assinado vai a alguém de dentro. É pela própria
//     comunidade que se descobre que ele valeu: ninguém precisa ser acreditado.
//   · Quem já é de lá responde, e grava o pedido no próprio registro. Quem decide é a regra de todos (R-9). Bastam
//     alguns recebendo por cada convite, e quais são se tira do nome de cada um, sem combinar nada.
//
// Tetos (§12.6): canais por convite, e pedidos por pessoa e por rede, contados antes de ler o que veio (§14.4).
import type { Swarm } from '../l0/swarm/index.ts';
import { computeHandle } from '../l0/identity/index.ts';
import { checkDisplayName } from '../l1/fold/index.ts';
import type { Invite } from '../l1/fold/state.ts';
import { VERSAO_DAS_REGRAS, type Par } from '../l1/ordem/index.ts';
import {
  InviteManager,
  PreMemberRateLimiter,
  createLiveProof,
  deriveInviteKeypair,
  deriveInviteTopicHex,
  isInviteLive,
  lePedido,
  marcaDaComunidade,
  montaPedido,
  parseCodeOrLink,
  type InvitePreview,
} from '../l2/invites/index.ts';
import { RPC_TIMEOUT_PRE_MEMBER_MS, RpcClient } from '../l3/rpcClient/index.ts';
import { RpcServer, type RpcRecusa } from '../l3/rpcServer/index.ts';
import type { ProtomuxTransport } from '../l3/rpcServer/protomux.ts';
import type { Comunidade } from './comunidade.ts';
import type { Comunidades } from './comunidades.ts';
import type { BootIdentityLike } from './segredos.ts';
import type { AdmissionChannelInfo, CommunityTransport } from './transport.ts';

/** Por quanto tempo se pergunta. A tela espera 30 s (§16.1): a resposta tem de sair antes. */
const PERGUNTA_MS = 24_000;
const RESGATE_MS = 27_000;
/**
 * Quando a procura recomeça: a DHT nem sempre acha o anúncio na primeira passada, e quem acabou de receber o convite pode
 * chegar antes de ele estar anunciado.
 */
const REPROCURA_MS = [2_000, 5_000, 10_000, 17_000];
/** Uma resposta ruim só vale se ninguém disser outra coisa neste tempo: quem responde pode estar desatualizado, ou mentindo. */
const OUTROS_MS = 2_500;
/** Quem não responde neste tempo não segura a vez de outro. */
const PASSA_MS = 4_000;
/** Por quanto tempo uma prévia serve, e se mantém por perto quem a deu. */
const PREVIA_VALE_MS = 3 * 60_000;
/** Pedido guardado: de quanto em quanto tempo se tenta de novo, cada vez mais espaçado. */
const INSISTE_MS = 5_000;
const INSISTE_MAX_MS = 60_000;

/** Quantos recebem por cada convite. Quem já recebe só para quando há gente bem mais que bastante. */
const RECEBEM = 8;
const RECEBEM_MAX = 16;
/** Um convite que acabou ainda é atendido por uns poucos, para quem chega saber que ele acabou. */
const RECEBEM_ACABADO = 3;
const ACABADO_MS = 3 * 24 * 60 * 60_000;
/** Por quantos convites um computador recebe, no máximo. */
const CONVITES_MAX = 64;
/** Quem entra ou sai da rede muda quem recebe. Os avisos vêm em bando. */
const JUNTA_MS = 300;
const REVE_MS = 60_000;

/**
 * §12.6 — canal parado por este tempo fecha: a vaga é de quem está no fluxo do convite. Quem lê a prévia já fechou o seu.
 */
export const PREMEMBER_IDLE_MS = 30_000;
/** §20.3 regra 4 — quando vale tentar de novo, para quem encontra o convite cheio de gente. */
export const ORCAMENTO_RETRY_MS = 10_000;
/** O canal que só existe para dizer isso não vive mais que um pedido. */
const RECUSA_VIVE_MS = 10_000;

/** Com estas, o pedido não vai valer nunca. */
const DEFINITIVAS: ReadonlySet<string> = new Set(['E_DUPLICATE', 'E_INVITE_INVALID', 'E_INVITE_EXHAUSTED', 'E_COMMUNITY_ENDED', 'E_BANNED', 'E_LIMIT_EXCEEDED']);

const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');
const unb64 = (v: unknown): Buffer | null => {
  const b = typeof v === 'string' ? Buffer.from(v, 'base64') : null;
  return b === null || b.length === 0 ? null : b;
};
const leJson = (b: Uint8Array): Record<string, unknown> | null => {
  try {
    const x: unknown = JSON.parse(Buffer.from(b).toString('utf8'));
    return typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
const poeJson = (x: unknown): Buffer => Buffer.from(JSON.stringify(x), 'utf8');
const texto = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

/** Quem está mais perto de um convite: os dois nomes são sorteados, e todos fazem a mesma conta. */
const distancia = (id: string, convite: string): number => (Number.parseInt(id.slice(0, 8), 16) ^ Number.parseInt(convite.slice(0, 8), 16)) >>> 0;

/** O canal em que a conversa começa: o primeiro que a comunidade teve, se ainda existe (§15.4). */
export function canalPadraoDe(c: Comunidade): string | null {
  for (const [id] of c.ds.channels) return id;
  return null;
}

/** A prévia veio de alguém que ainda não se conhece: só passa o que tem a forma certa. */
function lePrevia(x: Record<string, unknown>): InvitePreview | null {
  const { status } = x;
  if (status === 'invalid') return { status };
  if (status === 'ended' || status === 'banned' || status === 'used') return { status, communityName: texto(x['communityName'], 200) ?? 'Comunidade' };
  if (status !== 'ok' && status !== 'already-member') return null;
  const c = x['community'] as Record<string, unknown> | undefined;
  const id = texto(c?.['id'], 64);
  const name = texto(c?.['name'], 200);
  const iconColor = c?.['iconColor'];
  const iconEmoji = texto(c?.['iconEmoji'], 64);
  if (id === null || !/^[0-9a-f]{64}$/.test(id) || name === null || !Number.isInteger(iconColor)) return null;
  const community = { id, name, iconColor: iconColor as number, ...(iconEmoji === null ? {} : { iconEmoji }),
    ...(c?.['privateRoom'] === true ? { privateRoom: true as const } : {}) };
  if (status === 'already-member') return { status, community };
  const memberCount = c?.['memberCount'];
  const por = x['invitedBy'] as Record<string, unknown> | undefined;
  const key = texto(por?.['key'], 64);
  const displayName = texto(por?.['displayName'], 200);
  const lastSeq = x['lastSeq'];
  if (!Number.isSafeInteger(memberCount) || (memberCount as number) < 0 || key === null || !/^[0-9a-f]{64}$/.test(key) || displayName === null) return null;
  return {
    status, community: { ...community, memberCount: memberCount as number },
    invitedBy: { key, displayName, handle: computeHandle(Buffer.from(key, 'hex')) },
    ...(Number.isSafeInteger(lastSeq) ? { lastSeq: lastSeq as number } : {}),
  };
}

/** O que a prévia quer dizer para quem tentou entrar assim mesmo (§15.4). */
function codigoDaPrevia(p: InvitePreview): string {
  if (p.status === 'banned') return 'E_BANNED';
  if (p.status === 'ended') return 'E_COMMUNITY_ENDED';
  return p.status === 'unreachable' ? 'E_PEER_UNREACHABLE' : 'E_INVITE_INVALID';
}

type Recusa = { readonly ok: false; readonly code: string; readonly retryAfterMs?: number };
export type ResolveResultado = { readonly ok: true; readonly preview: InvitePreview } | Recusa;
export type RedeemResultado =
  | {
      readonly ok: true;
      readonly communityId: string;
      /** Falta alguém de dentro receber o pedido, que fica guardado: a entrada se completa sozinha. */
      readonly pending: boolean;
      readonly defaultChannelId: string | null;
      readonly seq: number;
    }
  | Recusa;

async function chama(cliente: RpcClient, metodo: string, x: Record<string, unknown>): Promise<{ readonly ok: true; readonly x: Record<string, unknown> } | Recusa> {
  const r = await cliente.call(metodo, poeJson(x), { timeoutMs: RPC_TIMEOUT_PRE_MEMBER_MS });
  if (!r.ok) return { ok: false, code: r.code, ...(r.retryAfterMs === undefined ? {} : { retryAfterMs: r.retryAfterMs }) };
  const corpo = leJson(r.body);
  return corpo === null ? { ok: false, code: 'E_MALFORMED' } : { ok: true, x: corpo };
}

/** Uma resposta. Com `boa`, não se espera por outra. `null`: esta pessoa não disse nada que sirva. */
type Resposta<T> = { readonly boa: boolean; readonly valor: T } | null;

/** Um convite que a pessoa colou. */
type Sessao = {
  readonly invite: { readonly publicKey: Buffer; readonly secretKey: Buffer };
  readonly topicHex: string;
  readonly marca: Buffer | null;
  previa: InvitePreview | null;
  em: number;
};

export type AdmissionServiceDeps = {
  readonly comunidades: Comunidades;
  readonly swarm: Swarm;
  readonly config: {
    readonly preMemberMaxFrameBytes: number;
    readonly inviteRatePerPeer: { readonly max: number; readonly janelaMs: number };
    readonly inviteRatePerSubnet: { readonly max: number; readonly janelaMs: number };
  };
  /** Chama já, se a rede já está de pé, e a cada vez que ela subir. */
  onTransport(cb: (t: CommunityTransport) => void): () => void;
  selfKey(): BootIdentityLike | null;
  par(): Par | null;
  /** Perfil local, para quando o comando não traz um. */
  profile(): { displayName: string; avatarColor: number } | null;
  /** A chave com que esta pessoa anuncia os anexos que mandar na comunidade. */
  chaveDeAnexos(communityId: string): Buffer;
  classificarFalha(erro: unknown): Promise<string | null>;
  emite(communityId: string, ev: { readonly topic: string; readonly data: Readonly<Record<string, unknown>> }): void;
  /** Só nos testes: tudo mais rápido. */
  readonly vezes?: number;
};

export class AdmissionService {
  readonly #d: AdmissionServiceDeps;
  readonly #vezes: number;
  #rede: CommunityTransport | null = null;
  readonly #solta: (() => void)[] = [];
  #parado = false;

  constructor(deps: AdmissionServiceDeps) {
    this.#d = deps; this.#vezes = deps.vezes ?? 1;
    const { inviteRatePerPeer: pessoa, inviteRatePerSubnet: rede } = deps.config;
    this.#limite = new PreMemberRateLimiter({ perPeerMax: pessoa.max, perPeerWindowMs: pessoa.janelaMs, perSubnetMax: rede.max, perSubnetWindowMs: rede.janelaMs });
    const { comunidades } = deps;
    const reve = (): void => { this.#logoReve(); };
    const mudou = (_c: Comunidade, m: { readonly eventos: readonly { readonly topic: string }[] }): void => { if (m.eventos.some((e) => e.topic === 'invites.changed' || e.topic === 'core.reprojecting')) reve(); };
    const abriu = (c: Comunidade): void => {
      c.ordem.recebe = (quem, pedido) => this.#pelaConversa(c, quem, pedido);
      reve();
      this.#insiste(c, 0);
    };
    const situacao = (c: Comunidade): void => { reve(); this.#recomeca(c); };
    comunidades.on('abriu', abriu).on('fechou', reve).on('situacao', situacao).on('membros', reve).on('mudou', mudou);
    this.#solta.push(() => { comunidades.off('abriu', abriu).off('fechou', reve).off('situacao', situacao).off('membros', reve).off('mudou', mudou); });
    const relogio = setInterval(() => { this.sweepInviteTopics(); }, REVE_MS / this.#vezes);
    relogio.unref();
    this.#solta.push(() => { clearInterval(relogio); });
    this.#solta.push(deps.onTransport((t) => {
      this.#rede = t;
      this.#solta.push(t.onAdmissionChannel((info) => (info.role === 'candidate' ? this.#responderam(info) : this.#pediram(info))));
      this.sweepInviteTopics();
      for (const c of comunidades.todas()) this.#insiste(c, 0);
    }));
  }

  // ── Quem chega ────────────────────────────────────────────────────────────────────────

  readonly #sessoes = new Map<string, Sessao>();
  /** Por convite: com quem há canal, e o que se está perguntando. */
  readonly #canais = new Map<string, Map<string, RpcClient>>();
  readonly #perguntas = new Map<string, Set<() => void>>();
  readonly #soltando = new Map<string, NodeJS.Timeout>();

  #le(codeOrLink: string): { readonly ok: true; readonly s: Sessao; readonly eu: BootIdentityLike } | Recusa {
    const x = parseCodeOrLink(codeOrLink);
    if ('error' in x) return { ok: false, code: x.error };
    const eu = this.#d.selfKey();
    if (eu === null) return { ok: false, code: 'E_NO_IDENTITY' };
    let s = this.#sessoes.get(x.normalized);
    if (s === undefined) {
      const invite = deriveInviteKeypair(x.secret);
      s = { invite, topicHex: deriveInviteTopicHex(invite.publicKey), marca: x.marca, previa: null, em: 0 };
      this.#sessoes.set(x.normalized, s);
      if (this.#sessoes.size > 32) this.#sessoes.delete(this.#sessoes.keys().next().value!);
    }
    return { ok: true, s, eu };
  }

  /** `invite.resolve` (§12.3): o que há do outro lado deste convite. */
  async resolve(a: { readonly codeOrLink: string }): Promise<ResolveResultado> {
    const lido = this.#le(a.codeOrLink);
    if (!lido.ok) return lido;
    const { s, eu } = lido;
    const local = this.#previaLocal(s, eu.publicKey.toString('hex'));
    if (local !== null) return { ok: true, preview: local };
    if (s.previa !== null && performance.now() - s.em < PREVIA_VALE_MS) return { ok: true, preview: s.previa };
    const r = await this.#pergunta<ResolveResultado>(s.topicHex, PERGUNTA_MS, 4, async (cliente, de) => {
      const oi = await chama(cliente, 'admissionHello', { v: VERSAO_DAS_REGRAS });
      if (!oi.ok) return ruim(oi);
      const challenge = unb64(oi.x['challenge']);
      if (challenge === null) return null;
      // A prova é feita para esta pessoa e este desafio: quem a ouvisse não a usaria com outra.
      const liveProof = createLiveProof(s.invite.secretKey, s.invite.publicKey, Buffer.from(de, 'hex'), eu.publicKey, challenge);
      const x = await chama(cliente, 'inviteResolve', { liveProof: b64(liveProof), challenge: b64(challenge) });
      if (!x.ok) return ruim(x);
      const preview = lePrevia(x.x);
      if (preview === null) return null;
      // Fala por outra comunidade: o código diz de qual ele é.
      if (s.marca !== null && 'community' in preview && !marcaDaComunidade(Buffer.from(preview.community.id, 'hex')).equals(s.marca)) return null;
      return { boa: preview.status === 'ok', valor: { ok: true, preview } };
    });
    // §12.3 desfecho 6: ninguém respondeu. O convite pode estar bom.
    if (r === null) return { ok: true, preview: { status: 'unreachable' } };
    if (r.ok) { s.previa = r.preview; s.em = performance.now(); }
    return r;
  }

  /** O convite é de uma comunidade que já está aqui: não é preciso perguntar a ninguém. */
  #previaLocal(s: Sessao, eu: string): InvitePreview | null {
    const convite = s.invite.publicKey.toString('hex');
    for (const c of this.#d.comunidades.todas()) {
      const { community, invites, members } = c.ds;
      if (!community.exists || !(invites.has(convite) || (s.marca !== null && marcaDaComunidade(c.key).equals(s.marca)))) continue;
      const estado = c.estado === 'dentro' ? members.get(eu)?.state : undefined;
      if (community.endedAt !== undefined) return { status: 'ended', communityName: community.name };
      if (estado !== 'active') return null;
      return {
        status: 'already-member',
        community: { id: c.communityId, name: community.name, iconColor: community.iconColor,
          ...(community.privateRoom ? { privateRoom: true } : {}),
          ...(community.iconEmoji === undefined ? {} : { iconEmoji: community.iconEmoji }) },
      };
    }
    return null;
  }

  /** `invite.redeem` (§12.4). */
  async redeem(a: { readonly codeOrLink: string; readonly displayName?: string; readonly avatarColor?: number }): Promise<RedeemResultado> {
    const ate = performance.now() + RESGATE_MS;
    const lido = this.#le(a.codeOrLink);
    if (!lido.ok) return lido;
    const { s } = lido;
    const { comunidades } = this.#d;
    const par = this.#d.par();
    if (par === null) return { ok: false, code: 'E_NO_IDENTITY' };
    const perfil = this.#d.profile();
    const displayName = a.displayName ?? perfil?.displayName;
    if (displayName === undefined || !checkDisplayName(displayName).ok) return { ok: false, code: 'E_VALIDATION' };
    const avatarColor = a.avatarColor ?? perfil?.avatarColor ?? 0;
    if (!Number.isInteger(avatarColor) || avatarColor < 0 || avatarColor > 255) return { ok: false, code: 'E_VALIDATION' };

    const r = await this.resolve(a);
    if (!r.ok) return r;
    const { preview } = r;
    if (preview.status !== 'ok' && preview.status !== 'already-member') return { ok: false, code: codigoDaPrevia(preview) };
    const { id: communityId, name, iconColor, iconEmoji } = preview.community;
    const aqui = comunidades.de(communityId);
    if (aqui?.estado === 'dentro') return this.#pronto(aqui);

    this.#respondendo.add(communityId);
    try {
      const c = await comunidades.entra(
        communityId,
        // Já sou de lá, e este computador é que não: não há o que pedir.
        (c) => (preview.status === 'already-member' ? null : montaPedido({
          comunidade: c.key, registro: Buffer.from(c.ordem.writer, 'hex'), par, invite: s.invite, displayName, avatarColor,
          blobsCoreKey: this.#d.chaveDeAnexos(communityId), ts: Math.floor(c.ordem.agora()), ...(preview.lastSeq === undefined ? {} : { ultimo: preview.lastSeq }),
        })),
        { name, iconColor, ...(iconEmoji === undefined ? {} : { iconEmoji }) },
      );
      const resposta = preview.status === 'already-member' ? ('ok' as const) : await Promise.race([this.#tenta(c), dorme(ate - performance.now(), null)]);
      if (resposta !== null && resposta !== 'ok') {
        s.previa = null;
        if (DEFINITIVAS.has(resposta.code)) return resposta;
      }
      // Quem sair e colar o mesmo código tem de ouvir outra coisa.
      if (resposta === 'ok') s.previa = null;
      // Se ninguém recebeu o pedido, esperar não adianta: ele fica guardado.
      if (await comunidades.esperaEntrar(c, resposta === 'ok' ? Math.max(1_000, ate - performance.now()) : 500)) return this.#pronto(c);
      return { ok: true, communityId, pending: true, defaultChannelId: null, seq: 0 };
    } catch (e) {
      return { ok: false, code: (await this.#d.classificarFalha(e).catch(() => null)) ?? (e as { code?: string }).code ?? 'E_INTERNAL' };
    } finally {
      this.#respondendo.delete(communityId);
    }
  }
  #pronto(c: Comunidade): RedeemResultado {
    return { ok: true, communityId: c.communityId, pending: false, defaultChannelId: canalPadraoDe(c), seq: c.seq };
  }

  // ── O pedido guardado ─────────────────────────────────────────────────────────────────

  /** Comunidades cujo pedido a pessoa acabou de fazer, e cuja resposta ela está esperando. */
  readonly #respondendo = new Set<string>();
  readonly #tentando = new Map<string, Promise<'ok' | Recusa | null>>();
  readonly #insistindo = new Map<string, { readonly c: Comunidade; vez: number; timer: NodeJS.Timeout | null }>();

  /** Há um pedido a apresentar? Também depois de entrar, enquanto a entrada não estiver confirmada. */
  #falta(c: Comunidade): boolean { return c.estado === 'entrando' || (c.estado === 'dentro' && c.porConfirmar); }
  /** Apresenta o pedido a alguém de dentro. `null`: ninguém respondeu. Se ele não vai valer nunca, a comunidade é esquecida. */
  #tenta(c: Comunidade): Promise<'ok' | Recusa | null> {
    const { communityId } = c;
    const ja = this.#tentando.get(communityId);
    if (ja !== undefined) return ja;
    const p = (async () => {
      const pedido = unb64(this.#d.comunidades.linha(communityId)?.pedido);
      const lido = pedido === null ? null : lePedido(pedido);
      if (pedido === null || lido === null || !this.#falta(c)) return null;
      // Um por vez: dois gravando o mesmo pedido não faria mal, mas também não ajudaria.
      const r = await this.#pergunta<'ok' | Recusa>(deriveInviteTopicHex(lido.invitePublicKey), PERGUNTA_MS, 1, async (cliente, de) => {
        const x = await chama(cliente, 'inviteRedeem', { pedido: b64(pedido), onde: c.ordem.meuPedido?.onde });
        // Quem já entrou procura alguém que ainda não saiba disso, e só ouve um não de quem é de lá.
        if (c.estado === 'dentro' && (x.ok ? x.x['already'] === true : c.ds.members.get(de)?.state !== 'active')) return null;
        return x.ok ? { boa: true, valor: 'ok' } : ruim(x);
      });
      if (r === null || r === 'ok' || !DEFINITIVAS.has(r.code) || !this.#falta(c) || this.#d.comunidades.meTiraram(c)) return r;
      // Já foi lido, e não valeu: o motivo quem sabe é a cópia daqui.
      const code = r.code === 'E_DUPLICATE' ? (c.ordem.meuPedido?.recusa ?? 'E_INVITE_INVALID') : r.code;
      await this.#d.comunidades.esquece(communityId);
      if (!this.#respondendo.has(communityId)) this.#d.emite(communityId, { topic: 'community.joinFailed', data: { communityId, code } });
      return { ...r, code };
    })().catch(() => null).finally(() => { this.#tentando.delete(communityId); });
    this.#tentando.set(communityId, p);
    return p;
  }
  /** Tenta de novo até entrar: quem pode receber pode só aparecer amanhã. */
  #insiste(c: Comunidade, espera: number): void {
    const { communityId } = c;
    const antes = this.#insistindo.get(communityId);
    if (antes?.c === c && espera === 0) return;
    if (antes !== undefined && antes.c !== c && antes.timer !== null) clearTimeout(antes.timer);
    if (!this.#falta(c) || this.#parado || this.#d.comunidades.de(communityId) !== c) { this.#insistindo.delete(communityId); return; }
    if (this.#rede === null || this.#d.comunidades.linha(communityId)?.pedido == null) return;
    const x = antes?.c === c ? antes : { c, vez: 0, timer: null as NodeJS.Timeout | null };
    this.#insistindo.set(communityId, x);
    x.timer = setTimeout(() => {
      x.timer = null;
      // Quem já entrou só volta a pedir se há quem não saiba disso: quem recebeu o pedido pode ter sumido com ele.
      void (c.estado === 'dentro' && c.ordem.conhecido && !c.ordem.estranho ? Promise.resolve() : this.#tenta(c)).then(() => {
        if (this.#insistindo.get(communityId) !== x) return;
        this.#insiste(c, Math.min(INSISTE_MAX_MS, INSISTE_MS * 2 ** x.vez++) * (0.8 + 0.4 * Math.random()));
      });
    }, espera / this.#vezes);
    x.timer.unref();
  }

  /** Entrei, ou deixei de ter entrado: a espera volta a ser curta. */
  #recomeca(c: Comunidade): void {
    const x = this.#insistindo.get(c.communityId);
    if (x !== undefined && x.timer !== null) clearTimeout(x.timer);
    this.#insistindo.delete(c.communityId);
    this.#insiste(c, c.estado === 'entrando' ? 0 : INSISTE_MS);
  }

  // ── Perguntar a quem recebe ───────────────────────────────────────────────────────────

  /** Pergunta a quem aparecer por este convite, até `juntos` de cada vez, e volta a primeira resposta boa. */
  #pergunta<T>(topicHex: string, ms: number, juntos: number, faz: (cliente: RpcClient, de: string) => Promise<Resposta<T>>): Promise<T | null> {
    const rede = this.#rede;
    if (rede === null || this.#parado) return Promise.resolve(null);
    return new Promise((resolve) => {
      const feitos = new Set<string>();
      let abertos = 0;
      let ruimAte: { readonly valor: T } | null = null;
      const relogios: NodeJS.Timeout[] = [];
      const depois = (x: number, f: () => void): void => { relogios.push(setTimeout(f, x / this.#vezes)); };
      let acabou = false;
      const fim = (v: T | null): void => {
        if (acabou) return;
        acabou = true;
        for (const t of relogios) clearTimeout(t);
        const outras = this.#perguntas.get(topicHex);
        outras?.delete(tenta);
        if (outras?.size === 0) this.#paraDePerguntar(topicHex);
        resolve(v);
      };
      const tenta = (): void => {
        if (acabou) return;
        if (this.#parado) { fim(null); return; }
        for (const [de, cliente] of this.#canais.get(topicHex) ?? []) {
          if (abertos >= juntos) return;
          if (feitos.has(de)) continue;
          feitos.add(de);
          abertos++;
          let contando = true;
          const solta = (): void => { if (contando) { contando = false; abertos--; tenta(); } };
          depois(PASSA_MS, solta);
          void faz(cliente, de).catch(() => null).then((r) => {
            if (acabou) return;
            if (r?.boa === true) { fim(r.valor); return; }
            if (r !== null && ruimAte === null) { ruimAte = { valor: r.valor }; depois(OUTROS_MS, () => { fim(r.valor); }); }
            solta();
          });
        }
      };
      (this.#perguntas.get(topicHex) ?? this.#perguntas.set(topicHex, new Set()).get(topicHex)!).add(tenta);
      clearTimeout(this.#soltando.get(topicHex));
      this.#soltando.delete(topicHex);
      depois(ms, () => { fim(ruimAte?.valor ?? null); });
      for (const x of REPROCURA_MS) if (x < ms) depois(x, () => { feitos.clear(); rede.seekInviteTopic(topicHex, true); tenta(); });
      rede.seekInviteTopic(topicHex, true);
      tenta();
    });
  }
  /** Os canais fecham já, e a vaga fica para outro. Quem respondeu continua por perto: a pessoa pode só estar lendo. */
  #paraDePerguntar(topicHex: string): void {
    this.#perguntas.delete(topicHex);
    this.#rede?.seekInviteTopic(topicHex, false);
    for (const cliente of this.#canais.get(topicHex)?.values() ?? []) this.#fecha.get(cliente)?.();
    this.#canais.delete(topicHex);
    this.#soltando.set(topicHex, setTimeout(() => { this.#soltando.delete(topicHex); this.#rede?.releaseInviteTopic(topicHex); }, PREVIA_VALE_MS / this.#vezes).unref());
  }
  readonly #fecha = new WeakMap<RpcClient, () => void>();
  /** Alguém que recebe por um convite que procuro. */
  #responderam(info: AdmissionChannelInfo): boolean {
    const { topicHex, transport, peerKeyHex: de } = info;
    const perguntas = this.#perguntas.get(topicHex);
    if (perguntas === undefined || this.#parado) return false;
    const cliente = new RpcClient({ protocol: 'admission', transport, role: 'pre-member', maxFrameBytes: this.#d.config.preMemberMaxFrameBytes });
    this.#fecha.set(cliente, () => { transport.close(); });
    const canais = this.#canais.get(topicHex) ?? this.#canais.set(topicHex, new Map()).get(topicHex)!;
    canais.set(de, cliente);
    transport.onDown(() => { if (canais.get(de) === cliente) canais.delete(de); });
    // Só depois de quem abriu o canal acabar de guardá-lo.
    queueMicrotask(() => { for (const tenta of [...perguntas]) tenta(); });
    return true;
  }

  // ── Quem recebe ───────────────────────────────────────────────────────────────────────

  readonly #limite: PreMemberRateLimiter;
  /** Os convites por que este computador recebe agora, pelo ponto de encontro de cada um. */
  #recebo = new Map<string, { readonly c: Comunidade; readonly convite: Buffer }>();
  readonly #gerentes = new WeakMap<Comunidade, InviteManager>();
  /** Quem ocupa uma vaga, por convite (§12.6). */
  readonly #ocupam = new Map<string, Set<string>>();
  #vaiRever: NodeJS.Timeout | null = null;

  #logoReve(): void {
    if (this.#vaiRever !== null || this.#parado) return;
    this.#vaiRever = setTimeout(() => { this.#vaiRever = null; this.sweepInviteTopics(); }, JUNTA_MS / this.#vezes);
    this.#vaiRever.unref();
  }

  /** Revê por quais convites receber. Um que venceu não deixa registro: só o tempo passou. */
  sweepInviteTopics(): void {
    const rede = this.#rede;
    if (rede === null || this.#parado) return;
    const { comunidades, swarm } = this.#d;
    const candidatos: { topicHex: string; c: Comunidade; convite: Buffer; vivo: boolean; em: number }[] = [];
    for (const c of comunidades.todas()) {
      const { ds, eu, ordem } = c;
      if (ds.invites.size === 0 || !this.#possoReceber(c)) continue;
      const online = [...c.gente.presencas().keys()];
      // Quem não quer aparecer só recebe se não houver mais ninguém.
      if (online.length > 0 && !online.includes(eu)) continue;
      const agora = ordem.agora();
      for (const [pk, x] of ds.invites) {
        const vivo = ds.community.endedAt === undefined && isInviteLive(x, agora);
        if (!vivo && agora - fimDo(x, ds.community.endedAt) > ACABADO_MS) continue;
        const convite = Buffer.from(pk, 'hex');
        const topicHex = deriveInviteTopicHex(convite);
        const minha = distancia(eu, pk);
        const naFrente = online.filter((id) => distancia(id, pk) < minha).length;
        const cabem = !vivo ? RECEBEM_ACABADO : this.#recebo.has(topicHex) ? RECEBEM_MAX : RECEBEM;
        if (naFrente < cabem || (vivo && x.createdBy.toString('hex') === eu)) candidatos.push({ topicHex, c, convite, vivo, em: x.createdAt });
      }
    }
    candidatos.sort((a, b) => Number(b.vivo) - Number(a.vivo) || b.em - a.em);
    const novos = new Map(candidatos.slice(0, CONVITES_MAX).map((x) => [x.topicHex, { c: x.c, convite: x.convite }]));
    this.#recebo = novos;
    rede.serveInviteTopics([...novos.keys()]);
    // Enquanto recebo alguém, a porta não se fecha nem a quem foi banido: é por aqui que a pessoa fica sabendo disso.
    swarm.backend?.setPreMemberSurface?.(novos.size > 0 ? () => this.#recebo.size > 0 : null);
  }

  #gerente(c: Comunidade): InviteManager {
    let g = this.#gerentes.get(c);
    if (g === undefined) {
      g = new InviteManager({
        serverPublicKey: Buffer.from(c.eu, 'hex'), estado: () => c.ds, now: () => c.ordem.agora(),
        grava: async (pedido) => {
          try {
            const r = await c.ordem.escreve(pedido);
            return 'recusa' in r ? { ok: false, code: r.recusa.res?.reason ?? 'E_MALFORMED' } : { ok: true };
          } catch {
            return { ok: false, code: 'E_NOT_READY' };
          }
        },
      });
      this.#gerentes.set(c, g);
    }
    return g;
  }

  #possoReceber(c: Comunidade): boolean {
    const { ds, eu, ordem } = c;
    return c.estado === 'dentro' && this.#d.comunidades.naRede(c) && ordem.writable && !ordem.proprio.parado && ds.members.get(eu)?.state === 'active';
  }
  /** Quem já foi recebido por alguém que sumiu mostra o pedido a quem encontra. Passa pelas mesmas conferências. */
  async #pelaConversa(c: Comunidade, quem: string, pedido: Buffer): Promise<boolean> {
    const lido = lePedido(pedido);
    if (this.#parado || lido === null || !this.#possoReceber(c) || !this.#limite.check(quem, this.#rede?.ipDoPar(quem) ?? undefined).allowed) return false;
    return (await this.#gerente(c).redeem(pedido, Buffer.from(quem, 'hex'), lido.invitePublicKey)).ok;
  }

  /** Alguém com um convite por que recebo quer falar. */
  #pediram(info: AdmissionChannelInfo): boolean {
    const alvo = this.#recebo.get(info.topicHex);
    if (alvo === undefined || this.#parado) return false;
    const { transport, topicHex, peerKeyHex } = info;
    const ocupam = this.#ocupam.get(topicHex) ?? this.#ocupam.set(topicHex, new Set()).get(topicHex)!;
    const cheio = !ocupam.has(peerKeyHex) && ocupam.size >= this.#d.swarm.budget.preMemberBudget;
    if (!cheio) ocupam.add(peerKeyHex);
    const servidor = new RpcServer({ protocol: 'admission', transport: this.#comLimite(info), maxFrameBytes: this.#d.config.preMemberMaxFrameBytes, aoFalhar: (e) => { void this.#d.classificarFalha(e).catch(() => {}); } });
    let ocio = setTimeout(() => { transport.close(); }, cheio ? RECUSA_VIVE_MS : PREMEMBER_IDLE_MS).unref();
    transport.onDown(() => {
      clearTimeout(ocio);
      if (!cheio && ocupam.delete(peerKeyHex) && ocupam.size === 0) this.#ocupam.delete(topicHex);
    });
    /** Só um pedido atendido adia o fechamento: o que o limite descarta não existe. */
    const atende = (metodo: string, faz: (x: Record<string, unknown>) => Promise<Buffer | RpcRecusa> | Buffer | RpcRecusa): void => {
      servidor.register(metodo, async (corpo) => {
        if (cheio) {
          // Recusa dita, e não canal que cai: quem chega precisa saber que é só esperar (§20.3 regra 4).
          setImmediate(() => { transport.close(); });
          return { code: 'E_RATE_LIMITED', retryAfterMs: ORCAMENTO_RETRY_MS };
        }
        clearTimeout(ocio);
        ocio = setTimeout(() => { transport.close(); }, PREMEMBER_IDLE_MS).unref();
        const x = leJson(corpo);
        return x === null ? { code: 'E_MALFORMED' } : faz(x);
      });
    };
    const { c, convite } = alvo;
    const quem = Buffer.from(peerKeyHex, 'hex');
    const gerente = this.#gerente(c);
    atende('admissionHello', (x) => (x['v'] === VERSAO_DAS_REGRAS ? poeJson({ v: VERSAO_DAS_REGRAS, challenge: b64(gerente.createChallenge()) }) : { code: 'E_VERSION_UNSUPPORTED' }));
    atende('inviteResolve', (x) => {
      const [liveProof, challenge] = [unb64(x['liveProof']), unb64(x['challenge'])];
      const previa = liveProof === null || challenge === null ? null : gerente.preview({ invitePublicKey: convite, candidatePublicKey: quem, liveProof, challenge });
      if (previa !== null) return poeJson(previa);
      // §12.6 — quem não prova que tem o convite não tenta de novo neste canal.
      setImmediate(() => { transport.close(); });
      return { code: 'E_INVITE_INVALID' };
    });
    atende('inviteRedeem', async (x) => {
      const pedido = unb64(x['pedido']);
      if (pedido === null) return { code: 'E_MALFORMED' };
      const r = await gerente.redeem(pedido, quem, convite);
      if (r.ok) return poeJson({ already: r.already });
      // Outro membro já o gravou, e a ordem ainda não chegou lá: a vaga que daqui parece tomada pode ser desta pessoa.
      const [w, i] = Array.isArray(x['onde']) ? (x['onde'] as unknown[]) : [];
      return { code: typeof w === 'string' && Number.isSafeInteger(i) && c.ordem.aindaPodeValer(w, i as number) ? 'E_NOT_READY' : r.code };
    });
    return true;
  }
  /** O que passa do limite some antes de ser lido (§14.4). */
  #comLimite(info: AdmissionChannelInfo): Pick<ProtomuxTransport, 'send' | 'onFrame' | 'onDown'> {
    const { transport, peerKeyHex, address } = info;
    return {
      send: (quadro) => { transport.send(quadro); },
      onFrame: (cb) => { transport.onFrame((cru) => { if (this.#limite.check(peerKeyHex, address).allowed) cb(cru); }); },
      onDown: (cb) => { transport.onDown(cb); },
    };
  }

  stop(): void {
    if (this.#parado) return;
    this.#parado = true;
    for (const f of this.#solta.splice(0)) f();
    if (this.#vaiRever !== null) clearTimeout(this.#vaiRever);
    for (const x of this.#insistindo.values()) if (x.timer !== null) clearTimeout(x.timer);
    for (const t of this.#soltando.values()) clearTimeout(t);
    this.#insistindo.clear();
    this.#soltando.clear();
    for (const perguntas of [...this.#perguntas.values()]) for (const tenta of [...perguntas]) tenta();
    this.#sessoes.clear();
    this.#recebo.clear();
  }
}

const dorme = <T>(ms: number, v: T): Promise<T> => new Promise((r) => { setTimeout(() => { r(v); }, Math.max(0, ms)).unref(); });

/** Quem não respondeu, ou caiu no meio, não disse nada. O resto é uma resposta. */
function ruim(r: Recusa): { readonly boa: false; readonly valor: Recusa } | null {
  return r.code === 'E_PEER_UNREACHABLE' || r.code === 'E_MALFORMED' || r.code === 'E_NOT_READY' || r.code === 'E_UNKNOWN_COMMAND' ? null : { boa: false, valor: r };
}
/** Desde quando um convite não vale mais, pelo que se sabe. */
const fimDo = (x: Invite, encerrada: number | undefined): number => Math.min(x.revokedAt ?? Infinity, x.expiresAt ?? Infinity, encerrada ?? Infinity) === Infinity
  ? x.createdAt : Math.min(x.revokedAt ?? Infinity, x.expiresAt ?? Infinity, encerrada ?? Infinity);
