// Um computador da comunidade como no app: abre da pasta, tem prazos, e uma mensagem espera enquanto o
// registro próprio está sendo trocado. Toda a defesa está na ordem; aqui não há mais nada dela.
import { join } from 'node:path';
import Corestore from 'corestore';
import Hypercore from 'hypercore';
import { REGRA_PADRAO } from './guardioes.ts';
import { No, type Opcoes } from './no.ts';
import { PRAZOS, type Prazos as DoRecomeco } from './recomeco.ts';

export type Prazos = DoRecomeco & {
  /** De quanto em quanto tempo compara o que tem com os vizinhos. */
  readonly aviso: number;
  /** Quanto uma mensagem espera por um registro em que dê para escrever. */
  readonly escrever: number;
};
const dorme = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Para o diagnóstico. */
export function situacao(n: No): string {
  const b = n.base;
  return `${n.nome} h=${b.h} topo=${b.topo.slice(0, 4)} fila=${b.fila.length} ordem ${b.length}/${b.signedLength} eu=${n.id.slice(0, 4)} registro=${b.writer.slice(0, 4)}${b.writable ? '' : ' (não escreve)'} parado=${b.proprio.parado !== null} sobras=${b.proprio.sobras} meus=${b.proprio.texto()} guardas=${b.guardas.map((g) => g.slice(0, 4)).join()} votos=${[...(b.votacao?.votos.values() ?? [])].map((v) => `${v.id.slice(0, 4)}:p${v.prometido === null ? '-' : `${v.prometido.r}.${v.prometido.id.slice(0, 2)}`}a${v.aceito === null ? '-' : `${v.aceito.c.r}.${v.aceito.corte.slice(0, 4)}`}`).join(' ')} ofertas=${[...(b.votacao?.ofertas.values() ?? [])].map((o) => `${o.c.r}.${o.c.id.slice(0, 2)}=${o.hash.slice(0, 4)}`).join()} vizinhos=${[...b.vizinhos].map((v) => `${v.deQuem.slice(0, 4)}@${v.h}`).join()} provas=${[...b.provas.keys()].map((w) => w.slice(0, 4)).join()} registros=${[...b.regs.values()].map((r) => `${r.w.slice(0, 4)}:${r.inicio}/${r.pronto}/${r.lidos}/${r.core.length}<${Math.max(r.alvo, r.conhecido)}`).join(' ')} fatos=${JSON.stringify(b.fatos)}`;
}

export class Computador {
  readonly nome: string;
  readonly no: No;
  readonly loja: any;
  readonly prazos: Prazos;
  fechado = false;
  readonly enlaces = new Set<Enlace>();

  constructor(nome: string, no: No, loja: any, prazos: Prazos) { this.nome = nome; this.no = no; this.loja = loja; this.prazos = prazos; }
  /** `dir` diferente do nome: a mesma pessoa em dois computadores. */
  static async abre(pasta: string, o: Opcoes, prazos: Partial<Prazos> = {}, mudo = false, dir = o.nome): Promise<Computador> {
    const p: Prazos = { ...PRAZOS, aviso: 150, escrever: 30_000, ...prazos };
    const loja = new Corestore(join(pasta, dir), { allowBackup: true });
    const no = await No.abre(loja, { ...o, aviso: p.aviso, prazos: p, mudo, regra: { ...(o.regra ?? REGRA_PADRAO), sumidoMs: p.sumido } });
    return new Computador(o.nome, no, loja, p);
  }

  get fatos(): Record<string, number> { return this.no.base.fatos; }
  get parado(): string | null { return this.no.base.proprio.parado; }
  get sobras(): number { return this.no.base.proprio.sobras; }
  /** Está sem um registro em que dê para escrever? */
  get trocando(): boolean { return this.parado === null && !this.no.base.writable; }
  get vizinhos(): number { return [...this.no.base.vizinhos].filter((v) => v.trocando).length; }

  async manda(texto: string): Promise<string> {
    const limite = Date.now() + this.prazos.escrever;
    for (;;) {
      if (this.parado !== null) throw new Error(this.parado);
      // Ou a mensagem foi para o disco, ou não foi gravada em lugar nenhum: repetir é seguro.
      try { return await this.no.manda(texto); } catch (err) {
        if (!/Not writable|sem canal/.test((err as Error).message) || Date.now() > limite || this.fechado) throw err;
        await dorme(this.prazos.aviso);
      }
    }
  }
  situacao(): string { return situacao(this.no); }
  async fecha(): Promise<void> {
    if (this.fechado) return;
    this.fechado = true;
    for (const e of [...this.enlaces]) e.corta();
    await this.no.fecha();
    await this.loja.close();
  }
}

/** Uma conexão entre dois computadores. Cai, e volta sozinha. */
export class Enlace {
  readonly a: Computador;
  readonly b: Computador;
  vivo = true;
  #fios: any[] = [];
  #sobe: NodeJS.Timeout | null = null;
  constructor(a: Computador, b: Computador) { this.a = a; this.b = b; a.enlaces.add(this); b.enlaces.add(this); this.#liga(); }
  #liga(): void {
    this.#sobe = null;
    if (!this.vivo) return;
    const [x, y] = [this.a.no.base.replicate(true), this.b.no.base.replicate(false)];
    this.#fios = [x, y];
    for (const s of [x, y]) { s.on('error', () => {}); s.on('close', () => { if (this.#fios.includes(s)) this.renova(100); }); }
    x.pipe(y).pipe(x);
  }
  #derruba(): void { const f = this.#fios; this.#fios = []; for (const x of f) if (!x.destroyed) x.destroy(); }
  /** Cai agora e volta daqui a `ms`. */
  renova(ms = 40): void {
    if (!this.vivo || this.#sobe !== null) return;
    this.#derruba();
    this.#sobe = setTimeout(() => { this.#liga(); }, ms);
  }
  corta(): void { this.vivo = false; if (this.#sobe !== null) clearTimeout(this.#sobe); this.a.enlaces.delete(this); this.b.enlaces.delete(this); this.#derruba(); }
}
