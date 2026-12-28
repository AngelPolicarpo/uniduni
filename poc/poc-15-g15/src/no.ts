// Um computador da comunidade: o Autobase dá a ordem, `passo` interpreta.
import { ligaConserto } from './conserto.ts';
import { COTA, Medidor, ligaCota, type Cota } from './cota.ts';
import Autobase from 'autobase';
import sodium from 'sodium-native';
import { REGRA_PADRAO, type Regra } from './guardioes.ts';
import { TAG, VEREDITO, assinaram, confiaveisDe, horaDaRodada, idDoRecomeco, inicial, leRecomeco, passo, vinculo, type Estado } from './passo.ts';
import {
  ALL_PERMISSIONS, KINDS, OP_VERSION, encodeEnvelope, encodeOp, encodePayload, entityId, opSigningHash, permissionNumber,
  sequenceScopeKey, type KindName, type PayloadOf, type SequenceScope,
} from './regras.ts';

export type Par = { readonly publicKey: Buffer; readonly secretKey: Buffer };

export function parDe(rotulo: string): Par {
  const seed = Buffer.alloc(32);
  sodium.crypto_generichash(seed, Buffer.from(rotulo, 'utf8'));
  const publicKey = Buffer.alloc(32);
  const secretKey = Buffer.alloc(64);
  sodium.crypto_sign_seed_keypair(publicKey, secretKey, seed);
  return { publicKey, secretKey };
}

export function assina(msg: Uint8Array, k: Par): Buffer {
  const s = Buffer.alloc(64);
  sodium.crypto_sign_detached(s, msg, k.secretKey);
  return s;
}

/** Recusa que não é contestação: o Autobase daqui não chegou ao ponto do recomeço, e não julga de novo. */
const INCAPAZ = 'o Autobase não aceita';
export type RecomecoLido = NonNullable<ReturnType<typeof leRecomeco>>;
export type Opcoes = {
  readonly nome: string;
  readonly par?: Par;
  readonly chave?: Buffer | null;
  readonly agora?: () => number;
  readonly ack?: number;
  readonly regra?: Regra;
  /**
   * O avanço rápido do Autobase pula para uma ordem que ainda não foi baixada. Se a conexão cai
   * ali, tudo espera por ela, até escrever. Só serve para quem está chegando.
   */
  readonly avancoRapido?: boolean;
  /** Emenda E3: mapa de mensagens que se copia barato. */
  readonly rapido?: boolean;
  /** Um recomeço que valeria pelas regras, mas que este computador sabe que não vale. */
  readonly recusa?: (r: RecomecoLido, e: Estado) => boolean;
  /** Quanto aceita do registro de cada pessoa. Sem isto, tudo. */
  readonly cota?: Cota;
};

/** Diferença de relógio tolerada. Também o quanto os que sumiram podem ter conversado entre si depois de os outros saírem. */
export const FOLGA_MS = 60 * 60 * 1000;

export class No {
  readonly nome: string;
  readonly par: Par;
  readonly base: any;
  readonly agora: () => number;
  readonly regra: Regra;
  readonly rapido: boolean;
  /** Estado depois de `n` registros da ordem comum. Só a parte provisória precisa ficar. */
  readonly estados = new Map<number, Estado>();
  /** Quantas vezes algum registro foi interpretado: mede o trabalho repetido. */
  interpretados = 0;
  /** Falhas de efeito no Autobase. Tem de ficar vazia. */
  readonly erros: string[] = [];
  #seq = 0;
  /** Troca quando o Autobase refaz o estado dele por fora do `apply` (avanço rápido, reinício). */
  #dono: unknown = null;
  saltos = 0;
  /** Até onde este computador conhece o registro de cada pessoa. */
  readonly conhecidos = new Map<string, number>();

  constructor(store: any, o: Opcoes) {
    this.nome = o.nome;
    this.par = o.par ?? parDe(o.nome);
    this.agora = o.agora ?? Date.now;
    this.regra = o.regra ?? REGRA_PADRAO;
    this.rapido = o.rapido === true;
    this.#recusa = o.recusa;
    this.base = new Autobase(store, o.chave ?? null, {
      valueEncoding: 'binary',
      ackInterval: o.ack ?? 1000,
      fastForward: o.avancoRapido === true,
      open: (s: any) => s.get('log', { valueEncoding: 'binary' }),
      apply: (nodes: any[], view: any, host: any) => this.#aplica(nodes, view, host),
    });
    // Nos ensaios em que o "visto" sai muito mais rápido que no app, a cota acompanha: G15_COTA=60.
    const vezes = Number(process.env['G15_COTA'] ?? 0);
    const cota = o.cota ?? (vezes > 0 ? { ...COTA, porMinuto: COTA.porMinuto * vezes } : undefined);
    this.base.recomecou = (): void => { if (this.#pedido !== null) this.seguidos.add(this.#pedido); };
    if (cota !== undefined) { ligaCota(); this.medidor = new Medidor(cota, (w) => this.#deConfianca(w)); this.base.medidor = this.medidor; }
    // Um avanço rápido pula o `apply`: o que estava guardado deixa de valer.
    this.base.on('fast-forward', () => { this.saltos++; this.estados.clear(); });
    this.base.on('error', (err: Error) => { this.erros.push(`base: ${err.message}`); if (process.env['DIAG'] || process.env['ERROS']) console.error(`   ERRO ${this.nome} ordem ${this.base.view?.length}/${this.base.view?.signedLength}: ${err.stack}`); });
  }

  /**
   * AB-3: às vezes o Autobase deixa os últimos registros sem confirmar, com todos presentes, até
   * alguém escrever; em parte dos casos dois guardiões ainda ficam se respondendo sem parar. O
   * guardião que vê a confirmação parada dá um "visto" por conta própria, no máximo três vezes por
   * situação: com a maioria fora não há o que destravar, e o registro não pode crescer à toa.
   */
  empurroes = 0;
  #parada = '';
  #tentou = 0;
  #empurrador: NodeJS.Timeout | null = null;
  #vigia(ms: number): void {
    this.#empurrador = setTimeout(() => {
      this.#empurra().catch(() => {}).finally(() => { if (this.#empurrador !== null) this.#vigia(ms); });
    }, ms * (0.75 + Math.random() / 2));
  }
  async #empurra(): Promise<void> {
    const v = this.base.view;
    const agora = `${v.length}/${v.signedLength}`;
    if (agora !== this.#parada) { this.#parada = agora; this.#tentou = 0; return; }
    if (v.signedLength === v.length || !this.base.isIndexer || this.#tentou >= 3) return;
    // Quem voltou no tempo (backup antigo) e ainda não buscou o próprio registro não pode escrever:
    // o `append` do Autobase gira para sempre.
    if (this.base.localWriter?.idle() !== true) return;
    this.#tentou++;
    this.empurroes++;
    await this.base.append(null);
  }

  readonly medidor: Medidor | null = null;
  #enche: NodeJS.Timeout | null = null;
  /** O último estado interpretado, e quem era de confiança nele. */
  #ultimo: Estado | null = null;
  #confianca: { de: Estado | null; em: number; quem: Set<string> } = { de: null, em: 0, quem: new Set() };
  #deConfianca(w: string): boolean {
    const e = this.#ultimo;
    if (e === null || e.criador === null) return w === this.chave.toString('hex');
    if (this.#confianca.de !== e && performance.now() - this.#confianca.em > 500) this.#confianca = { de: e, em: performance.now(), quem: confiaveisDe(e) };
    // Antes de conhecer a pessoa, só quem criou conta.
    const id = e.escritores.get(w)?.identidade;
    return id === undefined ? w === this.chave.toString('hex') : this.#confianca.quem.has(id);
  }
  /** Quem esperava a folga encher tenta de novo. */
  #folga(m: Medidor): void {
    if (m.esperando.size === 0 || this.base.closing) return;
    const v = [...m.esperando];
    m.esperando.clear();
    for (const w of v) if (!w.closed && !w.closing) w.updateActivity();
    this.base._queueBump();
  }

  static async abre(store: any, o: Opcoes): Promise<No> {
    if (process.env['G15_SEM_CONSERTO'] === undefined) ligaConserto();
    const n = new No(store, o);
    await n.base.ready();
    if (process.env['G15_SEM_EMPURRAO'] === undefined) n.#vigia((o.ack ?? 1000) * 10);
    if (n.medidor !== null) { const m = n.medidor; n.#enche = setInterval(() => { n.#folga(m); }, 500); }
    return n;
  }

  get chave(): Buffer { return this.base.key; }
  get id(): string { return this.par.publicKey.toString('hex'); }
  get writer(): string { return this.base.local.key.toString('hex'); }

  async #aplica(nodes: any[], view: any, host: any): Promise<void> {
    if (host !== this.#dono) { this.estados.clear(); this.#dono = host; }
    let e = await this.#estadoEm(view, view.length);
    this.estados.set(view.length, e);
    for (const n of nodes) {
      const writer: Buffer = n.from.key;
      const valor: Buffer = n.value[0] === TAG.recomeco ? await this.#julga(n.value, host, e, writer.toString('hex'), view) : n.value;
      const segura = n.value[0] !== TAG.recomeco && !this.#combina(e, host);
      const r = passo(e, writer.toString('hex'), valor, this.regra);
      this.interpretados++;
      this.conhecidos.set(writer.toString('hex'), Math.max(n.length, this.conhecidos.get(writer.toString('hex')) ?? 0));
      e = r.estado;
      await view.append(Buffer.concat([writer, valor]));
      this.estados.set(view.length, e);
      for (const f of r.efeitos) {
        // Depois de um recomeço, o que vinha antes dele na ordem é aplicado de novo, com trocas de
        // guardiões que ele já anulou. Se valessem, quem se perdeu voltaria à lista e seria preciso
        // recomeçar outra vez. Ficam em espera; o próprio recomeço, quando chega a vez dele, acerta tudo.
        if (f.t !== 'recomeca' && segura) {
          const eGuardiao = host.system.indexers.some((w: any) => w.key.toString('hex') === f.writer);
          if (eGuardiao || (f.t === 'entra' && f.guardiao)) { this.segurados++; continue; }
        }
        if (f.t === 'recomeca') {
          if (!(await host.fork(f.lista.map((w) => Buffer.from(w, 'hex')), { key: Buffer.from(f.sistema, 'hex'), length: f.ate }))) this.erros.push('recomeço negado pelo Autobase');
          else { const x = leRecomeco(Buffer.from(valor))!; this.#pedido = idDoRecomeco(x.corpo, x.rodada); }
          continue;
        }
        const k = Buffer.from(f.writer, 'hex');
        if (f.t === 'entra') await host.addWriter(k, { indexer: f.guardiao });
        else if (host.removeable(k)) await host.removeWriter(k);
        else this.erros.push('último guardião não sai');
      }
    }
    this.#ultimo = e;
    // A parte confirmada nunca é refeita: basta o último estado dela.
    const firme = this.base.view?.signedLength ?? 0;
    if (this.estados.size > 512) for (const k of this.estados.keys()) if (k < firme - 1) this.estados.delete(k);
  }

  readonly #recusa: Opcoes['recusa'];
  /**
   * Os recomeços que esta cópia seguiu de fato. O julgamento de um recomeço muda quando a ordem é relida ou
   * chega quem o desminta; ter seguido, não: a cópia continua na ordem dele até ser refeita.
   */
  readonly seguidos = new Set<string>();
  #pedido: string | null = null;
  /** Os recomeços com assinaturas suficientes que a ordem tem, e se valeram aqui. */
  readonly recomecos = new Map<string, { r: RecomecoLido; vale: boolean; adiado: boolean; quem: string; por: string; incapaz: boolean }>();
  /** Trocas de guardiões que esperaram um recomeço. */
  segurados = 0;
  /** A lista de guardiões do estado é a do Autobase? Só deixa de ser enquanto um recomeço é reaplicado. */
  #combina(e: Estado, host: any): boolean {
    if (e.seq === 0) return true;
    const la = new Set<string>(host.system.indexers.map((w: any) => w.key.toString('hex')));
    let n = 0;
    for (const [w, p] of e.escritores) if (p.guardiaoDesde !== null) { n++; if (!la.has(w)) return false; }
    for (const w of e.aRetirar) if (la.has(w)) n++;
    return n === la.size;
  }

  /**
   * Um recomeço só vale contra a lista de guardiões que está valendo. Quem sabe qual é o Autobase, e
   * não o estado, que já anda com a parte provisória: o veredito é gravado junto, na ordem.
   */
  /**
   * O recomeço diz que a ordem está parada desde `ate`. Na parte confirmada, que é igual em todos, ela
   * andou entre aquele ponto e a hora do recomeço? O que veio depois dessa hora não conta: pode ser
   * quem tinha sumido, de volta.
   */
  async #seguiu(r: RecomecoLido, host: any, view: any): Promise<boolean> {
    const quando = horaDaRodada(r.rodada);
    const sys = await host.system.checkout(r.ate);
    let de: number = sys.views[0]?.length ?? 0;
    await sys.close();
    const parou = (await this.#estadoEm(view, de)).hora;
    if (quando < parou + this.regra.sumidoMs) return true;
    // A hora oficial nunca anda para trás: basta achar o último registro até `quando`.
    let fim = Math.min(this.base.view.signedLength as number, view.length as number);
    while (de < fim) {
      const m = (de + fim + 1) >> 1;
      if ((await this.#estadoEm(view, m)).hora <= quando) de = m; else fim = m - 1;
    }
    return (await this.#estadoEm(view, de)).hora > parou + FOLGA_MS;
  }

  async #julga(valor: Buffer, host: any, e: Estado, writer: string, view: any): Promise<Buffer> {
    const v = Buffer.from(valor);
    const r = leRecomeco(v);
    if (v.length < 2) return v;
    v[1] = VEREDITO.recusado;
    if (r === null) return v;
    const atuais = this.guardas().sort().join();
    const de = (l: readonly Buffer[]): string => l.map((w) => w.toString('hex')).sort().join();
    if (process.env['DIAG']) console.error(`   julga ${this.nome} começo=${host.system.core.manifest?.prologue?.length} aqui=${host.system.core.key.toString('hex').slice(0, 4)}@${this.base.view?.signedLength} pede=${r.sistema.toString('hex').slice(0, 4)}/${r.ate} atuais=${this.guardas().map((w) => w.slice(0, 4))} de=${r.guardas.map((w) => w.toString('hex').slice(0, 4))} para=${r.lista.map((w) => w.toString('hex').slice(0, 4))} provisórios=${host.system.indexers.map((w: any) => w.key.toString('hex').slice(0, 4))}`);
    let por = '';
    if (host.system.core.key.equals(r.sistema)) {
      por = host.state.pendingFork ? 'outro em andamento' : atuais !== de(r.guardas) ? 'guardiões diferentes' : `${INCAPAZ}: ${host.state.pendingIndexedLength()} de ${r.ate}`;
      // Quem volta recebe todos de uma vez: com um já em andamento, a ordem ainda parece a antiga.
      if (!host.state.pendingFork && atuais === de(r.guardas) && (await host.state.validateFork(r.lista, { key: r.sistema, length: r.ate }))) v[1] = VEREDITO.vale;
    } else if (atuais === de(r.lista) && host.system.core.manifest?.prologue?.length === r.ate) v[1] = VEREDITO.valendo;
    else por = 'de outra ordem';
    const motivo = v[1] === VEREDITO.recusado ? null : passo(e, writer, v, this.regra).motivo;
    if (motivo !== null) { v[1] = VEREDITO.recusado; por = motivo; }
    if (v[1] === VEREDITO.vale && r.fora.length > 0 && await this.#seguiu(r, host, view)) { v[1] = VEREDITO.recusado; por = 'a ordem tinha seguido'; }
    // O veredito fica gravado na ordem, que tem de ser igual em todos. O que só este computador sabe
    // decide apenas se ele segue um recomeço novo; nunca se um que já formou a ordem está valendo.
    const adiado = v[1] === VEREDITO.vale && this.#recusa?.(r, e) === true;
    if (adiado) v[1] = VEREDITO.recusado;
    this.#anota(r, v[1] !== VEREDITO.recusado, adiado, e, v[1] !== VEREDITO.recusado ? '' : adiado ? 'só daqui' : por);
    return v;
  }

  /** Um recomeço que não vale aqui pode ter valido para outros: é preciso saber dele para contestar. */
  #anota(r: RecomecoLido, vale: boolean, adiado: boolean, e: Estado, por = ''): void {
    const id = idDoRecomeco(r.corpo, r.rodada);
    const quem = [...assinaram(e, r)][0];
    if (quem === undefined) return;
    this.recomecos.delete(id);
    this.recomecos.set(id, { r, vale, adiado, quem, por, incapaz: por.startsWith(INCAPAZ) });
    // Quem assina muitos só apaga os próprios.
    const deles = [...this.recomecos].filter(([, x]) => x.quem === quem);
    if (deles.length > 32) this.recomecos.delete(deles[0]![0]);
  }

  /** Os guardiões que assinam agora, segundo o Autobase. */
  guardas(): string[] { return this.base.linearizer.indexers.map((w: any) => w.core.key.toString('hex')); }

  /** O estado só até onde está confirmado. */
  async estadoFirme(): Promise<Estado> { return this.#estadoEm(this.base.view, this.base.view.signedLength); }

  async #estadoEm(view: any, n: number): Promise<Estado> {
    const pronto = this.estados.get(n);
    if (pronto !== undefined) return pronto;
    let i = 0;
    let e = inicial(this.chave, this.rapido);
    for (const [k, v] of this.estados) if (k <= n && k > i) { i = k; e = v; }
    for (; i < n; i++) {
      const b: Buffer = await view.get(i);
      const valor = b.subarray(32);
      // Depois de reabrir, os recomeços que já estão na ordem não passam de novo pelo `apply`.
      if (valor[0] === TAG.recomeco) {
        const r = leRecomeco(valor);
        if (r !== null && !this.recomecos.has(idDoRecomeco(r.corpo, r.rodada))) this.#anota(leRecomeco(Buffer.from(valor))!, valor[1] !== VEREDITO.recusado, valor[1] === VEREDITO.recusado, e);
      }
      e = passo(e, b.subarray(0, 32).toString('hex'), valor, this.regra).estado;
    }
    return e;
  }

  /** O estado atual, com a parte provisória. */
  async estado(): Promise<Estado> {
    await this.base.update();
    // Só o `apply` guarda estado: aqui a ordem pode mudar no meio da leitura.
    const v = this.base.view;
    for (let i = 0; ; i++) {
      const n = v.length;
      try {
        const e = await this.#estadoEm(v, n);
        if (v.length === n) return e;
      } catch (err) {
        if (i > 50) throw err;
      }
      await new Promise((r) => setTimeout(r, 2));
    }
  }

  /** Assina uma op sem gravar. Os testes de ataque usam isto direto. */
  op<K extends KindName>(e: Estado, kind: K, payload: PayloadOf<K>, scope: SequenceScope = { kind: 'community' }, ts = this.agora()): { env: Buffer; seq: number } {
    let maior = Math.max(this.#seq, this.base.local?.length ?? 0);
    for (const [k, v] of e.ds.lastAuthorSeq) if (k.startsWith(this.id) && v > maior) maior = v;
    const authorSeq = (this.#seq = maior + 1);
    const op = encodeOp({
      v: OP_VERSION, communityId: this.chave, kind: KINDS[kind], author: this.par.publicKey,
      sequenceScope: scope, authorSeq, ts, payload: encodePayload(kind, payload),
    });
    return { env: encodeEnvelope({ op, sig: assina(opSigningHash(op), this.par) }), seq: authorSeq };
  }

  async faz<K extends KindName>(kind: K, payload: PayloadOf<K>, scope: SequenceScope = { kind: 'community' }): Promise<number> {
    const { env, seq } = this.op(await this.estado(), kind, payload, scope);
    const valor = Buffer.concat([Buffer.from([TAG.op]), env]);
    // Quem tentar de novo precisa repetir esta mesma ação: ela pode já ter entrado no registro.
    try { await this.grava(valor); } catch (err) { throw Object.assign(err as Error, { acao: valor }); }
    return seq;
  }

  /** Quantas vezes o `append` do Autobase voltou antes de o registro estar no core local. */
  adiantados = 0;
  /** Só espera de verdade se pedido: é o que o c2 compara. */
  confere = true;

  /**
   * "Gravado" só depois de o registro estar no core local. O `append` do Autobase pode desistir de
   * esperar e voltar antes; se o app morre ali, a mensagem que a tela mostrou como enviada some.
   */
  async grava(valor: Buffer): Promise<void> {
    const n: number = await this.base.append(valor);
    if (this.base.local.length >= n) return;
    this.adiantados++;
    while (this.confere && this.base.local.length < n) {
      if (this.base.closing || !this.base.writable) throw new Error('Not writable');
      await this.base.update();
      await new Promise((r) => setTimeout(r, 2));
    }
  }

  /** "Estou aqui": presença de todos e, de um guardião, a hora. Também confirma a ordem. */
  async hora(): Promise<void> {
    const b = Buffer.alloc(9);
    b[0] = TAG.hora;
    b.writeDoubleBE(this.agora(), 1);
    await this.base.append(b);
  }

  idDe(t: Parameters<typeof entityId>[0], seq: number, scope: SequenceScope = { kind: 'community' }): string {
    return entityId(t, this.chave, this.par.publicKey, seq, sequenceScopeKey(scope));
  }

  /**
   * Os seis registros que toda comunidade tem (R-27), num lote só. Um a um, a confirmação
   * automática do Autobase entra no meio, a numeração salta e a comunidade nasce inválida.
   */
  async cria(): Promise<void> {
    const Z32 = Buffer.alloc(32);
    const base = ['send_messages', 'attach_files', 'add_reactions', 'voice_speak'] as const;
    const e = await this.estado();
    const lote: Buffer[] = [];
    const poe = <K extends KindName>(kind: K, payload: unknown): number => {
      const { env, seq } = this.op(e, kind, payload as never);
      lote.push(Buffer.concat([Buffer.from([TAG.op]), env]));
      return seq;
    };
    poe('community.create', { name: 'Comunidade', iconColor: 0, blobsKey: Z32 });
    poe('role.create', { name: 'Fundador', color: 0, permissions: ALL_PERMISSIONS.map(permissionNumber), mentionable: true });
    poe('role.create', { name: 'Membro', color: 6, permissions: base.map(permissionNumber), mentionable: false });
    poe('member.join', { invitePublicKey: Z32, joinProof: Buffer.alloc(64), displayName: this.nome, avatarColor: 0, blobsCoreKey: Z32 });
    const cat = poe('category.create', { name: 'GERAL' });
    poe('channel.create', { categoryId: this.idDe('category', cat), type: 0, name: 'geral', readOnlyForRoleIds: [] });
    await this.base.append(lote);
    if ((await this.estado()).ds.communityInvalid) throw new Error('a comunidade nasceu inválida');
  }

  async convida(rotulo: string, usos?: number): Promise<Par> {
    const c = parDe(`convite-${rotulo}`);
    await this.faz('invite.create', { invitePublicKey: c.publicKey, ...(usos === undefined ? {} : { maxUses: usos }) } as never);
    return c;
  }

  /** O pedido de entrada, que qualquer membro ligado grava em nome de quem chega. */
  async pedido(convite: Par, ts = this.agora()): Promise<Buffer> {
    const d = Buffer.alloc(32);
    sodium.crypto_generichash_batch(d, [Buffer.from('invite-join/1', 'utf8'), this.chave, convite.publicKey, this.par.publicKey]);
    const { env } = this.op(await this.estado(), 'member.join', {
      invitePublicKey: convite.publicKey, joinProof: assina(d, convite), displayName: this.nome, avatarColor: 1, blobsCoreKey: Buffer.alloc(32),
    } as never, { kind: 'community' }, ts);
    const w: Buffer = this.base.local.key;
    return Buffer.concat([Buffer.from([TAG.entrada]), w, assina(vinculo(this.chave, w), this.par), env]);
  }

  async recebe(pedido: Buffer): Promise<void> { await this.base.append(pedido); }

  async manda(texto: string, canal?: string): Promise<string> {
    const primeiro = async (): Promise<string | undefined> => [...(await this.estado()).ds.channels].find(([, c]) => c.deletedAt === undefined)?.[0];
    let id = canal ?? (await primeiro());
    // Durante uma troca de guardiões, ou logo depois de abrir, a ordem fica incompleta por um instante.
    for (let i = 0; id === undefined && i < 200 && !this.base.closing; i++) { await new Promise((r) => setTimeout(r, 50)); id = await primeiro(); }
    if (id === undefined) throw new Error('sem canal');
    const scope: SequenceScope = { kind: 'channel', channelId: id };
    const seq = await this.faz('message.send', { channelId: id, content: texto, mentions: [] } as never, scope);
    return this.idDe('message', seq, scope);
  }

  /**
   * "Tenho isto de cada um." O Autobase só anuncia quem tem registro por confirmar: quem ficou sem
   * um registro já confirmado pelos outros não saberia dele até alguém escrever.
   */
  avisa(outro: No): void {
    outro.base.hintWakeup([...this.conhecidos].map(([k, length]) => ({ key: Buffer.from(k, 'hex'), length })));
  }

  async fecha(): Promise<void> {
    if (this.#empurrador !== null) clearTimeout(this.#empurrador);
    this.#empurrador = null;
    if (this.#enche !== null) clearInterval(this.#enche);
    await this.base.close();
  }
}
