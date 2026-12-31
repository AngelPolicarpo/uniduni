// Um computador da comunidade, para os ensaios: `Ordem` dá a ordem, `Memoria` faz o papel do banco do app, e aqui
// ficam as ações das pessoas.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import v8 from 'node:v8';
import Database from 'better-sqlite3';
import Corestore from 'corestore';
import { bancoDe } from '../../src/l0/corestore/loja.ts';
import Hypercore from 'hypercore';
import sodium from 'sodium-native';
import { dumpText, openViewDb, type ViewDb } from '../../src/l0/view/index.ts';
import type { FoldResult } from '../../src/l1/fold/index.ts';
import { entityId } from '../../src/l1/idgen/index.ts';
import {
  KINDS, OP_VERSION, encodeEnvelope, encodeOp, encodePayload, opSigningHash, sequenceScopeKey, type KindName, type PayloadOf, type SequenceScope,
} from '../../src/l1/opCodec/index.ts';
import { TAG, resumoDe, vinculo, type Banco, type Estado, type Lugar, type Par as ParDaOrdem, type Ponto } from '../../src/l1/ordem/index.ts';
import { ALL_PERMISSIONS, permissionNumber } from '../../src/l1/permissions/index.ts';
import { Projector } from '../../src/l1/projector/index.ts';
import { COTA, NaoEscreve, Ordem, type OpcoesDaOrdem, type Passada } from '../../src/l2/consenso/index.ts';

export type Par = ParDaOrdem & { readonly secretKey: Buffer };
/** O par de chaves de um nome. Só nos ensaios. */
export function parDe(nome: string): Par {
  const [publicKey, secretKey] = [Buffer.alloc(32), Buffer.alloc(64)];
  sodium.crypto_sign_seed_keypair(publicKey, secretKey, resumoDe('ensaio', nome));
  return { publicKey, secretKey, assina: (m) => { const s = Buffer.alloc(64); sodium.crypto_sign_detached(s, m, secretKey); return s; } };
}
export const assina = (m: Uint8Array, par: ParDaOrdem): Buffer => par.assina(m);
export const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');

/**
 * O papel do banco do app: guarda na memória a ordem que a tela veria, e reclama se o que recebe não encaixa. Com
 * BANCO=1 quem trabalha é o banco de verdade, e no fim se confere que o que ele tem é o que daria refazer do zero.
 */
export class Memoria implements Banco {
  #itens: { b: Buffer; rol: Buffer; res: FoldResult | null }[] = [];
  #firmes = 0;
  #salvo: Ponto | null = null;
  #ultimo: Ponto | null = null;
  readonly reclamacoes: string[] = [];
  readonly #arquivo: string | null;
  #view: ViewDb | null = null;
  #real: Projector | null = null;
  /** A ordem em disco, para quem morre e reabre ainda ter com o que conferir o banco. */
  #disco: Database.Database | null = null;
  #chave = '';
  constructor(arquivo: string | null) { this.#arquivo = arquivo; }
  abreDe(chave: Buffer): void {
    if (this.#arquivo === null) return;
    this.#chave = hex(chave);
    this.#disco = new Database(`${this.#arquivo}.ordem`);
    this.#disco.pragma('journal_mode = WAL'); this.#disco.pragma('synchronous = OFF');
    this.#disco.exec('CREATE TABLE IF NOT EXISTS ordem (i INTEGER PRIMARY KEY, b BLOB NOT NULL, rol BLOB NOT NULL, res BLOB NOT NULL)');
    this.#view = openViewDb(this.#arquivo);
    // Salva pontos com frequência, para as voltas atrás caírem dos dois lados deles.
    this.#real = new Projector(this.#view, this.#chave, { foldBuildId: 'ensaio', pontoACada: 40, aoPanico: (n, k, e) => { this.reclamacoes.push(`o fold lançou em ${n} (${k}): ${e}`); }, aoFalhar: (e) => { this.reclamacoes.push(`o banco falhou: ${(e as Error).message}`); } });
  }
  #dump(v: ViewDb): string { return dumpText(v, this.#chave) + JSON.stringify(v.prepare('SELECT id FROM messages WHERE rowid IN (SELECT rowid FROM messages_fts) ORDER BY id').all()); }
  /** O banco de verdade tem o que daria refazer tudo do zero, e o ponto salvo devolve o estado confirmado. */
  confere(firme: Estado, texto: (e: Estado) => string): string | null {
    if (this.#view === null || this.#ultimo === null) return null;
    const novo = openViewDb(':memory:');
    new Projector(novo, this.#chave, { foldBuildId: 'ensaio' }).sincroniza({ desde: 0, itens: this.#itens, firmes: this.#firmes, ponto: this.#ultimo });
    const [a, b] = [this.#dump(this.#view), this.#dump(novo)];
    novo.close();
    if (a !== b) { const [x, y] = [a.split('\n'), b.split('\n')]; const i = x.findIndex((l, k) => l !== y[k]); return `o banco não é o que daria refazer do zero: ${x[i]} <> ${y[i]}`; }
    // Nada confirmado: ainda não há ponto a salvar.
    if (this.#firmes === 0) return null;
    this.#real!.salva();
    // Reabrir desfaz o que passa do ponto: numa cópia do que está em disco agora, como se o app tivesse caído aqui.
    const copia = `${this.#arquivo}.copia`;
    for (const f of ['', '-wal']) if (existsSync(this.#arquivo + f)) copyFileSync(this.#arquivo + f, copia + f);
    const outro = openViewDb(copia);
    try {
      const p = new Projector(outro, this.#chave, { foldBuildId: 'ensaio' }).abre();
      return p !== null && texto(p.e) === texto(firme) ? null : `o ponto salvo não devolve o estado: ${p === null ? 'não há' : `${p.n} de ${this.#firmes}`}`;
    } finally { outro.close(); for (const f of ['', '-wal', '-shm']) rmSync(copia + f, { force: true }); }
  }
  fecha(): void { this.#real?.fecha(); this.#real = null; this.#view?.close(); this.#disco?.close(); this.#disco = null; }
  abre(): Ponto | null {
    if (this.#real !== null) {
      const p = this.#real.abre();
      if (p !== null && this.#itens.length < p.n) {
        this.#itens = (this.#disco!.prepare('SELECT b, rol, res FROM ordem WHERE i < ? ORDER BY i').all(p.n) as { b: Buffer; rol: Buffer; res: Buffer }[]).map((x) => ({ b: x.b, rol: x.rol, res: v8.deserialize(x.res) as FoldResult | null }));
        if (this.#itens.length < p.n) { this.reclamacoes.push(`o ponto salvo vai até ${p.n}, e a ordem até ${this.#itens.length}`); this.#itens = []; return null; }
        this.#ultimo = p;
      }
      this.#itens.length = this.#firmes = p?.n ?? 0;
      this.#salvo = p;
      return p;
    }
    if (this.#salvo !== null) { this.#itens.length = this.#salvo.n; this.#firmes = this.#salvo.n; }
    return this.#salvo;
  }
  zera(total: number): void { this.#itens = []; this.#firmes = 0; this.#salvo = null; this.#real?.zera(total); }
  sincroniza(x: { desde: number; itens: readonly Lugar[]; firmes: number; ponto: Ponto }): void {
    this.#noDisco(x.desde, x.itens as readonly Passada[]);
    this.#real?.sincroniza(x);
    this.#ultimo = x.ponto;
    if (x.desde !== this.#firmes) this.reclamacoes.push(`esperava a partir de ${this.#firmes} e veio de ${x.desde}`);
    if (x.ponto.n !== x.desde + x.firmes) this.reclamacoes.push(`o ponto diz ${x.ponto.n} e são ${x.desde + x.firmes}`);
    this.#itens.length = x.desde;
    for (const y of x.itens as readonly Passada[]) this.#itens.push({ b: Buffer.concat([Buffer.from(y.w, 'hex'), y.valor]), rol: y.rol, res: y.res });
    this.#firmes = x.ponto.n;
    if (this.#firmes > 0 && !this.#itens[this.#firmes - 1]!.rol.equals(x.ponto.rol)) this.reclamacoes.push(`o resumo em ${this.#firmes} não é o do ponto`);
    // De vez em quando salva, como o banco faz: às vezes dá para voltar atrás, às vezes não.
    if (this.#salvo === null || x.ponto.n - this.#salvo.n > 40) this.#salvo = x.ponto;
  }
  /** Antes do banco: o que ele guardar tem de estar aqui. */
  #noDisco(desde: number, itens: readonly Passada[]): void {
    const d = this.#disco;
    if (d === null) return;
    const poe = d.prepare('INSERT INTO ordem(i, b, rol, res) VALUES (?, ?, ?, ?)');
    d.transaction(() => {
      d.prepare('DELETE FROM ordem WHERE i >= ?').run(desde);
      itens.forEach((y, k) => { poe.run(desde + k, Buffer.concat([Buffer.from(y.w, 'hex'), y.valor]), y.rol, v8.serialize(y.res)); });
    })();
  }
  volta(n: number): boolean {
    if (this.#real !== null) { if (!this.#real.volta(n)) return false; this.#itens.length = n; this.#firmes = n; return true; }
    if (this.#salvo !== null && n < this.#salvo.n) { this.#salvo = null; return false; }
    this.#itens.length = n; this.#firmes = n;
    return true;
  }
  /** A ordem, com o autor na frente de cada registro. */
  get length(): number { return this.#itens.length; }
  get signedLength(): number { return this.#firmes; }
  get byteLength(): number { return this.#itens.reduce((n, x) => n + x.b.length, 0); }
  get(i: number): Buffer { return this.#itens[i]!.b; }
  /** O resumo dos primeiros `n`. */
  resumo(n: number): string { return n === 0 ? '' : hex(this.#itens[n - 1]!.rol); }
}

export type Opcoes = Omit<OpcoesDaOrdem, 'par' | 'cadeia' | 'banco' | 'relogio' | 'ensaio'> & {
  readonly nome: string;
  readonly par?: Par;
  readonly agora?: () => number;
  readonly mudo?: boolean;
};

export class No {
  readonly nome: string;
  readonly par: Par;
  readonly base: Ordem;
  readonly loja: Corestore;
  readonly view: Memoria;
  readonly agora: () => number;

  constructor(dir: string, o: Opcoes) {
    this.nome = o.nome;
    this.par = o.par ?? parDe(o.nome);
    this.agora = o.agora ?? Date.now;
    // Nos ensaios em que tudo sai muito mais rápido que no app, a cota acompanha: COTA_VEZES=60.
    const vezes = Number(process.env['COTA_VEZES'] ?? 0);
    const { nome: _n, agora: _a, mudo, ...resto } = o;
    mkdirSync(dir, { recursive: true });
    this.loja = new Corestore(bancoDe(join(dir, 'registros'), 'mensagens'));
    this.view = new Memoria(process.env['BANCO'] === undefined ? null : join(dir, 'view.db'));
    this.base = new Ordem(this.loja, {
      // Nos ensaios, cada mensagem é confirmada já: o que se mede é a ordem, e não a espera.
      calma: 0, prazos: null, cota: vezes > 0 ? { ...COTA, porMinuto: COTA.porMinuto * vezes } : null,
      ...(process.env['DIZ'] === undefined ? {} : { diz: (t: string) => { console.error(`   ${o.nome} ${t}`); } }),
      ...resto, par: this.par, cadeia: join(dir, 'cadeia.db'), banco: (chave) => { this.view.abreDe(chave); return this.view; }, relogio: this.agora, ensaio: { ...(mudo === true ? { mudo: true } : {}) },
    });
    // Como no app: até a entrada estar confirmada, quem entrou mostra o pedido a quem ainda não o conhece, e este o grava.
    this.base.recebe = async (_quem, pedido) => !('recusa' in (await this.base.escreve(pedido)));
    this.base.on('update', () => { if (this.base.pedido !== null && this.base.firme.escritorDe.get(this.id) === this.writer) this.base.pedido = null; });
  }
  static async abre(dir: string, o: Opcoes): Promise<No> {
    const n = new No(dir, o);
    await n.base.ready();
    return n;
  }

  get chave(): Buffer { return this.base.key; }
  get id(): string { return this.base.id; }
  get writer(): string { return this.base.writer; }
  get erros(): string[] { return [...this.base.erros, ...this.view.reclamacoes]; }
  /** Os guardiões que confirmam agora. */
  guardas(): string[] { return [...this.base.guardas]; }
  /** O estado atual, com a parte provisória. */
  async estado(): Promise<Estado> { await this.base.update(); return this.base.ultimo; }
  /** O estado só até onde está confirmado. */
  async estadoFirme(): Promise<Estado> { await this.base.update(); return this.base.firme; }

  /** Assina uma op sem gravar. Os testes de ataque usam isto direto. */
  op<K extends KindName>(kind: K, payload: PayloadOf<K>, scope: SequenceScope = { kind: 'community' }, ts = this.agora(), authorSeq = this.base.numero(scope)): { env: Buffer; seq: number } {
    const op = encodeOp({
      v: OP_VERSION, communityId: this.chave, kind: KINDS[kind], author: this.par.publicKey,
      sequenceScope: scope, authorSeq, ts, payload: encodePayload(kind, payload),
    });
    return { env: encodeEnvelope({ op, sig: this.par.assina(opSigningHash(op)) }), seq: authorSeq };
  }

  async faz<K extends KindName>(kind: K, payload: PayloadOf<K>, scope: SequenceScope = { kind: 'community' }): Promise<number> {
    let seq = 0;
    await this.base.append(() => { const x = this.op(kind, payload, scope); seq = x.seq; return Buffer.concat([Buffer.from([TAG.op]), x.env]); });
    return seq;
  }

  /** "Estou aqui". */
  async hora(): Promise<void> { await this.base.append(Buffer.from([TAG.presenca])); }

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
    poe('community.create', { name: 'Comunidade', iconColor: 0 });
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
      invitePublicKey: convite.publicKey, joinProof: convite.assina(d), displayName: this.nome, avatarColor: 1, blobsCoreKey: Buffer.alloc(32),
    } as never, { kind: 'community' }, ts);
    const w = this.base.local.key!;
    const pedido = Buffer.concat([Buffer.from([TAG.entrada]), w, this.par.assina(vinculo(this.chave, w)), env]);
    if (this.base.firme.escritorDe.get(this.id) !== this.writer) this.base.pedido = pedido;
    return pedido;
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

  /** A ponta deste computador numa conexão. */
  replica(inicia: boolean): any {
    const fio = Hypercore.createProtocolStream(inicia, { keyPair: this.par, ondiscoverykey: (dk) => this.base.serve(dk, fio.noiseStream.userData) });
    const { noiseStream: n } = fio;
    n.opened.then((ok: boolean) => { if (ok) this.base.conexao(n.userData, hex(n.remotePublicKey)); });
    n.on('close', () => { this.base.desconexao(n.userData); });
    return fio;
  }
  async fecha(): Promise<void> { await this.base.close(); this.view.fecha(); await this.loja.close(); }
}
export const naoEscreve = (e: unknown): boolean => e instanceof NaoEscreve || (e as Error).message === 'sem canal';
