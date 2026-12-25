// Um computador da comunidade: o Autobase dá a ordem, `passo` interpreta.
import { ligaConserto } from './conserto.ts';
import Autobase from 'autobase';
import sodium from 'sodium-native';
import { REGRA_PADRAO, type Regra } from './guardioes.ts';
import { TAG, inicial, passo, vinculo, type Estado } from './passo.ts';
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
};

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
    this.base = new Autobase(store, o.chave ?? null, {
      valueEncoding: 'binary',
      ackInterval: o.ack ?? 1000,
      fastForward: o.avancoRapido === true,
      open: (s: any) => s.get('log', { valueEncoding: 'binary' }),
      apply: (nodes: any[], view: any, host: any) => this.#aplica(nodes, view, host),
    });
    // Um avanço rápido pula o `apply`: o que estava guardado deixa de valer.
    this.base.on('fast-forward', () => { this.saltos++; this.estados.clear(); });
    this.base.on('error', (err: Error) => this.erros.push(`base: ${err.message}`));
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

  static async abre(store: any, o: Opcoes): Promise<No> {
    if (process.env['G15_SEM_CONSERTO'] === undefined) ligaConserto();
    const n = new No(store, o);
    await n.base.ready();
    if (process.env['G15_SEM_EMPURRAO'] === undefined) n.#vigia((o.ack ?? 1000) * 10);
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
      const r = passo(e, writer.toString('hex'), n.value, this.regra);
      this.interpretados++;
      this.conhecidos.set(writer.toString('hex'), Math.max(n.length, this.conhecidos.get(writer.toString('hex')) ?? 0));
      e = r.estado;
      await view.append(Buffer.concat([writer, n.value]));
      this.estados.set(view.length, e);
      for (const f of r.efeitos) {
        const k = Buffer.from(f.writer, 'hex');
        if (f.t === 'entra') await host.addWriter(k, { indexer: f.guardiao });
        else if (host.removeable(k)) await host.removeWriter(k);
        else this.erros.push('último guardião não sai');
      }
    }
    // A parte confirmada nunca é refeita: basta o último estado dela.
    const firme = this.base.view?.signedLength ?? 0;
    if (this.estados.size > 512) for (const k of this.estados.keys()) if (k < firme - 1) this.estados.delete(k);
  }

  async #estadoEm(view: any, n: number): Promise<Estado> {
    const pronto = this.estados.get(n);
    if (pronto !== undefined) return pronto;
    let i = 0;
    let e = inicial(this.chave, this.rapido);
    for (const [k, v] of this.estados) if (k <= n && k > i) { i = k; e = v; }
    for (; i < n; i++) {
      const b: Buffer = await view.get(i);
      e = passo(e, b.subarray(0, 32).toString('hex'), b.subarray(32), this.regra).estado;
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
    await this.grava(Buffer.concat([Buffer.from([TAG.op]), env]));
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
    const e = await this.estado();
    const id = canal ?? [...e.ds.channels].find(([, c]) => c.deletedAt === undefined)?.[0];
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
    await this.base.close();
  }
}
