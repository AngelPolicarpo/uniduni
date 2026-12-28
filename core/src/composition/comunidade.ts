// Uma comunidade aberta neste computador: a ordem de todos, o banco de onde a tela lê, o que eu escrevo, quem está
// ligado e as salas de voz. Aqui essas partes se conhecem. Nenhuma regra nasce aqui.
import fs from 'node:fs/promises';
import path from 'node:path';
import Corestore from 'corestore';
import type Protomux from 'protomux';
import { bancoDe } from '../l0/corestore/loja.ts';
import type { EstadoDaComunidade, ManifestDb } from '../l0/manifest/index.ts';
import type { ViewDb } from '../l0/view/index.ts';
import type { DecisionState } from '../l1/fold/index.ts';
import { VERSAO_DAS_REGRAS as VERSAO, resumoDe, type Par } from '../l1/ordem/index.ts';
import { Projector, type Mudanca } from '../l1/projector/index.ts';
import { Ordem, type OpcoesDaOrdem } from '../l2/consenso/index.ts';
import { Escrita } from '../l2/escrita/index.ts';
import { Sala } from '../l2/sala/index.ts';
import { Gente, Viva } from '../l2/viva/index.ts';

/**
 * Como está a ligação com as outras pessoas da comunidade.
 *
 * - `joining`: pedi para entrar, e ninguém que possa me aceitar respondeu ainda;
 * - `opening`: lendo o que está no disco;
 * - `searching`: procurando alguém;
 * - `connected`: há gente ligada;
 * - `alone`: ninguém mais está ligado agora. Dá para ler e escrever: chega quando alguém voltar;
 * - `elsewhere`: esta conta passou a escrever em outro computador;
 * - `incompatible`: quem está ligado usa uma versão mais nova do app, e as duas não se entendem;
 * - `ended`: a comunidade foi encerrada;
 * - `removed`: não faço mais parte dela;
 * - `failed`: o que está no disco não abriu.
 */
export type EstadoDaLigacao = 'joining' | 'opening' | 'searching' | 'connected' | 'alone' | 'elsewhere' | 'incompatible' | 'ended' | 'removed' | 'failed';
export type Ligacao = {
  readonly status: EstadoDaLigacao;
  /** Com quantas pessoas se fala direto agora. */
  readonly peers: number;
  /** Só enquanto alcança o que os outros já têm. */
  readonly syncing?: { readonly done: number; readonly total: number };
  /** Alguém usa uma versão mais antiga: o que se escreve aqui não chega a essa pessoa. */
  readonly outdatedPeers?: number;
  /** Só em `failed`. */
  readonly reason?: string;
};
export type Evento = { readonly topic: string; readonly data: Readonly<Record<string, unknown>> };

export type OpcoesDaComunidade = {
  /** Onde ficam os registros e a cadeia desta comunidade. */
  readonly dir: string;
  readonly pasta: string;
  /** `null`: ela nasce agora, e a chave é a do meu registro. */
  readonly chave: Buffer | null;
  readonly estado: EstadoDaComunidade;
  readonly par: Par;
  readonly manifest: ManifestDb;
  readonly view: ViewDb;
  readonly foldBuildId: string;
  /** Muda quando a pasta do app é copiada (`lugar.ts`). */
  readonly lugar?: string;
  readonly rejectedLogMax?: number;
  readonly relogio?: () => number;
  readonly emite: (communityId: string, ev: Evento) => void;
  /** O banco mudou, e quem lê dele já pode ler. */
  readonly aoMudar?: (communityId: string, m: Mudanca) => void;
  /** Com quem estou numa sala de voz. */
  readonly aoMudarSala?: (communityId: string, ids: readonly string[]) => void;
  /** Uma gravação falhou: quem compõe sabe dizer se foi o disco cheio. */
  readonly aoFalhar?: (erro: unknown) => Promise<string | null>;
  readonly diz?: (nivel: 'info' | 'warn' | 'error', texto: string, dado: Readonly<Record<string, unknown>>) => void;
  /** Só nos testes. */
  readonly ordem?: Pick<OpcoesDaOrdem, 'ack' | 'calma' | 'aviso' | 'prazos' | 'cota' | 'ensaio'>;
  readonly vezes?: number;
};

/** Sem ninguém por este tempo, deixa de ser "procurando" e passa a ser "sozinho". */
const PROCURA_MS = 25_000;
/** O andamento muda a cada corte: a tela não precisa de tantos. */
const DIZ_A_CADA_MS = 400;
const CONFIRMOU_A_CADA_MS = 1_000;
/** Daqui em diante o relógio do computador está errado, e não só um pouco diferente. */
export const RELOGIO_ERRADO_MS = 2 * 60_000;

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
/** Onde os membros se encontram na rede. Quem só conhece este nome não chega à chave da comunidade. */
export const topicoDaComunidade = (chave: Uint8Array): Buffer => resumoDe('topico-da-comunidade/1', chave);

export class Comunidade {
  readonly communityId: string;
  readonly pasta: string;
  readonly topicoHex: string;
  readonly store: Corestore;
  readonly ordem: Ordem;
  readonly projector: Projector;
  readonly escrita: Escrita;
  readonly viva: Viva;
  readonly gente: Gente;
  readonly sala: Sala;
  /** O que o manifesto diz: quem a muda é quem cuida do conjunto (`comunidades.ts`). */
  estado: EstadoDaComunidade;
  readonly #o: OpcoesDaComunidade;
  readonly #vezes: number;
  #semNinguemDesde = performance.now();
  #dita = '';
  #dizendo: NodeJS.Timeout | null = null;
  #dizendoEm = 0;
  #ditaEm = -Infinity;
  #confirmou: NodeJS.Timeout | null = null;
  #confirmado = -1;
  #desvioDito = 0;
  #fechando: Promise<void> | null = null;

  /** Só volta com a comunidade já ligável. O estado pode ainda estar sendo refeito: ver `ordem.carregado`. */
  static async abre(o: OpcoesDaComunidade): Promise<Comunidade> {
    await fs.mkdir(o.dir, { recursive: true });
    // Uma pasta só dos registros: a cadeia mora ao lado.
    const store = new Corestore(bancoDe(path.join(o.dir, 'registros'), 'mensagens'));
    let projector: Projector | null = null;
    const falhou = (erro: unknown): void => { void o.aoFalhar?.(erro).catch(() => null); };
    const ordem = new Ordem(store, {
      ...o.ordem,
      par: o.par, chave: o.chave, cadeia: path.join(o.dir, 'cadeia.db'),
      ...(o.lugar === undefined ? {} : { lugar: o.lugar }),
      ...(o.relogio === undefined ? {} : { relogio: o.relogio }),
      banco: (chave) => {
        const id = hex(chave);
        return (projector = new Projector(o.view, id, {
          foldBuildId: o.foldBuildId,
          ...(o.relogio === undefined ? {} : { now: o.relogio }),
          ...(o.rejectedLogMax === undefined ? {} : { rejectedLogMax: o.rejectedLogMax }),
          aoMudar: (m) => { for (const ev of m.eventos) o.emite(id, ev); o.aoMudar?.(id, m); },
          aoPanico: (seq, kind, erro) => { o.diz?.('error', 'a regra falhou', { communityId: id, seq, ...(kind === null ? {} : { kind }), msg: erro }); },
          aoFalhar: falhou,
        }));
      },
      aoErrar: (onde, erro) => { o.diz?.('warn', onde, { ...(o.chave === null ? {} : { communityId: hex(o.chave) }), code: (erro as { code?: string }).code ?? 'E_INTERNAL', msg: erro.message }); falhou(erro); },
    });
    try {
      await ordem.ready();
      return new Comunidade(o, store, ordem, projector!);
    } catch (e) {
      await ordem.close().catch(() => {});
      (projector as Projector | null)?.fecha();
      await store.close().catch(() => {});
      throw e;
    }
  }

  private constructor(o: OpcoesDaComunidade, store: Corestore, ordem: Ordem, projector: Projector) {
    this.#o = o; this.#vezes = o.vezes ?? 1;
    this.store = store; this.ordem = ordem; this.projector = projector;
    this.pasta = o.pasta; this.estado = o.estado;
    const communityId = (this.communityId = ordem.chave);
    this.topicoHex = hex(topicoDaComunidade(ordem.key));
    const emite = (topic: string, dado: Readonly<Record<string, unknown>>): void => { if (this.#fechando === null) o.emite(communityId, { topic, data: { communityId, ...dado } }); };
    const agora = (): number => ordem.agora();
    this.viva = new Viva({ chave: ordem.key, par: o.par, agora, aceita: (id) => this.ds.members.get(id)?.state === 'active', ...(o.vezes === undefined ? {} : { vezes: o.vezes }) });
    this.gente = new Gente({ viva: this.viva, emite, ...(o.vezes === undefined ? {} : { vezes: o.vezes }) });
    this.sala = new Sala({
      chave: ordem.key, communityId, viva: this.viva, agora, emite, estado: () => this.ds,
      aoMudar: (ids) => { o.aoMudarSala?.(communityId, ids); },
      ...(o.vezes === undefined ? {} : { vezes: o.vezes }),
    });
    this.escrita = new Escrita({
      ordem, communityId, par: o.par, manifest: o.manifest,
      aoMudar: (ev) => { if (this.#fechando === null) o.emite(communityId, ev); },
      ...(o.aoFalhar === undefined ? {} : { aoFalhar: o.aoFalhar }),
    });
    ordem.on('membros', () => { this.viva.reve(); });
    ordem.on('update', () => { this.sala.reve(); this.reveLigacao(); });
    ordem.on('corte', () => { this.#dizConfirmado(emite); });
    for (const ev of ['carregou', 'vizinhos', 'parado', 'versao', 'fora', 'despediu'] as const) ordem.on(ev, () => { this.reveLigacao(); });
    ordem.on('relogio', (desvio: number) => { this.#dizRelogio(emite, desvio); });
    this.reveLigacao();
  }

  get key(): Buffer { return this.ordem.key; }
  /** Quem sou eu aqui. */
  get eu(): string { return this.ordem.id; }
  /** O estado de agora, com o que ainda não se confirmou. */
  get ds(): DecisionState { return this.ordem.ultimo.ds; }
  /** Quantas ações o estado de agora já conta. */
  get seq(): number { return this.ordem.ultimo.seq; }
  /** Até aqui, a ordem não muda mais. */
  get seqFirme(): number { return this.ordem.firme.seq; }
  /** A minha entrada ainda não está confirmada. Até estar, o pedido fica guardado: quem o gravou pode sumir com ele. */
  get porConfirmar(): boolean { return this.ordem.pedido !== null; }
  /** Quanto o relógio deste computador está adiantado (positivo) ou atrasado, em relação ao dos outros. */
  get relogioAdiantado(): number { return -this.ordem.desvio; }

  // ── Conexões ──────────────────────────────────────────────────────────────────────────

  /** Uma conexão autenticada com alguém. `abre`: há motivo para começar a conversa, mesmo sem ser membro. */
  conexao(mux: Protomux, id: string, abre: boolean): void {
    if (this.#fechando !== null) return;
    this.ordem.conexao(mux, id, abre);
    this.viva.conexao(mux, id);
  }
  desconexao(mux: Protomux): void { this.viva.desconexao(mux); this.ordem.desconexao(mux); }

  // ── Como está a ligação ───────────────────────────────────────────────────────────────

  get ligacao(): Ligacao {
    const { ordem } = this;
    const peers = ordem.conectados.length;
    const outras = [...ordem.vizinhos].map((v) => v.outraVersao).filter((v) => v !== null);
    const velhas = outras.filter((v) => v < VERSAO).length;
    const { feito, total } = ordem.progresso;
    return {
      status: this.#status(peers, outras.some((v) => v > VERSAO)), peers,
      ...(ordem.carregado && ordem.alcancando && total > feito ? { syncing: { done: feito, total } } : {}),
      ...(velhas > 0 ? { outdatedPeers: velhas } : {}),
    };
  }
  #status(peers: number, versaoMaisNova: boolean): EstadoDaLigacao {
    const { ordem } = this;
    if (this.estado === 'fora' || (!this.porConfirmar && ordem.dizemQueSaiu !== null)) return 'removed';
    if (this.ds.community.endedAt !== undefined) return 'ended';
    if (this.estado === 'entrando' || (this.porConfirmar && ordem.estranho && !ordem.conhecido)) return 'joining';
    if (!ordem.carregado) return 'opening';
    if (ordem.proprio.parado) return 'elsewhere';
    if (peers > 0) return 'connected';
    if (versaoMaisNova) return 'incompatible';
    return performance.now() - this.#semNinguemDesde < PROCURA_MS / this.#vezes ? 'searching' : 'alone';
  }
  /** Alguém chegou ou saiu, ou o andamento mudou: a tela fica sabendo, sem uma enxurrada de avisos. */
  reveLigacao(): void {
    if (this.#fechando !== null) return;
    if (this.ordem.conectados.length > 0) this.#semNinguemDesde = Infinity;
    else if (this.#semNinguemDesde === Infinity) this.#semNinguemDesde = performance.now();
    const falta = this.#ditaEm + DIZ_A_CADA_MS / this.#vezes - performance.now();
    if (falta > 0) { this.#revejaEm(falta); return; }
    const x = this.ligacao;
    const texto = JSON.stringify(x);
    if (texto !== this.#dita) {
      this.#dita = texto;
      this.#ditaEm = performance.now();
      this.#o.emite(this.communityId, { topic: 'connection.changed', data: { communityId: this.communityId, ...x } });
    }
    if (x.status === 'searching') this.#revejaEm(Math.max(50, this.#semNinguemDesde + PROCURA_MS / this.#vezes - performance.now() + 20));
  }
  /** Vale a hora mais próxima: a espera de quem procura é longa, e quem chega no meio dela não espera junto. */
  #revejaEm(ms: number): void {
    const quando = performance.now() + ms;
    if (this.#dizendo !== null && this.#dizendoEm <= quando) return;
    clearTimeout(this.#dizendo ?? undefined);
    this.#dizendoEm = quando;
    this.#dizendo = setTimeout(() => { this.#dizendo = null; this.reveLigacao(); }, ms);
    this.#dizendo.unref();
  }
  #dizConfirmado(emite: (topic: string, dado: Record<string, unknown>) => void): void {
    if (this.#confirmou !== null || this.seqFirme === this.#confirmado) return;
    this.#confirmou = setTimeout(() => {
      this.#confirmou = null;
      this.#confirmado = this.seqFirme;
      emite('community.confirmed', { seq: this.seqFirme });
    }, CONFIRMOU_A_CADA_MS / this.#vezes);
    this.#confirmou.unref();
  }
  /** O app já desconta a diferença. Só se avisa quando ela é grande, ou deixou de ser. */
  #dizRelogio(emite: (topic: string, dado: Record<string, unknown>) => void, desvio: number): void {
    const grande = Math.abs(desvio) >= RELOGIO_ERRADO_MS ? -desvio : 0;
    if (Math.abs(grande - this.#desvioDito) < RELOGIO_ERRADO_MS / 2) return;
    this.#desvioDito = grande;
    emite('core.clockSuspect', { skewMs: grande });
  }

  // ── Fechar ────────────────────────────────────────────────────────────────────────────

  /** Espera o que ainda só existe aqui chegar a alguém, no máximo `ms`. Volta o que ficou. */
  async entrega(ms: number): Promise<number> {
    const { ordem } = this;
    const falta = (): number => (ordem.ultimo.escritores.size < 2 ? 0 : Math.max(0, ordem.local.length - ordem.entregue));
    if (ordem.conectados.length === 0) return falta();
    const ate = performance.now() + ms;
    while (falta() > 0 && performance.now() < ate && ordem.conectados.length > 0) {
      await ordem.perguntaEntrega();
      if (falta() > 0) await new Promise((r) => { setTimeout(r, 50); });
    }
    return falta();
  }
  /** Conta a quem está ligado que esta pessoa saiu. Só adianta com as conexões ainda de pé. */
  despede(): void {
    this.sala.fecha();
    this.gente.fecha();
    this.viva.fecha();
  }
  /** De fora para dentro: primeiro quem fala com os outros, por último o disco. */
  fecha(): Promise<void> {
    return (this.#fechando ??= (async () => {
      this.despede();
      for (const t of [this.#dizendo, this.#confirmou]) if (t !== null) clearTimeout(t);
      await this.escrita.fecha().catch(() => {});
      await this.ordem.close().catch(() => {});
      this.projector.fecha();
      await this.store.close().catch(() => {});
    })());
  }
}
