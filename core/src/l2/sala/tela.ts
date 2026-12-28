// A tela de quem apresenta: a quem ela vai e com que qualidade. Só contas, do lado de quem apresenta.

export type Qualidade = 'high' | 'balanced' | 'low';
/** O teto de cada qualidade, em kbps. */
export const QUALIDADES: Readonly<Record<Qualidade, number>> = { high: 2500, balanced: 1200, low: 600 };
export const ehQualidade = (v: unknown): v is Qualidade => v === 'high' || v === 'balanced' || v === 'low';

const ORDEM: readonly Qualidade[] = ['low', 'balanced', 'high'];
const PERDA_PCT = 3;
/** Entre duas descidas da mesma pessoa. */
const CALMA_MS = 2_000;
/** Quanto a rede de quem assiste precisa ficar boa para a qualidade voltar a subir. Dobra a cada recaída. */
const VOLTA = { min: 15_000, max: 300_000 };

export type Amostra = { readonly viewerKey: string; readonly rttMs: number; readonly lossPct: number };
type Espectador = { qualidade: Qualidade; rttMs?: number; lossPct?: number; desceEm: number; sobeEm: number; espera: number };
export type Saude = { readonly key: string; readonly rttMs?: number; readonly lossPct?: number; readonly quality: Qualidade };

export class MinhaTela {
  readonly id: string;
  /** O que viaja: o `id` sai daqui e de quem apresenta, e por isso ninguém passa a tela de outro por sua. */
  readonly sorteio: string;
  #qualidade: Qualidade;
  readonly #de = new Map<string, Espectador>();

  constructor(id: string, sorteio: string, qualidade: Qualidade) { this.id = id; this.sorteio = sorteio; this.#qualidade = qualidade; }

  /** Quem assiste agora. `true`: mudou. */
  assistem(ids: readonly string[]): boolean {
    let mudou = false;
    for (const id of this.#de.keys()) if (!ids.includes(id)) { this.#de.delete(id); mudou = true; }
    for (const id of ids) if (!this.#de.has(id)) { this.#de.set(id, { qualidade: this.#qualidade, desceEm: 0, sobeEm: 0, espera: VOLTA.min }); mudou = true; }
    return mudou;
  }
  get tem(): boolean { return this.#de.size > 0; }
  /** Escolhida por quem apresenta: vale para todos, e recomeça a conta de cada um. */
  escolhe(q: Qualidade): void {
    this.#qualidade = q;
    for (const e of this.#de.values()) { e.qualidade = q; e.espera = VOLTA.min; }
  }
  /** A rede ruim de um não baixa a qualidade dos outros. */
  mede(amostras: readonly Amostra[], agora: number): void {
    for (const { viewerKey, rttMs, lossPct } of amostras) {
      const e = this.#de.get(viewerKey);
      if (e === undefined || !Number.isFinite(rttMs) || !Number.isFinite(lossPct)) continue;
      e.rttMs = rttMs; e.lossPct = lossPct;
      const n = ORDEM.indexOf(e.qualidade);
      if (lossPct > PERDA_PCT) {
        if (n > 0 && agora >= e.desceEm) { e.qualidade = ORDEM[n - 1]!; e.desceEm = agora + CALMA_MS; e.espera = Math.min(e.espera * 2, VOLTA.max); }
        e.sobeEm = agora + e.espera;
      } else if (n < ORDEM.indexOf(this.#qualidade) && agora >= e.sobeEm) { e.qualidade = ORDEM[n + 1]!; e.sobeEm = agora + e.espera; }
    }
  }
  saude(): Saude[] {
    return [...this.#de].map(([key, e]) => ({ key, quality: e.qualidade, ...(e.rttMs === undefined ? {} : { rttMs: e.rttMs, lossPct: e.lossPct! }) })).sort((a, b) => (a.key < b.key ? -1 : 1));
  }
}
