// Quando a maioria dos guardiões some, ninguém mais confirma nada. Depois do prazo, quem ficou assina outra
// lista. O recomeço é um corte como os outros, só que quem o assina são as pessoas de confiança que restam.
//
// Duas pessoas podem propor ao mesmo tempo, por isso são duas etapas: a maioria promete não aceitar rodadas
// mais antigas e conta o que já aceitou; o que já foi aceito tem de ser repetido, se ainda for possível.
//
// Quem mente sobre os sumidos é desmentido pela cadeia que eles continuaram: cada corte leva a hora e as
// assinaturas deles.
import {
  DIA, FOLGA_MS, PRIMEIROS, RODADA, ZERO96, ZEROS, apoiam, assinaram, corpoDoRecomeco, forca, horaDaRodada, leRecomeco, listaNova, maioria,
  montaRecomeco, passo, pedidoDeRecomeco, porChegada, restantes, type Candidato, type Estado, type RecomecoLido,
} from '../../l1/ordem/index.ts';
import type { Ordem } from './ordem.ts';
import type { Recado, Vizinho } from './vizinho.ts';

export type Prazos = {
  /** Quanto tempo sem confirmar, com guardiões perdidos, até propor o recomeço. */
  readonly travado: number;
  /** Ausência a partir da qual um guardião conta como sumido (7 dias no app). */
  readonly sumido: number;
  /** Quanto esperar para abrir outra rodada de votação quando a maioria nunca está junta. */
  readonly lento: number;
};
export const PRAZOS: Prazos = { travado: 1500, sumido: 7 * DIA, lento: 6 * 3_600_000 };


/** O que este computador prometeu sobre recomeçar a partir de um corte. As rodadas são comparadas como texto. */
type Jura = { rodada: string; aceito: { rodada: string; corpo: string } | null };
type Promessa = { id: string; aceito: Jura['aceito'] };
type Presente = { desde: number; ativo: number };
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const bin = (s: string): Buffer => Buffer.from(s, 'hex');
const dorme = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** Lê um corpo que ainda não tem assinaturas. */
const leCorpo = (corpo: Buffer, rodada: Buffer = Buffer.alloc(RODADA)): RecomecoLido | null => leRecomeco(Buffer.concat([montaRecomeco(corpo, rodada, []), ZERO96]));

export class Recomeco {
  readonly o: Ordem;
  readonly prazos: Prazos;
  /** Por corte de onde sai. Gravado: uma promessa vale mesmo depois de reabrir. */
  readonly juras = new Map<string, Jura>();
  /** Quando cada pessoa esteve conectada a este computador, e quando ele mesmo esteve aberto. */
  readonly #gente = new Map<string, Presente>();
  #genteSalva = 0;
  /** Desde quando o registro de cada pessoa está parado, para quem nunca disse a hora. */
  readonly #visto = new Map<string, { n: number; em: number }>();
  /** Desde quando nada se confirma, havendo o que confirmar. */
  #parada = { h: -1, desde: 0 };
  /** Conectados que seguem um recomeço que daqui se sabe ser mentira: nesta cadeia, não assinam mais. */
  #noutra = new Set<string>();

  constructor(o: Ordem, prazos: Prazos) { this.o = o; this.prazos = prazos; }
  abre(): void {
    for (const [k, j] of this.o.lembra<[string, Jura][]>('juras') ?? []) this.juras.set(k, j);
    for (const [k, g] of this.o.lembra<[string, Presente][]>('gente') ?? []) this.#gente.set(k, g);
  }
  #anotaJura(topo: string, j: Jura): void {
    this.juras.delete(topo);
    this.juras.set(topo, j);
    this.o.guarda('juras', [...this.juras].slice(-8), true);
  }

  // ── Quem está, e quem sumiu ───────────────────────────────────────────────────────────

  #aqui(): Set<string> { return new Set([this.o.id, ...[...this.o.vizinhos].filter((v) => v.trocando).map((v) => v.deQuem)]); }
  #ve(): void {
    const agora = this.o.agora();
    for (const id of this.#aqui()) {
      const g = this.#gente.get(id);
      if (g === undefined || agora - g.ativo >= this.prazos.sumido) this.#gente.set(id, { desde: agora, ativo: agora });
      else g.ativo = Math.max(g.ativo, agora);
    }
    if (agora - this.#genteSalva > FOLGA_MS) { this.#genteSalva = agora; this.o.guarda('gente', [...this.#gente]); }
  }
  /** Há mais que o prazo sem notícia desta pessoa? */
  sumiu(id: string): boolean {
    const { ultimo: u, firme: f } = this.o;
    const w = u.escritorDe.get(id) ?? f.escritorDe.get(id) ?? '';
    const n = this.o.regs.get(w)?.lidos ?? 0;
    const v = this.#visto.get(id);
    if (v === undefined || v.n !== n) this.#visto.set(id, { n, em: Date.now() });
    if (this.#noutra.has(id)) return true;
    const agora = this.o.agora();
    // Uma conexão que cai por um instante não faz sumir quem estava aqui até agora. Um voto também é notícia.
    const g = this.#gente.get(id);
    const voto = this.o.votacao.votos.get(id)?.aceito?.hora ?? 0;
    if (this.#aqui().has(id) || (g !== undefined && agora - g.ativo < this.prazos.sumido) || (voto <= agora && agora - voto < this.prazos.sumido)) return false;
    // Pela hora oficial, inclusive a provisória: quando nada mais se confirma, ela segue a de quem escreve.
    const visto = (u.escritores.get(w) ?? f.escritores.get(w))?.visto ?? 0;
    if (visto > 0 && visto <= agora && agora - visto >= this.prazos.sumido) return true;
    return v !== undefined && v.n === n && Date.now() - v.em > this.prazos.sumido;
  }
  /** Guardiões e pessoas de confiança que sumiram. O recomeço diz quem são, e cada um que assina confere. */
  #fora(guardas: readonly string[], e: Estado): string[] {
    const fora = new Set(guardas.filter((id) => this.sumiu(id)));
    // No lugar de quem sumiu vale a próxima pessoa a ter entrado, que também pode ter sumido.
    for (;;) {
      const mais = restantes(e, fora).filter((id) => this.sumiu(id));
      // A lista viaja com o tamanho em um byte.
      if (mais.length === 0 || fora.size > 250) return [...fora].sort();
      for (const x of mais) fora.add(x);
    }
  }
  /** Não há como confirmar: falta a maioria dos guardiões, e já faz tempo. */
  #travado(): boolean {
    const { o } = this;
    const perdidos = o.guardas.filter((id) => this.sumiu(id)).length;
    if (o.h !== this.#parada.h || o.prov.length === 0) this.#parada = { h: o.h, desde: Date.now() };
    return o.h > 0 && o.guardas.length - perdidos < maioria(o.guardas.length) && Date.now() - this.#parada.desde >= this.prazos.travado;
  }
  #horaBoa(ts: number): boolean { return ts <= this.o.agora() + FOLGA_MS; }

  // ── Propor ────────────────────────────────────────────────────────────────────────────

  async cuida(): Promise<void> {
    this.#ve();
    const { o } = this;
    this.#noutra = new Set([...o.vizinhos].filter((v) => v.trocando && v.mentira === o.topo && v.topo !== o.topo).map((v) => v.deQuem));
    const travado = this.#travado();
    if (!travado || o.fila.length > 0 || o.proprio.parado || !o.firme.escritorDe.has(o.id)) return;
    const [e, topo, guardas] = [o.firme, o.topo, o.guardas];
    // Contam os sete dias desde o último corte: antes disso ninguém seguiria.
    const agora = Math.floor(o.agora());
    if (agora < e.hora + this.prazos.sumido || agora <= o.quandoFoi(o.h) + this.prazos.sumido) return;
    const vizinhos = [...o.vizinhos].filter((v) => v.trocando && v.topo === topo);
    const fora = new Set(this.#fora(guardas, e));
    const bons = new Set(restantes(e, fora));
    const cands: Candidato[] = [];
    for (const id of new Set([o.id, ...vizinhos.map((v) => v.deQuem)])) {
      const p = e.escritores.get(e.escritorDe.get(id) ?? '');
      if (p?.escreveu === true && !this.#noutra.has(id)) cands.push({ writer: id, visto: p.visto, dias: p.dias.length, criador: id === e.criador, escreveu: true, guardiao: false, assumiu: false, confiavel: bons.has(id) });
    }
    const lista = listaNova(cands, e.escritores.size, o.regra).sort(porChegada(e));
    if (lista.length === 0) return;
    const meu = corpoDoRecomeco({ sistema: bin(topo), ate: o.h + 1, guardas: guardas.map(bin), lista: lista.map(bin), fora: [...fora].map(bin) });
    const desiste = async (motivo: string): Promise<void> => { o.conta(motivo); await dorme(o.aviso * (2 + Math.random() * 6)); };

    const hora = Buffer.alloc(8);
    hora.writeBigUInt64BE(BigInt(Math.max(agora, Number.parseInt(this.juras.get(topo)?.rodada.slice(0, 16) ?? '0', 16) + 1)));
    const rodada = hex(Buffer.concat([hora, o.par.publicKey]));
    const prometeram = (await Promise.all([Promise.resolve(this.jura(topo, rodada)), ...vizinhos.map((v) => v.pede<Promessa>('jura', { s: topo, n: rodada }))])).filter((x) => x !== null);
    if (!apoiam(e, guardas, fora, new Set(prometeram.map((x) => x.id)))) { await desiste('recomeço sem apoio'); return; }
    // Uma proposta aceita pode ter ficado impossível: quem ela diz que sumiu voltou, ou alguém que teria de
    // assinar sumiu. Repeti-la travaria o grupo para sempre. Se alguém chegou a publicá-la, os dois recomeços
    // se encontram e `compara` escolhe.
    const possivel = (x: { corpo: string }): boolean => {
      const r = leCorpo(Buffer.from(x.corpo, 'base64'));
      return r !== null && hex(r.sistema) === topo && r.guardas.map(hex).join() === guardas.join() && r.fora.every((y) => this.sumiu(hex(y)))
        && apoiam(e, guardas, new Set(r.fora.map(hex)), new Set([...e.ds.members.keys()].filter((id) => !this.sumiu(id))));
    };
    const aceito = prometeram.map((x) => x.aceito).filter((x) => x !== null).filter((x) => possivel(x) || (o.conta('largou proposta impossível'), false)).sort((x, y) => (x.rodada < y.rodada ? 1 : -1))[0];
    if (aceito !== undefined) o.conta('repetiu a proposta aceita');
    const corpo = aceito === undefined ? meu : Buffer.from(aceito.corpo, 'base64');
    const apoios = new Map<string, Buffer>();
    for (const r of await Promise.all([Promise.resolve(this.apoia(corpo, rodada)), ...vizinhos.map((v) => v.pede<{ id: string; sig: string }>('apoia', { corpo: corpo.toString('base64'), n: rodada }))])) if (r !== null) apoios.set(r.id, bin(r.sig));
    const valor = montaRecomeco(corpo, bin(rodada), [...apoios].map(([id, sig]) => ({ identidade: bin(id), sig })));
    if (o.topo !== topo || apoios.size === 0) return;
    if (passo(e, ZEROS, valor, horaDaRodada(bin(rodada)), o.regra).motivo !== null) { await desiste('recomeço sem apoio'); return; }
    if (await o.recomecou(valor, topo)) o.conta('recomeçou');
  }
  /** Promete não aceitar rodadas mais antigas que esta, e conta o que já aceitou. */
  jura(topo: string, rodada: string): Promessa | null {
    // Uma rodada com a hora adiantada travaria todas as seguintes.
    if (this.o.ensaio.mudo === true || topo !== this.o.topo || rodada.length !== RODADA * 2 || !this.#horaBoa(horaDaRodada(bin(rodada))) || !this.#travado()) return null;
    const j = this.juras.get(topo);
    if (j !== undefined && j.rodada >= rodada) return null;
    this.#anotaJura(topo, { rodada, aceito: j?.aceito ?? null });
    return { id: this.o.id, aceito: j?.aceito ?? null };
  }
  /** Só assina o que ele mesmo vê: a mesma lista, o mesmo ponto, e a maioria perdida. */
  apoia(corpo: Buffer, rodada: string): { id: string; sig: string } | null {
    const { o } = this;
    if (o.ensaio.mudo === true || rodada.length !== RODADA * 2) return null;
    const r = leCorpo(corpo, bin(rodada));
    if (r === null || !this.#horaBoa(horaDaRodada(r.rodada)) || !this.#travado()) return null;
    const e = o.firme;
    if (hex(r.sistema) !== o.topo || r.ate !== o.h + 1 || r.guardas.map(hex).join() !== o.guardas.join() || r.fora.some((x) => !this.sumiu(hex(x)))) return null;
    const bons = new Set(restantes(e, new Set(r.fora.map(hex))));
    if (r.lista.filter((x) => !bons.has(hex(x))).length > o.regra.novatos(r.lista.length)) return null;
    if ((this.juras.get(o.topo)?.rodada ?? '') > rodada) return null;
    this.#anotaJura(o.topo, { rodada, aceito: { rodada, corpo: corpo.toString('base64') } });
    return { id: o.id, sig: hex(o.par.assina(pedidoDeRecomeco(o.key, corpo, bin(rodada)))) };
  }
  trata(_v: Vizinho, m: Recado): Promessa | { id: string; sig: string } | null {
    if (m.t === 'jura') return this.jura(String(m['s']), String(m['n']));
    if (m.t === 'apoia') return this.apoia(Buffer.from(String(m['corpo']), 'base64'), String(m['n']));
    return null;
  }

  // ── Julgar o dos outros ───────────────────────────────────────────────────────────────

  /** Por que este computador não segue um recomeço que as regras aceitariam. `null`: segue. */
  recusa(r: RecomecoLido, e: Estado): string | null {
    return this.mentira(r, e) ? MENTIRA : this.#horaBoa(horaDaRodada(r.rodada)) ? null : 'a hora dele ainda não chegou';
  }
  /**
   * Diz que sumiu alguém dos primeiros que estava aqui, e nenhum dos primeiros assinou. Vale enquanto essa
   * pessoa continua por perto: se ela também some, quem ficou segue o recomeço que existe.
   */
  mentira(r: RecomecoLido, e: Estado): boolean {
    const [quando, agora] = [horaDaRodada(r.rodada), this.o.agora()];
    const estava = r.fora.map(hex).filter((id) => { const g = this.#gente.get(id); return g !== undefined && g.desde <= quando && g.ativo > Math.max(quando, agora) - this.prazos.sumido; });
    if (estava.length === 0 || forca(r, e).primeiros > 0) return false;
    const primeiros = new Set([...e.chegada.keys()].sort(porChegada(e)).slice(0, PRIMEIROS + 1));
    return estava.some((id) => primeiros.has(id));
  }
}
export const MENTIRA = 'diz que sumiu quem estava aqui';
