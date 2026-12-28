// O que a pessoa ainda não leu (§6.15). Os números são deste computador, e não da comunidade: ficam no `manifest.db`. Saem
// sempre de uma contagem no banco, nunca de um acumulador, e por isso não se perdem nem contam duas vezes.
//
// A marca de leitura é uma mensagem, e não uma posição: enquanto a ordem não se confirma, o que foi lido pode mudar de
// lugar. E o que entra antes da marca, escrito por quem estava longe, também conta: fica anotado até a pessoa ler.
//
// O que havia na comunidade antes de a pessoa entrar não é novidade para ela: a primeira marca é a última mensagem de lá.
import type { ManifestDb } from '../l0/manifest/index.ts';
import type { ViewDb } from '../l0/view/index.ts';
import type { Mudanca } from '../l1/projector/index.ts';
import type { Comunidade, Evento } from './comunidade.ts';
import type { Comunidades } from './comunidades.ts';

export type OpcoesDasNaoLidas = {
  readonly comunidades: Comunidades;
  readonly manifest: ManifestDb;
  readonly view: ViewDb;
  readonly emite: (communityId: string, ev: Evento) => void;
};

/** Uma mensagem atrás da outra não pede uma contagem para cada: elas se juntam. */
const JUNTA_MS = 250;
/** E uma contagem que custou caro espera mais até a próxima. */
const FOLGA = 8;
/** A tela não mostra um número maior que este. */
export const NAO_LIDAS_MAX = 1_000;
/** O que pode mudar o que conta em qualquer canal: quem foi banido, os meus cargos, um canal apagado. */
const MEXEM_EM_TUDO: ReadonlySet<string> = new Set(['members.changed', 'roles.changed', 'structure.changed']);

type Onde = { readonly coluna: 'channel_id' | 'thread_id'; readonly id: string };
type Marca = { readonly lastReadSeq: number; readonly lastReadId: string | null };
type Contagem = { readonly n: number; readonly primeira: number | null; readonly mencoes: number };
type ParaContar = { readonly canais: Set<string>; readonly fios: Set<string>; tudo: boolean; relogio: NodeJS.Timeout | null; espera: number };
type Citada = { readonly seq: number; readonly mentions: string; readonly todos: number };

/** Do que se vê: nem apagada, nem de quem foi banido, nem de um canal que não existe mais. */
const VISTA = 'deleted_at IS NULL AND hidden_by_ban = 0 AND orphaned = 0';

export class NaoLidas {
  readonly #o: OpcoesDasNaoLidas;
  readonly #contar = new Map<string, ParaContar>();

  constructor(o: OpcoesDasNaoLidas) {
    this.#o = o;
    const { comunidades } = o;
    comunidades.on('abriu', (c) => {
      if (c.ordem.carregado) this.#agenda(c, { tudo: true });
      c.ordem.on('carregou', () => { this.#agenda(c, { tudo: true }); });
    });
    comunidades.on('situacao', (c) => { if (c.estado === 'dentro') this.#agenda(c, { tudo: true }); });
    comunidades.on('mudou', (c, m) => { this.#mudou(c, m); });
    // Esta conta já era de lá, e o que falta neste computador ela já leu em outro.
    comunidades.on('retomou', (c) => { this.#leuTudo(c); });
    comunidades.on('fechou', (c) => { const x = this.#contar.get(c.communityId); if (x?.relogio != null) clearTimeout(x.relogio); this.#contar.delete(c.communityId); });
  }

  // ── Quando contar ─────────────────────────────────────────────────────────────────────

  #mudou(c: Comunidade, m: Mudanca): void {
    if (c.estado !== 'dentro') return;
    const canais = new Set<string>();
    let tudo = false;
    for (const ev of m.eventos) {
      const { channelId, fields } = ev.data;
      if (MEXEM_EM_TUDO.has(ev.topic)) tudo = true;
      // Uma reação ou um alfinete não mudam o que falta ler.
      else if (typeof channelId === 'string' && (!Array.isArray(fields) || fields.includes('deletedAt') || fields.includes('content'))) canais.add(channelId);
    }
    this.#anota(c, m);
    this.#agenda(c, { canais, fios: m.novas.flatMap((x) => (x.threadId === null ? [] : [x.threadId])), tudo });
  }
  /** Guarda as que entraram antes do que já foi lido: uma contagem depois da marca não as veria. */
  #anota(c: Comunidade, m: Mudanca): void {
    const marcas = new Map<string, number>();
    const antes = (onde: Onde): number => {
      const nome = `${onde.coluna}${onde.id}`;
      let s = marcas.get(nome);
      if (s === undefined) marcas.set(nome, (s = this.#lugar(c, this.#marca(c, onde))));
      return s;
    };
    const tarde = m.novas.filter((x) => x.seq < antes(x.threadId === null ? { coluna: 'channel_id', id: x.channelId } : { coluna: 'thread_id', id: x.threadId }));
    if (tarde.length > 0) this.#o.manifest.guardaAtrasadas(c.communityId, tarde.map((x) => ({ messageId: x.id, channelId: x.channelId, threadId: x.threadId })));
  }
  #agenda(c: Comunidade, o: { readonly canais?: Iterable<string>; readonly fios?: Iterable<string>; readonly tudo?: boolean }): void {
    let x = this.#contar.get(c.communityId);
    if (x === undefined) this.#contar.set(c.communityId, (x = { canais: new Set(), fios: new Set(), tudo: false, relogio: null, espera: JUNTA_MS }));
    for (const id of o.canais ?? []) x.canais.add(id);
    for (const id of o.fios ?? []) x.fios.add(id);
    x.tudo ||= o.tudo === true;
    if (x.relogio !== null || (x.canais.size === 0 && x.fios.size === 0 && !x.tudo)) return;
    x.relogio = setTimeout(() => { x.relogio = null; this.#conta(c, x); }, x.espera);
    x.relogio.unref();
  }
  #conta(c: Comunidade, x: ParaContar): void {
    if (c.estado === 'entrando') return;
    const { manifest, view } = this.#o;
    const antes = performance.now();
    const { communityId } = c;
    const canais = new Set(x.canais);
    const fios = new Set(x.fios);
    if (x.tudo) {
      for (const r of view.prepare('SELECT id FROM channels WHERE community_id = ? AND deleted_at IS NULL').all(communityId) as { id: string }[]) canais.add(r.id);
      for (const r of view.prepare('SELECT id FROM threads WHERE community_id = ?').all(communityId) as { id: string }[]) fios.add(r.id);
      // Inclui o canal que foi apagado: o número dele tem de voltar a zero.
      for (const r of manifest.listReadStates(communityId)) canais.add(r.channelId);
    }
    // Uma mensagem apagada num fio não diz de qual fio era.
    for (const r of manifest.listThreadReadStates(communityId)) if (r.unreadCount > 0) fios.add(r.threadId);
    x.canais.clear();
    x.fios.clear();
    x.tudo = false;
    const meus = this.#meusCargos(c);
    const tarde = manifest.atrasadas(communityId);
    for (const id of canais) this.#contaCanal(c, id, meus, tarde.filter((t) => t.channelId === id && t.threadId === null).map((t) => t.messageId));
    for (const id of fios) this.#contaFio(c, id, tarde.filter((t) => t.threadId === id).map((t) => t.messageId));
    x.espera = Math.max(JUNTA_MS, FOLGA * (performance.now() - antes));
  }

  // ── Contar ────────────────────────────────────────────────────────────────────────────

  #meusCargos(c: Comunidade): ReadonlySet<string> {
    return new Set([...(c.ds.members.get(c.eu)?.roleIds ?? [])].filter((id) => c.ds.roles.get(id)?.deletedAt === undefined));
  }
  /** Onde a pessoa parou de ler. Na primeira vez, é onde a comunidade estava quando ela entrou. */
  #marca(c: Comunidade, onde: Onde): Marca {
    const { manifest } = this.#o;
    const { communityId } = c;
    const m: Marca = onde.coluna === 'channel_id' ? manifest.getReadState(communityId, onde.id) : manifest.getThreadReadState(communityId, onde.id);
    if (m.lastReadSeq >= 0) return m;
    const eu = this.#o.view.prepare('SELECT joined_at AS desde FROM members WHERE community_id = ? AND identity_key = ?').get(communityId, Buffer.from(c.eu, 'hex')) as { desde: number } | undefined;
    const r = this.#o.view.prepare(`SELECT id, seq FROM messages WHERE community_id = ? AND ${onde.coluna} = ? AND host_ts < ? ORDER BY seq DESC LIMIT 1`).get(communityId, onde.id, eu?.desde ?? 0) as { id: string; seq: number } | undefined;
    return r === undefined ? m : { lastReadId: r.id, lastReadSeq: r.seq };
  }
  /** O lugar da marca na ordem de agora. */
  #lugar(c: Comunidade, m: Marca): number {
    if (m.lastReadId === null) return m.lastReadSeq;
    const r = this.#o.view.prepare('SELECT seq FROM messages WHERE community_id = ? AND id = ?').get(c.communityId, m.lastReadId) as { seq: number } | undefined;
    return r?.seq ?? m.lastReadSeq;
  }
  #quantas(c: Comunidade, onde: Onde, lugar: number, tarde: readonly string[], meus: ReadonlySet<string> | null): Contagem {
    const { communityId } = c;
    const eu = Buffer.from(c.eu, 'hex');
    // A mensagem de onde a thread sai também é dela (R-24), mas não é uma resposta.
    const raiz = onde.coluna === 'thread_id' ? ' AND NOT EXISTS (SELECT 1 FROM threads t WHERE t.community_id = messages.community_id AND t.root_message_id = messages.id)' : '';
    const depois = `community_id = ? AND ${onde.coluna} = ? AND seq > ? AND author_key <> ? AND ${VISTA}${raiz}`;
    const r = this.#o.view.prepare(`SELECT COUNT(*) AS n, MIN(seq) AS primeira FROM (SELECT seq FROM messages WHERE ${depois} ORDER BY seq LIMIT ${NAO_LIDAS_MAX})`).get(communityId, onde.id, lugar, eu) as { n: number; primeira: number | null };
    const colunas = 'seq, mentions, mention_everyone_effective AS todos';
    const antes = tarde.length === 0 ? [] : (this.#o.view.prepare(`SELECT ${colunas} FROM messages WHERE community_id = ? AND seq <= ? AND author_key <> ? AND ${VISTA} AND id IN (SELECT value FROM json_each(?))`).all(communityId, lugar, eu, JSON.stringify(tarde)) as Citada[]);
    const citam = meus === null || r.n === 0 ? [] : (this.#o.view.prepare(`SELECT ${colunas} FROM messages WHERE ${depois} AND mentions <> '[]'`).all(communityId, onde.id, lugar, eu) as Citada[]);
    const aMim = (x: Citada): boolean => meus !== null && citaAlguem(x, c.eu, meus);
    return {
      n: Math.min(NAO_LIDAS_MAX, r.n + antes.length),
      primeira: antes.reduce<number | null>((a, x) => (a === null || x.seq < a ? x.seq : a), r.primeira),
      mencoes: [...antes, ...citam].filter(aMim).length,
    };
  }
  #contaCanal(c: Comunidade, channelId: string, meus: ReadonlySet<string>, tarde: readonly string[]): void {
    const { manifest, emite } = this.#o;
    const { communityId } = c;
    const onde: Onde = { coluna: 'channel_id', id: channelId };
    const antes = manifest.getReadState(communityId, channelId);
    const marca = this.#marca(c, onde);
    const lastReadSeq = this.#lugar(c, marca);
    const { n, primeira, mencoes } = this.#quantas(c, onde, lastReadSeq, tarde, meus);
    if (lastReadSeq === antes.lastReadSeq && marca.lastReadId === antes.lastReadId && primeira === antes.firstUnreadSeq && n === antes.unreadCount && mencoes === antes.pendingMentions) return;
    manifest.setReadState(communityId, channelId, { lastReadSeq, lastReadId: marca.lastReadId, firstUnreadSeq: primeira, unreadCount: n, pendingMentions: mencoes });
    if (primeira === antes.firstUnreadSeq && n === antes.unreadCount && mencoes === antes.pendingMentions) return;
    emite(communityId, { topic: 'unread.changed', data: { communityId, channelId, unreadCount: n, pendingMentions: mencoes, ...(primeira === null ? {} : { firstUnreadSeq: primeira }) } });
  }
  #contaFio(c: Comunidade, threadId: string, tarde: readonly string[]): void {
    const { manifest, emite } = this.#o;
    const { communityId } = c;
    const onde: Onde = { coluna: 'thread_id', id: threadId };
    const antes = manifest.getThreadReadState(communityId, threadId);
    const marca = this.#marca(c, onde);
    const lastReadSeq = this.#lugar(c, marca);
    const { n } = this.#quantas(c, onde, lastReadSeq, tarde, null);
    if (lastReadSeq === antes.lastReadSeq && marca.lastReadId === antes.lastReadId && n === antes.unreadCount) return;
    manifest.setThreadReadState(communityId, threadId, { lastReadSeq, lastReadId: marca.lastReadId, unreadCount: n });
    if (n !== antes.unreadCount) emite(communityId, { topic: 'unread.changed', data: { communityId, threadId, unreadCount: n } });
  }

  // ── Ler ───────────────────────────────────────────────────────────────────────────────

  /** A última mensagem dali passa a ser a marca, e a resposta já é zero. */
  marcarCanalLido(communityId: string, channelId: string): { unreadCount: number; pendingMentions: number } {
    const { manifest, comunidades } = this.#o;
    const c = comunidades.de(communityId);
    if (c === undefined) return { unreadCount: 0, pendingMentions: 0 };
    const antes = manifest.getReadState(communityId, channelId);
    manifest.leuAtrasadas(communityId, { channelId });
    manifest.setReadState(communityId, channelId, { ...antes, ...this.#ultima(c, { coluna: 'channel_id', id: channelId }, antes) });
    this.#contaCanal(c, channelId, this.#meusCargos(c), []);
    const { unreadCount, pendingMentions } = manifest.getReadState(communityId, channelId);
    return { unreadCount, pendingMentions };
  }
  marcarThreadLida(communityId: string, threadId: string): { unreadCount: number } {
    const { manifest, comunidades } = this.#o;
    const c = comunidades.de(communityId);
    if (c === undefined) return { unreadCount: 0 };
    const antes = manifest.getThreadReadState(communityId, threadId);
    manifest.leuAtrasadas(communityId, { threadId });
    manifest.setThreadReadState(communityId, threadId, { ...antes, ...this.#ultima(c, { coluna: 'thread_id', id: threadId }, antes) });
    this.#contaFio(c, threadId, []);
    return { unreadCount: manifest.getThreadReadState(communityId, threadId).unreadCount };
  }
  #ultima(c: Comunidade, onde: Onde, antes: Marca): Marca {
    const r = this.#o.view.prepare(`SELECT id, seq FROM messages WHERE community_id = ? AND ${onde.coluna} = ? ORDER BY seq DESC LIMIT 1`).get(c.communityId, onde.id) as { id: string; seq: number } | undefined;
    return r === undefined ? { lastReadId: antes.lastReadId, lastReadSeq: antes.lastReadSeq } : { lastReadId: r.id, lastReadSeq: r.seq };
  }
  #leuTudo(c: Comunidade): void {
    for (const [id, x] of c.ds.channels) if (x.deletedAt === undefined) this.marcarCanalLido(c.communityId, id);
    for (const r of this.#o.view.prepare('SELECT id FROM threads WHERE community_id = ?').all(c.communityId) as { id: string }[]) this.marcarThreadLida(c.communityId, r.id);
  }
}

/** Esta mensagem me cita: pelo nome, por um cargo meu, ou a todos, quando quem escreveu podia (R-13). */
function citaAlguem(x: Citada, eu: string, meus: ReadonlySet<string>): boolean {
  let lista: unknown;
  try { lista = JSON.parse(x.mentions); } catch { return false; }
  return Array.isArray(lista) && lista.some((q) => q === eu || (q === 'everyone' ? x.todos === 1 : meus.has(q)));
}
