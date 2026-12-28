// `projector` — leva para o `view.db` o que a ordem decidiu. Só ele escreve ali (§21.1).
//
// A ordem (`l2/consenso`) entrega cada registro já interpretado: o que está confirmado e, por cima, o que ainda é
// provisório. Aqui os efeitos do `fold` viram linhas (§8.4), numa transação por vez. Tudo o que passa do último
// ponto salvo fica anotado no diário (`l0/view/diario.ts`): quando algo entra no meio, o fim é desfeito e refeito
// a partir dali, e quem fecha no meio reabre no ponto.
//
// Não decide nada: não conhece regra nem lê registro. Os avisos (`notify`) saem depois de gravado (§10.7), um por
// alvo, inclusive dos lugares desfeitos: aviso é sinal para reler, nunca a informação (§15.1 regra 5).
import { META_OP_VERSION, type ViewDb, type ViewStatement } from '../../l0/view/index.ts';
import type { EventTopic, FoldResult } from '../fold/index.ts';
import { OP_VERSION } from '../opCodec/index.ts';
import type { Banco, Lugar, Ponto } from '../ordem/index.ts';
import { applyEffect, newStmtCache, type StmtCache } from './apply.ts';
import { DIRETO, PONTO_A_CADA, PONTO_PARADO_MS, REJECTED_LOG_MAX } from './constants.ts';
import { leMensagens, lePonto, salvaPonto } from './ponto.ts';

/** Evento IPC (§15.5) — `communityId` sempre presente. */
export type ProjectedEvent = {
  readonly topic: EventTopic | 'messages.reordered' | 'messages.late' | 'core.reprojecting';
  readonly data: Readonly<Record<string, unknown>>;
};

/** Uma mensagem que apareceu agora: nem estava aqui, nem é uma que só mudou de lugar. */
export type MensagemNova = { readonly id: string; readonly channelId: string; readonly threadId: string | null; readonly seq: number };

/** O que uma sincronização mudou, para quem vive do banco: as não lidas, a tela, os avisos. */
export type Mudanca = {
  readonly eventos: readonly ProjectedEvent[];
  readonly novas: readonly MensagemNova[];
};

export type ProjectorOptions = {
  /** §10.6 — hash do código que interpreta: um ponto salvo por outro não serve. */
  readonly foldBuildId: string;
  readonly now?: () => number;
  readonly pontoACada?: number;
  readonly rejectedLogMax?: number;
  /** Depois de gravado. */
  readonly aoMudar?: (m: Mudanca) => void;
  /** §8.5 — o `fold` lançou: defeito nosso, nunca fluxo de controle. */
  readonly aoPanico?: (seq: number, kind: number | null, erro: string) => void;
  /** Salvar um ponto falhou fora da vez da ordem (disco cheio). Nada se perde: tenta-se outra vez. */
  readonly aoFalhar?: (e: unknown) => void;
};

/**
 * §15.5 — o evento é do lote, não do registro: um por alvo, na posição da primeira ocorrência. Agregar não perde
 * nada, e alivia a janela de `IPC_SUB_WINDOW` no caso que a estoura: um lote inteiro do mesmo canal.
 */
const MERGE_KEY: Readonly<Record<string, readonly string[]>> = {
  'messages.appended': ['channelId'],
  'messages.reordered': ['channelId'],
  'messages.late': ['channelId'],
  'message.updated': ['messageId'],
  'auditLog.changed': [],
  'members.changed': [],
  'roles.changed': [],
  'structure.changed': [],
  'invites.changed': [],
  'community.changed': [],
  'community.ended': [],
};

/** `fromSeq` mínimo, `toSeq` máximo, união das listas, disjunção dos booleanos. */
function mergeData(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const prev = out[k];
    if (k === 'fromSeq' && typeof prev === 'number' && typeof v === 'number') out[k] = Math.min(prev, v);
    else if (k === 'toSeq' && typeof prev === 'number' && typeof v === 'number') out[k] = Math.max(prev, v);
    else if (typeof prev === 'boolean' && typeof v === 'boolean') out[k] = prev || v;
    else if (Array.isArray(prev) && Array.isArray(v)) out[k] = [...new Set([...prev, ...v])];
    else out[k] = v;
  }
  return out;
}

/** Um evento por alvo, preservando a ordem de estreia de cada um. */
export function coalesceBatch(events: readonly ProjectedEvent[]): ProjectedEvent[] {
  const slots: { topic: ProjectedEvent['topic']; data: Record<string, unknown> }[] = [];
  const porAlvo = new Map<string, (typeof slots)[number]>();
  for (const ev of events) {
    const chaves = MERGE_KEY[ev.topic];
    const alvo = chaves === undefined ? null : [ev.topic, ...chaves.map((k) => String(ev.data[k] ?? ''))].join(' ');
    const slot = alvo === null ? undefined : porAlvo.get(alvo);
    if (slot !== undefined) { slot.data = mergeData(slot.data, ev.data); continue; }
    const novo = { topic: ev.topic, data: { ...ev.data } };
    slots.push(novo);
    if (alvo !== null) porAlvo.set(alvo, novo);
  }
  return slots;
}

/** Uma posição da ordem depois do ponto salvo: o resumo da ordem até ela e os avisos que deu. */
type Posto = { readonly rol: Buffer; readonly avisos: readonly ProjectedEvent[] };

export class Projector implements Banco {
  readonly #view: ViewDb;
  readonly #communityId: string;
  readonly #o: ProjectorOptions;
  readonly #stmt: StmtCache = newStmtCache();
  readonly #aCada: number;
  /** A posição do ponto salvo, e o que há no banco depois dela. */
  #base = 0;
  #postos: Posto[] = [];
  /** O último estado confirmado que a ordem entregou, se ainda não é o do ponto salvo. */
  #porSalvar: Ponto | null = null;
  #relogio: ReturnType<typeof setTimeout> | null = null;
  /** Mensagens que já estiveram no banco e foram desfeitas: quando voltarem, não são novidade. */
  readonly #conhecidas = new Set<string>();
  /** Interpretando tudo de novo: até esta posição, nada é novidade. */
  #refazendo = 0;
  #fechado = false;

  constructor(view: ViewDb, communityId: string, o: ProjectorOptions) {
    this.#view = view;
    this.#communityId = communityId;
    this.#o = o;
    this.#aCada = o.pontoACada ?? PONTO_A_CADA;
  }

  /** Quantas posições da ordem o banco tem. */
  get posicoes(): number { return this.#base + this.#postos.length; }

  // ── O que a ordem pede (`Banco`) ──────────────────────────────────────────────────────

  abre(): Ponto | null {
    this.#esqueceMemoria();
    this.#view.metaSet(META_OP_VERSION, String(OP_VERSION));
    const p = lePonto(this.#view, this.#communityId, this.#o.foldBuildId);
    if (p === null) return null;
    for (const id of this.#view.transaction(() => this.#desfaz(p.n))) this.#conhecidas.add(id);
    leMensagens(this.#view, this.#communityId, p.e.ds);
    this.#base = p.n;
    return p;
  }

  zera(total: number): void {
    this.#esqueceMemoria();
    this.#view.purgeCommunityData(this.#communityId);
    this.#refazendo = total;
  }

  volta(n: number): boolean {
    if (n < this.#base) return false;
    if (this.#porSalvar !== null && this.#porSalvar.n > n) this.#porSalvar = null;
    return true;
  }

  sincroniza({ desde, itens, firmes, ponto }: { readonly desde: number; readonly itens: readonly Lugar[]; readonly firmes: number; readonly ponto: Ponto }): void {
    if (this.#fechado) return;
    const k = this.#iguais(desde, itens);
    const fica = desde + k;
    const saem = this.#postos.slice(fica - this.#base);
    const novos = itens.slice(k);
    // Muitos confirmados de uma vez: direto, sem diário, com um ponto salvo no fim. É o que faz abrir uma comunidade grande.
    const diretos = firmes - k >= DIRETO ? firmes - k : 0;
    const salva = diretos > 0 || ponto.n - this.#base >= this.#aCada;

    const lote: Aplicado = { postos: [], mensagens: [], desfeitas: [] };
    if (saem.length > 0 || novos.length > 0 || salva) {
      this.#view.transaction(() => {
        if (saem.length > 0) lote.desfeitas = this.#desfaz(fica);
        try {
          for (const [i, x] of novos.entries()) {
            this.#view.diario.anota(i < diretos ? null : fica + i + 1);
            this.#aplica(x, lote);
            if (i === diretos - 1) this.#gravaPonto(ponto);
          }
        } finally { this.#view.diario.anota(null); }
        if (salva && diretos === 0) this.#gravaPonto(ponto);
      });
    }

    // Só depois de gravado: se a gravação falhou, a memória segue igual ao disco.
    this.#postos.length = fica - this.#base;
    this.#postos.push(...lote.postos);
    if (salva) this.#avancaBase(ponto.n);
    this.#porSalvar = ponto.n > this.#base ? ponto : null;
    this.#marcaParada();
    this.#avisa(saem, lote, itens.length > 0);
  }

  // ── Por dentro ────────────────────────────────────────────────────────────────────────

  #esqueceMemoria(): void {
    if (this.#relogio !== null) { clearTimeout(this.#relogio); this.#relogio = null; }
    this.#base = 0;
    this.#postos = [];
    this.#porSalvar = null;
    this.#refazendo = 0;
    this.#conhecidas.clear();
  }

  /** Quantos dos `itens` o banco já tem, nos mesmos lugares. O resumo de um lugar cobre tudo o que vem antes dele. */
  #iguais(desde: number, itens: readonly Lugar[]): number {
    const de = desde - this.#base;
    if (de < 0 || de > this.#postos.length) throw new Error(`a ordem fala da posição ${desde}, e o banco tem de ${this.#base} a ${this.posicoes}`);
    let [a, b] = [0, Math.min(itens.length, this.#postos.length - de)];
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (itens[m - 1]!.rol.equals(this.#postos[de + m - 1]!.rol)) a = m; else b = m - 1;
    }
    return a;
  }

  #p(sql: string): ViewStatement {
    let s = this.#stmt.get(sql);
    if (s === undefined) this.#stmt.set(sql, (s = this.#view.prepare(sql)));
    return s;
  }

  /** Desfaz o que passa da posição `pos` e devolve as mensagens que saíram. */
  #desfaz(pos: number): string[] {
    const { diario } = this.#view;
    const idDe = this.#p('SELECT id FROM messages WHERE rowid = ?');
    const sairam = diario.nascidas(this.#communityId, pos, 'messages').map((r) => (idDe.get(r) as { id: string } | undefined)?.id).filter((id) => id !== undefined);
    const mexidas = diario.desfaz(this.#communityId, pos, 'messages');
    // O índice de busca não tem gatilho. O que ele guarda de uma mensagem depende só da linha dela.
    const tira = this.#p('DELETE FROM messages_fts WHERE rowid = ?');
    const poe = this.#p('INSERT INTO messages_fts(rowid, content) SELECT rowid, content FROM messages WHERE rowid = ? AND content IS NOT NULL AND deleted_at IS NULL AND orphaned = 0 AND hidden_by_ban = 0');
    for (const r of mexidas) { tira.run(r); poe.run(r); }
    return sairam;
  }

  #aplica({ res, rol }: Lugar, lote: Aplicado): void {
    const avisos: ProjectedEvent[] = [];
    if (res !== null) {
      for (const eff of res.effects) {
        if (eff.t === 'notify') { avisos.push({ topic: eff.topic, data: { communityId: this.#communityId, ...eff.data } }); continue; }
        applyEffect(this.#view, this.#stmt, this.#communityId, eff);
        if (eff.t === 'upsert' && eff.table === 'messages') {
          lote.mensagens.push({ id: String(eff.row['id']), channelId: String(eff.row['channel_id']), threadId: (eff.row['thread_id'] ?? null) as string | null, seq: Number(eff.row['seq']) });
        }
      }
      if (res.decision === 'REJECTED') this.#recusou(res);
      if (res.panico !== undefined) this.#o.aoPanico?.(res.next.interpretedSeq, res.kind ?? null, res.panico);
    }
    lote.postos.push({ rol, avisos });
  }

  /** §10.3 — `rejected_records`, só para diagnóstico. */
  #recusou(res: FoldResult): void {
    this.#p('INSERT INTO rejected_records(community_id, seq, kind, author_key, reason) VALUES (?, ?, ?, ?, ?)')
      .run(this.#communityId, res.next.interpretedSeq, res.kind ?? null, res.author ?? null, res.reason ?? 'E_MALFORMED');
  }

  #gravaPonto(p: Ponto): void {
    this.#view.diario.anota(null);
    this.#view.diario.esquece(this.#communityId, p.n);
    // Só se poda o que não se desfaz mais.
    this.#p('DELETE FROM rejected_records WHERE community_id = ? AND seq <= (SELECT seq FROM rejected_records WHERE community_id = ? AND seq < ? ORDER BY seq DESC LIMIT 1 OFFSET ?)')
      .run(this.#communityId, this.#communityId, p.e.seq, this.#o.rejectedLogMax ?? REJECTED_LOG_MAX);
    salvaPonto(this.#view, this.#communityId, p, this.#o.foldBuildId, (this.#o.now ?? Date.now)());
  }
  #avancaBase(n: number): void {
    this.#postos.splice(0, n - this.#base);
    this.#base = n;
  }

  /** Salva o que já está confirmado. Chamado também ao fechar: abrir fica mais rápido. */
  salva(): void {
    const p = this.#porSalvar;
    if (p === null) return;
    this.#view.transaction(() => { this.#gravaPonto(p); });
    this.#avancaBase(p.n);
    this.#porSalvar = null;
  }
  #marcaParada(): void {
    if (this.#relogio !== null) { clearTimeout(this.#relogio); this.#relogio = null; }
    if (this.#porSalvar === null) return;
    this.#relogio = setTimeout(() => {
      this.#relogio = null;
      try { this.salva(); } catch (e) { this.#o.aoFalhar?.(e); }
    }, PONTO_PARADO_MS);
    this.#relogio.unref();
  }

  #avisa(saem: readonly Posto[], lote: Aplicado, trouxe: boolean): void {
    for (const id of lote.desfeitas) this.#conhecidas.add(id);
    const refazendo = this.#refazendo > 0;
    const novas = lote.mensagens.filter((m) => !this.#conhecidas.delete(m.id) && !refazendo);
    const eventos = [...saem.flatMap((p) => p.avisos), ...lote.postos.flatMap((p) => p.avisos)];
    const desteLado = (topic: ProjectedEvent['topic'], data: Record<string, unknown>): void => { eventos.push({ topic, data: { communityId: this.#communityId, ...data } }); };
    if (saem.length > 0) {
      // O que já estava na tela mudou de lugar: quem tem um trecho aberto relê a partir dali.
      const ultimaVista = new Map<string, number>();
      const ehNova = new Set(novas.map((m) => m.id));
      for (const m of lote.mensagens) if (!ehNova.has(m.id)) ultimaVista.set(m.channelId, m.seq);
      for (const p of saem) for (const a of p.avisos) if (a.topic === 'messages.appended') desteLado('messages.reordered', { channelId: a.data['channelId'], fromSeq: a.data['fromSeq'] });
      // Uma mensagem que entrou antes de outras que a pessoa já via.
      for (const m of novas) if (m.seq < (ultimaVista.get(m.channelId) ?? -1)) desteLado('messages.late', { channelId: m.channelId, messageIds: [m.id] });
    }
    if (refazendo && trouxe) {
      const feito = Math.min(this.posicoes, this.#refazendo);
      desteLado('core.reprojecting', { done: feito, total: this.#refazendo });
      if (feito >= this.#refazendo) this.#refazendo = 0;
    }
    if (eventos.length > 0 || novas.length > 0) this.#o.aoMudar?.({ eventos: coalesceBatch(eventos), novas });
  }

  /** O app vai fechar, ou a comunidade: nada mais se grava depois disto. */
  fecha(): void {
    if (this.#fechado) return;
    try { this.salva(); } catch (e) { this.#o.aoFalhar?.(e); }
    this.#fechado = true;
    if (this.#relogio !== null) { clearTimeout(this.#relogio); this.#relogio = null; }
  }
}

type Aplicado = { readonly postos: Posto[]; readonly mensagens: MensagemNova[]; desfeitas: string[] };

export { DIRETO, PONTO_A_CADA, PONTO_PARADO_MS, REJECTED_LOG_MAX } from './constants.ts';
export { deBlob, emBlob, leMensagens, lePonto, salvaPonto } from './ponto.ts';
export { applyEffect } from './apply.ts';
