// O registro desta pessoa: o que fazer quando ele deixa de servir.
//
// Um registro com duas versões para, para sempre (quem restaurou um backup e continuou escrevendo cai aqui
// sem culpa). Então este computador começa outro, pede a um vizinho que o ponha na ordem no lugar do antigo,
// e regrava o que tinha escrito e a ordem não pegou. A pessoa continua a mesma: só o registro muda.
//
// Só se regrava depois que a parada do antigo está confirmada: antes disso ainda não se sabe o que ficou de
// fora, e a mesma mensagem apareceria duas vezes.
import type Hypercore from 'hypercore';
import crypto from 'hypercore-crypto';
import { authorSequenceKey } from '../../l1/fold/index.ts';
import { decodeEnvelope, decodeOp, encodeEnvelope, encodeOp, opSigningHash, verifySignature } from '../../l1/opCodec/index.ts';
import { TAG, ZEROS, confiaveisDe, decodifica, passo, pedidoDeTroca, resumoDe, type Estado } from '../../l1/ordem/index.ts';
import { abreRegistro } from './ajustes.ts';
import type { Ordem } from './ordem.ts';
import type { Recado, Vizinho } from './vizinho.ts';

type Guardado = {
  nome: string;
  /** Todos os registros que este computador já usou, do mais antigo ao atual. */
  meus: string[];
  /** O que estava numa versão que foi jogada fora, ou veio de outro computador da mesma pessoa. */
  valores: [w: string, valor: string][];
  /**
   * O resumo do que já foi regravado, e em qual registro. Regravar não é o fim: se aquele registro também não
   * ficar na ordem, o que estava nele tem de ir para o seguinte. `OUTRO`: entregue ao outro computador.
   */
  feitos: [resumo: string, em: string][];
  /** O que está sendo gravado agora. Anotado antes: se o app fechar no meio, dá para saber se entrou. */
  gravando: { feito: string; valor: string; em: string } | null;
  /** `registro/resumo` do que está na ordem confirmada mas não valeu, porque o registro não era o desta pessoa. */
  recusados: string[];
  /** Este computador toma o lugar do que escreve hoje, seja qual for. Vale até o registro daqui ser o confirmado. */
  quer?: boolean;
  /** Onde estava a pasta quando se escreveu aqui pela última vez. */
  lugar?: string;
};
const OUTRO = 'outro';
/** Quantas ações por vez ao outro computador. */
const LOTE = 200;
/** O que um membro guarda para entregar a outro computador de alguém: por pessoa, e no total. */
const MALAS = { porPessoa: 4, bytes: 512 * 1024, total: 64 };
/** O que eu escrevi num computador e deve ser regravado no registro `w`, em outro. */
type Mala = { v: string[]; w: string; s: string };
const textoDaMala = (chave: Uint8Array, m: Omit<Mala, 's'>): Buffer => resumoDe('herda/1', chave, m.w, ...m.v);
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const curto = (v: Uint8Array): string => resumoDe(v).toString('hex', 0, 16);
const daOrdem = (v: Buffer): boolean => v[0] === TAG.op || v[0] === TAG.entrada;

export class Proprio {
  readonly o: Ordem;
  #g: Guardado = { nome: 'local', meus: [], valores: [], feitos: [], gravando: null, recusados: [] };
  /** Esta conta passou a escrever em outro computador, e este parou: a tela precisa dizer. */
  parado = false;
  #pediuEm = -Infinity;
  #vez = 0;
  /** Em que situação já se conferiu tudo. Enquanto ela não muda, não há o que olhar de novo. */
  #conferido = '';
  constructor(o: Ordem) { this.o = o; }

  async abre(): Promise<Hypercore> {
    this.#g = this.o.lembra<Guardado>('proprio') ?? this.#g;
    if (this.#g.meus.length === 0 && this.o.lugar !== null) this.#g.lugar = this.o.lugar;
    const core = await this.#adota();
    if (core.writable) return core;
    // Quem perdeu a cadeia não lembra que já tinha trocado este registro, e o que há aqui dele é a versão dos outros.
    this.#outroNome();
    return this.#adota();
  }
  async #adota(): Promise<Hypercore> {
    const core = this.o.store.get({ name: this.#g.nome });
    await abreRegistro(core);
    const w = hex(core.key!);
    if (this.#g.meus.at(-1) !== w) { this.#g.meus.push(w); this.#salva(true); }
    return core;
  }
  /** A pasta é uma cópia, e ainda não se sabe se dá para continuar neste registro. */
  get duvida(): boolean { return this.o.lugar !== null && this.#g.lugar !== this.o.lugar; }
  /**
   * O que está no disco já foi lido. Se a pasta é uma cópia, os outros podem ter mais deste registro do que há aqui:
   * continuar nele seria fazer outra versão, e o que eles leram da primeira se perderia. Então começa outro, como quem
   * restaurou o backup. Quem está sozinho continua no mesmo: ninguém leu mais, e não há quem ponha o novo na ordem.
   */
  async chegou(): Promise<void> {
    const { lugar, id, ultimo } = this.o;
    if (!this.duvida) return;
    this.#g.lugar = lugar!;
    const ativos = [...ultimo.ds.members].filter(([, m]) => m.state === 'active');
    if (ativos.length === 1 && ativos[0]![0] === id) { this.#salva(true); return; }
    this.#g.quer = true;
    await this.#novo();
  }
  #salva(jaNoDisco = false): void { this.o.guarda('proprio', this.#g, jaNoDisco); }
  /** Para o diagnóstico. */
  texto(): string { return `${this.#g.meus.map((w) => w.slice(0, 4)).join('>')} guardados=${this.#g.valores.length} feitos=${this.#g.feitos.length}${this.#g.gravando === null ? '' : ' gravando'}`; }
  meu(w: string): boolean { return this.#g.meus.includes(w); }
  get meus(): readonly string[] { return this.#g.meus; }
  /** Ainda há o que entregar ao outro computador? */
  sobras = 0;

  /** Um nome sorteado: duas cópias do mesmo backup não podem começar o mesmo registro. */
  #outroNome(): void { this.#g.nome = `local-${hex(crypto.randomBytes(8))}`; }
  async #novo(): Promise<void> {
    this.#outroNome();
    this.o.local = await this.#adota();
    this.o.conta('começou outro registro');
    this.#pediuEm = -Infinity;
  }
  /** A versão daqui de um registro meu vai ser jogada fora: guarda o que nela ainda não está confirmado. */
  async resgata(w: string): Promise<void> {
    const daqui = await this.#valoresDe(w);
    this.o.diz(`resgata ${daqui.length} de ${w.slice(0, 4)}, do ${this.o.relogio.get(w) ?? 0} ao ${this.o.regDe(w).core.length}`);
    for (const v of daqui) if (!this.#g.valores.some((x) => x[1] === v.toString('base64'))) this.#g.valores.push([w, v.toString('base64')]);
    // Logo depois ela é apagada: isto não pode se perder nem se faltar luz.
    this.#salva(true);
    if (w === this.o.writer) await this.#novo();
  }
  /**
   * Um corte vai ser aplicado. Estar na ordem não basta: o que escrevi num registro que perdeu a vaga entra nela e a
   * regra recusa. Isso volta a ser coisa a regravar. De quem saiu ou foi expulso, não: nada volta sozinho.
   */
  confirmou(itens: readonly { w: string; valor: Buffer; antes: Estado }[]): void {
    const g = this.#g;
    let mudou = false;
    for (const { w, valor, antes } of itens) {
      // Ao reconectar, a confirmação da nossa troca e a escolha seguinte podem chegar
      // entre duas rondas. O pedido já foi atendido, mesmo se outro registro nos substitui
      // logo a seguir. A troca pode ter sido gravada por qualquer membro.
      if (g.quer === true && antes.escritorDe.get(this.o.id) === this.o.writer) {
        delete g.quer;
        mudou = true;
      }
      if (!g.meus.includes(w) || !daOrdem(valor)) continue;
      const nome = `${w}/${curto(valor)}`;
      const ja = g.recusados.includes(nome);
      if (antes.escritores.has(w) || antes.seq === 0) {
        // Outra cadeia de cortes ganhou, e nela valeu.
        if (ja) { g.recusados = g.recusados.filter((x) => x !== nome); g.valores = g.valores.filter((x) => x[0] !== w || x[1] !== valor.toString('base64')); mudou = true; }
      } else if (!ja && antes.aposentados.get(w)?.motivo !== 'saiu') { g.recusados.push(nome); g.valores.push([w, valor.toString('base64')]); mudou = true; }
    }
    if (!mudou) return;
    this.#salva();
    this.#conferido = this.#entregou = '';
  }
  /** O que escrevi em `w` depois do ponto confirmado. */
  async #valoresDe(w: string): Promise<Buffer[]> {
    const { core } = this.o.regDe(w);
    await core.ready();
    const r: Buffer[] = [];
    for (let i = this.o.relogio.get(w) ?? 0; i < core.length; i++) {
      const b: Buffer | null = await core.get(i, { wait: false });
      if (b === null) break;
      const { valor } = decodifica(w, i, b);
      if (daOrdem(valor)) r.push(Buffer.from(valor));
    }
    return r;
  }

  /**
   * Esta pessoa passa a escrever daqui: ela pediu, ou a conta chegou a este computador sem o registro que usava. Se
   * dois pedirem, fica o último: cada um deixa de querer quando é atendido, e por isso não disputam para sempre.
   */
  retoma(): void {
    if (this.#g.quer === true || this.o.firme.escritorDe.get(this.o.id) === this.o.writer) return;
    this.#g.quer = true;
    this.#salva();
    this.#pediuEm = -Infinity;
    if (!this.parado) return;
    this.parado = false;
    this.o.emit('parado', false);
  }

  /** A cada ronda. */
  async cuida(): Promise<void> {
    const { o } = this;
    const [w, f, u] = [o.writer, o.firme, o.ultimo];
    const meu = f.escritorDe.get(o.id);
    if (this.#g.quer === true && meu === w) { delete this.#g.quer; this.#salva(); }
    const perdi = this.#g.meus.some((x) => ['trocado', 'isolado'].includes(f.aposentados.get(x)?.motivo ?? ''));
    // A mesma conta em dois computadores: só um continua escrevendo, e o outro entrega o que tinha.
    const antes = this.parado;
    this.parado = this.#g.quer !== true && perdi && meu !== undefined && !this.meu(meu);
    if (this.parado !== antes) o.emit('parado', this.parado);
    if (this.parado) { await this.#entrega(); return; }
    if (o.provas.has(w) || f.aposentados.get(w)?.motivo === 'isolado' || f.aposentados.get(w)?.motivo === 'trocado') {
      // Enquanto espera a vez, a troca da versão pode já ter começado outro.
      await o.exclusivo(async () => { if (o.writer === w) await this.#novo(); });
      return;
    }
    if (!u.escritores.has(w)) { await this.#pede(); return; }
    if (o.writable) await this.#regrava();
  }
  /** Pede a um vizinho, um por vez, que ponha o registro novo na ordem. */
  async #pede(): Promise<void> {
    const { o } = this;
    const u = o.ultimo;
    if (u.ds.members.get(o.id)?.state !== 'active' || performance.now() - this.#pediuEm < 8 * o.aviso) return;
    const atual = u.escritorDe.get(o.id);
    if (atual !== undefined && !this.meu(atual) && this.#g.quer !== true) return;
    const antigo = atual ?? [...this.#g.meus].reverse().find((x) => u.aposentados.get(x)?.motivo === 'isolado');
    const vivos = [...o.vizinhos].filter((v) => v.trocando);
    if (antigo === undefined || vivos.length === 0) return;
    const [novo, sai] = [Buffer.from(o.writer, 'hex'), Buffer.from(antigo, 'hex')];
    const valor = Buffer.concat([Buffer.from([TAG.troca]), novo, sai, o.par.publicKey, o.par.assina(pedidoDeTroca(o.key, novo, sai))]);
    if ((await vivos[this.#vez++ % vivos.length]!.pede<boolean>('troca', { v: valor.toString('base64') })) === true) this.#pediuEm = performance.now();
  }
  /**
   * Os dois computadores de uma pessoa usam a mesma identidade, e a rede só mantém uma conexão por identidade:
   * eles quase nunca se falam direto. Um membro que veja os dois guarda o que um tem e entrega ao outro.
   */
  readonly #malas = new Map<string, Mala[]>();
  #malaBoa(x: unknown, id: Uint8Array): Mala | null {
    const m = x as Mala;
    if (typeof m !== 'object' || m === null || !Array.isArray(m.v) || m.v.length === 0 || m.v.length > LOTE || typeof m.w !== 'string' || typeof m.s !== 'string') return null;
    if (m.v.some((y) => typeof y !== 'string') || m.v.reduce((n, y) => n + y.length, 0) > MALAS.bytes) return null;
    return verifySignature(Buffer.from(m.s, 'hex'), textoDaMala(this.o.key, m), id) ? { v: m.v, w: m.w, s: m.s } : null;
  }
  /** Chegou a conexão de alguém: se há algo guardado para outro computador dela, entrega. */
  async entregaMalas(v: Vizinho): Promise<void> {
    for (const m of [...(this.#malas.get(v.deQuem) ?? [])]) {
      if ((await v.pede<boolean>('herda', { m })) !== true) return;
      const resto = (this.#malas.get(v.deQuem) ?? []).filter((x) => x !== m);
      if (resto.length === 0) this.#malas.delete(v.deQuem); else this.#malas.set(v.deQuem, resto);
    }
  }
  async trata(v: Vizinho, m: Recado): Promise<boolean> {
    const { o } = this;
    if (o.ensaio.mudo === true || !o.writable) return false;
    if (m.t === 'troca' || m.t === 'entrada') {
      const valor = Buffer.from(String(m['v']), 'base64');
      if (valor[0] !== TAG[m.t]) return false;
      // Um pedido de entrada que a regra recusa, ou que já valeu, não tem mais o que esperar.
      if (passo(o.ultimo, ZEROS, valor, o.ultimo.hora, o.regra).motivo !== null) return m.t === 'entrada';
      await o.append(valor);
      return true;
    }
    if (m.t === 'mala') {
      const [mala, dele] = [this.#malaBoa(m['m'], Buffer.from(v.deQuem, 'hex')), this.#malas.get(v.deQuem) ?? []];
      if (mala === null) return false;
      if (dele.some((x) => x.s === mala.s)) return true;
      if (dele.length >= MALAS.porPessoa || (dele.length === 0 && this.#malas.size >= MALAS.total)) return false;
      this.#malas.set(v.deQuem, [...dele, mala]);
      return true;
    }
    // Só a própria pessoa assina o que ela quer regravado, e para qual registro: senão alguém repetiria mensagens antigas dela.
    const mala = this.#malaBoa(m['m'], o.par.publicKey);
    if (this.parado || mala === null || mala.w !== o.writer) return false;
    for (const x of mala.v) {
      const valor = Buffer.from(x, 'base64');
      const env = valor[0] === TAG.op ? decodeEnvelope(valor.subarray(1)) : null;
      const op = env === null ? null : decodeOp(env.op);
      if (op === null || hex(op.author) !== o.id || !verifySignature(env!.sig, opSigningHash(env!.op), o.par.publicKey)) continue;
      if (!this.#g.valores.some((y) => y[1] === x)) this.#g.valores.push(['', x]);
    }
    this.#salva();
    this.#conferido = '';
    return true;
  }

  /** O que escrevi e a ordem confirmada não tem, na ordem em que escrevi. `null`: ainda não dá para saber. */
  async #falta(): Promise<Buffer[] | null> {
    const { o } = this;
    const { meus, valores, feitos } = this.#g;
    const recusados = new Set(this.#g.recusados);
    const f = o.firme;
    const velhos: string[] = [];
    for (const x of meus) {
      // Quem parou não escreve mais em nenhum, nem no que ainda está em uso: às vezes ele é justamente o que se perdeu.
      if (x === o.writer && !this.parado) continue;
      if (f.aposentados.has(x)) { velhos.push(x); continue; }
      if (f.escritores.has(x) || o.ultimo.escritores.has(x)) return null;
      // Entrou na ordem provisória, talvez se escreveu nele, e outro ficou com a vaga: nada dele está na ordem.
      const { core } = o.regDe(x);
      await core.ready();
      if (core.length === 0 && !valores.some((y) => y[0] === x)) continue;
      // Enquanto a vaga não é de ninguém, ele ainda pode voltar.
      if (!f.escritorDe.has(o.id)) return null;
      velhos.push(x);
    }
    const tem = new Set<string>();
    const v: [de: number, valor: Buffer][] = [];
    for (const w of velhos) {
      const n = o.relogio.get(w) ?? 0;
      // Quem acabou de trocar a versão de um registro ainda não baixou o conteúdo da outra.
      if (!(await o.inteiro(w, n))) return null;
      const { core } = o.regDe(w);
      for (let i = 0; i < n; i++) {
        const b: Buffer | null = await core.get(i, { wait: false });
        // A versão foi trocada enquanto se lia. Fica para a próxima ronda.
        if (b === null) return null;
        const k = curto(decodifica(w, i, b).valor);
        if (!recusados.has(`${w}/${k}`)) tem.add(k);
      }
      for (const x of await this.#valoresDe(w)) v.push([meus.indexOf(w), x]);
    }
    for (const [w, x] of valores) v.push([meus.indexOf(w), Buffer.from(x, 'base64')]);
    // Só conta como feito o que foi regravado num registro mais novo que aquele de onde veio.
    const ate = new Map<string, number>();
    for (const [k, em] of feitos) ate.set(k, Math.max(ate.get(k) ?? -1, em === OUTRO ? Infinity : meus.indexOf(em)));
    return v.filter(([de, x]) => {
      const k = curto(x);
      if (tem.has(k) || (ate.get(k) ?? -1) > de) return false;
      tem.add(k);
      return true;
    }).map(([, x]) => x);
  }
  #situacao(): string { return `${this.o.writer}/${this.o.firme.aposentados.size}/${this.#g.valores.length}/${this.o.voltas}`; }
  #entregou = '';
  /** Nada do que esta pessoa escreveu está à espera de outro registro. */
  get emDia(): boolean {
    const { o } = this;
    if (this.#g.meus.some((x) => o.provas.has(x) && !o.firme.aposentados.has(x))) return false;
    if (this.parado) return this.#entregou === this.#situacao();
    return o.writable && ((this.#g.meus.length === 1 && this.#g.valores.length === 0) || this.#conferido === this.#situacao());
  }
  async #regrava(): Promise<void> {
    const { o } = this;
    const g = this.#g;
    if (g.meus.length === 1 && g.valores.length === 0) return;
    const agora = this.#situacao();
    if (this.#conferido === agora) return;
    if (g.gravando !== null) {
      // Fechou no meio. O que foi gravado por último está no fim do registro.
      const { valor: alvo, feito, em } = g.gravando;
      const { core } = o.regDe(em);
      await core.ready();
      const n = core.length as number;
      for (let i = n - 1; i >= Math.max(0, n - 200); i--) {
        const b: Buffer | null = await core.get(i, { wait: false });
        if (b !== null && decodifica(em, i, b).valor.toString('base64') === alvo) { g.feitos.push([feito, em]); break; }
      }
      g.gravando = null;
      this.#salva();
    }
    const falta = await this.#falta();
    if (falta === null) return;
    for (const x of falta) {
      if (o.closing || !o.writable) return;
      let em = '';
      await o.append(() => {
        const v = this.#renumera(x);
        // Só aqui dentro o registro já não muda.
        em = o.writer;
        g.gravando = { feito: curto(x), valor: v.toString('base64'), em };
        this.#salva();
        return v;
      });
      this.#feito(x, em);
      g.gravando = null;
      this.#salva();
      o.conta('regravou');
    }
    this.#conferido = agora;
  }
  /** Dali em diante quem guarda é o registro `em`, ou o outro computador. */
  #feito(x: Buffer, em: string): void {
    const g = this.#g;
    const b = x.toString('base64');
    g.feitos.push([curto(x), em]);
    g.valores = g.valores.filter((y) => y[1] !== b);
  }
  /** A mesma ação, com a mesma assinatura se o número ainda serve; senão, assinada de novo. */
  #renumera(v: Buffer): Buffer {
    const { o } = this;
    const env = v[0] === TAG.op ? decodeEnvelope(v.subarray(1)) : null;
    const op = env === null ? null : decodeOp(env.op);
    if (op === null || hex(op.author) !== o.id) return v;
    if (op.authorSeq > (o.ultimo.ds.lastAuthorSeq.get(authorSequenceKey(o.id, op.sequenceScope)) ?? 0)) return v;
    o.conta('renumerou');
    const nova = encodeOp({ ...op, authorSeq: o.numero(op.sequenceScope) });
    return Buffer.concat([Buffer.from([TAG.op]), encodeEnvelope({ op: nova, sig: o.par.assina(opSigningHash(nova)) })]);
  }
  async #entrega(): Promise<void> {
    const agora = this.#situacao();
    if (this.#entregou === agora) return;
    const { o } = this;
    const falta = await this.#falta();
    if (falta === null) { this.sobras = 1; return; }
    const v = falta.filter((x) => x[0] === TAG.op);
    // Quem este computador recebeu não pode ficar do lado de fora: o pedido é da pessoa, e qualquer membro pode gravá-lo.
    const entradas = falta.filter((x) => x[0] === TAG.entrada);
    this.sobras = v.length + entradas.length;
    if (this.sobras === 0) { this.#entregou = agora; return; }
    const w = o.firme.escritorDe.get(o.id);
    if (w === undefined) return;
    // Direto, se der; senão, por alguém que guarde: primeiro as pessoas de confiança.
    const deConfianca = confiaveisDe(o.firme);
    const vivos = [...o.vizinhos].filter((x) => x.trocando).sort((a, b) => Number(b.livre) - Number(a.livre) || Number(deConfianca.has(b.deQuem)) - Number(deConfianca.has(a.deQuem)));
    for (const x of vivos) {
      while (entradas.length > 0 && (await x.pede<boolean>('entrada', { v: entradas[0]!.toString('base64') })) === true) {
        this.#feito(entradas.shift()!, OUTRO);
        this.#salva();
      }
      while (v.length > 0) {
        const lote = v.slice(0, LOTE);
        const m = { v: lote.map((y) => y.toString('base64')), w };
        if ((await x.pede<boolean>(x.livre ? 'herda' : 'mala', { m: { ...m, s: hex(o.par.assina(textoDaMala(o.key, m))) } })) !== true) break;
        v.splice(0, lote.length);
        for (const y of lote) this.#feito(y, OUTRO);
        this.#salva();
      }
      this.sobras = v.length + entradas.length;
      if (this.sobras > 0) continue;
      this.#entregou = agora;
      o.conta('entregou ao outro computador');
      return;
    }
  }
}
