/**
 * Uma pessoa da chamada, e a conexão com ela.
 *
 * A conexão cai e nasce de novo quantas vezes for preciso. O que esta pessoa recebe de mim (a voz, a
 * câmera e, se ela pediu para ver, a tela) fica guardado aqui e entra em cada conexão nova.
 *
 * **Quatro linhas, sempre as mesmas.** Voz, câmera, imagem da tela e som da tela, nesta ordem, desde
 * o começo e mesmo vazias. É a posição que diz o que é cada trilha, e ligar a câmera ou a tela é
 * trocar o que vai na linha, sem combinar nada de novo. Só quem inicia as cria: uma linha criada por
 * quem responde não casa com a da oferta, e a voz dele não sairia por lugar nenhum.
 *
 * **Cada conexão tem um nome, e todo recado o leva.** O nome é a hora em que ela nasceu: entre duas da mesma pessoa, a
 * mais nova é a que vale, e o que ainda chega da outra só se atrasou. Uma conexão se prende à primeira do outro lado com
 * quem troca descrições, e daí em diante diz a quem fala. Quando a outra ponta aparece com uma mais nova, a daqui acabou
 * junto e recomeça na hora. Uma primeira oferta não é para ninguém em especial: serve a qualquer uma que a receba.
 *
 * **Todo recado pode se perder ou chegar fora de ordem.** O que espera resposta é repetido, e enquanto não há ligação os
 * endereços também; o que chega repetido ou velho é reconhecido pelo número da oferta.
 */

import { Canal, PROTOCOLO, type Mensagem } from "./distribuicao/canal";
import { perfilDeVideo, type Medicao } from "./distribuicao/banda";
import {
  anotaQuemAjuda,
  caminhoEscolhido,
  configuracaoDaConexao,
  leituraDeSaida,
  paraComecar,
  urlsDe,
  type Caminho,
  type Servidor,
} from "./caminho";

export type OrigemDaTrilha = "camera" | "tela";

/** Uma trilha da minha tela indo a uma pessoa. Continua valendo se a conexão com ela cai e volta. */
export interface EnvioDeTrilha {
  /** Falso quando a pessoa saiu da chamada. */
  readonly vivo: boolean;
  definirBitrateKbps(kbps: number, adaptar?: boolean): Promise<void>;
  /** Desde a leitura anterior. `null` enquanto não há o que medir. */
  estatisticas(): Promise<{ rttMs: number; lossPct: number } | null>;
  encerrar(): Promise<void>;
}

export interface TetoDeVideo {
  readonly maxBitrate: number;
  readonly scaleResolutionDownBy?: number;
  readonly maxFramerate?: number;
}

/** O que uma pessoa precisa do resto da chamada. */
export interface Redor {
  /** Um relógio que só anda para a frente. */
  agora(): number;
  conexao(config: RTCConfiguration): RTCPeerConnection;
  /** Os servidores que podem levar até ela, agora. `semCaminho`: a ligação caiu, e vêm todos os que houver. */
  caminhos(semCaminho: boolean): Promise<readonly Servidor[]>;
  manda(recado: { sdp: string } | { ice: string }): Promise<unknown>;
  /** O que sai deste computador para todos. */
  voz(): MediaStreamTrack | null;
  camera(): MediaStreamTrack | null;
  tetoDaCamera(): TetoDeVideo;
  /** Sem uma lista que diga quem está com a câmera ligada, quem diz é a direção da linha dela. */
  presencaPelaDirecao(): boolean;
  /** Se alguém desta chamada precisou dos servidores de fora, os próximos já começam com eles. */
  precisaDosDeFora(): boolean;
  precisouDosDeFora(): void;
  aoMudar(estado: RTCPeerConnectionState): void;
  aoChegarAudio(stream: MediaStream): void;
  aoPlateia?(texto: string): void;
  aoDistribuir?(dado: Mensagem): void;
  aoChegarVideo(stream: MediaStream, trilha: MediaStreamTrack, origem: OrigemDaTrilha): void;
  aoSumirVideo(origem: OrigemDaTrilha): void;
}

/** Quanto tempo uma pessoa fica "conectando" antes de a tela dizer que não há conexão. */
const PRAZO_MS = 20_000;
/** De quanto em quanto se repete o que ainda não teve resposta: cada vez um pouco mais, até este tanto. */
const REPETE_MS = { cada: 1_000, noMaximo: 3_000 } as const;
/** O navegador descobre os endereços um a um; juntos, eles vão num recado só. */
const JUNTA_MS = 30;
/** Quanto a lista de servidores pode atrasar uma ligação. Depois disso, vai a última que se conhece. */
const LISTA_MS = 2_000;
/** Sem achar o próprio endereço nesse tempo, os servidores de fora entram. */
const SO_OS_DAQUI_MS = 2_500;
/** E entram também se, com o endereço, nada ligou. */
const SO_OS_DAQUI_NO_MAXIMO_MS = 8_000;
/** Quem não inicia age um pouco depois: assim os dois raramente recomeçam ao mesmo tempo. */
const FOLGA_MS = 1_000;
/** Uma queda curta se cura sozinha. */
const GRACA_MS = 3_000;
/** O que se espera uma negociação nova ligar antes de tentar outra coisa. */
const DA_TEMPO_MS = 6_000;
/** Uma tentativa que começou há menos que isto não se troca por outra igual. */
const HA_POUCO_MS = 2_000;
/** A voz chega cinquenta vezes por segundo, até no silêncio. Este tempo sem nada é uma ligação perdida. */
const CALOU_MS = 1_500;
/** E a partir deste se conferem os pacotes. */
const DESCONFIA_MS = 500;
/** Entre uma tentativa e a próxima. A última se repete enquanto a pessoa estiver na chamada. */
const ESPERAS_MS = [5_000, 10_000, 20_000, 30_000] as const;
/** As primeiras tentativas procuram outro caminho; daí em diante, a conexão nasce de novo. */
const PROCURAS = 2;
/** A outra ponta me faz recomeçar até tantas vezes seguidas, e depois uma por segundo. */
const RECOMECOS = 4;
const ENTRE_RECOMECOS_MS = 1_000;
/** Calada há mais que isto, a mais nova dela pode não ser: o relógio daquele computador pode ter voltado. */
const VALE_A_MAIS_NOVA_MS = 10_000;
/** De quanto em quanto se olha se quem estava longe ganhou um caminho. */
const PROCURA_MS = 3_000;
/** E se já dá para soltar quem ajuda. Se soltar não der certo, a próxima vez demora mais. */
const SOLTA_AJUDA = { comeca: 5_000, ate: 60_000 } as const;
const OLHA_CAMINHO_MS = 2_000;
const OLHA_IMAGEM_MS = 1_000;
/** Quantos endereços dela esperam pela descrição que os explica, e quantos se testam. */
const ENDERECOS = 64;

const LINHAS = ["voz", "camera", "tela", "somDaTela"] as const;
type Linhas = Readonly<Record<(typeof LINHAS)[number], RTCRtpTransceiver>>;

/** `li`: até que oferta de quem o recebe esta ponta já respondeu. */
type Recado =
  | { readonly tipo: "pede" }
  | { readonly tipo: "oferta"; readonly n: number; readonly li: number; readonly sdp: string }
  | { readonly tipo: "resposta"; readonly n: number; readonly sdp: string };
type Dela<T> = T & { readonly de: string; readonly para?: string };
interface EnderecosDela {
  readonly de: string;
  readonly para?: string;
  readonly c: readonly RTCIceCandidateInit[];
}

/** Uma lista de servidores a caminho, e se ela traz todos os que houver. */
interface PedidoDeLista {
  readonly semCaminho: boolean;
  readonly fim: Promise<unknown>;
}

interface Conexao {
  readonly pc: RTCPeerConnection;
  plateia?: RTCDataChannel;
  video?: Canal;
  readonly nome: string;
  readonly nasceu: number;
  /** Passava pelo núcleo que havia antes deste. Nasce de novo assim que houver a quem dizer. */
  morta: boolean;
  /** A conexão do outro lado a que esta se prendeu, ao ler a primeira descrição dela. */
  dela: string | null;
  linhas: Linhas | null;
  /** Um passo da negociação por vez: cada um são várias esperas sobre a mesma conexão. */
  vez: Promise<unknown>;
  /** Há algo a combinar que ainda não foi numa oferta. */
  mudou: boolean;
  /** A próxima oferta procura caminho de novo; e a que está no ar já não serve. */
  reinicia: boolean;
  refaz: boolean;
  /** A minha última oferta, e se ela procurava caminho. */
  n: number;
  procurava: boolean;
  /** A última oferta dela que respondi. */
  respondi: number;
  /** De que procura são os endereços dela que valem agora. */
  procura: string | null;
  /** Quando se disse algo a ela, e quantas vezes já se repetiu a mesma coisa. */
  disseEm: number;
  repetiu: number;
  /** O último recado que não achou caminho até ela: vai de novo na próxima ronda. */
  naoSaiu: Recado["tipo"] | null;
  /** A marca do último pedaço de voz que tocou, e quando ele chegou, ou se começou a esperar por ele. */
  ouvi: number;
  ouviEm: number;
  /** Quantos pacotes de voz havia da última vez que se conferiu. */
  pacotes: number | null;
  /** A voz dela parou de chegar sem que ela se calasse, ou a conexão por onde ela vinha caiu. */
  perdida: boolean;
  /** Já se procurou outro caminho por causa da voz, e ela ainda não veio. Pode ser o microfone dela que travou. */
  emVao: boolean;
  /** Quantas respostas o caminho em uso tinha dado, na última conferida desde então. */
  respostas: number | null;
  /** Os servidores em uso, todos os que se conheciam, e se algum de fora ficou esperando. */
  config: string;
  urls: ReadonlySet<string>;
  faltam: boolean;
  /** Quem ajuda ou já ajudou nesta conexão, por onde atende. */
  readonly ajudam: Map<string, string>;
  /** Quando começou a procurar caminho, e que tipos de endereço achou desde então. */
  procuraDesde: number | null;
  readonly achou: Set<string>;
  /** Os meus endereços desta procura, e quantos deles já foram. */
  enderecos: RTCIceCandidateInit[];
  foram: number;
  junta: ReturnType<typeof setTimeout> | null;
  /** Os dela, da procura dela que vale agora. */
  readonly testados: Set<string>;
  caminho: Caminho | null;
  olhouCaminhoEm: number;
  procurouEm: number;
  /** Quantas vezes já se tentou soltar quem ajuda. */
  soltei: number;
  olhouImagemEm: number;
  /** O que foi posto em cada linha, e com que teto. */
  readonly postas: Map<RTCRtpTransceiver, MediaStreamTrack | null>;
  readonly tetos: Map<RTCRtpTransceiver, string>;
  acertaTetos: Promise<unknown>;
  readonly recebidos: Map<OrigemDaTrilha | "voz", MediaStream>;
  readonly visiveis: Set<OrigemDaTrilha>;
  readonly imagens: Map<OrigemDaTrilha, { readonly bytes: number; readonly chegando: boolean }>;
}

/** Das duas pontas, uma só faz a primeira oferta, e as duas chegam sozinhas à mesma conclusão. */
export function souOIniciador(euHex: string, parHex: string): boolean {
  return euHex.toLowerCase() < parHex.toLowerCase();
}

let nasceuPorUltimo = 0;
/** A hora, e nunca a mesma duas vezes, nem se o relógio voltar com o app aberto. */
function daNome(): string {
  nasceuPorUltimo = Math.max(Date.now(), nasceuPorUltimo + 1);
  return nasceuPorUltimo.toString(16).padStart(16, "0");
}

const nomeValido = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{16}$/.test(x);
const conta = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

function leObjeto(texto: string): Record<string, unknown> | null {
  try {
    const x: unknown = JSON.parse(texto);
    return typeof x === "object" && x !== null ? (x as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** O que chega vem do computador de outra pessoa: o que não tem a forma certa não é lido. */
function leRecado(texto: string): Dela<Recado> | null {
  const x = leObjeto(texto);
  if (x === null || !nomeValido(x["de"])) return null;
  const { de, para, tipo, n, li, sdp } = x;
  if (para !== undefined && !nomeValido(para)) return null;
  const pontas = { de, ...(para === undefined ? {} : { para }) };
  if (tipo === "pede") return { ...pontas, tipo };
  if (!conta(n) || n < 1 || typeof sdp !== "string") return null;
  if (tipo === "oferta") return conta(li) ? { ...pontas, tipo, n, li, sdp } : null;
  return tipo === "resposta" && para !== undefined ? { ...pontas, tipo, n, sdp } : null;
}

function leEnderecos(texto: string): EnderecosDela | null {
  const x = leObjeto(texto);
  if (x === null || !nomeValido(x["de"]) || !Array.isArray(x["c"])) return null;
  const { de, para, c } = x;
  if (para !== undefined && !nomeValido(para)) return null;
  const enderecos = (c as unknown[])
    .slice(0, ENDERECOS)
    .filter((e): e is RTCIceCandidateInit => typeof (e as RTCIceCandidateInit | null)?.candidate === "string");
  return { de, ...(para === undefined ? {} : { para }), c: enderecos };
}

const procuraDe = (sdp: string): string | null => /^a=ice-ufrag:(\S+)/m.exec(sdp)?.[1] ?? null;

function noMaximo(p: Promise<unknown>, ms: number): Promise<unknown> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise((r) => (t = setTimeout(r, ms)))]).finally(() => clearTimeout(t));
}

const codigoDe = (e: unknown): string => {
  const { code, name } = (e ?? {}) as { code?: unknown; name?: unknown };
  return typeof code === "string" ? code : typeof name === "string" ? name : "erro";
};

export class Par {
  readonly #quem: string;
  readonly #inicia: boolean;
  readonly #r: Redor;
  #c: Conexao | null = null;
  #noPalco = false;
  #saiu = false;
  /** Endereços dela que chegaram antes da descrição que os explica. */
  #esperam: { readonly de: string; readonly c: RTCIceCandidateInit }[] = [];
  /** A última lista de servidores, e o pedido em curso. */
  #servidores: readonly Servidor[] = [];
  #pedido: PedidoDeLista | null = null;
  #comOsDeFora: boolean;
  /** Desde quando não há conexão. `null`: há. */
  #semDesde: number | null;
  #jaLigou = false;
  #dito: RTCPeerConnectionState | null = null;
  #tentativas = 0;
  #tentaEm = Infinity;
  /** A conexão mais nova dela, e a última vez em que ela falou. */
  #maisNova: { readonly nome: string; readonly em: number } | null = null;
  /** Quando cada uma das últimas dela me fez recomeçar. */
  #recomecos: number[] = [];
  /** A minha tela indo a ela, e quanto pode gastar. */
  #tela: { imagem: MediaStreamTrack | null; som: MediaStreamTrack | null } = { imagem: null, som: null };
  #tetoDaTela: TetoDeVideo | null = null;
  #esperaImagem = true;
  #esperaVoz = false;
  /** O que se sabe para explicar uma chamada que não liga. */
  #achouRede = false;
  #respondeu = false;

  constructor(quem: string, inicia: boolean, redor: Redor) {
    this.#quem = quem;
    this.#inicia = inicia;
    this.#r = redor;
    this.#comOsDeFora = redor.precisaDosDeFora();
    this.#semDesde = redor.agora();
    this.#abre();
    this.#diz();
  }

  get ligado(): boolean {
    return this.#semDesde === null;
  }
  /** O que a tela mostra desta pessoa. */
  get estado(): RTCPeerConnectionState {
    return this.#dito ?? "new";
  }
  /** Já houve ligação com ela e não há mais, ou a primeira não deu certo: agora vale qualquer caminho. */
  get #semCaminho(): boolean {
    return this.#c?.perdida === true || (!this.ligado && (this.#jaLigou || this.#tentativas > 0));
  }
  get achouRede(): boolean {
    return this.#achouRede;
  }
  get respondeu(): boolean {
    return this.#respondeu;
  }
  /** A chamada com ela passa pelo computador de alguém que não é nenhum dos dois. */
  get viaAjuda(): boolean {
    return (this.#c?.caminho?.ajuda ?? null) !== null;
  }

  // ── O que ela recebe de mim ─────────────────────────────────────────────────────────────

  /** A minha voz ou a minha câmera mudaram, ou mudou quantas pessoas a recebem. */
  async acerta(): Promise<void> {
    const c = this.#c;
    if (c === null) return;
    const { mudou, prontas } = this.#poe(c);
    if (mudou) this.#combina(c);
    await prontas;
  }

  /** A tela vai a quem pediu para ver, e só a ela. */
  envia(trilha: MediaStreamTrack): EnvioDeTrilha {
    const qual = trilha.kind === "audio" ? "som" : "imagem";
    this.#tela[qual] = trilha;
    if (qual === "imagem") this.#tetoDaTela = null;
    void this.acerta();
    const estaVivo = () => !this.#saiu;
    let antes = { perdidos: 0, enviados: 0 };
    return {
      get vivo() {
        return estaVivo();
      },
      definirBitrateKbps: async (kbps, adaptar) => {
        if (this.#tela[qual] !== trilha || qual !== "imagem") return;
        this.#tetoDaTela = adaptar && kbps > 0
          ? perfilDeVideo(kbps, trilha.getSettings().height ?? 720)
          : { maxBitrate: Math.round(kbps * 1000) };
        await this.acerta();
        await this.#c?.acertaTetos;
      },
      estatisticas: async () => {
        const linhas = this.#c?.linhas ?? null;
        if (linhas === null || this.#tela[qual] !== trilha || !this.ligado) return null;
        const r = await (qual === "som" ? linhas.somDaTela : linhas.tela).sender.getStats().catch(() => null);
        const lida = r === null ? null : leituraDeSaida(r);
        if (lida === null) return null;
        // Os contadores são da conexão: quando ela nasce de novo, eles voltam ao zero.
        if (lida.enviadosAcumulados < antes.enviados) antes = { perdidos: 0, enviados: 0 };
        const perdidos = lida.perdidosAcumulados - antes.perdidos;
        const enviados = lida.enviadosAcumulados - antes.enviados;
        antes = { perdidos: lida.perdidosAcumulados, enviados: lida.enviadosAcumulados };
        return {
          rttMs: lida.rttMs,
          lossPct: enviados > 0 ? Math.max(0, Math.min(100, (perdidos / enviados) * 100)) : 0,
        };
      },
      encerrar: async () => {
        // Outra tela pode já ter tomado o lugar desta.
        if (this.#tela[qual] !== trilha) return;
        this.#tela[qual] = null;
        await this.acerta();
      },
    };
  }

  /**
   * Põe em cada linha o que ela leva agora. Só troca o que mudou: repor a mesma trilha depois de uma
   * oferta desfeita derruba o processo da tela inteiro (`webrtc_video_engine.cc`, medido).
   */
  #poe(c: Conexao): { readonly mudou: boolean; readonly prontas: Promise<unknown> } {
    const { linhas } = c;
    if (linhas === null) return { mudou: false, prontas: Promise.resolve() };
    // A tela pesa muito mais que a voz: pelo computador de quem ajuda, ela não vai.
    const vai = c.ajudam.size === 0 || c.caminho?.ajuda === null;
    const leva = {
      voz: this.#r.voz(),
      camera: this.#r.camera(),
      tela: vai && this.#tetoDaTela?.maxBitrate !== 0 ? this.#tela.imagem : null,
      somDaTela: vai ? this.#tela.som : null,
    };
    const trocas: Promise<unknown>[] = [];
    for (const nome of LINHAS) {
      const linha = linhas[nome];
      const trilha = leva[nome];
      if ((c.postas.get(linha) ?? null) === trilha) continue;
      c.postas.set(linha, trilha);
      trocas.push(
        linha.sender.replaceTrack(trilha).catch((e: unknown) => {
          this.#log(`a linha de ${nome} não aceitou a trilha: ${codigoDe(e)}`);
          if (c.postas.get(linha) === trilha) c.postas.set(linha, linha.sender.track);
        }),
      );
    }
    if (leva.camera !== null) this.#limita(c, linhas.camera, this.#r.tetoDaCamera());
    if (leva.tela !== null && this.#tetoDaTela !== null) this.#limita(c, linhas.tela, this.#tetoDaTela);
    let mudou = false;
    if (this.#r.presencaPelaDirecao()) {
      // Pela intenção, e não pelo que está na linha: a tela que não vai por quem ajuda continua anunciada.
      for (const [linha, tem] of [
        [linhas.camera, leva.camera !== null],
        [linhas.tela, this.#tela.imagem !== null],
      ] as const) {
        const direcao = tem ? "sendrecv" : "recvonly";
        if (linha.direction === direcao) continue;
        linha.direction = direcao;
        mudou = true;
      }
    }
    return { mudou, prontas: Promise.all(trocas) };
  }

  #limita(c: Conexao, linha: RTCRtpTransceiver, teto: TetoDeVideo): void {
    const texto = JSON.stringify(teto);
    if (c.tetos.get(linha) === texto) return;
    c.tetos.set(linha, texto);
    c.acertaTetos = c.acertaTetos.then(async () => {
      try {
        const p = linha.sender.getParameters();
        const [primeira] = p.encodings;
        if (primeira !== undefined) {
          Object.assign(primeira, teto);
          await linha.sender.setParameters(p);
          return;
        }
      } catch (e) {
        this.#log(`o teto de vídeo não pegou: ${codigoDe(e)}`);
      }
      // Cedo demais, quase sempre: quando a conexão ligar, tenta-se de novo.
      if (c.tetos.get(linha) === texto) c.tetos.delete(linha);
    });
  }

  #conectaVideo(c: Conexao, canal: RTCDataChannel): void {
    if (c.video || !this.#r.aoDistribuir || !canal.ordered) return canal.close();
    c.video = new Canal(canal, dado => {
      if (this.#c === c && (typeof dado === "string" || this.direto)) this.#r.aoDistribuir?.(dado);
    });
  }

  /** A permissão de ajudar a conectar a voz nunca é uma permissão de distribuir telas. */
  get direto(): boolean {
    const c = this.#c;
    return !!c?.video?.aberto && this.ligado && (!c.ajudam.size || c.caminho?.ajuda === null);
  }

  enviarDados(dado: Mensagem): boolean {
    if (typeof dado !== "string" && !this.direto) return false;
    return this.#c?.video?.enviar(dado) === true;
  }

  get telaRecebida(): MediaStream | undefined { return this.#c?.recebidos.get("tela"); }

  async medirRede(): Promise<Medicao | null> {
    const c = this.#c;
    if (!c?.video || !this.ligado) return null;
    const r = await c.pc.getStats().catch(() => null);
    if (!r || this.#c !== c) return null;
    return c.video.medir(r, this.#r.agora());
  }

  /** O mesmo caminho da chamada. Só quem faz as ofertas cria o canal de dados. */
  plateia(ativa: boolean): void {
    if (this.#noPalco === ativa) return;
    this.#noPalco = ativa;
    const c = this.#c;
    if (ativa && c && !c.plateia && this.#abrePlateia(c)) this.#combina(c);
  }

  #abrePlateia(c: Conexao): boolean {
    if (!this.#inicia || !this.#noPalco || !this.#r.aoPlateia) return false;
    try {
      this.#recebePlateia(c, c.pc.createDataChannel("plateia/1", { maxPacketLifeTime: 3000 }));
      return true;
    } catch {
      // A voz continua mesmo sem suporte ao canal de dados.
      return false;
    }
  }

  #recebePlateia(c: Conexao, canal: RTCDataChannel): void {
    if (this.#c !== c || c.plateia || !this.#r.aoPlateia || canal.label !== "plateia/1") {
      canal.close();
      return;
    }
    c.plateia = canal;
    canal.onmessage = ({ data }) => {
      if (this.#c !== c || !this.#noPalco || typeof data !== "string" || data.length > 1024) return;
      this.#r.aoPlateia?.(data);
    };
    canal.onclose = () => { if (c.plateia === canal) delete c.plateia; };
  }

  enviarPlateia(texto: string): boolean {
    const canal = this.#c?.plateia;
    if (!this.#noPalco || canal?.readyState !== "open" || canal.bufferedAmount > 4096) return false;
    try { canal.send(texto); return true; } catch { return false; }
  }

  // ── A conexão ───────────────────────────────────────────────────────────────────────────

  /** Uma conexão nova com ela, no lugar da que havia. `porOferta`: a oferta dela já está aqui. */
  #abre(porOferta = false): Conexao {
    this.#solta();
    const agora = this.#r.agora();
    this.#semDesde ??= agora;
    const config = configuracaoDaConexao([]);
    const c: Conexao = {
      pc: this.#r.conexao(config),
      nome: daNome(),
      nasceu: agora,
      morta: false,
      dela: null,
      linhas: null,
      vez: Promise.resolve(),
      mudou: false,
      reinicia: false,
      refaz: false,
      n: 0,
      procurava: false,
      respondi: 0,
      procura: null,
      disseEm: agora,
      repetiu: 0,
      naoSaiu: null,
      ouvi: 0,
      ouviEm: agora,
      pacotes: null,
      perdida: false,
      emVao: false,
      respostas: null,
      config: JSON.stringify(config),
      urls: new Set(),
      faltam: false,
      ajudam: new Map(),
      procuraDesde: null,
      achou: new Set(),
      enderecos: [],
      foram: 0,
      junta: null,
      testados: new Set(),
      caminho: null,
      olhouCaminhoEm: -Infinity,
      procurouEm: agora,
      soltei: 0,
      olhouImagemEm: agora,
      postas: new Map(),
      tetos: new Map(),
      acertaTetos: Promise.resolve(),
      recebidos: new Map(),
      visiveis: new Set(),
      imagens: new Map(),
    };
    this.#c = c;
    this.#escuta(c);
    // Já pedida, a lista costuma estar aqui quando a negociação precisar dela.
    void this.#lista(this.#semCaminho);
    if (this.#inicia) {
      const video = this.#r.presencaPelaDirecao() ? "recvonly" : "sendrecv";
      c.linhas = {
        voz: c.pc.addTransceiver("audio", { direction: "sendrecv" }),
        camera: c.pc.addTransceiver("video", { direction: video }),
        tela: c.pc.addTransceiver("video", { direction: video }),
        somDaTela: c.pc.addTransceiver("audio", { direction: "sendrecv" }),
      };
      if (this.#r.aoDistribuir) {
        try { this.#conectaVideo(c, c.pc.createDataChannel(PROTOCOLO)); } catch { /* Continua com RTP. */ }
      }
      this.#abrePlateia(c);
      this.#tentaEm = Math.max(this.#emSeguida(), agora + PRAZO_MS);
      this.#combina(c);
    } else if (!porOferta) {
      this.#pede(c);
    }
    return c;
  }

  #solta(): void {
    const c = this.#c;
    this.#c = null;
    if (c === null) return;
    if (c.junta !== null) clearTimeout(c.junta);
    for (const origem of c.visiveis) this.#r.aoSumirVideo(origem);
    try {
      c.pc.close();
    } catch {
      // Já fechada.
    }
  }

  /** Ela saiu da chamada, ou a chamada acabou. */
  fecha(): void {
    if (this.#saiu) return;
    this.#saiu = true;
    this.#solta();
    this.#dito = "closed";
    this.#r.aoMudar("closed");
  }

  #escuta(c: Conexao): void {
    const { pc } = c;
    const vale = (): boolean => this.#c === c;
    pc.ondatachannel = ({ channel }) => {
      if (!vale() || this.#inicia) channel.close();
      else if (channel.label === PROTOCOLO) this.#conectaVideo(c, channel);
      else if (!this.#noPalco) channel.close();
      else this.#recebePlateia(c, channel);
    };
    pc.onicecandidate = ({ candidate }) => {
      if (!vale() || candidate === null || candidate.candidate === "") return;
      if (candidate.type !== null) c.achou.add(candidate.type);
      // O caminho pelo Uniduni existe até sem rede: ele começa neste computador.
      if (candidate.type !== "relay") this.#achouRede = true;
      c.enderecos.push(candidate.toJSON());
      c.junta ??= setTimeout(() => {
        c.junta = null;
        this.#mandaEnderecos(c);
      }, JUNTA_MS);
    };
    pc.ontrack = (ev) => {
      if (vale()) this.#chegou(c, ev);
    };
    pc.onsignalingstatechange = () => {
      if (vale() && pc.signalingState === "stable" && c.mudou) this.#combina(c);
    };
    pc.onconnectionstatechange = () => {
      if (vale()) this.#mudouALigacao(c);
    };
  }

  #mudouALigacao(c: Conexao): void {
    const agora = this.#r.agora();
    const estado = c.pc.connectionState;
    if (estado === "connected") {
      this.#semDesde = null;
      this.#jaLigou = true;
      this.#tentativas = 0;
      this.#tentaEm = Infinity;
      this.#esperaOuvir(c);
      void this.#olhaCaminho(c);
      // Um teto pedido antes de haver codificação entra agora.
      void this.acerta();
    } else {
      this.#semDesde ??= agora;
      const folga = this.#inicia ? 0 : FOLGA_MS;
      // Quem ajudava pode ter saído, e então não adianta esperar que ele volte. E se a voz já não vinha, já se esperou.
      const graca = this.viaAjuda || c.emVao ? 0 : GRACA_MS;
      c.caminho = null;
      if (estado === "disconnected") this.#tentaEm = Math.min(this.#tentaEm, agora + graca + folga);
      if (estado === "failed" && this.#tentativas === 0) this.#tentaEm = Math.min(this.#tentaEm, agora + folga);
    }
    this.#log(`conexão ${estado}`);
    this.#diz();
  }

  /**
   * O que a tela mostra. Passado o prazo ela diz que não há conexão, e daí em diante só a conexão
   * muda isso: cada tentativa nova voltaria a dizer "conectando", e sumiria outra vez.
   *
   * A voz que devia chegar e parou conta como queda. O navegador só vai notar daqui a uns segundos, e quem está ouvindo já
   * notou.
   */
  #diz(): void {
    if (this.#saiu) return;
    const sem = this.#semDesde;
    const estado =
      sem === null
        ? this.#esperaVoz && this.#c?.perdida === true
          ? "disconnected"
          : "connected"
        : this.#r.agora() - sem >= PRAZO_MS
          ? "failed"
          : this.#jaLigou
            ? "disconnected"
            : "new";
    if (estado === this.#dito) return;
    this.#dito = estado;
    this.#r.aoMudar(estado);
  }

  // ── A negociação ────────────────────────────────────────────────────────────────────────

  /** Há algo a combinar com ela. Sai agora, ou assim que assentar o que está no ar. */
  #combina(c: Conexao): void {
    c.mudou = true;
    this.#emSerie(c, () => this.#oferta(c));
  }

  #emSerie(c: Conexao, passo: () => Promise<void>): void {
    c.vez = c.vez.then(async () => {
      if (this.#c !== c) return;
      try {
        await passo();
      } catch (e) {
        if (this.#c !== c) return;
        // Uma negociação que quebra no meio não se conserta: a conexão nasce de novo.
        this.#log(`a negociação quebrou: ${codigoDe(e)}`);
        this.#tentativas = Math.max(this.#tentativas, PROCURAS);
        this.#tentaEm = Math.min(this.#tentaEm, this.#r.agora() + (ESPERAS_MS[0] as number));
      }
    });
  }

  async #oferta(c: Conexao): Promise<void> {
    const { pc } = c;
    if (!c.mudou || c.linhas === null) return;
    if (pc.signalingState === "have-local-offer" && c.refaz && c.dela !== null) {
      await pc.setLocalDescription({ type: "rollback" });
    }
    c.refaz = false;
    if (pc.signalingState !== "stable") return;
    // Baixadas antes das esperas: o que mudar durante elas fica para a próxima.
    c.procurava = c.reinicia || c.dela === null;
    c.mudou = c.reinicia = false;
    if (c.procurava) {
      await this.#prepara(c);
      if (this.#c !== c) return;
      if (c.dela !== null) pc.restartIce();
    }
    await this.#poe(c).prontas;
    const oferta = await pc.createOffer();
    if (this.#c !== c) return;
    c.n++;
    c.repetiu = 0;
    await pc.setLocalDescription(oferta);
    if (this.#c === c) this.#dizDescricao(c, "oferta");
  }

  async #responde(c: Conexao, r: Dela<Recado & { tipo: "oferta" }>): Promise<void> {
    const { pc } = c;
    if (r.n <= c.respondi) {
      // A mesma oferta de novo: a minha resposta se perdeu, ou ainda não tinha chegado.
      if (r.n === c.respondi) this.#dizDescricao(c, "resposta");
      return;
    }
    // As duas ofertas se cruzaram: vale a de quem inicia, e a outra volta depois desta. Mesmo que só chegue quando a minha
    // já foi respondida: ao respondê-la, ela desfez a dela.
    if (this.#inicia && r.li < c.n) return;
    const cruzou = pc.signalingState === "have-local-offer";
    const procura = procuraDe(r.sdp);
    const nova = procura !== c.procura;
    if (nova) {
      // Ela está procurando caminho de novo, e eu também não achei o meu endereço: vamos juntos.
      if (c.faltam && !c.achou.has("srflx")) this.#chamaOsDeFora();
      // Quem procura de novo perdeu a ligação, mesmo que daqui ainda não se veja. A menos que só queira soltar quem ajuda.
      await this.#prepara(c, c.dela !== null && !this.viaAjuda);
      if (this.#c !== c) return;
    }
    if (cruzou) await pc.setLocalDescription({ type: "rollback" });
    await pc.setRemoteDescription({ type: "offer", sdp: r.sdp });
    if (this.#c !== c || !this.#adota(c)) return;
    this.#leuADela(c, r.de, procura);
    // A resposta leva tudo o que é meu. Só a procura por outro caminho precisa de uma oferta minha, e
    // nem ela, se a dela já era uma.
    c.mudou = c.reinicia = (c.reinicia || (cruzou && c.procurava)) && !nova;
    await this.#poe(c).prontas;
    const resposta = await pc.createAnswer();
    if (this.#c !== c) return;
    c.respondi = r.n;
    await pc.setLocalDescription(resposta);
    if (this.#c !== c) return;
    this.#dizDescricao(c, "resposta");
    await this.#testaEnderecos(c);
  }

  async #conclui(c: Conexao, r: Dela<Recado & { tipo: "resposta" }>): Promise<void> {
    if (c.pc.signalingState !== "have-local-offer" || r.n !== c.n) return;
    await c.pc.setRemoteDescription({ type: "answer", sdp: r.sdp });
    if (this.#c !== c) return;
    this.#leuADela(c, r.de, procuraDe(r.sdp));
    await this.#testaEnderecos(c);
  }

  #leuADela(c: Conexao, dela: string, procura: string | null): void {
    if (c.procura !== procura) c.testados.clear();
    c.procura = procura;
    c.dela = dela;
    this.#respondeu = true;
    // Com a ligação de pé, esta negociação já é a procura que faltava fazer.
    this.#tentaEm = this.ligado ? Infinity : Math.max(this.#emSeguida(), this.#r.agora() + DA_TEMPO_MS);
  }
  /** A próxima tentativa já marcada, ou zero. */
  #emSeguida(): number {
    return this.#tentaEm === Infinity ? 0 : this.#tentaEm;
  }

  /** Quem responde usa as linhas que a oferta trouxe, e diz que também manda: elas nascem só de receber. */
  #adota(c: Conexao): boolean {
    if (c.linhas !== null) return true;
    const porPosicao = new Map(c.pc.getTransceivers().map((t) => [t.mid, t]));
    const [voz, camera, tela, somDaTela] = ["0", "1", "2", "3"].map((p) => porPosicao.get(p));
    if (voz === undefined || camera === undefined || tela === undefined || somDaTela === undefined) {
      this.#log("a oferta dela não tem as quatro linhas");
      return false;
    }
    c.linhas = { voz, camera, tela, somDaTela };
    for (const nome of LINHAS) c.linhas[nome].direction = "sendrecv";
    return true;
  }

  /** Os servidores de agora entram na conexão. Só antes de procurar caminho: no meio, não valeriam nada. */
  async #prepara(c: Conexao, elaPerdeu = false): Promise<void> {
    const todos = await this.#lista(elaPerdeu || this.#semCaminho);
    if (this.#c !== c) return;
    const { lista, faltam } = this.#comOsDeFora ? { lista: todos, faltam: false } : paraComecar(todos);
    const config = configuracaoDaConexao(lista);
    const texto = JSON.stringify(config);
    if (texto !== c.config) {
      c.pc.setConfiguration(config);
      c.config = texto;
    }
    anotaQuemAjuda(c.ajudam, lista);
    c.urls = new Set(todos.flatMap(urlsDe));
    c.faltam = faltam;
    c.achou.clear();
    c.enderecos = [];
    c.foram = c.repetiu = 0;
    c.procuraDesde = this.#r.agora();
  }

  async #lista(semCaminho: boolean): Promise<readonly Servidor[]> {
    // Um pedido em curso serve, a menos que ele traga menos do que se quer agora.
    if (this.#pedido === null || (semCaminho && !this.#pedido.semCaminho)) this.#pergunta(semCaminho);
    const ate = this.#r.agora() + LISTA_MS;
    while (this.#pedido !== null && this.#r.agora() < ate) await noMaximo(this.#pedido.fim, ate - this.#r.agora());
    return this.#servidores;
  }
  /** Quem esperava a resposta de um pedido anterior passa a esperar a deste. */
  #pergunta(semCaminho: boolean): void {
    const pedido: PedidoDeLista = {
      semCaminho,
      fim: this.#r
        .caminhos(semCaminho)
        .then(
          (l) => {
            if (this.#pedido === pedido) this.#servidores = l;
          },
          (e: unknown) => this.#log(`sem lista de servidores: ${codigoDe(e)}`),
        )
        .finally(() => {
          if (this.#pedido === pedido) this.#pedido = null;
        }),
    };
    this.#pedido = pedido;
  }

  // ── Os recados ──────────────────────────────────────────────────────────────────────────

  #fala(c: Conexao, r: Recado): void {
    const calada = c.naoSaiu === r.tipo;
    c.disseEm = this.#r.agora();
    c.naoSaiu = null;
    const para = c.dela === null || r.tipo === "pede" ? {} : { para: c.dela };
    this.#r.manda({ sdp: JSON.stringify({ ...r, de: c.nome, ...para }) }).catch((e: unknown) => {
      // Sem caminho até ela agora. Recusado aqui mesmo, tentar de novo logo não custa nada a ninguém.
      c.naoSaiu ??= r.tipo;
      if (!calada) this.#log(`${r.tipo} não saiu: ${codigoDe(e)}`);
    });
  }

  /**
   * A descrição como ela está agora. Os endereços que já estão nela vão também no recado deles: quem já leu esta descrição não
   * a lê de novo, e só por ela não ficaria sabendo dos que faltavam.
   */
  #dizDescricao(c: Conexao, tipo: "oferta" | "resposta"): void {
    // Com uma oferta minha no ar, a última resposta que dei continua sendo a combinada.
    const d = tipo === "oferta" ? c.pc.localDescription : c.pc.currentLocalDescription;
    if (d === null || (d.type === "offer") !== (tipo === "oferta")) return;
    this.#fala(c, tipo === "oferta" ? { tipo, n: c.n, li: c.respondi, sdp: d.sdp } : { tipo, n: c.respondi, sdp: d.sdp });
  }

  /** Quem não inicia pede uma oferta que sirva à conexão que tem agora. */
  #pede(c: Conexao): void {
    this.#fala(c, { tipo: "pede" });
  }

  /** Os que ainda não foram. Um lote que não sai daqui vai de novo, com todos, na próxima ronda. */
  #mandaEnderecos(c: Conexao): void {
    const { enderecos } = c;
    if (this.#c !== c || c.foram === enderecos.length) return;
    const lote = enderecos.slice(c.foram);
    c.foram = enderecos.length;
    const para = c.dela === null ? {} : { para: c.dela };
    this.#r.manda({ ice: JSON.stringify({ de: c.nome, ...para, c: lote }) }).catch(() => {
      if (c.enderecos === enderecos) c.foram = 0;
    });
  }

  /** Um recado dela. */
  recebe(a: { readonly sdp?: string; readonly ice?: string }): void {
    const c = this.#c;
    if (c === null) return;
    if (a.ice !== undefined) {
      const e = leEnderecos(a.ice);
      if (e === null || this.#passou(e.de) || (e.para !== undefined && e.para !== c.nome)) return;
      const novos = e.c.filter((x) => !this.#esperam.some((y) => y.de === e.de && y.c.candidate === x.candidate));
      this.#esperam = [...this.#esperam, ...novos.map((x) => ({ de: e.de, c: x }))].slice(-ENDERECOS);
      this.#emSerie(c, () => this.#testaEnderecos(c));
      return;
    }
    const r = a.sdp === undefined ? null : leRecado(a.sdp);
    if (r === null || this.#passou(r.de)) return;
    this.#maisNova = { nome: r.de, em: this.#r.agora() };
    const outra = c.dela !== null && c.dela !== r.de;
    const paraEsta = r.para === undefined || r.para === c.nome;
    if (this.#inicia) {
      // A oferta que nasce com a conexão nova já é tudo o que ela precisa.
      if (outra) this.#recomeca();
      else if (!paraEsta) return;
      else if (r.tipo === "resposta") this.#emSerie(c, () => this.#conclui(c, r));
      else if (r.tipo === "oferta") this.#emSerie(c, () => this.#responde(c, r));
      else if (c.dela === null) this.#dizDescricao(c, "oferta");
      return;
    }
    if (r.tipo === "resposta" && paraEsta && !outra) this.#emSerie(c, () => this.#conclui(c, r));
    if (r.tipo !== "oferta") return;
    if (!paraEsta) {
      // Ela ainda está presa a uma conexão minha que acabou, e essa oferta só servia àquela.
      if (this.#r.agora() - c.disseEm >= ENTRE_RECOMECOS_MS) this.#pede(c);
      return;
    }
    const alvo = outra ? this.#recomeca() : c;
    if (alvo !== null) this.#emSerie(alvo, () => this.#responde(alvo, r));
  }

  /** É de uma conexão que ela já trocou por outra: só chegou tarde. */
  #passou(nome: string): boolean {
    const nova = this.#maisNova;
    return nova !== null && nome < nova.nome && this.#r.agora() - nova.em < VALE_A_MAIS_NOVA_MS;
  }

  /** Do lado dela é outra conexão, e a que eu tinha acabou com a anterior. `null`: vezes demais, e esta fica. */
  #recomeca(): Conexao | null {
    const agora = this.#r.agora();
    this.#recomecos = this.#recomecos.filter((em) => agora - em < RECOMECOS * ENTRE_RECOMECOS_MS);
    if (this.#recomecos.length >= RECOMECOS) return null;
    this.#recomecos.push(agora);
    this.#log("ela recomeçou");
    const c = this.#abre(true);
    this.#diz();
    return c;
  }

  /** Um endereço só se testa com a descrição da procura dele: o recado pode ter chegado antes dela. */
  async #testaEnderecos(c: Conexao): Promise<void> {
    if (c.dela === null) return;
    const servem = (e: { readonly de: string; readonly c: RTCIceCandidateInit }): boolean =>
      e.de === c.dela && (e.c.usernameFragment ?? c.procura) === c.procura;
    const agora = this.#esperam.filter((e) => servem(e) && !c.testados.has(e.c.candidate ?? ""));
    this.#esperam = this.#esperam.filter((e) => !servem(e));
    const cabem = agora.slice(0, Math.max(0, ENDERECOS * 2 - c.testados.size));
    for (const e of cabem) c.testados.add(e.c.candidate ?? "");
    // Um que o navegador recusa é um endereço a menos.
    await Promise.all(cabem.map((e) => c.pc.addIceCandidate(e.c).catch(() => undefined)));
  }

  // ── A ronda ─────────────────────────────────────────────────────────────────────────────

  /** Chamada a cada meio segundo enquanto a chamada dura. */
  ronda(): void {
    const c = this.#c;
    if (c === null) return;
    const agora = this.#r.agora();
    this.#repete(c, agora);
    this.#escutaAVoz(c, agora);
    this.#diz();
    if (agora >= this.#tentaEm) {
      this.#deNovo(c, agora);
      return;
    }
    if (c.faltam && c.procuraDesde !== null) this.#talvezOsDeFora(c, c.procuraDesde, agora);
    const cada = !this.ligado || c.perdida
      ? PROCURA_MS
      : this.viaAjuda
        ? Math.min(SOLTA_AJUDA.ate, SOLTA_AJUDA.comeca * 2 ** c.soltei)
        : Infinity;
    if (agora - c.procurouEm >= cada) void this.#procuraServidor(c);
    if (!this.ligado) return;
    if ((c.perdida || c.ajudam.size > 0) && agora - c.olhouCaminhoEm >= OLHA_CAMINHO_MS) {
      void this.#olhaCaminho(c);
    }
    if (this.#esperaImagem && agora - c.olhouImagemEm >= OLHA_IMAGEM_MS) void this.#olhaImagem(c);
  }

  /** O que ainda não chegou a ela vai de novo: já, se nem saiu daqui; senão, de tempos em tempos. */
  #repete(c: Conexao, agora: number): void {
    const espera = Math.min(REPETE_MS.noMaximo, REPETE_MS.cada * (c.repetiu + 1));
    const hora = agora - c.disseEm >= espera;
    // Um endereço que se perde não faz falta a ninguém que pergunte por ele: enquanto não há ligação, vão todos de novo.
    if (hora && (!this.ligado || c.perdida)) c.foram = 0;
    if (c.junta === null) this.#mandaEnderecos(c);
    if (c.naoSaiu === null && !hora) return;
    if (hora) {
      c.repetiu++;
      c.disseEm = agora;
    }
    if (c.pc.signalingState === "have-local-offer") this.#dizDescricao(c, "oferta");
    else if (!this.#inicia && c.dela === null) this.#pede(c);
    else if (c.naoSaiu === "resposta") this.#dizDescricao(c, "resposta");
    else c.naoSaiu = null;
  }

  /** A lista de quem está na sala diz se ela está com o microfone aberto. */
  esperaVoz(sim: boolean): void {
    if (sim && !this.#esperaVoz && this.#c !== null) this.#esperaOuvir(this.#c);
    this.#esperaVoz = sim;
  }

  /**
   * O navegador leva seis segundos para notar que a ligação caiu. A voz que para de chegar conta antes. A marca é de quando
   * ela toca, e num computador sem saída de som nada toca: antes de dar a voz por perdida, contam-se os pacotes.
   */
  #escutaAVoz(c: Conexao, agora: number): void {
    const [fonte] = c.linhas?.voz.receiver.getSynchronizationSources() ?? [];
    if (fonte !== undefined && fonte.timestamp !== c.ouvi) {
      c.ouvi = fonte.timestamp;
      this.#ouviu(c);
    } else if (this.#esperaVoz && this.ligado && agora - c.ouviEm >= DESCONFIA_MS) {
      void this.#contaPacotes(c);
    }
  }

  async #contaPacotes(c: Conexao): Promise<void> {
    const r = await c.linhas?.voz.receiver.getStats().catch(() => null);
    if (this.#c !== c) return;
    let n = 0;
    r?.forEach((x: RTCStats & { packetsReceived?: number }) => {
      if (x.type === "inbound-rtp") n += x.packetsReceived ?? 0;
    });
    const antes = c.pacotes;
    if (antes !== null && antes !== n) this.#ouviu(c);
    c.pacotes = n;
    if (antes !== n || c.emVao || !this.#esperaVoz || this.#r.agora() - c.ouviEm < CALOU_MS) return;
    c.emVao = true;
    this.#perdeu(c);
  }

  #ouviu(c: Conexao): void {
    c.emVao = false;
    this.#esperaOuvir(c);
  }
  #esperaOuvir(c: Conexao): void {
    c.ouviEm = this.#r.agora();
    c.pacotes = null;
    c.perdida = false;
  }

  /** Procura outro caminho já, uma vez só: se a ligação caiu mesmo, o navegador vai dizer, e as tentativas seguem dali. */
  #perdeu(c: Conexao): void {
    if (c.perdida || !this.ligado) return;
    c.perdida = true;
    c.respostas = null;
    this.#tentaEm = Math.min(this.#tentaEm, this.#r.agora() + (this.#inicia ? 0 : FOLGA_MS));
  }

  /**
   * As conexões que o Uniduni mantém com estas pessoas caíram ou voltaram, ou (sem ninguém nas duas listas) chegou quem pode
   * ajudar. A voz que não vai direto passa pela que há com ela, ou com quem ajuda; e por aí vão também os recados com que os
   * dois se acham.
   */
  caminhosMudaram(ligou: readonly string[], caiu: readonly string[]): void {
    const c = this.#c;
    if (c === null) return;
    if (caiu.length > 0 && this.ligado) void this.#passavaPor(c, caiu);
    if (caiu.includes(this.#quem)) return;
    if (ligou.includes(this.#quem) && c.naoSaiu !== null) this.#repete(c, this.#r.agora());
    // A lista que já vinha a caminho é de antes da mudança.
    if (this.#pedido !== null) this.#pergunta(this.#pedido.semCaminho);
    if (!this.ligado || c.perdida || this.viaAjuda) void this.#procuraServidor(c);
  }

  /** Se a voz passava por alguma delas, não se espera ela parar. De quem já não se ouve, a conexão que cai basta. */
  async #passavaPor(c: Conexao, caiu: readonly string[]): Promise<void> {
    await this.#olhaCaminho(c);
    if (this.#c !== c) return;
    const por = c.caminho?.tipo === "relay" ? (c.caminho.ajuda ?? this.#quem) : null;
    const calou = this.#r.agora() - c.ouviEm >= CALOU_MS && caiu.includes(this.#quem);
    if (!calou && (por === null || !caiu.includes(por))) return;
    // O que ela disse até agora ainda veio pelo caminho que acabou.
    this.#escutaAVoz(c, this.#r.agora());
    this.#perdeu(c);
    this.ronda();
  }

  /** O núcleo deste computador é outro, e o que passava pelo de antes acabou. A voz que vai direto nem sente. */
  async nucleoVoltou(): Promise<void> {
    const c = this.#c;
    if (c === null) return;
    await this.#olhaCaminho(c);
    c.morta = !this.ligado || c.caminho?.tipo === "relay";
  }

  /**
   * Ela voltou a responder, ou a rede daqui voltou (`rede`): não se espera a vez da próxima tentativa. Uma que acabou de
   * começar já é ela, a menos que tenha começado sem rede.
   */
  acorda(rede = false): void {
    const c = this.#c;
    if (c === null) return;
    if (c.morta) {
      this.#log("o que passava pelo núcleo acabou: recomeçando a conexão");
      this.#tentativas = 0;
      this.#abre();
      this.#diz();
      return;
    }
    if (this.ligado) return;
    const agora = this.#r.agora();
    this.#tentativas = 0;
    if (c.dela === null && !this.#inicia) this.#pede(c);
    else this.#tentaEm = rede ? agora : Math.max(agora, (c.procuraDesde ?? c.nasceu) + HA_POUCO_MS);
  }

  #deNovo(c: Conexao, agora: number): void {
    if (this.ligado) {
      this.#tentaEm = Infinity;
      if (!c.perdida) return;
      this.#log("a voz dela parou: procurando outro caminho");
      this.#reinicia(c);
      return;
    }
    const k = this.#tentativas++;
    this.#tentaEm = agora + ESPERAS_MS[Math.min(k, ESPERAS_MS.length - 1)]!;
    if (c.dela !== null && k < PROCURAS) {
      this.#log("procurando outro caminho");
      this.#reinicia(c);
      return;
    }
    // Quem não inicia e nunca recebeu uma oferta já está pedindo uma.
    if (c.dela === null && !this.#inicia) return;
    this.#log("recomeçando a conexão");
    this.#abre();
    this.#diz();
  }

  /** Procura caminho de novo sem largar o que houver: a voz continua por ele até achar outro. */
  #reinicia(c: Conexao): void {
    c.reinicia = true;
    c.refaz = true;
    this.#combina(c);
  }

  #chamaOsDeFora(): void {
    this.#comOsDeFora = true;
    this.#r.precisouDosDeFora();
  }

  /** Só com os servidores daqui não se achou um bom caminho: os de fora entram. */
  #talvezOsDeFora(c: Conexao, desde: number, agora: number): void {
    const hora = desde + SO_OS_DAQUI_MS + (this.#inicia ? 0 : FOLGA_MS);
    if (agora < hora) return;
    const acheiOMeu = c.achou.has("srflx");
    if (!this.ligado) {
      if (acheiOMeu && agora < desde + SO_OS_DAQUI_NO_MAXIMO_MS) return;
    } else {
      if (c.olhouCaminhoEm < hora || c.caminho === null) return void this.#olhaCaminho(c);
      if (acheiOMeu || c.caminho.tipo !== "relay") {
        // Ligou sem eles, e eles não teriam mais nada a dizer.
        c.faltam = false;
        return;
      }
    }
    this.#log("os servidores de fora entram");
    c.faltam = false;
    this.#chamaOsDeFora();
    this.#reinicia(c);
  }

  async #procuraServidor(c: Conexao): Promise<void> {
    c.procurouEm = this.#r.agora();
    const lista = await this.#lista(this.#semCaminho);
    // Uma tentativa que está saindo neste instante já leva esta lista: olha-se depois dela.
    this.#emSerie(c, async () => this.#usaServidores(c, lista));
  }
  #usaServidores(c: Conexao, lista: readonly Servidor[]): void {
    if (c.procuraDesde === null) return;
    if (!this.ligado || c.perdida) {
      if (!lista.some((s) => urlsDe(s).some((u) => !c.urls.has(u)))) return;
      // A primeira tentativa costuma dar certo sozinha, e não se interrompe no começo por causa de um servidor a mais.
      const falta = c.procuraDesde + HA_POUCO_MS - this.#r.agora();
      if (!this.#semCaminho && falta > 0) {
        c.procurouEm = this.#r.agora() + falta - PROCURA_MS;
        return;
      }
      if (!this.ligado) this.#tentaEm = Math.max(this.#tentaEm, this.#r.agora() + DA_TEMPO_MS);
      this.#reinicia(c);
      return;
    }
    // Já há conexão com o servidor dela, além do meu: quem ajudava pode ser solto.
    const nossos = lista.filter((s) => s.ajuda === undefined && s.espera !== true && urlsDe(s).some((u) => /^turns?:/i.test(u)));
    if (!this.viaAjuda || nossos.length < 2) return;
    c.soltei++;
    this.#reinicia(c);
  }

  async #olhaCaminho(c: Conexao): Promise<void> {
    c.olhouCaminhoEm = this.#r.agora();
    const r = await c.pc.getStats().catch(() => null);
    if (r === null || this.#c !== c || !this.ligado) return;
    c.caminho = caminhoEscolhido(r, c.ajudam);
    if (c.perdida && c.caminho !== null) {
      // De quem está calada, ou com o microfone travado, não vem voz que prove que há caminho. As respostas dele provam.
      if (c.respostas !== null && c.respostas !== c.caminho.respostas) c.perdida = false;
      c.respostas = c.caminho.respostas;
    }
    await this.acerta();
  }

  // ── O que chega dela ────────────────────────────────────────────────────────────────────

  /** A lista de quem está na sala diz se ela tem câmera ou tela. Sem nada a esperar, não se mede nada. */
  esperaImagem(sim: boolean): void {
    if (this.#esperaImagem === sim) return;
    this.#esperaImagem = sim;
    if (!sim) for (const o of ["camera", "tela"] as const) this.rearma(o);
  }

  /** Quem assiste espera esta imagem de novo: a próxima leitura que crescer conta como chegada. */
  rearma(origem: OrigemDaTrilha): void {
    const lida = this.#c?.imagens.get(origem);
    if (lida !== undefined) this.#c?.imagens.set(origem, { ...lida, chegando: false });
  }

  #chegou(c: Conexao, ev: RTCTrackEvent): void {
    // A posição é o `mid`: é o que as duas pontas leem igual.
    const linha = LINHAS[Number(ev.transceiver.mid ?? NaN)];
    if (linha === undefined) return;
    const origem = linha === "somDaTela" ? "tela" : linha;
    const stream = this.#junta(c, origem, ev);
    if (origem === "voz") {
      this.#r.aoChegarAudio(stream);
      return;
    }
    // O som da tela toca junto com a imagem dela, no mesmo vídeo.
    if (ev.track.kind === "audio") return;
    // As linhas chegam todas na primeira negociação, ainda vazias: só há imagem quando a trilha fala.
    const anuncia = (): void => {
      if (this.#c !== c) return;
      c.visiveis.add(origem);
      this.#r.aoChegarVideo(stream, ev.track, origem);
    };
    ev.track.onunmute = anuncia;
    ev.track.onmute = ev.track.onended = () => {
      if (this.#c === c) this.#sumiu(c, origem);
    };
    if (!ev.track.muted) anuncia();
  }

  #sumiu(c: Conexao, origem: OrigemDaTrilha): void {
    if (c.visiveis.delete(origem)) this.#r.aoSumirVideo(origem);
  }

  /** O mesmo objeto do começo ao fim da conexão: trocá-lo piscaria a imagem. */
  #junta(c: Conexao, origem: OrigemDaTrilha | "voz", ev: RTCTrackEvent): MediaStream {
    const ja = c.recebidos.get(origem);
    if (ja !== undefined) {
      if (!ja.getTracks().includes(ev.track)) ja.addTrack(ev.track);
      return ja;
    }
    const stream = new MediaStream([ev.track]);
    c.recebidos.set(origem, stream);
    return stream;
  }

  /**
   * Se a imagem está chegando, medido nos bytes. O aviso do navegador (`unmute`) sai uma vez só na
   * vida da conexão: quem para de mostrar a tela e volta a mostrar não o dispara de novo.
   */
  async #olhaImagem(c: Conexao): Promise<void> {
    c.olhouImagemEm = this.#r.agora();
    const r = await c.pc.getStats().catch(() => null);
    const { linhas } = c;
    if (r === null || linhas === null || this.#c !== c) return;
    const lidos = new Map<string, number>();
    r.forEach((x) => {
      const e = x as RTCStats & Record<string, unknown>;
      if (e.type !== "inbound-rtp" || e["kind"] !== "video") return;
      const mid = String(e["mid"]);
      lidos.set(mid, Math.max(lidos.get(mid) ?? 0, Number(e["bytesReceived"]) || 0));
    });
    for (const [origem, mid] of [["camera", "1"], ["tela", "2"]] as const) {
      const linha = linhas[origem];
      // Sem lista, quem diz que ela parou é a direção já combinada. Bytes parados não bastam: uma
      // página que não muda também não manda nada.
      const { currentDirection } = linha;
      if (
        this.#r.presencaPelaDirecao() &&
        c.pc.signalingState === "stable" &&
        (currentDirection === "inactive" || currentDirection === "sendonly")
      ) {
        c.imagens.delete(origem);
        this.#sumiu(c, origem);
        continue;
      }
      const bytes = lidos.get(mid);
      if (bytes === undefined) continue;
      const antes = c.imagens.get(origem);
      const chegando = antes !== undefined && bytes > antes.bytes;
      c.imagens.set(origem, { bytes, chegando });
      if (!chegando || antes.chegando) continue;
      const stream = c.recebidos.get(origem);
      if (stream === undefined) continue;
      c.visiveis.add(origem);
      this.#r.aoChegarVideo(stream, linha.receiver.track, origem);
    }
  }

  #log(m: string): void {
    console.log(`[voz] ${this.#quem.slice(0, 8)} · ${m}`);
  }
}
