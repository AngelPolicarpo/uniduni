import { Codificador, temCodec } from "./codec";
import { fragmentar, novaDistribuicao } from "./quadros";
import { Credito, repartir, type Medicao } from "./banda";
import { destinatarios, ramos, tetoComum, type Oferta, type Ramo } from "./plano";
import type { Mensagem } from "./canal";

export interface Ligacoes {
  podeDistribuir(id: string): boolean;
  enviarDados(id: string, msg: Mensagem): boolean;
}

export interface Interesse extends Oferta {
  em: number;
  rota: string;
  n: number;
  aceita: boolean;
  visivel: boolean;
}

interface Rodada {
  grupos: Ramo[];
  desde: number;
  chaves?: Awaited<ReturnType<typeof novaDistribuicao>>;
  codec?: Codificador;
  taxa: number;
  referencia: number;
  perfil: number;
  fila: Promise<void>;
  pendentes: number;
  confirmacoes: Map<string, { n: number; em: number }>;
}

const JANELA = 4500;
const REPETIR = 30_000;

/** Uma sessão de quem apresenta. Durante a transição, as duas rotas dividem o mesmo
 * orçamento até cada destino confirmar que exibiu um quadro da nova rota. */
export class Envio {
  readonly #rede: Ligacoes;
  readonly #id: string;
  readonly #interesses = new Map<string, Interesse>();
  readonly #descanso = new Map<string, number>();
  readonly #credito = new Credito();
  #rodada?: Rodada;
  #falhou = false;
  #direto = new Map<string, number>();

  constructor(id: string, rede: Ligacoes) { this.#id = id; this.#rede = rede; }

  medir(amostras: ReadonlyMap<string, Medicao>): void {
    for (const [id, a] of amostras) {
      if (a.tela === undefined || this.#rodada?.confirmacoes.has(id)) continue;
      const antes = this.#direto.get(id);
      this.#direto.set(id, antes === undefined ? a.tela : antes * 0.45 + a.tela * 0.55);
    }
  }

  registrar(o: Interesse): void {
    this.#interesses.set(o.id, o);
    const r = this.#rodada;
    if (!r?.chaves) return;
    if (o.rota !== r.chaves.rota || o.n <= 0) {
      // A ponta já detectou a interrupção. Voltar ao vídeo direto na próxima
      // ronda e dar um tempo à rota que acabou de perder um espectador.
      if (r.confirmacoes.delete(o.id) && o.vendo && o.visivel) {
        const g = r.grupos.find(g => g.filhos.includes(o.id));
        if (g) this.#descanso.set(g.raiz, o.em + REPETIR);
      }
      return;
    }
    if (o.n > (r.confirmacoes.get(o.id)?.n ?? 0)) r.confirmacoes.set(o.id, { n: o.n, em: o.em });
  }

  #terminar(): void {
    const r = this.#rodada;
    this.#rodada = undefined;
    if (!r) return;
    r.codec?.fechar();
    for (const g of r.grupos) for (const id of [g.raiz, ...g.filhos]) {
      this.#rede.enviarDados(id, JSON.stringify({ t: "fim", s: this.#id, rota: r.chaves?.rota }));
    }
  }

  fechar(): void {
    this.#terminar();
    this.#direto.clear();
    this.#interesses.clear();
    this.#descanso.clear();
  }

  #falhar(r: Rodada): void {
    if (r !== this.#rodada) return;
    this.#falhou = true;
    this.#terminar();
  }

  #iniciar(grupos: Ramo[], trilha: MediaStreamTrack, agora: number, diretas: ReadonlyMap<string, number>): void {
    // Partir do que um envio direto realmente consumiu. O teto escolhido por quem
    // apresenta costuma ser muito maior que o necessário para uma janela simples.
    const destinos = grupos.flatMap(destinatarios);
    const referencia = destinos.reduce((n, k) => n + (this.#direto.get(k) ?? 0), 0) / destinos.length;
    // A folga de ter menos cópias não deve dobrar os fps e consumir a economia.
    const perfil = destinos.reduce((n, k) => n + (diretas.get(k) ?? 0), 0) / destinos.length;
    const r: Rodada = { grupos, referencia, perfil, desde: agora, taxa: 0, fila: Promise.resolve(), pendentes: 0, confirmacoes: new Map() };
    this.#rodada = r;
    void novaDistribuicao().then(chaves => {
      if (r !== this.#rodada) return;
      r.chaves = chaves;
      this.#instruir(r);
      r.codec = new Codificador(trilha, (b, chave) => {
        if (r.pendentes >= 3) { r.codec?.pedirChave(); return; }
        r.pendentes++;
        r.fila = r.fila.then(async () => {
          if (this.#rodada !== r) return;
          const pacote = await chaves.selar(b, chave);
          if (this.#rodada !== r) return;
          const fs = fragmentar(pacote);
          const bytes = fs.reduce((n, f) => n + f.byteLength, 0) * grupos.length;
          if (!fs.length || !this.#credito.cabe(bytes, r.taxa * grupos.length, performance.now(), chave)) {
            r.codec?.pedirChave();
            return;
          }
          for (const g of grupos) {
            if (!fs.every(f => this.#rede.enviarDados(g.raiz, f))) r.codec?.pedirChave();
          }
        }).catch(() => this.#falhar(r)).finally(() => { r.pendentes--; });
      }, () => this.#falhar(r));
      r.codec.teto(r.taxa, r.referencia, r.perfil);
    }).catch(() => this.#falhar(r));
  }

  #instruir(r: Rodada): void {
    if (!r.chaves) return;
    const { rota, publica, leitura } = r.chaves;
    for (const g of r.grupos) {
      for (const id of [g.raiz, ...g.filhos]) {
        const raiz = id === g.raiz;
        this.#rede.enviarDados(id, JSON.stringify({
          t: "rota", s: this.#id, rota, publica, leitura: raiz && !g.assiste ? undefined : leitura,
          via: raiz ? null : g.raiz, filhos: raiz ? g.filhos : [],
        }));
      }
    }
  }

  calcular(trilha: MediaStreamTrack, pedidos: Map<string, number>, limite: number, agora: number) {
    const ofertas: Oferta[] = [];
    const tetos = new Map(pedidos);
    const anterior = this.#rodada;
    if (anterior) {
      for (const g of anterior.grupos) {
        if (destinatarios(g).some(k => {
          const confirmacao = anterior.confirmacoes.get(k);
          return confirmacao ? agora - confirmacao.em > JANELA : agora - anterior.desde > 6500;
        })) {
          // Inclui o caso em que a ligação de controle está viva e o vídeo congelou.
          this.#descanso.set(g.raiz, agora + REPETIR);
        }
      }
    }
    for (const id of this.#direto.keys()) if (!pedidos.has(id)) this.#direto.delete(id);
    for (const [id, ate] of this.#descanso) if (agora >= ate) this.#descanso.delete(id);
    for (const [id, o] of this.#interesses) {
      if (agora - o.em > JANELA) { this.#interesses.delete(id); continue; }
      if (pedidos.has(id) && o.vendo && !o.visivel) tetos.set(id, Math.min(120, pedidos.get(id)!));
      if (!o.aceita || !this.#rede.podeDistribuir(id)) continue;
      if (o.vendo && !anterior && (this.#direto.get(id) ?? 0) < 50) continue;
      // Um colaborador indisponível pode continuar assistindo por outra rota.
      ofertas.push((this.#descanso.get(id) ?? 0) > agora ? { ...o, kbps: 0 } : o);
    }
    let grupos = !this.#falhou && temCodec() ? ramos(tetos, ofertas) : [];
    // Só experimentar se a transição também couber. Na falta de participantes
    // compatíveis, o mesmo controle de banda continua valendo em RTP.
    if (limite < 150 * (grupos.length + pedidos.size)) grupos = [];
    if (JSON.stringify(grupos) !== JSON.stringify(anterior?.grupos ?? [])) {
      this.#terminar();
      if (grupos.length) this.#iniciar(grupos, trilha, agora, repartir(tetos, limite));
    } else if (anterior) this.#instruir(anterior);

    const r = this.#rodada;
    const ativos = new Set<string>();
    const atendidos: string[] = [];
    if (r) {
      const comum = tetoComum(grupos, tetos, ofertas);
      for (const g of grupos) {
        tetos.set("via-" + g.raiz, comum);
        for (const id of destinatarios(g)) {
          if (r.confirmacoes.has(id)) {
            tetos.set(id, 0);
            ativos.add(g.raiz);
            if (id !== g.raiz) atendidos.push(id);
          }
        }
      }
    }
    const cotas = repartir(tetos, limite);
    if (r) {
      r.taxa = Math.min(...grupos.map(g => cotas.get("via-" + g.raiz)!));
      r.codec?.teto(r.taxa, r.referencia, r.perfil);
      for (const g of grupos) cotas.delete("via-" + g.raiz);
    }
    return { cotas, colaboradores: [...ativos], atendidos };
  }
}
