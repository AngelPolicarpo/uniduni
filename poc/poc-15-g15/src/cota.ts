// Quanto cada computador aceita do registro de cada pessoa. Contra quem grava sem parar.
//
// Cada pessoa tem uma folga, que enche devagar. Acabou a folga, o resto do registro dela fica por
// baixar: ela fica lenta para os outros, e só ela. Não é decisão do grupo, é de cada computador, e
// por isso não pode atrasar ninguém honesto: o que alguém de confiança já aceitou (e citou no próprio
// registro) não paga. Sem essa exceção, quem voltasse de viagem levaria horas para alcançar os outros.
import Writer from 'autobase/lib/writer.js';

export type Cota = {
  /** Bytes por minuto que voltam para a folga. */
  readonly porMinuto: number;
  readonly folga: number;
  /** O que cada registro custa além do conteúdo. Pesa pelo processador: muitos pequenos travam mais que poucos grandes. */
  readonly porRegistro: number;
  /** O "visto" vazio, que um guardião grava até uma vez por segundo. */
  readonly porVisto: number;
  /** Nada que o app grava chega perto disto. Um bloco maior encerra o registro da pessoa. */
  readonly maiorBloco: number;
};
export const COTA: Cota = { porMinuto: 64 * 1024, folga: 1024 * 1024, porRegistro: 1024, porVisto: 200, maiorBloco: 96 * 1024 };

type Conta = { resta: number; em: number; isento: number; fechada: boolean };

export class Medidor {
  readonly cota: Cota;
  readonly contas = new Map<string, Conta>();
  readonly #confiavel: (writer: string) => boolean;
  /** Quem está esperando a folga encher. */
  readonly esperando = new Set<any>();
  constructor(cota: Cota, confiavel: (writer: string) => boolean) { this.cota = cota; this.#confiavel = confiavel; }

  conta(w: any): Conta {
    const k = w.core.key.toString('hex');
    let c = this.contas.get(k);
    // O que já estava no disco ao abrir foi pago antes.
    if (c === undefined) { c = { resta: this.cota.folga, em: performance.now(), isento: w.core.contiguousLength ?? 0, fechada: false }; this.contas.set(k, c); }
    const agora = performance.now();
    c.resta = Math.min(this.cota.folga, c.resta + ((agora - c.em) / 60_000) * this.cota.porMinuto);
    c.em = agora;
    return c;
  }
  pode(w: any, seq: number): boolean {
    const c = this.conta(w);
    if (!c.fechada && (seq < c.isento || c.resta > 0)) return true;
    this.esperando.add(w);
    return false;
  }
  paga(w: any, seq: number, bytes: number, visto: boolean): void {
    const c = this.conta(w);
    if (seq >= c.isento) c.resta -= bytes + (visto ? this.cota.porVisto : this.cota.porRegistro);
  }
  /** Até onde convém baixar: o tamanho dos blocos só se sabe depois, então vale a média do registro. */
  ate(w: any, daqui: number, janela: number): number {
    const c = this.conta(w);
    if (c.fechada) return daqui;
    const media = this.cota.porVisto + (w.core.length > 0 ? w.core.byteLength / w.core.length : 0);
    return Math.min(daqui + janela, Math.max(c.isento, daqui + (c.resta > 0 ? Math.ceil(c.resta / media) : 0)));
  }
  /** `w` gravou um registro citando estes: se `w` é de confiança, ou já isento, os citados não pagam. */
  cita(w: any, seq: number, citados: readonly { key: Buffer; length: number }[]): void {
    const eu = w.core.key.toString('hex');
    if (!this.#confiavel(eu) && seq >= this.conta(w).isento) return;
    for (const h of citados) {
      const k = h.key.toString('hex');
      if (k === eu) continue;
      const c = this.contas.get(k);
      if (c === undefined) this.contas.set(k, { resta: this.cota.folga, em: performance.now(), isento: h.length, fechada: false });
      else if (h.length > c.isento) c.isento = h.length;
    }
  }
}

let ligada = false;
export function ligaCota(): void {
  if (ligada) return;
  ligada = true;
  const P = (Writer as any).prototype;
  const { _resume: baixa, _loadNextNode: carrega, _ensureNodeDependencies: dependencias } = P;
  P._resume = function (): void {
    const m: Medidor | undefined = this.base.medidor;
    if (m === undefined) { baixa.call(this); return; }
    const daqui = this.nodes.length;
    const fim = m.ate(this, daqui, 256);
    if (fim <= daqui) { m.esperando.add(this); this._pause(); return; }
    if (this.range) {
      if (this.range.range.end === fim) return;
      this.range.destroy();
    }
    this.range = this.core.download({ start: daqui, end: fim, linear: true });
  };
  P._loadNextNode = async function (): Promise<boolean> {
    const m: Medidor | undefined = this.base.medidor;
    if (m === undefined || this.core.writable) return carrega.call(this);
    const seq = this.nodes.length;
    if (!m.pode(this, seq)) return false;
    if (!(await this.core.has(seq))) return false;
    const bruto: Buffer = await this.core.get(seq, { wait: false, raw: true, valueEncoding: 'binary' });
    if (bruto !== null && bruto.length > m.cota.maiorBloco) { m.conta(this).fechada = true; this._pause(); void this.core.clear(seq, this.core.length).catch(() => {}); return false; }
    if (!(await carrega.call(this))) return false;
    m.paga(this, seq, bruto?.length ?? 0, this.node.value === null);
    return true;
  };
  P._ensureNodeDependencies = async function (boot: unknown): Promise<boolean> {
    this.base.medidor?.cita(this, this.nodes.length, this.node.heads);
    return dependencias.call(this, boot);
  };
}
