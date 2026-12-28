// Uma conexão com outro computador da comunidade: um canal só para tudo o que a ordem precisa dizer. Os
// registros das pessoas viajam ao lado, pela troca normal do Hypercore, na mesma conexão.
//
// Uma conexão serve várias comunidades, e cada uma tem o próprio canal. O nome dele é um resumo da chave da
// comunidade: quem não a conhece não a descobre por aqui.
import c from 'compact-encoding';
import type Protomux from 'protomux';
import type { ProtomuxChannel, ProtomuxMessage } from 'protomux';
import { ZEROS, resumoDe } from '../../l1/ordem/index.ts';

export type Recado = { t: string; q?: number } & Record<string, any>;
/** Quem recebe as mensagens. `q`: espera uma resposta. */
export type Trata = (v: Vizinho, m: Recado) => Promise<unknown>;

export const PROTOCOLO_DA_ORDEM = 'uniduni/ordem/1';
export const nomeDoCanal = (chave: Uint8Array): Buffer => resumoDe('canal/1', chave);

/**
 * Quanto um vizinho pode falar por aqui, em bytes: uma folga que enche devagar. O que passa disso nem é lido, e
 * quem fala o normal não chega perto. A resposta ao que se perguntou tem lugar à parte. Perder uma mensagem não
 * estraga nada: na próxima ronda os dois comparam o que sabem outra vez.
 */
const FALA = { folga: 4 * 1024 * 1024, porSegundo: 256 * 1024, resposta: 2 * 1024 * 1024 };
/** O que custa responder: um pedido pequeno pode dar muito trabalho. */
const CUSTO: Readonly<Record<string, number>> = { cortes: 64 * 1024, comeco: 16 * 1024, hash: 2048, ate: 2048, hashDe: 2048, corpo: 8192 };

export class Vizinho {
  readonly mux: Protomux;
  /** A identidade que a conexão provou. */
  readonly deQuem: string;
  #resta = FALA.folga;
  #em = performance.now();
  /** Quantas mensagens dele não foram lidas por excesso. */
  excesso = 0;
  /** Outro computador da mesma pessoa. */
  readonly livre: boolean;
  /** Já lhe contei o que tenho. */
  apresentei = false;
  /** Já me contou o que tem, e usa as mesmas regras. */
  apresentado = false;
  /** Para ele, esta pessoa não é membro: conversa só para o caso de haver aqui algo que ele não saiba. */
  meEstranha = false;
  /** Usa outra versão das regras: com ele não se troca nada. */
  outraVersao: number | null = null;
  /**
   * Daqui não se sabe se é membro: pode ter entrado enquanto este computador estava longe. Dele só se recebe, até
   * que o que ele mostrar prove que é.
   */
  reservado: boolean;
  readonly #canal: ProtomuxChannel | null;
  readonly #msg: ProtomuxMessage<object> | null;
  readonly #espera = new Map<number, (v: unknown) => void>();
  #n = 0;
  vivo = true;
  /** Até onde vai a cadeia dele, e o último corte. */
  h = 0;
  topo = ZEROS;
  /** O que ele sabe da votação e dos registros, em resumo, e desde quando diz isso. */
  sabe = { s: '', t: '', em: 0 };
  /** O que daqui se disse a ele por último, e quando. */
  disse = { onde: '', t: '', em: -Infinity };
  /** Os pedaços em que os registros dele e os daqui diferem e que já lhe contei, e quando contar outra vez. */
  readonly contei = new Map<number, { par: string; espera: number; ate: number }>();
  /** O que ele tem do registro de cada pessoa: até onde, e o resumo. */
  readonly tem = new Map<string, readonly [n: number, resumo: string]>();
  /** O que ele disse ao chegar, enquanto se espera para saber se é membro. */
  guardado: Recado | null = null;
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
  /** Quanto o relógio dele está adiante do daqui, pelo último aviso. */
  adiantado: number | null = null;
  ultimoTudo = 0;
  contaDepois = false;

  /** `vivo` nasce falso se esta conexão já tem um canal desta comunidade. */
  constructor(mux: Protomux, chave: Uint8Array, deQuem: string, eu: string, reservado: boolean, trata: Trata, fim: (v: Vizinho) => void) {
    this.mux = mux; this.deQuem = deQuem; this.livre = deQuem === eu; this.reservado = reservado;
    this.#canal = mux.createChannel({ protocol: PROTOCOLO_DA_ORDEM, id: nomeDoCanal(chave), onclose: () => { this.#acaba(); fim(this); } });
    this.#msg = this.#canal?.addMessage<object>({
      encoding: { preencode: c.json.preencode, encode: c.json.encode, decode: (s: { start: number; end: number; buffer: Buffer | null }) => (this.#gasta(s.end - s.start) ? c.json.decode(s) : ((s.start = s.end), null)) },
      onmessage: (m) => { this.#chegou(m as Recado | null, trata); },
    }) ?? null;
    if (this.#canal === null) this.vivo = false; else this.#canal.open();
  }
  #chegou(m: Recado | null, trata: Trata): void {
    if (typeof m !== 'object' || m === null || typeof m.t !== 'string' || !this.#gasta(CUSTO[m.t] ?? 0)) return;
    if (m.t === 'r') { this.#espera.get(m.q!)?.(m['v']); return; }
    void trata(this, m).then((v) => { if (typeof m.q === 'number') this.manda('r', { q: m.q, v: v ?? null }); }, () => { if (typeof m.q === 'number') this.manda('r', { q: m.q, v: null }); });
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
  get trocando(): boolean { return this.vivo && this.apresentado; }
  /** Dá para lhe contar o que há aqui? */
  get conta(): boolean { return this.outraVersao === null && !this.reservado; }
  /** `t` e `q` são do envelope: `x` não pode trazê-los. */
  manda(t: string, x: { readonly [k: string]: unknown; readonly t?: never } = {}): void { if (this.vivo) try { this.#msg!.send({ t, ...x }); } catch { /* a conexão caiu */ } }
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
  fecha(): void { if (this.vivo) this.#canal!.close(); }
}
