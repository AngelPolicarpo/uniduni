// `pulso` — L0. Saber que a internet voltou.
//
// Quando ela cai, ninguém avisa: as ligações morrem aos poucos, e o que as refaz tenta cada vez mais de longe em longe.
// Aqui se nota o silêncio e se pergunta, de segundo em segundo, se há alguém. A primeira resposta é a hora de refazer tudo.

const BATE_MS = 1_000;
/**
 * Com a internet boa sempre chega algo antes disto: os nós públicos respondem a cada três segundos. Com alguém na linha, a
 * dúvida custa menos que a demora: basta uma batida sem nada.
 */
const SILENCIO_MS = { calmo: 4_500, naLinha: 900 } as const;
/** Quanto se espera por uma resposta antes de dar a internet por caída. */
const RESPONDE_MS = 1_500;
/** Um intervalo assim entre duas batidas: o computador dormiu. */
const DORMIU_MS = 8_000;
/** Visto há menos que isto, um endereço ainda é daqui: há casas com duas saídas para a internet, e as duas valem. */
const SAIDA_VALE_MS = 60_000;
/** De quantos se guarda por onde viram este computador. */
const LEMBRA_DE = 64;
/** De quanto em quanto tempo se pergunta, conforme há quanto tempo ninguém responde. */
const PERGUNTA = [{ ate: 60_000, cada: 1_000 }, { ate: 600_000, cada: 2_000 }, { ate: Infinity, cada: 5_000 }] as const;

export type Volta = {
  /** Há quanto tempo nada chegava. */
  readonly silencioMs: number;
  /** A rede é outra, ou o computador dormiu: o que havia antes pode não valer mais. */
  readonly mudou: boolean;
  /** Só parece outra: quem respondeu viu este computador por um endereço da internet que ele não tinha. */
  readonly pareceOutra: boolean;
};
/** Quem respondeu, e o endereço da internet por onde ele viu este computador. */
export type Visto = { readonly por: string; readonly saida: string };
export type RedorDoPulso = {
  /** Quantos pacotes já chegaram, de quem for. */
  readonly chegaram: () => number;
  /** Pergunta a alguém que costuma responder, e a mais gente se `insiste`. `null`: respondeu sem dizer por onde viu. */
  readonly pergunta: (insiste: boolean) => Promise<Visto | null>;
  readonly voltou: (v: Volta) => void;
  /** Os endereços deste computador, agora. Quando mudam, a rede é outra. */
  readonly enderecos?: () => string;
  /** Há uma chamada em curso? */
  readonly naLinha?: () => boolean;
  /** Só nos testes. */
  readonly agora?: () => number;
};

export class Pulso {
  readonly #r: RedorDoPulso;
  readonly #agora: () => number;
  #relogio: NodeJS.Timeout | null = null;
  #chegaram: number;
  #chegouEm: number;
  #batidaEm: number;
  /** Desde quando se pergunta sem ninguém responder. */
  #perguntoDesde: number | null = null;
  #perguntaEm = 0;
  #caida = false;
  #mudou = false;
  #pareceOutra = false;
  #enderecos: string;
  /** Por onde este computador foi visto por último, quando foi visto por cada endereço, e por qual deles cada um o viu. */
  #saida: string | null = null;
  readonly #saidas = new Map<string, number>();
  readonly #viu = new Map<string, string>();

  constructor(r: RedorDoPulso) {
    this.#r = r;
    // A hora do sistema, e não a do processo: é a que anda enquanto o computador dorme.
    this.#agora = r.agora ?? Date.now;
    this.#chegaram = r.chegaram();
    this.#chegouEm = this.#batidaEm = this.#agora();
    this.#enderecos = r.enderecos?.() ?? '';
  }
  comeca(): void {
    this.#relogio ??= setInterval(() => { this.bate(); }, BATE_MS);
    this.#relogio.unref();
  }
  para(): void { if (this.#relogio !== null) clearInterval(this.#relogio); this.#relogio = null; }

  /** Ninguém responde. */
  get caida(): boolean { return this.#caida; }

  /** Algo pode ter mudado na rede. Se ela serve, só se sabe quando alguém responder. */
  desconfia(): void {
    this.#olhaOsEnderecos();
    this.#caida = true;
    this.#perguntoDesde ??= this.#agora();
    this.#pergunta();
  }

  bate(): void {
    const agora = this.#agora();
    const parado = agora - this.#batidaEm;
    this.#batidaEm = agora;
    // O relógio pode ter sido acertado para trás.
    if (parado < 0) this.#chegouEm = agora;
    if (parado > DORMIU_MS) { this.#mudou = true; this.desconfia(); return; }
    const n = this.#r.chegaram();
    if (n !== this.#chegaram) {
      const volta = { silencioMs: agora - this.#chegouEm, mudou: this.#mudou, pareceOutra: this.#pareceOutra };
      const voltou = this.#caida;
      this.#chegaram = n;
      this.#chegouEm = agora;
      this.#perguntoDesde = null;
      this.#caida = this.#mudou = this.#pareceOutra = false;
      if (voltou) this.#r.voltou(volta);
      return;
    }
    // Um segundo sem nada: pode ser outra rede. O sistema também avisa, mas até cinco segundos depois.
    if (this.#olhaOsEnderecos()) { this.desconfia(); return; }
    if (agora - this.#chegouEm < SILENCIO_MS[this.#r.naLinha?.() === true ? 'naLinha' : 'calmo'] && this.#perguntoDesde === null) return;
    this.#perguntoDesde ??= agora;
    const ha = agora - this.#perguntoDesde;
    if (ha >= RESPONDE_MS) this.#caida = true;
    // Um pouco de folga: a batida não chega sempre na mesma hora.
    if (agora - this.#perguntaEm >= PERGUNTA.find((x) => ha < x.ate)!.cada - 100) this.#pergunta();
  }
  #olhaOsEnderecos(): boolean {
    const enderecos = this.#r.enderecos?.() ?? '';
    if (enderecos === this.#enderecos) return false;
    this.#enderecos = enderecos;
    this.#mudou = true;
    return true;
  }
  /**
   * A rede pode ser outra com o mesmo endereço por dentro: quase toda casa usa os mesmos. Na casa de duas saídas, quem
   * pergunta de novo é visto pela mesma de antes; quando não é, foi a rede que mudou, para uma onde se esteve há pouco.
   */
  #olhaASaida({ por, saida }: Visto): void {
    const agora = this.#agora();
    const nova = agora - (this.#saidas.get(saida) ?? -Infinity) > SAIDA_VALE_MS;
    if (this.#saida !== null && saida !== this.#saida && (nova || (this.#viu.get(por) ?? saida) !== saida)) {
      this.#pareceOutra = this.#caida = true;
      this.#viu.clear();
    }
    this.#saida = saida;
    this.#saidas.set(saida, agora);
    for (const [s, em] of this.#saidas) if (agora - em > SAIDA_VALE_MS) this.#saidas.delete(s);
    this.#viu.delete(por);
    this.#viu.set(por, saida);
    if (this.#viu.size > LEMBRA_DE) this.#viu.delete(this.#viu.keys().next().value!);
  }
  #pergunta(): void {
    this.#perguntaEm = this.#agora();
    // O que chegou antes da pergunta não é resposta a ela.
    this.#chegaram = this.#r.chegaram();
    void this.#r.pergunta(this.#caida).catch(() => null).then((visto) => {
      if (this.#relogio === null || this.#perguntoDesde === null) return;
      if (visto !== null) this.#olhaASaida(visto);
      this.bate();
    });
  }
}
