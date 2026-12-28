// Quem está ligado, e quem está digitando: dois recados, e o que a tela sabe deles.
import type { Fim, NomeDeClasse, Viva } from './index.ts';

export const STATUS = ['online', 'idle', 'dnd'] as const;
export type Status = (typeof STATUS)[number];
export type Pessoa = { readonly identityKey: string; readonly status: Status; readonly lastSeenAt: number };

/** Sem outra tecla neste tempo, a pessoa parou de digitar. */
const PAROU_MS = 5_000;
/** O que muda no mesmo instante vai junto: quem abre o app ouve todos de uma vez. */
const JUNTA_MS = 200;

const ehStatus = (v: unknown): v is Status => STATUS.includes(v as Status);

export class Gente {
  readonly #viva: Viva;
  readonly #emite: (topico: 'presence.changed' | 'typing.changed', dado: Record<string, unknown>) => void;
  readonly #vezes: number;
  readonly #vistos = new Map<string, Pessoa>();
  /** Em que canal cada pessoa digita. */
  readonly #canais = new Map<string, string>();
  #meuCanal: string | null = null;
  #invisivel = true;
  #mudaram = new Set<string>();
  #junta: NodeJS.Timeout | null = null;
  #parou: NodeJS.Timeout | null = null;
  readonly #ouve = (k: NomeDeClasse, autor: string, corpo: any, _fim?: Fim): void => {
    if (k === 'presenca') this.#presenca(autor, corpo); else if (k === 'digitando') this.#digita(autor, typeof corpo?.c === 'string' ? corpo.c : null);
  };

  constructor(o: { readonly viva: Viva; readonly emite: (topico: 'presence.changed' | 'typing.changed', dado: Record<string, unknown>) => void; readonly vezes?: number }) {
    this.#viva = o.viva; this.#emite = o.emite; this.#vezes = o.vezes ?? 1;
    this.#viva.on('recado', this.#ouve);
  }

  /** `invisible`: ninguém fica sabendo que estou aqui, nem que digito. */
  estou(status: Status | 'invisible'): void {
    this.#invisivel = status === 'invisible';
    if (status === 'invisible') { this.parei(); this.#viva.cala('presenca'); return; }
    this.#viva.diz('presenca', { s: status });
  }
  digito(canal: string): void {
    if (this.#invisivel) return;
    if (this.#parou !== null) clearTimeout(this.#parou);
    this.#parou = setTimeout(() => { this.parei(); }, PAROU_MS / this.#vezes);
    this.#parou.unref();
    if (this.#meuCanal === canal) return;
    this.#meuCanal = canal;
    this.#viva.diz('digitando', { c: canal });
  }
  /** Mandou a mensagem, ou desistiu dela. */
  parei(canal?: string): void {
    if (this.#meuCanal === null || (canal !== undefined && canal !== this.#meuCanal)) return;
    if (this.#parou !== null) { clearTimeout(this.#parou); this.#parou = null; }
    this.#meuCanal = null;
    this.#viva.cala('digitando');
  }

  /** O que cada pessoa que se mostra diz de si. */
  presencas(): ReadonlyMap<string, Pessoa> { return this.#vistos; }
  digitando(canal: string): string[] { return [...this.#canais].filter(([id, c]) => c === canal && id !== this.#viva.id).map(([id]) => id).sort(); }

  #presenca(autor: string, corpo: any): void {
    if (ehStatus(corpo?.s)) {
      const antes = this.#vistos.get(autor)?.status;
      this.#vistos.set(autor, { identityKey: autor, status: corpo.s, lastSeenAt: Date.now() });
      if (antes === corpo.s) return;
    } else if (!this.#vistos.delete(autor)) return;
    this.#mudaram.add(autor);
    if (this.#junta !== null) return;
    this.#junta = setTimeout(() => { this.#junta = null; this.#diz(); }, JUNTA_MS / this.#vezes);
    this.#junta.unref();
  }
  #diz(): void {
    const quem = [...this.#mudaram];
    this.#mudaram.clear();
    const entries = quem.map((id) => this.#vistos.get(id)).filter((x) => x !== undefined);
    this.#emite('presence.changed', { entries, removed: quem.filter((id) => !this.#vistos.has(id)) });
  }
  #digita(autor: string, canal: string | null): void {
    if (autor === this.#viva.id) return;
    const antes = this.#canais.get(autor) ?? null;
    if (antes === canal) return;
    if (canal === null) this.#canais.delete(autor); else this.#canais.set(autor, canal);
    for (const c of [antes, canal]) if (c !== null) this.#emite('typing.changed', { channelId: c, identityKeys: this.digitando(c) });
  }

  fecha(): void {
    this.#viva.off('recado', this.#ouve);
    for (const t of [this.#junta, this.#parou]) if (t !== null) clearTimeout(t);
    this.#junta = this.#parou = null;
  }
}
