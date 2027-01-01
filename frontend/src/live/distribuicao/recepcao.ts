import { abrirDistribuicao, fragmentar, Montagem, rotaDe } from "./quadros";
import { Reprodutor } from "./codec";
import { Credito } from "./banda";
import type { Ligacoes } from "./envio";

interface Convite extends Record<string, unknown> {
  s: string;
  rota: string;
  publica: string;
  leitura?: string;
  via: string | null;
  filhos: string[];
}

const pessoa = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);

export function conviteValido(x: Record<string, unknown>, eu: string, origem: string): x is Convite {
  if (typeof x.s !== "string" || !x.s || typeof x.rota !== "string" || !/^[a-f0-9]{16}$/.test(x.rota) || !pessoa(x.publica) ||
      (x.leitura !== undefined && !pessoa(x.leitura)) || !Array.isArray(x.filhos)) return false;
  const outro = (id: unknown) => pessoa(id) && id !== eu && id !== origem;
  if (x.via !== null) return outro(x.via) && x.filhos.length === 0 && pessoa(x.leitura);
  return x.filhos.length > 0 && x.filhos.length <= 2 && new Set(x.filhos).size === x.filhos.length && x.filhos.every(outro);
}

export interface Eventos {
  exibir(trilha: MediaStreamTrack): void;
  repassando(n: number): void;
  falhou(): void;
}

export class Recepcao {
  readonly #rede: Ligacoes;
  readonly #eventos: Eventos;
  readonly #montagem = new Montagem();
  readonly #permissoes = new Map<string, number>();
  readonly #credito: Credito;
  readonly #abrir: ReturnType<typeof abrirDistribuicao>;
  readonly #origem: string;
  readonly #plano: Convite;
  #codec?: Reprodutor;
  #fila = Promise.resolve();
  #pendentes = 0;
  #fechada = false;
  #exibido = false;
  #ultimo = 0;
  #ate = 0;
  #enviando = 0;
  #limite: () => number;

  constructor(rede: Ligacoes, origem: string, plano: Convite, limite: () => number, credito: Credito, eventos: Eventos) {
    this.#rede = rede;
    this.#origem = origem;
    this.#plano = plano;
    this.#eventos = eventos;
    this.#limite = limite;
    this.#credito = credito;
    this.#abrir = abrirDistribuicao(plano.rota, plano.publica, plano.leitura);
    void this.#abrir.catch(() => this.#falhou());
    this.renovar();
  }

  get rota() { return this.#plano.rota; }
  get n() { return this.#ultimo; }
  get via() { return this.#plano.via ?? this.#origem; }
  get raiz() { return this.#plano.via === null; }
  get comLeitura() { return !!this.#plano.leitura; }
  get validade() { return this.#ate; }
  get filhos() { return this.#plano.filhos; }

  renovar(): void {
    this.#ate = performance.now() + 3500;
    if (!this.raiz) this.#rede.enviarDados(this.via, JSON.stringify({ t: "aceito", s: this.#plano.s, rota: this.rota }));
  }

  confirmar(id: string): void {
    if (this.filhos.includes(id)) this.#permissoes.set(id, performance.now() + 2500);
  }

  recebe(id: string, fragmento: ArrayBuffer): void {
    if (id !== this.via || this.#fechada || this.rota !== rotaDe(fragmento) || this.#pendentes >= 4) return;
    const pacote = this.#montagem.recebe(fragmento);
    if (!pacote) return;
    this.#pendentes++;
    this.#fila = this.#fila.then(async () => {
      if (this.#fechada) return;
      const quadro = await (await this.#abrir)(pacote);
      const agora = performance.now();
      if (!quadro || this.#fechada || agora >= this.#ate) return;
      if (this.raiz) {
        const destinos = this.filhos.filter(k => (this.#permissoes.get(k) ?? 0) > agora && this.#rede.podeDistribuir(k));
        const partes = fragmentar(pacote);
        const custo = partes.reduce((n, p) => n + p.byteLength, 0) * destinos.length;
        let enviando = 0;
        if (destinos.length && this.#credito.cabe(custo, this.#limite(), agora, quadro.completo)) {
          for (const k of destinos) if (partes.every(f => this.#rede.enviarDados(k, f))) enviando++;
          if (enviando !== this.#enviando) {
            this.#enviando = enviando;
            this.#eventos.repassando(enviando);
          }
        }
      }
      if (quadro.dados) {
        this.#codec ??= new Reprodutor((t, n) => {
          if (this.#fechada) return;
          this.#ultimo = n;
          if (!this.#exibido) { this.#exibido = true; this.#eventos.exibir(t); }
        }, () => this.#falhou());
        this.#codec.receber(quadro.dados, quadro.completo, quadro.lacuna, quadro.n);
      }
    }).catch(() => this.#falhou()).finally(() => { this.#pendentes--; });
  }

  #falhou(): void { if (!this.#fechada) this.#eventos.falhou(); }

  fechar(): void {
    this.#fechada = true;
    this.#codec?.fechar();
    this.#permissoes.clear();
  }
}
