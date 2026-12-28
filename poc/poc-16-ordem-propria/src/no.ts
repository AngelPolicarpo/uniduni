// Um computador da comunidade: `Ordem` dá a ordem, `passo` interpreta, e aqui ficam as ações das pessoas.
import sodium from 'sodium-native';
import { assina, parDe, type Par } from './chaves.ts';
import { COTA, type Cota } from './cota.ts';
import type { Regra } from './guardioes.ts';
import { Ordem } from './ordem.ts';
import { TAG, vinculo, type Estado } from './passo.ts';
import type { Prazos } from './recomeco.ts';
import {
  ALL_PERMISSIONS, KINDS, OP_VERSION, encodeEnvelope, encodeOp, encodePayload, entityId, opSigningHash, permissionNumber,
  sequenceScopeKey, type KindName, type PayloadOf, type SequenceScope,
} from './regras.ts';

export { assina, parDe, type Par };
export type Opcoes = {
  readonly nome: string;
  readonly par?: Par;
  readonly chave?: Buffer | null;
  readonly agora?: () => number;
  readonly ack?: number;
  readonly regra?: Regra;
  /** Emenda E3: mapa de mensagens que se copia barato. */
  readonly rapido?: boolean;
  /** Quanto aceita do registro de cada pessoa. Sem isto, tudo. */
  readonly cota?: Cota;
  readonly aviso?: number;
  /** Sem isto, não recomeça quando os guardiões somem. */
  readonly prazos?: Prazos;
  readonly mudo?: boolean;
};

export class No {
  readonly nome: string;
  readonly par: Par;
  readonly base: Ordem;
  readonly agora: () => number;

  constructor(store: any, o: Opcoes) {
    this.nome = o.nome;
    this.par = o.par ?? parDe(o.nome);
    this.agora = o.agora ?? Date.now;
    // Nos ensaios em que tudo sai muito mais rápido que no app, a cota acompanha: G15_COTA=60.
    const vezes = Number(process.env['G15_COTA'] ?? 0);
    const cota = o.cota ?? (vezes > 0 ? { ...COTA, porMinuto: COTA.porMinuto * vezes } : undefined);
    const { nome: _, ...resto } = o;
    this.base = new Ordem(store, { ...resto, par: this.par, ...(cota === undefined ? {} : { cota }) });
  }
  static async abre(store: any, o: Opcoes): Promise<No> {
    const n = new No(store, o);
    await n.base.ready();
    return n;
  }

  get chave(): Buffer { return this.base.key; }
  get id(): string { return this.base.id; }
  get writer(): string { return this.base.writer; }
  get erros(): string[] { return this.base.erros; }
  /** Os guardiões que confirmam agora. */
  guardas(): string[] { return [...this.base.guardas]; }
  /** O estado atual, com a parte provisória. */
  async estado(): Promise<Estado> { await this.base.update(); return this.base.ultimo; }
  /** O estado só até onde está confirmado. */
  async estadoFirme(): Promise<Estado> { await this.base.update(); return this.base.firme; }

  /** Assina uma op sem gravar. Os testes de ataque usam isto direto. */
  op<K extends KindName>(kind: K, payload: PayloadOf<K>, scope: SequenceScope = { kind: 'community' }, ts = this.agora(), authorSeq = this.base.numero()): { env: Buffer; seq: number } {
    const op = encodeOp({
      v: OP_VERSION, communityId: this.chave, kind: KINDS[kind], author: this.par.publicKey,
      sequenceScope: scope, authorSeq, ts, payload: encodePayload(kind, payload),
    });
    return { env: encodeEnvelope({ op, sig: assina(opSigningHash(op), this.par) }), seq: authorSeq };
  }

  async faz<K extends KindName>(kind: K, payload: PayloadOf<K>, scope: SequenceScope = { kind: 'community' }): Promise<number> {
    let seq = 0;
    await this.base.append(() => { const x = this.op(kind, payload, scope); seq = x.seq; return Buffer.concat([Buffer.from([TAG.op]), x.env]); });
    return seq;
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

  /** Os seis registros que toda comunidade tem (R-27), num lote só: ou entram todos, ou nenhum. A regra os quer numerados de 1 a 6. */
  async cria(): Promise<void> {
    const Z32 = Buffer.alloc(32);
    const base = ['send_messages', 'attach_files', 'add_reactions', 'voice_speak'] as const;
    await this.estado();
    const lote: Buffer[] = [];
    const poe = <K extends KindName>(kind: K, payload: unknown): number => {
      const { env, seq } = this.op(kind, payload as never, { kind: 'community' }, this.agora(), lote.length + 1);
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
    const { env } = this.op('member.join', {
      invitePublicKey: convite.publicKey, joinProof: assina(d, convite), displayName: this.nome, avatarColor: 1, blobsCoreKey: Buffer.alloc(32),
    } as never, { kind: 'community' }, ts);
    const w: Buffer = this.base.local.key;
    return Buffer.concat([Buffer.from([TAG.entrada]), w, assina(vinculo(this.chave, w), this.par), env]);
  }

  async recebe(pedido: Buffer): Promise<void> { await this.base.append(pedido); }

  async manda(texto: string, canal?: string): Promise<string> {
    const primeiro = async (): Promise<string | undefined> => [...(await this.estado()).ds.channels].find(([, c]) => c.deletedAt === undefined)?.[0];
    let id = canal ?? (await primeiro());
    // Logo depois de abrir, a ordem ainda está sendo lida.
    for (let i = 0; id === undefined && i < 200 && !this.base.closing; i++) { await new Promise((r) => setTimeout(r, 50)); id = await primeiro(); }
    if (id === undefined) throw new Error('sem canal');
    const scope: SequenceScope = { kind: 'channel', channelId: id };
    const seq = await this.faz('message.send', { channelId: id, content: texto, mentions: [] } as never, scope);
    return this.idDe('message', seq, scope);
  }

  async fecha(): Promise<void> { await this.base.close(); }
}
