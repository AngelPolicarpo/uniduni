// `viva` — L2. Os recados que não ficam guardados: quem está ligado, quem digita, quem está na sala de voz.
//
// Cada pessoa diz o seu a quem está ligado a ela. Quem recebe guarda por um tempo o mais novo de cada pessoa, e o
// passa só a quem não está ligado a quem o disse. Num grupo pequeno, em que todos se ligam a todos, ninguém repassa
// nada; num grande, chega a todos em poucos saltos.
//
// O recado vai assinado: quem repassa não consegue mudá-lo nem inventar um. Nada daqui entra na ordem da comunidade
// nem no disco, e perder um recado não estraga nada: o próximo diz tudo outra vez.
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import c from 'compact-encoding';
import type Protomux from 'protomux';
import type { ProtomuxChannel, ProtomuxMessage } from 'protomux';
import sodium from 'sodium-native';
import { resumoDe, type Par } from '../../l1/ordem/index.ts';
import { CLASSES, classeDe, type Classe, type Dirigida, type Guardada, type NomeDeClasse } from './classes.ts';

export * from './classes.ts';
export { Gente, STATUS, type Pessoa, type Status } from './gente.ts';

export const PROTOCOLO_VIVO = 'uniduni/viva/1';
const nomeDoCanal = (chave: Uint8Array): Buffer => resumoDe('canal-vivo/1', chave);

/** classe (1) | n (8) | autor (32) | assinatura (64) | [para (32)] | corpo */
const FIXO = 105;
/** Um recado repassado mais velho que isto, ou do futuro, pode ser um antigo que alguém guardou para repetir. */
const FRESCO_MS = 10 * 60_000;
/** A quantos se repassa, quando muitos precisariam: em poucos saltos assim já se cobre um grupo de milhares. */
const REPASSA_A = 6;
/** Quantos caminhos um recado para alguém a quem não se está ligado tenta. */
const CAMINHOS = 3;
/** Quem trouxe um recado de alguém sabe chegar até ele, e por este tempo a resposta pode voltar por ali. */
const VOLTA_MS = 10_000;
/** Um recado que partiu antes de os dois se ligarem ainda pode chegar por outra pessoa depois disso. */
const DEU_A_VOLTA_MS = 2_000;
/** Quando uma ligação cai, quantos dos que estão ligados aos dois lados contam a um o que o outro disse. */
const CONTAM = 3;
/** A quantos vizinhos quem acaba de chegar pede tudo o que sabem. */
const PERGUNTA_A = 3;
/** Quanto um vizinho pode falar, em bytes: uma folga que enche devagar. O que passa disso não é lido. */
const FALA = { folga: 2 * 1024 * 1024, porSegundo: 128 * 1024 };
const LEMBRA = 4_000;
/** Recados falsos que se toleram de um vizinho. */
const FALSOS = 20;
/** Quanto se espera por uma resposta. */
const RESPOSTA_MS = 5_000;

type Vivo = { readonly n: number; readonly bytes: Buffer; readonly corpo: unknown; ate: number };
type Meu = { corpo: unknown; em: number; renova: number; mudou: boolean };
type Balde = { resta: number; em: number };
type Lido = { readonly k: NomeDeClasse; readonly n: number; readonly autor: string; readonly para: string | null; readonly corpo: Buffer; readonly bytes: Buffer };

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
/** Bastam 8 bytes para dizer a quem se está ligado. */
const curto = (id: string): string => id.slice(0, 16);

function le(b: Buffer): Lido | null {
  const k = b.length >= FIXO ? classeDe(b[0]!) : null;
  if (k === null) return null;
  const classe: Classe = CLASSES[k];
  const inicio = FIXO + (classe.dirigida === true ? 32 : 0);
  if (b.length < inicio || b.length - inicio > classe.bytes) return null;
  return { k, n: Number(b.readBigUInt64BE(1)), autor: hex(b.subarray(9, 41)), para: classe.dirigida === true ? hex(b.subarray(FIXO, inicio)) : null, corpo: b.subarray(inicio), bytes: b };
}
const assinado = (chave: Uint8Array, b: Buffer): Buffer => resumoDe('viva/1', chave, b.subarray(0, 41), b.subarray(FIXO));

class Ponta {
  readonly mux: Protomux;
  readonly id: string;
  readonly canal: ProtomuxChannel | null;
  readonly #recados: ProtomuxMessage<Buffer> | null;
  readonly #ligacoes: ProtomuxMessage<Buffer> | null;
  /** A quem ele diz estar ligado, nesta comunidade. */
  readonly ligadoA = new Set<string>();
  /** O mais novo de cada pessoa que ele já tem. */
  readonly sabe = new Map<string, number>();
  #saida: Buffer[] = [];
  #agendada = false;
  #resta = FALA.folga;
  #em = performance.now();
  vivo = true;
  /** Desde quando os dois lados se falam por aqui. `null`: ainda não. */
  desde: number | null = null;
  /** Recados com assinatura falsa que vieram por ele. */
  falsos = 0;

  constructor(mux: Protomux, chave: Uint8Array, id: string, abriu: (p: Ponta) => void, chegou: (p: Ponta, b: Buffer) => void, ligou: (p: Ponta, tudo: boolean, perdeu: readonly string[]) => void, fim: (p: Ponta) => void) {
    this.mux = mux; this.id = id;
    this.canal = mux.createChannel({
      protocol: PROTOCOLO_VIVO, id: nomeDoCanal(chave),
      onopen: () => { this.desde = performance.now(); abriu(this); },
      onclose: () => { this.vivo = false; fim(this); },
    });
    this.#recados = this.canal?.addMessage<Buffer>({
      encoding: c.raw,
      onmessage: (m) => {
        const b = Buffer.from(m.buffer, m.byteOffset, m.byteLength);
        if (!this.#gasta(b.length)) return;
        for (let i = 0; i + 4 <= b.length;) {
          const fim = i + 4 + b.readUInt32BE(i);
          if (fim > b.length) return;
          chegou(this, Buffer.from(b.subarray(i + 4, fim)));
          i = fim;
        }
      },
    }) ?? null;
    this.#ligacoes = this.canal?.addMessage<Buffer>({
      encoding: c.raw,
      onmessage: (m) => {
        const b = Buffer.from(m.buffer, m.byteOffset, m.byteLength);
        if (!this.#gasta(b.length) || b.length < 3 || (b.length - 3) % 8 !== 0) return;
        const [marcas, mais] = [b[0]!, b.readUInt16BE(1)];
        const perdeu: string[] = [];
        if ((marcas & 1) !== 0) this.ligadoA.clear();
        for (let i = 3, k = 0; i < b.length; i += 8, k++) { const x = b.toString('hex', i, i + 8); if (k < mais) this.ligadoA.add(x); else if (this.ligadoA.delete(x)) perdeu.push(x); }
        ligou(this, (marcas & 2) !== 0, perdeu);
      },
    }) ?? null;
    if (this.canal === null) this.vivo = false; else this.canal.open();
  }
  #gasta(n: number): boolean {
    const agora = performance.now();
    this.#resta = Math.min(FALA.folga, this.#resta + ((agora - this.#em) / 1000) * FALA.porSegundo);
    this.#em = agora;
    if (this.#resta < n) return false;
    this.#resta -= n;
    return true;
  }
  /** O que se diz no mesmo instante vai junto. */
  manda(b: Buffer): void {
    this.#saida.push(b);
    if (this.#agendada) return;
    this.#agendada = true;
    setImmediate(() => { this.despacha(); });
  }
  despacha(): void {
    this.#agendada = false;
    const v = this.#saida;
    this.#saida = [];
    if (v.length === 0 || !this.vivo) return;
    const partes: Buffer[] = [];
    for (const b of v) { const n = Buffer.alloc(4); n.writeUInt32BE(b.length); partes.push(n, b); }
    try { this.#recados!.send(Buffer.concat(partes)); } catch { /* a conexão caiu */ }
  }
  /** `reset`: a lista toda, e não o que mudou nela. `tudo`: conte-me também o que sabe dos outros. */
  dizLigacoes(mais: readonly string[], menos: readonly string[], reset: boolean, tudo: boolean): void {
    if (!this.vivo) return;
    const b = Buffer.alloc(3);
    b[0] = (reset ? 1 : 0) | (tudo ? 2 : 0);
    b.writeUInt16BE(mais.length, 1);
    try { this.#ligacoes!.send(Buffer.concat([b, ...[...mais, ...menos].map((x) => Buffer.from(x, 'hex'))])); } catch { /* a conexão caiu */ }
  }
  /** O que estava para sair vai antes. */
  fecha(): void { if (this.vivo) { this.despacha(); this.canal!.close(); } }
}

export type OpcoesDaViva = {
  readonly chave: Buffer;
  readonly par: Par;
  /** A hora, já acertada com a das pessoas de confiança. */
  readonly agora: () => number;
  /** É membro? Só de membros se ouve e a membros se fala. */
  readonly aceita: (id: string) => boolean;
  /** Só nos ensaios: tudo mais depressa. */
  readonly vezes?: number;
};

/** Por que um recado deixou de valer: a pessoa disse que acabou, ficou sem dar notícia, ou não é mais membro. */
export type Fim = 'calou' | 'venceu' | 'fora';
type Atende = (autor: string, pergunta: any) => object | null | Promise<object | null>;

/**
 * Eventos: `recado(classe, autor, corpo | null, fim?)`, `dirigido(classe, autor, corpo)`, `ligacoes`, e `perdida(id)`: do lado
 * dessa pessoa, a ligação que se vê daqui já acabou.
 */
export class Viva extends EventEmitter {
  readonly id: string;
  readonly #o: OpcoesDaViva;
  readonly #vezes: number;
  readonly #conexoes = new Map<Protomux, string>();
  readonly #pontas = new Map<Protomux, Ponta>();
  readonly #vivos = new Map<NomeDeClasse, Map<string, Vivo>>();
  readonly #meus = new Map<Guardada, Meu>();
  readonly #baldes = new Map<string, Balde>();
  readonly #passaram = new Set<string>();
  readonly #ultimo = new Map<NomeDeClasse, number>();
  readonly #perguntas = new Map<string, { para: string; responde: (v: any) => void }>();
  readonly #atendem = new Set<Atende>();
  #perguntei = 0;
  #ditas = new Set<string>();
  #dizendo = false;
  #relogio: NodeJS.Timeout | null = null;
  #quando = Infinity;
  #fechada = false;

  constructor(o: OpcoesDaViva) {
    super();
    this.setMaxListeners(30);
    this.#o = o;
    this.#vezes = o.vezes ?? 1;
    this.id = hex(o.par.publicKey);
  }

  // ── Conexões ──────────────────────────────────────────────────────────────────────────

  /** Uma conexão autenticada com alguém. O canal só abre com membros. */
  conexao(mux: Protomux, id: string): void {
    if (this.#fechada || this.#conexoes.has(mux)) return;
    this.#conexoes.set(mux, id);
    mux.pair({ protocol: PROTOCOLO_VIVO, id: nomeDoCanal(this.#o.chave) }, () => { this.#abre(mux, id); });
    this.#abre(mux, id);
  }
  desconexao(mux: Protomux): void {
    if (!this.#conexoes.delete(mux)) return;
    mux.unpair({ protocol: PROTOCOLO_VIVO, id: nomeDoCanal(this.#o.chave) });
    this.#pontas.get(mux)?.fecha();
  }
  /** Quem é membro mudou. */
  reve(): void {
    for (const [mux, id] of this.#conexoes) if (this.#o.aceita(id)) this.#abre(mux, id); else this.#pontas.get(mux)?.fecha();
    for (const [k, v] of this.#vivos) for (const autor of [...v.keys()]) if (autor !== this.id && !this.#o.aceita(autor)) { v.delete(autor); this.emit('recado', k, autor, null, 'fora'); }
  }
  #abre(mux: Protomux, id: string): void {
    // Outro computador da mesma pessoa não conta: o que ele diria é em nome dela.
    if (this.#fechada || id === this.id || !this.#conexoes.has(mux) || this.#pontas.has(mux) || !this.#o.aceita(id)) return;
    const p = new Ponta(mux, this.#o.chave, id, (x) => { this.#abriu(x); }, (x, b) => { this.#chegou(x, b); }, (x, tudo, perdeu) => { if (tudo) this.#contaTudo(x); for (const quem of perdeu) this.#contaDe(x, quem); this.emit('ligacoes'); }, (x) => { this.#acabou(x); });
    if (p.vivo) this.#pontas.set(mux, p);
  }
  #abriu(p: Ponta): void {
    const lista = this.#ligadoA();
    p.dizLigacoes(lista, [], true, this.#perguntei++ < PERGUNTA_A);
    for (const k of this.#meus.keys()) { const v = this.#vivos.get(k)?.get(this.id); if (v !== undefined) this.#manda(p, k, this.id, v); }
    this.#dizLigacoes();
  }
  #contaTudo(p: Ponta): void {
    for (const [k, v] of this.#vivos) for (const [autor, x] of v) if (autor !== p.id && autor !== this.id && !p.ligadoA.has(curto(autor))) this.#manda(p, k, autor, x);
  }
  /** A ligação dele com alguém caiu. O que essa pessoa disse nesse meio ele não ouviu: conta quem está ligado aos dois. */
  #contaDe(p: Ponta, quem: string): void {
    const autor = this.ligados.find((id) => curto(id) === quem);
    if (autor === undefined) return;
    const vez = (id: string): string => resumoDe('conta/1', Buffer.from(`${quem}${curto(p.id)}${id}`, 'hex')).toString('hex');
    const antes = this.#abertas().filter((q) => q !== p && q.id !== autor && q.ligadoA.has(quem) && q.ligadoA.has(curto(p.id)) && vez(curto(q.id)) < vez(curto(this.id)));
    if (new Set(antes.map((q) => q.id)).size < CONTAM) for (const [k, v] of this.#vivos) { const x = v.get(autor); if (x !== undefined) this.#manda(p, k, autor, x); }
  }
  #acabou(p: Ponta): void {
    if (this.#pontas.get(p.mux) !== p) return;
    this.#pontas.delete(p.mux);
    for (const [id, x] of this.#veioPor) if (x.p === p) this.#veioPor.delete(id);
    if (this.#pontas.size === 0) this.#perguntei = 0;
    // Se ele continua ligado a outros, o próximo recado dele chega por eles. Se não, não se espera a validade toda.
    const agora = performance.now();
    for (const [k, v] of this.#vivos) { const x = v.get(p.id); if (x !== undefined) { x.ate = Math.min(x.ate, agora + this.#validade(k) / 3 + 3_000 / this.#vezes); this.#agenda(x.ate); } }
    this.#dizLigacoes();
  }
  #abertas(): Ponta[] { return [...this.#pontas.values()].filter((p) => p.vivo && p.desde !== null); }
  #ligadoA(): string[] { return [...new Set(this.#abertas().map((p) => curto(p.id)))]; }
  /** Conta aos vizinhos a quem se está ligado, um instante depois de mudar. */
  #dizLigacoes(): void {
    this.emit('ligacoes');
    if (this.#dizendo || this.#fechada) return;
    this.#dizendo = true;
    setTimeout(() => {
      this.#dizendo = false;
      if (this.#fechada) return;
      const lista = new Set(this.#ligadoA());
      const [mais, menos] = [[...lista].filter((x) => !this.#ditas.has(x)), [...this.#ditas].filter((x) => !lista.has(x))];
      this.#ditas = lista;
      if (mais.length + menos.length > 0) for (const p of this.#abertas()) p.dizLigacoes(mais, menos, false, false);
    }, 400 / this.#vezes).unref();
  }
  /** Com quem se fala direto agora. */
  get ligados(): string[] { return [...new Set(this.#abertas().map((p) => p.id))]; }
  /** Direto, ou por meio de alguém. */
  alcanca(id: string): boolean { return this.#porOnde(id, this.#abertas()).length > 0; }
  /**
   * Direto; senão, por quem está ligado a ele; senão, por quem acabou de trazer um recado dele. E, se quem está ligado a mim
   * me falou por outra pessoa, pelos dois: a ligação direta pode já não chegar até ele.
   */
  #porOnde(id: string, abertas: readonly Ponta[]): Ponta[] {
    const veio = this.#veioPor.get(id);
    const volta = veio !== undefined && performance.now() - veio.em < VOLTA_MS / this.#vezes && abertas.includes(veio.p) ? [veio.p] : [];
    const direto = abertas.findLast((p) => p.id === id);
    if (direto !== undefined) return [direto, ...volta];
    const quem = abertas.filter((p) => p.ligadoA.has(curto(id)));
    return quem.length > 0 ? quem : volta;
  }
  /**
   * Com esta pessoa, algo que ia de um computador ao outro parou de chegar: a ligação direta pode ter acabado sem que ninguém
   * notasse. Por um tempo, os recados para ela vão também por quem mais a alcança.
   */
  duvida(id: string): void { this.#duvidas.set(id, performance.now() + VOLTA_MS / this.#vezes); }
  readonly #duvidas = new Map<string, number>();
  /** Quem está ligado aos dois. */
  entre(id: string): string[] { return [...new Set(this.#porOnde(id, this.#abertas().filter((p) => p.id !== id)).map((p) => p.id))]; }

  // ── Dizer ─────────────────────────────────────────────────────────────────────────────

  #validade(k: NomeDeClasse): number { return CLASSES[k].validade / this.#vezes; }
  #monta(k: NomeDeClasse, corpo: unknown, para: string | null): Lido {
    const n = Math.max(Math.floor(this.#o.agora()), (this.#ultimo.get(k) ?? 0) + 1);
    this.#ultimo.set(k, n);
    const cabeca = Buffer.alloc(FIXO);
    cabeca[0] = CLASSES[k].n;
    cabeca.writeBigUInt64BE(BigInt(n), 1);
    this.#o.par.publicKey.copy(cabeca, 9);
    const texto = Buffer.from(corpo === null ? '' : JSON.stringify(corpo), 'utf8');
    const bytes = Buffer.concat([cabeca, ...(para === null ? [] : [Buffer.from(para, 'hex')]), texto]);
    this.#o.par.assina(assinado(this.#o.chave, bytes)).copy(bytes, 41);
    return { k, n, autor: this.id, para, corpo: texto, bytes };
  }
  /** Passa a valer até mudar ou `cala`: renova sozinho. */
  diz(k: Guardada, corpo: unknown): void {
    if (this.#fechada) return;
    const meu = this.#meus.get(k) ?? { corpo, em: -Infinity, renova: 0, mudou: false };
    this.#meus.set(k, meu);
    meu.corpo = corpo;
    const falta = meu.em + CLASSES[k].cada / this.#vezes - performance.now();
    if (falta <= 0) this.#publica(k, meu);
    else { meu.mudou = true; this.#agenda(performance.now() + falta); }
  }
  /** Acabou: quem ouve esquece já, sem esperar vencer. */
  cala(k: Guardada): void {
    if (!this.#meus.delete(k)) return;
    this.#vivos.get(k)?.delete(this.id);
    const { bytes } = this.#monta(k, null, null);
    for (const p of this.#abertas()) p.manda(bytes);
    this.emit('recado', k, this.id, null, 'calou');
  }
  #publica(k: Guardada, meu: Meu): void {
    const x = this.#monta(k, meu.corpo, null);
    const agora = performance.now();
    meu.em = agora; meu.mudou = false;
    // Um pouco diferente em cada um: senão todos renovam juntos.
    meu.renova = agora + (this.#validade(k) / 3) * (0.85 + 0.3 * Math.random());
    const v: Vivo = { n: x.n, bytes: x.bytes, corpo: meu.corpo, ate: Infinity };
    this.#mapa(k).set(this.id, v);
    for (const p of this.#abertas()) this.#manda(p, k, this.id, v);
    this.#agenda(meu.renova);
    this.emit('recado', k, this.id, meu.corpo);
  }
  #manda(p: Ponta, k: NomeDeClasse, autor: string, v: Vivo): void {
    const nome = `${k}/${autor}`;
    if ((p.sabe.get(nome) ?? 0) >= v.n) return;
    p.sabe.set(nome, v.n);
    p.manda(v.bytes);
  }
  /** Só para uma pessoa. `false`: agora não há caminho até ela. */
  manda(para: string, k: Dirigida, corpo: unknown): boolean {
    if (this.#fechada || para === this.id || !this.alcanca(para)) return false;
    // Quem recebe decide pela sala em que estou: a mudança que ainda espera o intervalo vai na frente.
    const sala = this.#meus.get('sala');
    if (sala?.mudou === true) this.#publica('sala', sala);
    const x = this.#monta(k, corpo, para);
    return this.#encaminha(x, null);
  }
  #encaminha(x: Lido, de: Ponta | null): boolean {
    const abertas = this.#abertas().filter((p) => p !== de && p.id !== x.autor);
    const quem = this.#porOnde(x.para!, abertas);
    const direto = quem[0]?.id === x.para;
    const outros = direto && de === null && (this.#duvidas.get(x.para!) ?? 0) > performance.now() ? this.#porOnde(x.para!, abertas.filter((p) => p.id !== x.para)) : [];
    for (const p of new Set([...(direto ? quem : []), ...sorteia(direto ? outros : quem, de === null ? CAMINHOS : 1)])) p.manda(x.bytes);
    return quem.length > 0;
  }

  // ── Ouvir ─────────────────────────────────────────────────────────────────────────────

  #mapa(k: NomeDeClasse): Map<string, Vivo> { let m = this.#vivos.get(k); if (m === undefined) this.#vivos.set(k, (m = new Map())); return m; }
  /** O que cada um disse por último, e ainda vale. */
  de(k: Guardada): Map<string, any> { return new Map([...(this.#vivos.get(k) ?? [])].map(([id, v]) => [id, v.corpo])); }
  um(k: Guardada, id: string): any { return this.#vivos.get(k)?.get(id)?.corpo ?? null; }

  #cabe(k: NomeDeClasse, autor: string): boolean {
    const [nome, agora, { cada, rajada }] = [`${k}/${autor}`, performance.now(), CLASSES[k]];
    const b = this.#baldes.get(nome) ?? { resta: rajada, em: agora };
    // Folga de um terço: o relógio e a rede de quem fala não são perfeitos.
    b.resta = Math.min(rajada, b.resta + ((agora - b.em) * 1.3 * this.#vezes) / cada);
    b.em = agora;
    this.#baldes.set(nome, b);
    if (b.resta < 1) return false;
    b.resta--;
    return true;
  }
  /** Antes de contar na cota de quem assina: senão um falso gastaria a dele. */
  #vale(x: Lido, p: Ponta): boolean {
    // De quem está na outra ponta, a conexão já é a prova de que é de agora.
    if (x.autor !== p.id && Math.abs(x.n - this.#o.agora()) > FRESCO_MS) return false;
    if (sodium.crypto_sign_verify_detached(x.bytes.subarray(41, FIXO), assinado(this.#o.chave, x.bytes), Buffer.from(x.autor, 'hex'))) return true;
    // Nenhum app direito repassa um recado que não confere.
    if (++p.falsos > FALSOS) p.fecha();
    return false;
  }
  #chegou(p: Ponta, b: Buffer): void {
    const x = le(b);
    if (this.#fechada || x === null || x.autor === this.id || !this.#o.aceita(x.autor)) return;
    if (x.para !== null) { this.#chegouDirigido(p, x); return; }
    const k = x.k as Guardada;
    const nome = `${k}/${x.autor}`;
    p.sabe.set(nome, Math.max(x.n, p.sabe.get(nome) ?? 0));
    const mapa = this.#mapa(k);
    const tinha = mapa.get(x.autor);
    if (x.n <= (tinha?.n ?? this.#calados.get(nome) ?? 0) || !this.#vale(x, p) || !this.#cabe(k, x.autor)) return;
    let corpo: unknown = null;
    if (x.corpo.length > 0) try { corpo = JSON.parse(x.corpo.toString('utf8')); } catch { return; }
    const v: Vivo = { n: x.n, bytes: x.bytes, corpo, ate: performance.now() + this.#validade(k) };
    if (corpo === null) { mapa.delete(x.autor); this.#calados.set(nome, x.n); } else { mapa.set(x.autor, v); this.#calados.delete(nome); this.#agenda(v.ate); }
    const a = curto(x.autor);
    for (const q of sorteia(this.#abertas().filter((y) => y !== p && y.id !== x.autor && !y.ligadoA.has(a) && (y.sabe.get(nome) ?? 0) < x.n), REPASSA_A)) this.#manda(q, k, x.autor, v);
    if (corpo !== null) this.emit('recado', k, x.autor, corpo);
    else if (tinha !== undefined) this.emit('recado', k, x.autor, null, 'calou');
  }
  /**
   * Por quem veio o último recado de cada um, se não foi direto. A notícia de a quem ele se ligou demora um pouco mais que o
   * recado.
   */
  readonly #veioPor = new Map<string, { readonly p: Ponta; readonly em: number }>();
  /** O último de quem disse que acabou: um repetido, atrasado, não o traz de volta. */
  readonly #calados = new Map<string, number>();
  #chegouDirigido(p: Ponta, x: Lido): void {
    if (p.id === x.autor) this.#veioPor.delete(x.autor);
    const nome = `${x.k}/${x.autor}/${x.n}`;
    if (this.#passaram.has(nome) || !this.#vale(x, p) || !this.#cabe(x.k, x.autor)) return;
    this.#passaram.add(nome);
    if (this.#passaram.size > LEMBRA) this.#passaram.delete(this.#passaram.values().next().value!);
    if (p.id !== x.autor) this.#deuAVolta(p, x);
    if (x.para !== this.id) { if (this.#o.aceita(x.para!)) this.#encaminha(x, p); return; }
    let corpo: unknown;
    try { corpo = JSON.parse(x.corpo.toString('utf8')); } catch { return; }
    if (x.k === 'pedido') this.#pedido(x.autor, corpo); else this.emit('dirigido', x.k, x.autor, corpo);
  }

  /** Quem está ligado a alguém fala direto com ele. Se o recado veio por outra pessoa, do lado de quem o disse a ligação acabou. */
  #deuAVolta(p: Ponta, x: Lido): void {
    const agora = performance.now();
    const diretas = this.#abertas().filter((q) => q.id === x.autor);
    if (diretas.some((q) => agora - q.desde! < DEU_A_VOLTA_MS / this.#vezes)) return;
    this.#veioPor.set(x.autor, { p, em: agora });
    if (diretas.length > 0 && x.para === this.id) this.emit('perdida', x.autor);
  }

  // ── Perguntar e responder ─────────────────────────────────────────────────────────────

  /** Pergunta a uma pessoa. `null`: não há caminho até ela, ou ela não respondeu a tempo. */
  pede(para: string, pergunta: object, prazo = RESPOSTA_MS): Promise<any> {
    return new Promise((resolve) => {
      const i = randomBytes(9).toString('base64url');
      const relogio = setTimeout(() => { fim(null); }, prazo / this.#vezes);
      const fim = (v: any): void => { clearTimeout(relogio); this.#perguntas.delete(i); resolve(v); };
      this.#perguntas.set(i, { para, responde: fim });
      if (!this.manda(para, 'pedido', { i, q: pergunta })) fim(null);
    });
  }
  /** Quem responde ao que os outros perguntam: vale a primeira resposta que não for `null`. */
  atende(fn: Atende): () => void { this.#atendem.add(fn); return () => { this.#atendem.delete(fn); }; }
  #pedido(autor: string, x: any): void {
    if (typeof x !== 'object' || x === null) return;
    if (typeof x.r === 'string') { const p = this.#perguntas.get(x.r); if (p?.para === autor && typeof x.v === 'object' && x.v !== null) p.responde(x.v); return; }
    if (typeof x.i !== 'string' || x.i.length > 24 || typeof x.q !== 'object' || x.q === null) return;
    void (async () => {
      for (const fn of [...this.#atendem]) {
        const v = await fn(autor, x.q);
        if (v !== null) { this.manda(autor, 'pedido', { r: x.i, v }); return; }
      }
    })().catch(() => { /* sem resposta, quem perguntou desiste sozinho */ });
  }

  // ── O tempo ───────────────────────────────────────────────────────────────────────────

  /** Um relógio só, para o que vier primeiro. */
  #agenda(quando: number): void {
    if (this.#fechada || quando >= this.#quando) return;
    if (this.#relogio !== null) clearTimeout(this.#relogio);
    this.#quando = quando;
    this.#relogio = setTimeout(() => { this.#relogio = null; this.#quando = Infinity; this.#ronda(); }, Math.max(5, quando - performance.now()));
    this.#relogio.unref();
  }
  #ronda(): void {
    const agora = performance.now();
    let proximo = Infinity;
    for (const [k, meu] of this.#meus) {
      const vez = meu.mudou ? meu.em + CLASSES[k].cada / this.#vezes : meu.renova;
      if (vez <= agora) this.#publica(k, meu); else proximo = Math.min(proximo, vez);
    }
    for (const [k, v] of this.#vivos) for (const [autor, x] of [...v]) {
      if (x.ate > agora) { proximo = Math.min(proximo, x.ate); continue; }
      v.delete(autor);
      this.emit('recado', k, autor, null, 'venceu');
    }
    if (this.#baldes.size > LEMBRA) for (const [nome, b] of this.#baldes) if (agora - b.em > 60_000) this.#baldes.delete(nome);
    for (const [id, ate] of this.#duvidas) if (ate <= agora) this.#duvidas.delete(id);
    if (this.#calados.size > LEMBRA) for (const nome of [...this.#calados.keys()].slice(0, LEMBRA / 2)) this.#calados.delete(nome);
    this.#agenda(proximo);
  }

  /** Diz a todos que acabou, e sai. */
  fecha(): void {
    if (this.#fechada) return;
    for (const k of [...this.#meus.keys()]) this.cala(k);
    this.#fechada = true;
    if (this.#relogio !== null) clearTimeout(this.#relogio);
    for (const p of [...this.#perguntas.values()]) p.responde(null);
    for (const mux of [...this.#conexoes.keys()]) this.desconexao(mux);
  }
}

function sorteia<T>(v: readonly T[], n: number): T[] {
  if (v.length <= n) return [...v];
  const r = [...v];
  for (let i = 0; i < n; i++) { const j = i + Math.floor(Math.random() * (r.length - i)); [r[i], r[j]] = [r[j]!, r[i]!]; }
  return r.slice(0, n);
}
