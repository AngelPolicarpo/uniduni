/**
 * O som que sai deste computador numa chamada: o microfone e, no Modo Música, o som do sistema.
 *
 *     microfone ─► volume de entrada ─┐
 *         └─► medidor                 ├─► saída
 *     música ────► volume da música ──┘
 *
 * **A saída é uma trilha só, a mesma do começo ao fim da chamada.** Trocar de microfone, ligar e
 * desligar a música mudam o que entra nela, e as ligações com as outras pessoas nem ficam sabendo.
 *
 * **São dois mudos.** O da pessoa fecha o microfone, e a música segue. O imposto (a vez é de outro,
 * ou quem modera a calou) fecha a saída inteira.
 *
 * **Quem não tem nada a dizer não manda nada.** Mandar silêncio a cada pessoa da sala custa rede e
 * processador como mandar voz; calado e sem música, a trilha sai das ligações, e volta ao falar.
 */

import { pararTrilha } from "./audioPipeWire";
import { nivelDe } from "./vad";
import { ajustarGanho, limitarVolume, protegerPicos } from "./ganho";
import { ReverbDaSala, SEM_REVERB, type Reverb } from "./reverb";

/** Taxa do Opus, o som das chamadas. Sem pedi-la, o grafo roda na da placa, que pode ser 192 kHz. */
const TAXA_HZ = 48_000;
/** Quanto do som se guarda para medir: 170 ms, para uma palavra não passar entre duas leituras. */
const AMOSTRAS = 8_192;

export interface OpcoesDoSom {
  /** O microfone escolhido, do jeito escolhido. Quem sabe quais são é quem captura. */
  capturar(): Promise<MediaStream>;
  /** O que sai passou a existir ou deixou de existir: as ligações abertas precisam trocar. */
  aoTrocar(trilha: MediaStreamTrack | null): void;
  /** O microfone parou sozinho: cabo puxado, outro programa, permissão retirada. A chamada segue. */
  aoPerder(motivo: string): void;
  /** Nos testes. `null` é um ambiente sem Web Audio, em que sai o microfone como ele vem. */
  contexto?(): AudioContext | null;
}

interface Grafo {
  readonly mistura: AudioNode;
  readonly efeito: ReverbDaSala;
  readonly ctx: AudioContext;
  readonly voz: GainNode;
  readonly musica: GainNode;
  readonly medidor: AnalyserNode;
  readonly saida: MediaStreamAudioDestinationNode;
}

const encerra = (s: MediaStream | null): void => {
  for (const t of s?.getTracks() ?? []) {
    t.onended = null;
    pararTrilha(t);
  }
};

/**
 * Por que o microfone não ligou. Os nomes são os do navegador, e cada um pede uma coisa diferente:
 * autorizar, escolher outro, ou fechar o programa que o está usando.
 */
export function motivoDoErroDeMicrofone(e: unknown): string {
  const nome = (e as { name?: string } | null)?.name ?? "";
  if (nome === "NotAllowedError" || nome === "SecurityError") {
    return "O sistema não autorizou o acesso ao microfone.";
  }
  if (nome === "NotFoundError") return "Não há microfone ligado a este computador.";
  if (nome === "OverconstrainedError") return "O microfone escolhido não está mais disponível.";
  if (nome === "NotReadableError" || nome === "AbortError") {
    return "O microfone está em uso por outro aplicativo.";
  }
  return "Não foi possível ligar o microfone.";
}

function contextoDoNavegador(): AudioContext | null {
  return typeof globalThis.AudioContext === "function" ? new AudioContext({ sampleRate: TAXA_HZ }) : null;
}

export class Som {
  readonly #o: OpcoesDoSom;
  #grafo: Grafo | null = null;
  #microfone: MediaStream | null = null;
  #entraVoz: MediaStreamAudioSourceNode | null = null;
  #musica: MediaStream | null = null;
  #entraMusica: MediaStreamAudioSourceNode | null = null;
  #mudo = false;
  #imposto = false;
  #volume = 1;
  #volumeDaMusica = 1;
  #reverb = SEM_REVERB;
  /** O microfone foi pedido e ainda não veio. A saída já vale: o som entra nela quando ele abrir. */
  #abrindo = false;
  /** Sobe a cada pedido de microfone e no fim da chamada: o que chegar de um pedido velho é solto. */
  #pedido = 0;
  #dita: MediaStreamTrack | null = null;
  readonly #amostras = new Uint8Array(AMOSTRAS);

  constructor(o: OpcoesDoSom) {
    this.#o = o;
  }

  /** O que sai agora por cada ligação. `null`: não há nada a ouvir daqui, e nada é mandado. */
  get trilha(): MediaStreamTrack | null {
    const voz = !this.#mudo && (this.#microfone !== null || this.#abrindo);
    if (this.#imposto || (!voz && this.#musica === null)) return null;
    return this.#deSaida() ?? this.#microfone?.getAudioTracks()[0] ?? null;
  }

  /** O mesmo que os outros ouvem deste computador, para a gravação local: um som só, com os silêncios. */
  get stream(): MediaStream | null {
    if (this.#microfone === null && this.#musica === null) return null;
    return this.#grafo?.saida.stream ?? this.#microfone;
  }

  /** O dispositivo que está aberto. `null`: nenhum. */
  get microfone(): Pick<MediaTrackSettings, "deviceId" | "groupId"> | null {
    return this.#microfone?.getAudioTracks()[0]?.getSettings() ?? null;
  }

  /** A voz desta pessoa está saindo? O medidor não sabe: com o mudo imposto o microfone continua aberto. */
  get audivel(): boolean {
    return !this.#mudo && !this.#imposto && this.#microfone !== null;
  }

  /** O volume do microfone agora, de 0 a 1. `null` sem microfone ou sem como medir. */
  nivel(): number | null {
    if (this.#grafo === null || this.#microfone === null) return null;
    return nivelDe(this.#grafo.medidor, this.#amostras);
  }

  /**
   * Começo da chamada. `null` se o microfone abriu; senão, por que não: a pessoa fica só ouvindo, e
   * escolher outro microfone conserta isso com a chamada de pé.
   */
  async abre(): Promise<string | null> {
    this.#monta();
    this.#abrindo = true;
    const pedido = ++this.#pedido;
    this.#conta();
    try {
      await this.#captura(pedido);
      return null;
    } catch (e) {
      return pedido === this.#pedido ? motivoDoErroDeMicrofone(e) : null;
    }
  }

  /** Outro microfone, no meio da chamada. Se ele não abre, o de antes continua, e quem pediu fica sabendo. */
  troca(): Promise<void> {
    return this.#captura(++this.#pedido);
  }

  async #captura(pedido: number): Promise<void> {
    try {
      const novo = await this.#o.capturar();
      if (pedido !== this.#pedido) {
        encerra(novo);
        return;
      }
      this.#poe(novo);
    } finally {
      if (pedido === this.#pedido) {
        this.#abrindo = false;
        this.#conta();
      }
    }
  }

  #poe(novo: MediaStream): void {
    const antigo = this.#microfone;
    this.#microfone = novo;
    // Antes de entrar no grafo: quem está mudo não manda nem o primeiro instante.
    this.#aplica();
    for (const t of novo.getAudioTracks()) t.onended = () => this.#perdeu();
    this.#entraVoz?.disconnect();
    this.#entraVoz = this.#liga(novo, this.#grafo?.voz, this.#grafo?.medidor);
    this.#atualizaReverb();
    encerra(antigo);
  }

  #perdeu(): void {
    this.#entraVoz?.disconnect();
    this.#entraVoz = null;
    encerra(this.#microfone);
    this.#microfone = null;
    this.#atualizaReverb();
    this.#conta();
    this.#o.aoPerder("O microfone foi desconectado.");
  }

  /** O som do sistema entra na saída. `false`: não há som nele, ou não há como misturar. */
  toca(sistema: MediaStream): boolean {
    this.#monta();
    if (this.#grafo === null || sistema.getAudioTracks()[0] === undefined) return false;
    const antes = this.#musica;
    this.#entraMusica?.disconnect();
    this.#entraMusica = this.#liga(sistema, this.#grafo.musica);
    this.#musica = sistema;
    const saida = this.#deSaida();
    if (saida) saida.contentHint = "music";
    if (antes !== sistema) encerra(antes);
    this.#aplica();
    this.#conta();
    return true;
  }

  semMusica(): void {
    this.#entraMusica?.disconnect();
    this.#entraMusica = null;
    encerra(this.#musica);
    this.#musica = null;
    this.#atualizaReverb();
    const saida = this.#deSaida();
    if (saida) saida.contentHint = "";
    this.#conta();
  }

  mudo(sim: boolean): void {
    this.#mudo = sim;
    this.#aplica();
    this.#conta();
  }

  imposto(sim: boolean): void {
    this.#imposto = sim;
    this.#aplica();
    this.#conta();
  }

  /** O microfone vai de 0 a 1. A música pode ultrapassar o nível original. */
  volume(v: number): void {
    this.#volume = Math.max(0, Math.min(1, v));
    if (this.#grafo !== null) this.#grafo.voz.gain.value = this.#volume;
    this.#atualizaReverb();
  }

  volumeDaMusica(v: number): void {
    this.#volumeDaMusica = limitarVolume(v * 100) / 100;
    if (this.#grafo !== null) ajustarGanho(this.#grafo.musica, this.#volumeDaMusica);
    this.#atualizaReverb();
  }

  reverb(ajuste: Reverb): void {
    this.#reverb = ajuste;
    this.#atualizaReverb();
  }

  #atualizaReverb(): void {
    const g = this.#grafo;
    if (!g) return;
    const { ligado, alvo, intensidade } = this.#reverb;
    if (!ligado || !this.#musica || this.#imposto) return g.efeito.desligar();
    const fontes: AudioNode[] = [];
    if (alvo !== "musica" && this.audivel && this.#volume > 0) fontes.push(g.voz);
    if (alvo !== "voz" && this.#volumeDaMusica > 0) fontes.push(g.musica);
    g.efeito.ligar(g.ctx, fontes, g.mistura, intensidade);
  }

  /** Fim da chamada: os dispositivos fecham e o grafo vai embora. Os volumes e o mudo da pessoa ficam. */
  fecha(): void {
    this.#pedido++;
    this.#abrindo = false;
    this.#imposto = false;
    this.#entraVoz?.disconnect();
    this.#entraMusica?.disconnect();
    this.#entraVoz = this.#entraMusica = null;
    encerra(this.#microfone);
    encerra(this.#musica);
    this.#microfone = this.#musica = null;
    this.#dita = null;
    this.#grafo?.efeito.desligar();
    void this.#grafo?.ctx.close().catch(() => undefined);
    this.#grafo = null;
  }

  #deSaida(): MediaStreamTrack | null {
    return this.#grafo?.saida.stream.getAudioTracks()[0] ?? null;
  }

  #aplica(): void {
    this.#atualizaReverb();
    const saida = this.#deSaida();
    if (saida !== null) saida.enabled = !this.#imposto;
    const aberto = !this.#mudo && (saida !== null || !this.#imposto);
    for (const t of this.#microfone?.getAudioTracks() ?? []) t.enabled = aberto;
  }

  #conta(): void {
    const agora = this.trilha;
    if (agora === this.#dita) return;
    this.#dita = agora;
    this.#o.aoTrocar(agora);
  }

  #monta(): void {
    if (this.#grafo !== null) return;
    try {
      const ctx = (this.#o.contexto ?? contextoDoNavegador)();
      if (ctx === null) return;
      // Um contexto pode nascer suspenso, e o sistema pode suspendê-lo: parado, tudo isto é silêncio.
      const acorda = (): void => {
        if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
      };
      ctx.onstatechange = acorda;
      acorda();
      const voz = ctx.createGain();
      const musica = ctx.createGain();
      const medidor = ctx.createAnalyser();
      const saida = ctx.createMediaStreamDestination();
      medidor.fftSize = AMOSTRAS;
      voz.gain.value = this.#volume;
      musica.gain.value = this.#volumeDaMusica;
      const mistura = protegerPicos(ctx, saida);
      voz.connect(mistura);
      musica.connect(mistura);
      this.#grafo = { ctx, voz, musica, medidor, saida, mistura, efeito: new ReverbDaSala() };
    } catch (e) {
      console.log("[voz] sem Web Audio: sai o microfone como ele vem", e);
    }
  }

  #liga(de: MediaStream, ...para: readonly (AudioNode | undefined)[]): MediaStreamAudioSourceNode | null {
    if (this.#grafo === null) return null;
    const no = this.#grafo.ctx.createMediaStreamSource(de);
    for (const p of para) if (p !== undefined) no.connect(p);
    return no;
  }
}
