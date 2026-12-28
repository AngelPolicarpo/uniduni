// As comunidades deste computador: quais estão abertas, como se cria, se entra e se sai de uma, e o que acontece
// quando alguém me tira de lá. O que uma comunidade faz por dentro é assunto dela (`comunidade.ts`).
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CommunityRow, EstadoDaComunidade, ManifestDb } from '../l0/manifest/index.ts';
import type { ViewDb } from '../l0/view/index.ts';
import type { Estado, Par } from '../l1/ordem/index.ts';
import type { Mudanca } from '../l1/projector/index.ts';
import type { Recusado } from '../l2/escrita/index.ts';
import { Comunidade, type Evento, type Ligacao, type OpcoesDaComunidade } from './comunidade.ts';

/** O que se sabe de uma comunidade antes de fazer parte dela. */
export type Previa = { readonly name: string; readonly iconColor: number; readonly iconEmoji?: string };
/** Por que não faço mais parte. `unauthorized`: os outros dizem que não sou mais de lá, e a cópia daqui não sabe por quê. */
export type CausaDaSaida = 'banned' | 'kicked' | 'left' | 'unauthorized';

export type OpcoesDasComunidades = Pick<OpcoesDaComunidade, 'foldBuildId' | 'rejectedLogMax' | 'aoFalhar' | 'diz' | 'ordem' | 'vezes'> & {
  /** Dentro dela, cada comunidade tem a própria pasta. */
  readonly dir: string;
  readonly manifest: ManifestDb;
  readonly view: ViewDb;
  readonly par: () => Par | null;
  readonly relogio?: () => number;
  /** Por quantos dias quem foi tirado ainda lê o que tinha. */
  readonly guardaPorDias: number;
  readonly emite: (communityId: string, ev: Evento) => void;
  /** Os anexos abrem, fecham e somem junto com a comunidade. */
  readonly anexos?: { abre(c: Comunidade): Promise<void>; fecha(communityId: string): Promise<void>; apaga(communityId: string): Promise<void> };
};

type Eventos = {
  /** Uma comunidade abriu. Se está em uso na rede, diz `naRede`. */
  abriu: [c: Comunidade];
  fechou: [c: Comunidade];
  /** O banco dela mudou. */
  mudou: [c: Comunidade, m: Mudanca];
  /** Entrou ou saiu alguém. */
  membros: [c: Comunidade];
  /** Passei a fazer parte, saí ou fui tirado. */
  situacao: [c: Comunidade];
  /** Esta conta já era de lá, e este computador passou a ser o dela. */
  retomou: [c: Comunidade];
  /** Com quem estou numa sala de voz dela. */
  sala: [c: Comunidade, ids: readonly string[]];
};

const DIA_MS = 24 * 60 * 60_000;
/** Quem está ligado diz que não sou mais de lá. Só se acredita se a conversa continuar assim por este tempo. */
const DIZEM_MS = 60_000;
/** Se a cópia daqui também diz isso, ou se para eles já está confirmado. */
const JA_SEI_MS = 1_500;
/** De quem acabou de entrar, os outros podem só não saber ainda. O pedido é apresentado de novo, e a resposta vale mais. */
const DIZEM_AO_NOVO_MS = 10 * 60_000;
/** Uma saída que não chega a ninguém por este tempo deixa de ser tentada. */
const SAIDA_MS = 30 * DIA_MS;

const quisSair = (r: CommunityRow): boolean => r.estado === 'fora' && r.removed_reason === 'left';
/** A minha entrada chegou a valer nesta ordem, mesmo que depois eu tenha saído? */
const entrei = (c: Comunidade, e: Estado): boolean => c.ordem.proprio.meus.some((w) => e.escritores.has(w) || e.aposentados.has(w));

export class Comunidades extends EventEmitter<Eventos> {
  readonly #o: OpcoesDasComunidades;
  readonly #abertas = new Map<string, Comunidade>();
  readonly #abrindo = new Map<string, Promise<Comunidade>>();
  readonly #fechando = new Map<string, Promise<void>>();
  /** Entrar, refazer e esquecer fecham, apagam e abrem de novo: um de cada vez, e ninguém abre a mesma no meio disso. */
  readonly #mexendo = new Map<string, Promise<void>>();
  /** Pastas que estão nascendo agora. Ainda não têm linha, e não são restos. */
  readonly #nascendo = new Set<string>();
  /** As que não abriram, e por quê. */
  readonly #falhas = new Map<string, string>();
  readonly #dizem = new Map<string, { readonly desde: number; timer: NodeJS.Timeout }>();
  /** Onde esta conta já estava quando este computador chegou. */
  readonly #jaEram = new Set<string>();
  /** Saídas que ainda não deu para gravar. */
  readonly #saindo = new Set<string>();
  #fechada = false;

  constructor(o: OpcoesDasComunidades) { super(); this.setMaxListeners(0); this.#o = o; }

  #agora(): number { return (this.#o.relogio ?? Date.now)(); }
  /** As abertas, sem as de que a pessoa já saiu e que só esperam a saída chegar aos outros. */
  lista(): Comunidade[] { return this.todas().filter((c) => c.estado !== 'saindo'); }
  todas(): Comunidade[] { return [...this.#abertas.values()]; }
  de(communityId: string): Comunidade | undefined { return this.#abertas.get(communityId); }
  /** O que está guardado sobre ela, aberta ou não. */
  linha(communityId: string): CommunityRow | null { return this.#o.manifest.getCommunity(communityId); }
  /** Ainda se fala com os outros sobre ela? */
  naRede(c: Comunidade): boolean {
    // Se esta conta está em uso noutro computador, os dois disputariam a mesma conexão com cada pessoa. O que falta
    // entregar vai antes.
    return c.estado !== 'fora' && !(c.ordem.proprio.parado && c.ordem.proprio.emDia);
  }
  ligacao(communityId: string): Ligacao | null {
    const falha = this.#falhas.get(communityId);
    if (falha !== undefined) return { status: 'failed', peers: 0, reason: falha };
    return this.#abertas.get(communityId)?.ligacao ?? (this.#abrindo.has(communityId) ? { status: 'opening', peers: 0 } : null);
  }

  // ── Abrir ─────────────────────────────────────────────────────────────────────────────

  /**
   * Abre tudo o que este computador tem, a comunidade que a pessoa vai ver primeiro. Uma que falha não impede as outras.
   * Roda depois de o app já estar na tela: `pronta` passa na frente a que alguém pedir.
   */
  async abreTodas(primeira?: string): Promise<void> {
    await this.#varreOrfas();
    const linhas = this.#o.manifest.listCommunities();
    linhas.sort((a, b) => Number(b.community_id === primeira) - Number(a.community_id === primeira));
    for (const row of linhas) {
      if (this.#fechada) return;
      // De onde a pessoa quis sair não há o que mostrar: o que sobrou é de uma limpeza que não chegou ao fim.
      await (quisSair(row) ? this.esquece(row.community_id) : this.abre(row.community_id)).catch(() => {});
    }
  }
  /** Se a comunidade existe aqui e ainda não abriu, abre agora. `undefined`: não há o que esperar. */
  pronta(communityId: string): Promise<void> | undefined {
    if (this.#fechada) return undefined;
    if (!this.#mexendo.has(communityId)) {
      if (this.#abertas.has(communityId) || this.#falhas.has(communityId)) return undefined;
      const row = this.#o.manifest.getCommunity(communityId);
      if (row === null || quisSair(row)) return undefined;
    }
    return this.abre(communityId).then(() => {}, () => {});
  }
  async #sozinho<T>(nome: string, fn: () => Promise<T>): Promise<T> {
    await this.#sossego(nome);
    let acabou!: () => void;
    this.#mexendo.set(nome, new Promise((r) => { acabou = r; }));
    try { return await fn(); } finally { this.#mexendo.delete(nome); acabou(); }
  }
  async #sossego(nome: string): Promise<void> {
    for (let p = this.#mexendo.get(nome); p !== undefined; p = this.#mexendo.get(nome)) await p;
  }
  /**
   * Fecha, esquece o que o banco tinha dela e abre de novo: tudo o que se mostra sai outra vez do que está confirmado, sem
   * perder nada que a pessoa escreveu. É o conserto para um banco que ficou estranho.
   */
  refaz(communityId: string): Promise<{ readonly ok: true } | Recusado> {
    return this.#sozinho(communityId, async () => {
      const { manifest, view } = this.#o;
      const c = await this.#abertaOuNada(communityId);
      if (manifest.getCommunity(communityId) === null || c?.estado === 'saindo') return { ok: false, code: 'E_NOT_FOUND' };
      if (c !== undefined) await this.#fecha(c);
      view.purgeCommunityData(communityId);
      await this.#abreGuardada(communityId);
      return { ok: true };
    });
  }
  /** Depois de terminar o que estava abrindo ou fechando. */
  async #abertaOuNada(communityId: string): Promise<Comunidade | undefined> {
    await this.#abrindo.get(communityId)?.catch(() => {});
    await this.#fechando.get(communityId);
    return this.#abertas.get(communityId);
  }
  /** Uma pasta sem linha é de uma criação que não chegou ao fim, ou de uma limpeza interrompida. */
  async #varreOrfas(): Promise<void> {
    const nomes = await fs.readdir(this.#o.dir).catch(() => []);
    // Só depois de ler as pastas: a que nasceu enquanto se lia já está numa das duas listas.
    const usadas = new Set([...this.#nascendo, ...this.#o.manifest.listCommunities().map((r) => r.pasta)]);
    for (const nome of nomes) if (nome.startsWith('c-') && !usadas.has(nome)) await this.#apagaPasta(nome);
  }
  #apagaPasta(pasta: string): Promise<void> { return fs.rm(path.join(this.#o.dir, pasta), { recursive: true, force: true }).catch(() => {}); }

  /** A mesma comunidade nunca abre duas vezes: são os mesmos arquivos. */
  async abre(communityId: string): Promise<Comunidade> { await this.#sossego(communityId); return this.#abreGuardada(communityId); }
  #abreGuardada(id: string): Promise<Comunidade> {
    const aberta = this.#abertas.get(id);
    if (aberta !== undefined) return Promise.resolve(aberta);
    const ja = this.#abrindo.get(id);
    if (ja !== undefined) return ja;
    const row = this.#o.manifest.getCommunity(id);
    if (row === null || quisSair(row)) return Promise.reject(Object.assign(new Error('a comunidade não está mais aqui'), { code: 'E_NOT_FOUND' }));
    const p = (async () => {
      await this.#fechando.get(id);
      this.#falhas.delete(id);
      try {
        const c = await this.#abre(row.pasta, Buffer.from(id, 'hex'), row.estado);
        c.ordem.pedido = row.pedido === null ? null : Buffer.from(row.pedido, 'base64');
        return await this.#poe(c);
      } catch (e) {
        const code = (await this.#o.aoFalhar?.(e).catch(() => null)) ?? (e as { code?: string }).code ?? 'E_INTERNAL';
        this.#falhas.set(id, code);
        this.#o.diz?.('error', 'não abriu', { communityId: id, code, msg: (e as Error).message });
        this.#o.emite(id, { topic: 'connection.changed', data: { communityId: id, status: 'failed', peers: 0, reason: code } });
        throw e;
      }
    })().finally(() => { this.#abrindo.delete(id); });
    this.#abrindo.set(id, p);
    return p;
  }
  async #abre(pasta: string, chave: Buffer | null, estado: EstadoDaComunidade): Promise<Comunidade> {
    if (this.#fechada) throw Object.assign(new Error('o app está fechando'), { code: 'E_CANCELLED' });
    const { par, dir, anexos: _a, guardaPorDias: _g, ...resto } = this.#o;
    const eu = par();
    if (eu === null) throw Object.assign(new Error('sem identidade'), { code: 'E_NO_IDENTITY' });
    return Comunidade.abre({
      ...resto, par: eu, dir: path.join(dir, pasta), pasta, chave, estado,
      aoMudar: (id, m) => { const c = this.#abertas.get(id); if (c !== undefined) this.emit('mudou', c, m); },
      aoMudarSala: (id, ids) => { const c = this.#abertas.get(id); if (c !== undefined) this.emit('sala', c, ids); },
    });
  }
  async #poe(c: Comunidade): Promise<Comunidade> {
    const { communityId } = c;
    // Falhar aqui não derruba a comunidade: sem isto, só não se manda arquivo.
    await this.#o.anexos?.abre(c).catch((e: unknown) => { this.#o.diz?.('warn', 'anexos indisponíveis', { communityId, code: (e as { code?: string }).code ?? 'E_INTERNAL' }); });
    this.#abertas.set(communityId, c);
    c.ordem.on('membros', () => { this.emit('membros', c); });
    // Sem 'corte': ele sai antes de o banco ser gravado, e é lá que está o motivo de alguém ter sido tirado.
    for (const ev of ['update', 'entregue', 'vizinhos', 'fora'] as const) c.ordem.on(ev, () => { this.#confere(c); });
    // O que estava parado noutro computador, ou voltou a escrever aqui, entra e sai da rede.
    c.ordem.on('parado', () => { this.emit('situacao', c); });
    this.emit('abriu', c);
    this.#confere(c);
    return c;
  }

  // ── Criar e entrar ────────────────────────────────────────────────────────────────────

  /**
   * Uma comunidade nova. `monta` diz com o que ela nasce. A linha só é guardada depois de tudo gravado: se o app cair
   * antes, sobra uma pasta que a próxima abertura apaga.
   */
  nasce(monta: (c: Comunidade) => readonly Buffer[]): Promise<Comunidade> {
    const { manifest, view } = this.#o;
    return this.#naPastaNova((pasta) => this.#sozinho(pasta, async () => {
      const c = await this.#abre(pasta, null, 'dentro');
      try {
        await c.ordem.append([...monta(c)]);
        if (c.ds.communityInvalid || !c.ds.community.exists) throw Object.assign(new Error('a comunidade nasceu inválida'), { code: 'E_INTERNAL' });
        manifest.guardaComunidade({ communityId: c.communityId, pasta, estado: 'dentro', joinedAt: this.#agora() });
      } catch (e) {
        await c.fecha();
        view.purgeCommunityData(c.communityId);
        throw e;
      }
      // A linha já existe: sem isto, quem abre as guardadas poderia abrir esta outra vez.
      return this.#sozinho(c.communityId, () => this.#poe(c));
    }));
  }
  /** Uma pasta que não chega a ter linha não fica para trás. */
  async #naPastaNova<T>(fn: (pasta: string) => Promise<T>): Promise<T> {
    const pasta = this.#o.manifest.novaPasta();
    this.#nascendo.add(pasta);
    try { return await fn(pasta); } catch (e) {
      if (!this.#o.manifest.listCommunities().some((r) => r.pasta === pasta)) await this.#apagaPasta(pasta);
      throw e;
    } finally { this.#nascendo.delete(pasta); }
  }

  /**
   * Abre a comunidade para a qual se tem um convite. Ainda não se é de lá: `pedido` é o que alguém de dentro vai gravar
   * em nome de quem chega, ou `null` se a pessoa já é de lá e só este computador é que não. O que havia de uma passagem
   * anterior é deixado para trás, e o registro é outro. `previa` é o que se mostra dela até a entrada valer.
   */
  entra(communityId: string, pedido: (c: Comunidade) => Buffer | null, previa: Previa | null): Promise<Comunidade> {
    const { manifest, view } = this.#o;
    const guarda = (c: Comunidade): void => {
      const p = pedido(c);
      manifest.guardaComunidade({
        communityId, pasta: c.pasta, estado: 'entrando', joinedAt: this.#agora(),
        pedido: p?.toString('base64') ?? null, previa: previa === null ? null : JSON.stringify(previa),
      });
      c.ordem.pedido = p;
    };
    return this.#sozinho(communityId, async () => {
      const aberta = await this.#abertaOuNada(communityId);
      if (aberta?.estado === 'entrando') { guarda(aberta); return aberta; }
      const antes = manifest.getCommunity(communityId);
      if (aberta !== undefined) await this.#fecha(aberta);
      view.purgeCommunityData(communityId);
      const c = await this.#naPastaNova(async (pasta) => {
        const nova = await this.#abre(pasta, Buffer.from(communityId, 'hex'), 'entrando');
        try { guarda(nova); } catch (e) { await nova.fecha(); throw e; }
        return nova;
      });
      // Só agora o que havia antes deixa de servir.
      if (antes !== null) await this.#apagaPasta(antes.pasta);
      this.#falhas.delete(communityId);
      return this.#poe(c);
    });
  }
  /** Espera até fazer parte, no máximo `ms`. */
  async esperaEntrar(c: Comunidade, ms: number): Promise<boolean> {
    if (c.estado !== 'entrando') return c.estado === 'dentro';
    return new Promise((resolve) => {
      const fim = (r: boolean): void => { clearTimeout(t); this.off('situacao', olha); this.off('fechou', olha); resolve(r); };
      const olha = (x: Comunidade): void => { if (x === c && (c.estado !== 'entrando' || !this.#abertas.has(c.communityId))) fim(c.estado === 'dentro'); };
      const t = setTimeout(() => { fim(false); }, ms);
      this.on('situacao', olha);
      this.on('fechou', olha);
    });
  }

  // ── Minha situação ────────────────────────────────────────────────────────────────────

  /** Algo mudou na comunidade: continuo fazendo parte? Já faço? */
  #confere(c: Comunidade): void {
    const { communityId, ordem, eu } = c;
    if (this.#abertas.get(communityId) !== c || !ordem.carregado) return;
    if (c.estado === 'entrando') {
      if (c.ds.members.get(eu)?.state !== 'active') return;
      if (ordem.ultimo.escritorDe.get(eu) === ordem.writer) { this.#entrou(c); return; }
      // Já era de lá com outro registro, de um computador que não existe mais ou de um backup: este toma o lugar.
      this.#jaEram.add(communityId);
      ordem.proprio.retoma();
      return;
    }
    if (c.estado === 'fora') return;
    const { firme } = ordem;
    if (c.porConfirmar && entrei(c, firme)) {
      ordem.pedido = null;
      this.#o.manifest.entradaConfirmada(communityId);
    } else if (c.porConfirmar && c.estado === 'dentro' && !entrei(c, ordem.ultimo)) {
      this.#voltaAEntrar(c);
      return;
    }
    const eu_ = firme.ds.members.get(eu);
    // O registro com que entrei deixou de valer porque saí: não basta não ser membro, que pode ser de uma vez anterior.
    if (eu_ !== undefined && eu_.state !== 'active' && ordem.proprio.meus.some((w) => firme.aposentados.has(w))) {
      this.#ficouDeFora(c, this.#porQueSai(c, eu_.state));
      return;
    }
    if (this.#dizemQueSai(c)) return;
    if (c.estado === 'saindo') this.#insisteEmSair(c);
  }
  #entrou(c: Comunidade): void {
    this.#o.manifest.marcarDentro(c.communityId);
    c.estado = 'dentro';
    this.#o.diz?.('info', 'entrei', { communityId: c.communityId });
    this.emit('situacao', c);
    if (this.#jaEram.delete(c.communityId)) this.emit('retomou', c);
    this.#o.emite(c.communityId, { topic: 'community.joined', data: { communityId: c.communityId } });
    c.reveLigacao();
    c.escrita.esvazia();
  }
  /** Quem me recebeu sumiu antes de contar aos outros, ou outra pessoa ficou com a última vaga: o pedido é apresentado de novo. */
  #voltaAEntrar(c: Comunidade): void {
    const { name, iconColor, iconEmoji } = c.ds.community;
    this.#o.manifest.voltaAEntrar(c.communityId, JSON.stringify({ name, iconColor, ...(iconEmoji === undefined ? {} : { iconEmoji }) } satisfies Previa));
    c.estado = 'entrando';
    c.sala.sai();
    this.#o.diz?.('info', 'a entrada não valeu', { communityId: c.communityId });
    this.emit('situacao', c);
    c.reveLigacao();
  }
  /**
   * O pedido foi recusado para sempre por alguém de lá. Se os outros já me conheciam e me tiraram, é isso que a pessoa
   * precisa saber, e não que o convite dela não serve. Falso: ela nunca chegou a fazer parte.
   */
  meTiraram(c: Comunidade): boolean {
    const dizem = c.estado === 'dentro' ? c.ordem.dizemQueSaiu : null;
    if (dizem !== null) this.#ficouDeFora(c, dizem.estado === 'banned' ? 'banned' : 'unauthorized');
    return dizem !== null;
  }
  /** Tirado por alguém, ou por vontade própria? O registro da expulsão e a data em que saí são da mesma ação. */
  #porQueSai(c: Comunidade, state: string): CausaDaSaida {
    if (c.estado === 'saindo') return 'left';
    if (state === 'banned') return 'banned';
    const expulsao = this.#o.view.prepare(
      'SELECT 1 FROM members m JOIN moderation_log l ON l.community_id = m.community_id AND l.at = m.left_at AND l.target_id = ? ' +
      "WHERE m.community_id = ? AND m.identity_key = ? AND l.type = 'kick' LIMIT 1",
    ).get(c.eu, c.communityId, Buffer.from(c.eu, 'hex'));
    return expulsao === undefined ? 'left' : 'kicked';
  }
  /**
   * Quem foi tirado enquanto estava longe não recebe mais nada, nem a notícia: só ouve dos outros que não é mais de lá.
   * Se a cópia daqui também diz isso, ou se para eles já está confirmado, basta esperar o bastante para a notícia não ser
   * desfeita por outra que vinha junto. De quem acabou de entrar, porém, o que eles têm confirmado pode ser a saída da
   * vez anterior.
   */
  #dizemQueSai(c: Comunidade): boolean {
    const { communityId: id } = c;
    const dizem = c.ordem.dizemQueSaiu;
    if (dizem === null) { this.#paraDeOuvir(id); return false; }
    // Para quem está saindo, é a notícia que se esperava: a saída chegou.
    if (c.estado === 'saindo') { this.#ficouDeFora(c, 'left'); return true; }
    const meu = c.ds.members.get(c.eu)?.state;
    const jaSei = meu !== undefined && meu !== 'active';
    const desde = this.#dizem.get(id)?.desde ?? performance.now();
    const espera = jaSei ? JA_SEI_MS : c.porConfirmar ? DIZEM_AO_NOVO_MS : dizem.certo ? JA_SEI_MS : DIZEM_MS;
    const falta = desde + espera / (this.#o.vezes ?? 1) - performance.now();
    if (falta <= 0) { this.#ficouDeFora(c, jaSei ? this.#porQueSai(c, meu) : dizem.estado === 'banned' ? 'banned' : 'unauthorized'); return true; }
    clearTimeout(this.#dizem.get(id)?.timer);
    this.#dizem.set(id, { desde, timer: setTimeout(() => { this.#confere(c); }, falta + 1).unref() });
    return false;
  }
  #paraDeOuvir(id: string): void {
    clearTimeout(this.#dizem.get(id)?.timer);
    this.#dizem.delete(id);
  }
  #ficouDeFora(c: Comunidade, causa: CausaDaSaida): void {
    const { manifest } = this.#o;
    const { communityId: id } = c;
    const quis = c.estado === 'saindo';
    const agora = this.#agora();
    this.#paraDeOuvir(id);
    c.estado = 'fora';
    manifest.marcarFora(id, { reason: causa, leftAt: manifest.getCommunity(id)?.left_at ?? agora, retainUntil: agora + this.#o.guardaPorDias * DIA_MS });
    for (const x of manifest.fila(id)) manifest.tiraDaFila(x.op_id);
    this.#o.diz?.('info', 'fora', { communityId: id, code: causa });
    c.sala.sai();
    this.emit('situacao', c);
    // Quem quis sair já não a vê: não há o que guardar.
    if (quis) { void this.esquece(id).catch(() => {}); return; }
    this.#o.emite(id, { topic: 'community.accessRevoked', data: { communityId: id, cause: causa } });
    c.reveLigacao();
  }

  // ── Sair ──────────────────────────────────────────────────────────────────────────────

  /** Sair vale já neste computador. A comunidade segue aberta, fora da tela, até alguém ficar sabendo. */
  async sai(communityId: string): Promise<{ readonly ok: true } | Recusado> {
    const c = this.#abertas.get(communityId);
    if (c === undefined || c.estado === 'saindo') return { ok: false, code: 'E_NOT_FOUND' };
    c.sala.sai();
    // Em uso noutro computador, a conta continua lá: só esta cópia vai embora. Nas demais, não há a quem avisar.
    if (c.estado !== 'dentro' || c.ordem.proprio.parado || c.ds.community.endedAt !== undefined) {
      await this.esquece(communityId);
    } else {
      if (!(await this.#gravaSaida(c))) return { ok: false, code: 'E_INTERNAL' };
      this.#o.manifest.marcarSaindo(communityId, this.#agora());
      c.estado = 'saindo';
      this.emit('situacao', c);
    }
    this.#o.emite(communityId, { topic: 'community.left', data: { communityId } });
    if (this.#abertas.get(communityId) === c) this.#confere(c);
    return { ok: true };
  }
  /** Falso só se o disco não deixou. */
  async #gravaSaida(c: Comunidade): Promise<boolean> {
    if (this.#saindo.has(c.communityId)) return true;
    this.#saindo.add(c.communityId);
    try {
      const r = await c.escrita.faz('member.leave', {});
      return r.ok || (r.code !== 'E_INTERNAL' && r.code !== 'E_STORAGE_FULL');
    } finally { this.#saindo.delete(c.communityId); }
  }
  #insisteEmSair(c: Comunidade): void {
    const { ordem, ds, eu } = c;
    // Ainda não deu para gravar: a comunidade estava abrindo, por exemplo.
    if (ds.members.get(eu)?.state === 'active') {
      if (ordem.writable) void this.#gravaSaida(c);
      return;
    }
    const alguem = [...ds.members.values()].some((m) => m.state === 'active');
    const desde = this.#o.manifest.getCommunity(c.communityId)?.left_at ?? 0;
    if (!alguem || ordem.entregue >= ordem.local.length || this.#agora() - desde > SAIDA_MS) this.#ficouDeFora(c, 'left');
  }
  /** Apaga deste computador tudo o que é desta comunidade. */
  esquece(communityId: string): Promise<void> {
    const { manifest, view, anexos } = this.#o;
    return this.#sozinho(communityId, async () => {
      const c = await this.#abertaOuNada(communityId);
      if (c !== undefined) await this.#fecha(c);
      const row = manifest.getCommunity(communityId);
      const canais = (view.prepare('SELECT id FROM channels WHERE community_id = ?').all(communityId) as { id: string }[]).map((r) => r.id);
      await anexos?.apaga(communityId).catch(() => {});
      manifest.purgeCommunityData(communityId, canais);
      view.purgeCommunityData(communityId);
      this.#falhas.delete(communityId);
      if (row !== null) await this.#apagaPasta(row.pasta);
    });
  }
  /** Apaga as cópias cujo prazo de leitura acabou. */
  async limpaVencidas(): Promise<number> {
    const vencidas = this.#o.manifest.listCommunities().filter((r) => r.estado === 'fora' && r.retain_until !== null && r.retain_until <= this.#agora());
    for (const r of vencidas) await this.esquece(r.community_id);
    return vencidas.length;
  }

  // ── Fechar ────────────────────────────────────────────────────────────────────────────

  async #fecha(c: Comunidade): Promise<void> {
    const { communityId: id } = c;
    this.#abertas.delete(id);
    this.#paraDeOuvir(id);
    this.#jaEram.delete(id);
    c.despede();
    this.emit('fechou', c);
    const p = (async () => { await this.#o.anexos?.fecha(id).catch(() => {}); await c.fecha(); })();
    this.#fechando.set(id, p);
    try { await p; } finally { if (this.#fechando.get(id) === p) this.#fechando.delete(id); }
  }
  /** Quantas ações minhas ninguém mais tem, depois de dar `ms` para chegarem. */
  async entregaTudo(ms: number): Promise<number> {
    const v = await Promise.all(this.todas().filter((c) => this.naRede(c)).map((c) => c.entrega(ms)));
    return v.reduce((a, b) => a + b, 0);
  }
  async fecha(): Promise<void> {
    this.#fechada = true;
    await Promise.allSettled([...this.#mexendo.values(), ...this.#abrindo.values()]);
    await Promise.allSettled(this.todas().map((c) => this.#fecha(c)));
    await Promise.allSettled([...this.#fechando.values()]);
  }
}
