// Uma conexão com outro computador: um canal só para tudo o que a ordem precisa dizer. Os registros das
// pessoas viajam ao lado, pela troca normal do Hypercore, na mesma conexão.
import Protomux from 'protomux';
import c from 'compact-encoding';
import { ZEROS } from './corte.ts';

/** Quem recebe as mensagens. `pedido`: espera uma resposta. */
export type Trata = (v: Vizinho, m: { t: string; q?: number } & Record<string, any>) => Promise<unknown>;

/**
 * Quanto um vizinho pode falar por aqui, em bytes: uma folga que enche devagar. O que passa disso nem é lido, e
 * quem fala o normal não chega perto. A resposta ao que se perguntou tem lugar à parte. Perder uma mensagem não
 * estraga nada: na próxima ronda os dois comparam o que sabem outra vez.
 */
const FALA = { folga: 4 * 1024 * 1024, porSegundo: 256 * 1024, resposta: 2 * 1024 * 1024 };
/** O que custa responder: um pedido pequeno pode dar muito trabalho. */
const CUSTO: Readonly<Record<string, number>> = { cortes: 64 * 1024, comeco: 16 * 1024, hash: 2048, hashDe: 2048, corpo: 8192 };

export class Vizinho {
  #resta = FALA.folga;
  #em = performance.now();
  /** Quantas mensagens dele não foram lidas por excesso. */
  excesso = 0;
  livre = false;
  /** Já lhe contei o que tenho. */
  apresentei = false;
  readonly mux: any;
  readonly #canal: any;
  readonly #msg: any;
  readonly #espera = new Map<number, (v: unknown) => void>();
  #n = 0;
  vivo = true;
  /** Quem diz ser. No app, a conexão já prova. */
  deQuem = '';
  /** Até onde vai a cadeia dele, e o último corte. */
  h = 0;
  topo = ZEROS;
  /** O que ele tem do registro de cada pessoa: até onde, e o resumo. */
  readonly tem = new Map<string, readonly [n: number, resumo: string]>();
  /** Registros que andaram aqui e ele ainda não soube. */
  readonly mudou = new Set<string>();
  /** Quando pedi cada registro a ele. */
  readonly pedi = new Map<string, number>();
  /** Diferenças que já olhei: cada vez espero mais. */
  readonly pausas = new Map<string, { n: number; ate: number }>();
  /** Uma conversa de cada vez para acertar as cadeias. */
  ocupado = false;
  /** O par de cadeias que já comparei, e até quando não comparo de novo: o que decide pode mudar com o tempo. */
  julgado = { par: '', ate: 0 };
  /** De que corte ele saiu por um recomeço que daqui se sabe ser mentira. */
  mentira = '';
  ultimoTudo = 0;
  contaDepois = false;

  constructor(fio: any, trata: Trata, fim: (v: Vizinho) => void) {
    this.mux = Protomux.from(fio.noiseStream);
    this.#canal = this.mux.createChannel({ protocol: 'uniduni/ordem/1', onclose: () => { this.#acaba(); fim(this); } });
    this.#msg = this.#canal.addMessage({
      encoding: { preencode: c.json.preencode, encode: c.json.encode, decode: (s: any) => (this.#gasta(s.end - s.start) ? c.json.decode(s) : ((s.start = s.end), null)) },
      onmessage: (m: any) => {
        if (m === null || !this.#gasta(CUSTO[m?.t] ?? 0)) return;
        if (m?.t === 'r') { this.#espera.get(m.q)?.(m.v); return; }
        void trata(this, m).then((v) => { if (typeof m?.q === 'number') this.manda('r', { q: m.q, v: v ?? null }); }, () => { if (typeof m?.q === 'number') this.manda('r', { q: m.q, v: null }); });
      },
    });
    this.#canal.open();
  }
  #gasta(n: number): boolean {
    const agora = performance.now();
    this.#resta = Math.min(FALA.folga, this.#resta + ((agora - this.#em) / 1000) * FALA.porSegundo);
    this.#em = agora;
    // Outro computador da mesma pessoa pode ter muito a entregar.
    if (this.livre) return true;
    if (this.#resta < n) { this.excesso++; return false; }
    this.#resta -= n;
    return true;
  }
  /** Já dá para trocar alguma coisa? */
  get trocando(): boolean { return this.vivo && this.deQuem !== ''; }
  manda(t: string, x: object = {}): void { if (this.vivo) try { this.#msg.send({ t, ...x }); } catch { /* a conexão caiu */ } }
  pede<T>(t: string, x: object = {}, ms = 3000): Promise<T | null> {
    if (!this.vivo) return Promise.resolve(null);
    const q = ++this.#n;
    this.#resta += FALA.resposta;
    return new Promise((r) => {
      const prazo = setTimeout(() => { this.#espera.delete(q); r(null); }, ms);
      this.#espera.set(q, (v) => { clearTimeout(prazo); this.#espera.delete(q); r(v as T | null); });
      this.manda(t, { q, ...x });
    });
  }
  #acaba(): void { this.vivo = false; for (const r of [...this.#espera.values()]) r(null); }
  fecha(): void { if (this.vivo) this.#canal.close(); }
}
