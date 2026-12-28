/**
 * Várias pessoas numa chamada, cada uma com a sua malha de verdade, sobre uma internet de mentira. O que o núcleo faria
 * (quem está na sala, os recados entre as telas, por onde chegar a cada um) é feito aqui, com o atraso e as perdas que o
 * teste pedir.
 */
import type { Servidor } from "../live/caminho";
import { MalhaDeVoz, type EnvioDeTrilha, type NaChamada, type OrigemDaTrilha } from "../live/voz";
import { Fluxo, Internet, Trilha } from "./ligacaoDeMentira";

/** Em quanto tempo a lista de quem está na sala chega a cada um. */
const LISTA_MS = 20;
/** Quanto se espera quem sumiu sem se despedir. */
const ESPERA_QUEM_SUMIU_MS = 30_000;
/** Quanto leva a pergunta a quem acaba de chegar, e o aviso à tela. */
const CONTA_QUE_AJUDA_MS = 150;

export interface Recado {
  readonly de: string;
  readonly para: string;
  readonly tipo: "pede" | "oferta" | "resposta" | "enderecos";
  /** O que vai nele. */
  readonly corpo: Readonly<Record<string, unknown>>;
  /** Havia caminho até ela, e o núcleo o aceitou. */
  readonly saiu: boolean;
}

/** Quem começa a ligação é a de menor chave: aqui, a primeira na ordem dos nomes. */
export const chaveDe = (nome: string): string => nome.charCodeAt(0).toString(16).padStart(2, "0").repeat(32);
const comCodigo = (code: string): Error => Object.assign(new Error(code), { code });

export class Pessoa {
  readonly nome: string;
  readonly chave: string;
  readonly sala: Sala;
  readonly malha: MalhaDeVoz;
  /** Falso depois que o app dela morre: o que ainda andar nele não chega a ninguém. */
  viva = true;
  /** O que o sistema faz quando o app pede o microfone. */
  abreMicrofone: () => Promise<Fluxo> = async () => new Fluxo([new Trilha("audio", `microfone de ${this.nome}`)]);
  /** O que a lista diz dela. */
  diz: { muted: boolean; cameraOn: boolean; sharing: boolean } = { muted: false, cameraOn: false, sharing: false };
  /** O que a malha contou: o que a tela mostraria. */
  readonly historia: string[] = [];
  readonly estados = new Map<string, RTCPeerConnectionState>();
  readonly falhas: string[] = [];
  /** A tela que ela mostra a todos os que estão na chamada. */
  tela: Trilha | null = null;
  readonly #envios = new Map<string, EnvioDeTrilha>();
  readonly #sons = new Map<string, Fluxo>();
  readonly #imagens = new Map<string, Fluxo>();

  constructor(sala: Sala, nome: string) {
    this.sala = sala;
    this.nome = nome;
    this.chave = chaveDe(nome);
    const de = (chave: string): string => sala.comChave(chave).nome;
    this.malha = new MalhaDeVoz(
      {
        join: () => sala.entrou(this),
        leave: async () => {
          if (this.viva) sala.saiu(this);
        },
        signal: (a) => sala.leva(this, a),
        caminhos: (par, semCaminho) => sala.caminhos(this, sala.comChave(par), semCaminho),
      },
      {
        capturar: async () => (await this.abreMicrofone()) as unknown as MediaStream,
        conexao: (config) => sala.internet.conexao(nome, config) as unknown as RTCPeerConnection,
      },
      {
        aoFalhar: (m) => void this.falhas.push(m.codigo),
        aoMudarPar: (par, estado) => {
          this.estados.set(de(par), estado);
          this.#conta(`${de(par)}: ${estado}`);
          if (estado === "closed") this.#sons.delete(de(par));
        },
        aoChegarAudio: (par, stream) => void this.#sons.set(de(par), stream as unknown as Fluxo),
        aoChegarVideo: (par, stream, _trilha, origem) => {
          const qual = `${de(par)}: ${origem}`;
          if (!this.#imagens.has(qual)) this.#conta(qual);
          this.#imagens.set(qual, stream as unknown as Fluxo);
        },
        aoSumirVideo: (par, origem) => {
          if (this.#imagens.delete(`${de(par)}: ${origem}`)) this.#conta(`${de(par)}: sem ${origem}`);
        },
        aoMicrofoneAusente: (motivo) => this.#conta(motivo),
      },
      { contexto: () => null, agora: () => Date.now() },
    );
  }

  #conta(oQue: string): void {
    this.historia.push(oQue);
    this.sala.aoContar(this, oQue);
  }

  async entra(): Promise<void> {
    await this.malha.entrar({ communityId: "c1", channelId: "ch1", euHex: this.chave });
    this.serve();
  }
  sai(): Promise<void> {
    return this.malha.sair();
  }
  muda(sim: boolean): void {
    this.malha.definirMudo(sim);
    this.sala.conta(this, { muted: sim });
  }
  /** Liga ou desliga a câmera, e a lista passa a dizê-lo. */
  async camera(trilha: Trilha | null): Promise<void> {
    if (trilha === null) await this.malha.removerVideoLocal();
    else await this.malha.definirVideoLocal(trilha as unknown as MediaStreamTrack);
    this.sala.conta(this, { cameraOn: trilha !== null });
  }

  /** Começa ou para de mostrar a tela. */
  async apresenta(trilha: Trilha | null): Promise<void> {
    const velhos = [...this.#envios.values()];
    this.#envios.clear();
    this.tela = trilha;
    this.serve();
    await Promise.all(velhos.map((e) => e.encerrar()));
    this.sala.conta(this, { sharing: trilha !== null });
  }
  /** A tela vai a quem ainda não a recebe: na chamada de verdade, é a estrela que cuida disto. */
  serve(): void {
    if (this.tela === null) return;
    for (const par of this.malha.pares()) {
      if (this.#envios.get(par)?.vivo === true) continue;
      const e = this.malha.enviarTrilha(par, this.tela as unknown as MediaStreamTrack);
      if (e !== null) this.#envios.set(par, e);
    }
  }

  /** Está tocando aqui, agora, o que esta pessoa diz. */
  ouve(outra: Pessoa): boolean {
    return this.#chega(outra, 0, this.#sons.get(outra.nome)) !== null;
  }
  /** Está na tela, e se mexendo, a imagem desta pessoa. */
  ve(outra: Pessoa, origem: OrigemDaTrilha = "camera"): boolean {
    return this.#chega(outra, origem === "camera" ? 1 : 2, this.#imagens.get(`${outra.nome}: ${origem}`)) !== null;
  }
  /** A tela mostra uma imagem dela, chegue algo ou não. */
  mostra(outra: Pessoa, origem: OrigemDaTrilha = "camera"): boolean {
    return this.#imagens.has(`${outra.nome}: ${origem}`);
  }
  /** Quem assiste tira a imagem da tela: a malha nem fica sabendo. */
  esquece(outra: Pessoa, origem: OrigemDaTrilha): void {
    this.#imagens.delete(`${outra.nome}: ${origem}`);
  }
  /** A trilha dela que chega por uma linha, vista de lá. */
  recebe(outra: Pessoa, linha: number): Trilha | null {
    const vindas = this.sala.internet.de(this.nome).map((pc) => pc.chegando(linha));
    return vindas.find((c) => c?.com === outra.nome)?.veio ?? null;
  }
  /** Por onde passa a ligação com ela. */
  caminho(outra: Pessoa): string | null {
    return this.sala.internet.de(this.nome).map((pc) => pc.passaPor).find((p) => p?.com === outra.nome)?.tipo ?? null;
  }
  #chega(outra: Pessoa, linha: number, stream: Fluxo | undefined): Trilha | null {
    for (const pc of this.sala.internet.de(this.nome)) {
      const c = pc.chegando(linha);
      if (c?.com === outra.nome && stream?.getTracks().includes(c.receptora) === true) return c.veio;
    }
    return null;
  }
}

export class Sala {
  readonly internet = new Internet();
  /** Tudo o que as telas mandaram umas às outras, na ordem. */
  readonly recados: Recado[] = [];
  /** Quando chega cada cópia de um recado, em ms. Vazia: ele se perdeu. */
  fio: (r: Recado) => readonly number[] = () => [10];
  /** O que a tela de cada um passa a mostrar, na hora. */
  aoContar: (de: Pessoa, oQue: string) => void = () => undefined;
  /** Quanto o núcleo leva para dizer por onde chegar a alguém. */
  listaMs = 5;
  /** Quem consegue dizer aos outros como eles são vistos de fora. `null`: todos. */
  abertos: readonly string[] | null = null;
  /** Há na comunidade, fora da sala, quem esteja ligado a todos: os recados chegam mesmo a quem não está ligado a quem os manda. */
  genteFora = false;
  readonly direta: boolean;
  readonly #deFora: boolean;
  readonly #pessoas = new Map<string, Pessoa>();
  /** Quem está na sala, e desde quando está sem dar sinal. */
  readonly #dentro = new Map<Pessoa, { semSinal: boolean }>();
  /** De quem a lista já falou a cada um, e os recados que chegaram antes dela. */
  readonly #sabe = new Map<Pessoa, Set<string>>();
  #cedo: Array<{ de: Pessoa; para: Pessoa; entrega: () => void }> = [];

  /** `direta`: uma conversa direta, em que a lista não diz quem está com a câmera ligada. */
  constructor({ direta = false, deFora = true }: { direta?: boolean; deFora?: boolean } = {}) {
    this.direta = direta;
    this.#deFora = deFora;
  }

  pessoa(nome: string): Pessoa {
    const p = new Pessoa(this, nome);
    this.#pessoas.set(p.chave, p);
    return p;
  }
  comChave(chave: string): Pessoa {
    return this.#pessoas.get(chave) as Pessoa;
  }
  dentro(): Pessoa[] {
    return [...this.#dentro.keys()];
  }

  // ── O que o núcleo diz ────────────────────────────────────────────────────────────────

  async entrou(p: Pessoa): Promise<{ sessionId: string; roster: readonly NaChamada[]; presencaPelaDirecao?: boolean }> {
    do await new Promise((r) => setTimeout(r, 5));
    while (this.internet.semNucleo.has(p.nome));
    if (!p.viva) throw comCodigo("E_NO_PORT");
    // Quem volta depois de sumir toma o lugar que era dela.
    for (const x of this.dentro()) if (x.chave === p.chave) this.#dentro.delete(x);
    this.#dentro.set(p, { semSinal: false });
    this.#avisa(p);
    this.#sabe.set(p, new Set(this.dentro().map((x) => x.nome)));
    // O núcleo de quem já estava pergunta a quem chega se ela ajuda, e conta à tela que há mais um caminho.
    const { internet } = this;
    setTimeout(() => {
      if (!p.viva || !this.#dentro.has(p)) return;
      for (const x of this.dentro()) if (x !== p && internet.ligados(x.nome, p.nome) && !internet.semNucleo.has(x.nome)) x.malha.caminhosMudaram([], []);
    }, CONTA_QUE_AJUDA_MS);
    return { sessionId: "s1", roster: this.#lista(), ...(this.direta ? { presencaPelaDirecao: true } : {}) };
  }
  saiu(p: Pessoa): void {
    if (this.#dentro.delete(p)) this.#avisa(p);
  }
  conta(p: Pessoa, novo: Partial<Pessoa["diz"]>): void {
    p.diz = { ...p.diz, ...novo };
    if (this.#dentro.has(p)) this.#avisa(p);
  }
  /** O app dela morreu, ou o computador dormiu: ninguém se despediu. Quem volta é outra `pessoa` com o mesmo nome. */
  some(p: Pessoa): void {
    p.viva = false;
    for (const pc of this.internet.de(p.nome)) pc.close();
    void p.malha.sair();
    const lugar = this.#dentro.get(p);
    if (lugar === undefined) return;
    setTimeout(() => {
      lugar.semSinal = true;
      this.#avisa(p);
    }, 1_500);
    setTimeout(() => this.saiu(p), ESPERA_QUEM_SUMIU_MS);
  }
  /** O computador dela fica sem rede, ou volta a ter. Os núcleos levam um tempo para notar. */
  rede(p: Pessoa, tem: boolean): void {
    const { semRede } = this.internet;
    if (tem !== semRede.has(p.nome)) return;
    if (tem) semRede.delete(p.nome);
    else semRede.add(p.nome);
    if (tem) setTimeout(() => p.malha.acordar(true), 50);
    setTimeout(() => {
      const lugar = this.#dentro.get(p);
      if (lugar === undefined || tem === semRede.has(p.nome)) return;
      lugar.semSinal = !tem;
      for (const x of this.dentro()) {
        const com = x === p ? this.dentro().map((y) => y.chave) : [p.chave];
        x.malha.caminhosMudaram(tem ? com : [], tem ? [] : com);
      }
      this.#avisa(null);
    }, tem ? 700 : 2_500);
  }

  /**
   * O núcleo dela morre, e volta depois de um tempo. O que passava por ele acaba; a tela continua aberta. Numa sala ela
   * entra de novo; numa conversa direta a malha segue, e refaz só o que se perdeu.
   */
  morreNucleo(p: Pessoa, ms: number): void {
    const { semNucleo } = this.internet;
    if (semNucleo.has(p.nome)) return;
    this.internet.morreNucleo(p.nome);
    const outros = (): Pessoa[] => this.dentro().filter((x) => x !== p);
    setTimeout(() => {
      for (const x of outros()) x.malha.caminhosMudaram([], [p.chave]);
    }, 300);
    setTimeout(() => {
      semNucleo.delete(p.nome);
      if (!p.viva || !this.#dentro.has(p)) return;
      if (!this.direta) return void p.entra();
      this.#avisa(null);
      void p.malha.nucleoVoltou().then(() => {
        p.malha.acordar();
        p.malha.caminhosMudaram(outros().map((x) => x.chave), []);
        for (const x of outros()) {
          x.malha.acordar();
          x.malha.caminhosMudaram([p.chave], []);
        }
      });
    }, ms);
  }

  #lista(): NaChamada[] {
    return [...this.#dentro].map(([p, { semSinal }]) => ({
      keyHex: p.chave,
      ...(semSinal ? { semSinal } : {}),
      muted: p.diz.muted,
      ...(this.direta ? {} : { cameraOn: p.diz.cameraOn, sharing: p.diz.sharing }),
    }));
  }
  /** A lista de agora, a todos menos a quem a mudou. */
  #avisa(menos: Pessoa | null): void {
    for (const p of this.#dentro.keys()) {
      if (p === menos) continue;
      setTimeout(() => {
        if (!this.#dentro.has(p) || !p.viva || this.internet.semRede.has(p.nome) || this.internet.semNucleo.has(p.nome)) return;
        const lista = this.#lista();
        p.malha.aplicarRoster(lista);
        p.serve();
        this.#sabe.set(p, new Set(lista.map((x) => this.comChave(x.keyHex)?.nome)));
        const prontos = this.#cedo.filter((x) => x.para === p && this.#sabeDe(p, x.de));
        this.#cedo = this.#cedo.filter((x) => !prontos.includes(x));
        for (const x of prontos) x.entrega();
      }, LISTA_MS);
    }
  }
  #sabeDe(p: Pessoa, de: Pessoa): boolean {
    return this.#sabe.get(p)?.has(de.nome) === true;
  }

  // ── Os recados ────────────────────────────────────────────────────────────────────────

  #alcanca(a: Pessoa, b: Pessoa): boolean {
    const { internet } = this;
    return this.genteFora || internet.ligados(a.nome, b.nome) || this.dentro().some((x) => internet.ligados(a.nome, x.nome) && internet.ligados(x.nome, b.nome));
  }
  async leva(de: Pessoa, a: { peerKey: string; sdp?: string; ice?: string }): Promise<void> {
    const para = this.comChave(a.peerKey) as Pessoa | undefined;
    const corpo = JSON.parse(a.sdp ?? a.ice ?? "{}") as Record<string, unknown>;
    const tipo = a.ice !== undefined ? "enderecos" : (corpo["tipo"] as Recado["tipo"]);
    const saiu = para !== undefined && para.viva && de.viva && this.#alcanca(de, para);
    const r: Recado = { de: de.nome, para: para?.nome ?? "?", tipo, corpo, saiu };
    this.recados.push(r);
    await null;
    if (this.internet.semNucleo.has(de.nome)) throw comCodigo("E_CORE_RESTARTED");
    if (!saiu) throw comCodigo("E_PEER_UNREACHABLE");
    const { peerKey: _, ...resto } = a;
    const entrega = (): void => para.malha.aplicarSinal({ peerKey: de.chave, ...resto });
    for (const ms of this.fio(r)) {
      setTimeout(() => {
        if (!para.viva || this.internet.semNucleo.has(para.nome)) return;
        // O núcleo só entrega recado de quem a lista já mostrou.
        if (this.#sabeDe(para, de) || !this.#dentro.has(para)) entrega();
        else this.#cedo.push({ de, para, entrega });
      }, ms);
    }
  }

  // ── Por onde chegar a alguém ──────────────────────────────────────────────────────────

  async caminhos(eu: Pessoa, par: Pessoa, semCaminho: boolean): Promise<readonly Servidor[]> {
    const { internet } = this;
    // A quem se pergunta se decide já; o que demora é a resposta.
    const direto = internet.ligados(eu.nome, par.nome);
    const outros = this.dentro().filter((x) => x.nome !== eu.nome && x.nome !== par.nome && internet.ligados(x.nome, eu.nome));
    const podem = direto && !semCaminho ? [] : outros.filter((x) => internet.ligados(x.nome, par.nome));
    if (this.listaMs > 0) await new Promise((r) => setTimeout(r, this.listaMs));
    if (internet.semNucleo.has(eu.nome)) throw comCodigo("E_CORE_RESTARTED");
    const dizem = [...(!semCaminho && direto ? [par] : []), ...outros].filter((x) => this.abertos?.includes(x.nome) ?? true);
    const turn = (x: Pessoa) => ({ urls: internet.turn(x.nome), username: "eu", credential: "segredo" });
    return [
      ...dizem.slice(0, 2).map((x) => ({ urls: `stun:de-${x.nome}` })),
      turn(eu),
      { ...turn(par), ...(direto ? {} : { espera: true as const }) },
      ...podem.slice(0, 2).map((x) => ({ ...turn(x), ajuda: x.chave })),
      ...(this.#deFora ? [{ urls: "stun:fora", terceiro: true }] : []),
    ];
  }

  /** A conexão que o Uniduni mantém entre duas pessoas cai ou volta, e as telas ficam sabendo. */
  uniduni(a: Pessoa, b: Pessoa, ligados: boolean): void {
    this.internet.uniduni(a.nome, b.nome, ligados);
    for (const p of this.dentro()) {
      const com = p === a ? [b.chave] : p === b ? [a.chave] : [];
      setTimeout(() => p.malha.caminhosMudaram(ligados ? com : [], ligados ? [] : com), 30);
    }
  }

  /** Acaba com tudo o que ainda corria: uma sala esquecida gastaria o tempo das outras. */
  fecha(): void {
    for (const p of this.#pessoas.values()) void p.malha.sair();
    this.internet.fecha();
  }
}
