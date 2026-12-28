// `religa` — L0. Ligar-se depressa a quem faz falta, sem cansar o roteador.
//
// O hyperswarm chama alguém quatro vezes e desiste, por dez minutos ou de vez. E gasta essas vezes até quando nem chegou a
// tentar: para quem está na rede do celular, ou fala com quem está, cada ligação é uma travessia que abre centenas de portas,
// e ele só faz uma por vez, com vinte segundos entre elas. Quem ligava o celular levava um minuto para alcançar três pessoas.
//
// Aqui, quem só esperava a vez entra numa fila e é chamado quando ela chega; o intervalo entre travessias é o que o roteador
// precisa, e não mais; e quando a rede muda, o que morreu é descartado e todos são chamados de novo na hora.
import type { EventEmitter } from 'node:events';
import Holepuncher from 'hyperdht/lib/holepuncher.js';
import type { PeerInfo, SwarmStream } from 'hyperswarm';

/**
 * O que se usa do hyperswarm e do hyperdht por dentro. `test/l0/swarm/por-dentro.test.ts` confere que existe: uma versão nova
 * que mude algo daqui é notada na hora de trocar.
 */
export type DhtPorDentro = EventEmitter & {
  readonly online: boolean;
  readonly health: { reset(): void };
  readonly udx: { readonly packetsReceived: number };
  readonly bootstrapNodes: readonly No[];
  readonly stats: { readonly punches: { readonly random: number } };
  readonly _nat: { readonly host: string | null; readonly port: number };
  readonly _validatedLocalAddresses?: unknown;
  readonly _randomPunches: number;
  readonly _randomPunchLimit: number;
  readonly _randomPunchInterval: number;
  connect(chave: Buffer, opts?: OpcoesDeLigar): SwarmStream;
  /** `to`: por onde quem respondeu vê este computador. */
  ping(no: No, opts?: { readonly retry?: boolean }): Promise<{ readonly to?: { readonly host: string } | null }>;
  toArray(opts?: { readonly limit?: number }): No[];
};
export type SwarmPorDentro = EventEmitter & {
  readonly dht: DhtPorDentro;
  readonly server: ServidorPorDentro;
  readonly connections: ReadonlySet<SwarmStream>;
  readonly peers: ReadonlyMap<string, PeerInfo>;
  readonly _allConnections: { has(chave: string): boolean; get(chave: Buffer): SwarmStream | undefined; add(s: SwarmStream): void; delete(s: SwarmStream): void };
  readonly _discovery: ReadonlyMap<string, { readonly _activeQuery: { destroy(): void } | null }>;
  _upsertPeer: (chave: Buffer, relays: PeerInfo['relayAddresses']) => PeerInfo | null;
  _requeue(infos: readonly PeerInfo[]): void;
  _maybeDeletePeer(info: PeerInfo): void;
};
/** Uma chamada que chegou. Nasce vazia; `puncher` é a travessia, quando precisa de uma. */
type Chegada = { readonly puncher: { readonly remoteAddresses: readonly unknown[]; destroy(): void } | null };
/** O aperto de mão com quem chama: até ele chamar, não se sabe quem é. */
type Aperto = { readonly remotePublicKey: Uint8Array | null };
/** Quem atende. Emite `connection` com a ligação que outra pessoa abriu. */
type ServidorPorDentro = EventEmitter & {
  readonly _holepunches: readonly (Chegada | null)[];
  /** Diz aos nós públicos por onde se chega a este computador. */
  readonly _announcer: { refresh(): void; readonly _activeQuery: { destroy(): void } | null; readonly _sleeper: { resume(): void } } | null;
  createHandshake: (...a: readonly unknown[]) => Aperto;
  /** Quem chama está pronto para atravessar: o que se sabe da rede de cada um, e os endereços dele. */
  holepunch: (dele: number, meu: number, enderecosDele: readonly unknown[], ...a: readonly unknown[]) => boolean;
};
type No = { readonly host: string; readonly port: number };
/** `holepunch` é chamado quando os dois lados já se falaram e a travessia vai começar, com o tipo de rede de cada um. */
type OpcoesDeLigar = { readonly holepunch?: (dele: number, meu: number) => boolean };
/** O tipo de rede que troca de porta a cada destino. */
const TROCA_DE_PORTA = 3;

/**
 * Quantas travessias o roteador aguenta. A rede do celular dá poucas portas a cada aparelho, e só as solta um minuto depois:
 * passar disso deixaria o aparelho inteiro sem internet. O roteador de casa só guarda a lista de para onde se mandou.
 */
const DO_CELULAR = { seguidas: 3, cada: 12_000, juntas: 1 } as const;
const DE_CASA = { seguidas: 10, cada: 3_000, juntas: 2 } as const;
/** Uma travessia de verdade leva pelo menos isto para ser dada por perdida. Antes, ela nem começou. */
const TRAVESSIA_MS = 5_000;
/** O outro lado estava ocupado com outra pessoa: chama-se de novo, um pouco mais tarde a cada vez. */
const OCUPADO = { comeca: 700, cresce: 1.5, ate: 6_000 } as const;
/**
 * Os dois lados nem chegaram a combinar a travessia. Pode ser passageiro; mas entre duas redes que trocam de porta a cada
 * destino é sempre assim, e só muda se uma delas mudar.
 */
const NAO_COMBINOU = { comeca: 500, cresce: 2, ate: 10 * 60_000 } as const;
/** Quem só se conhece de um ponto de encontro não se tenta para sempre. */
const DESISTE_EM = 8;
const FILA_MS = 250;
/** Uma ligação que chega ao outro lado traz a resposta dele antes disto. */
const SINAL_MS = 800;
/**
 * A biblioteca dá por aberta uma ligação com quem acabou de voltar e ainda não sabe por onde é alcançado, e ela não chega a
 * ninguém. Sem receber nada, é fechada. A que atravessou de verdade já teve um sinal do outro lado, e espera mais.
 */
const FANTASMA_MS = { direta: 1_500, furada: 2_500 } as const;
/** Depois de a rede mudar, uma ligação tem três perguntas, e um tempo depois da última, para dar sinal de vida. */
const PROVA = { perguntas: 3, cada: 100, espera: 300 } as const;
/** Com a rede boa e só uma dúvida sobre ela, tem mais: um pacote perdido não pode derrubar o que funciona. */
const DUVIDA = { perguntas: 8, cada: 200 } as const;

/**
 * Quem fala com o celular de alguém procura às cegas a porta por onde ele espera, uma por vez, e em média acerta na de número
 * 250. A biblioteca experimenta 50 por segundo, e uma ligação em cem levava mais de vinte segundos. São as mesmas portas, no
 * mesmo total, num sexto do tempo: 300 pacotes de um byte por segundo, menos do que faz uma câmera ligada.
 */
const MAIS_DEPRESSA = 6;
const experimenta = Holepuncher.prototype._randomProbes;
Holepuncher.prototype._randomProbes = function (alvo) {
  const pausa = this._sleeper.pause.bind(this._sleeper);
  this._sleeper.pause = (ms) => pausa(ms / MAIS_DEPRESSA);
  return experimenta.call(this, alvo);
};
/** Todas as portas levam sete segundos. Quem espera do outro lado, com as suas abertas, não as segura muito além disso. */
const ESPERA_A_PROCURA_MS = 9_000;
const seguraAsPortas = Holepuncher.prototype._keepAliveRandomNat;
Holepuncher.prototype._keepAliveRandomNat = function (alvo) {
  const prazo = setTimeout(() => { this._autoDestroy(); }, ESPERA_A_PROCURA_MS);
  prazo.unref();
  return seguraAsPortas.call(this, alvo).finally(() => { clearTimeout(prazo); });
};

const dorme = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms).unref(); });
const chegou = (s: SwarmStream): number => s.rawStream?.packetsReceived ?? 0;

/** Um tanto que se gasta e volta devagar. */
export class Folego {
  #resta: number = DE_CASA.seguidas;
  #gastas = 0;
  #em: number;
  readonly #agora: () => number;
  constructor(agora: () => number = () => performance.now()) { this.#agora = agora; this.#em = agora(); }
  /** `feitas`: quantas travessias já se fizeram desde sempre. */
  tem(feitas: number, limite: { readonly seguidas: number; readonly cada: number }): boolean {
    const agora = this.#agora();
    const cabe = (n: number): number => Math.min(limite.seguidas, n);
    // Pergunta-se logo antes de cada travessia: as novas são do começo do intervalo, e o que voltou veio depois delas.
    this.#resta = cabe(cabe(this.#resta) - (feitas - this.#gastas) + (agora - this.#em) / limite.cada);
    this.#em = agora;
    this.#gastas = feitas;
    return this.#resta >= 1;
  }
  /** O roteador é outro, e o que se gastou ficou no de antes. */
  recomeca(): void { this.#resta = Infinity; }
}

/** `combinou`: quando os dois lados se falaram, se já. `dificil`: um deles troca de porta a cada destino. */
type Tentativa = { readonly id: string; readonly desde: number; abriu: number | null; combinou: number | null; dificil: boolean };

export class Religa {
  readonly #s: SwarmPorDentro;
  readonly #tentando = new Set<SwarmStream>();
  /** As ligações que partiram daqui. */
  readonly #minhas = new WeakMap<SwarmStream, Tentativa>();
  /** De quem é cada chamada que chegou, e desde quando. */
  readonly #dosOutros = new WeakMap<Chegada, { readonly aperto: Aperto; readonly desde: number }>();
  /** Quem espera para ser chamado de novo, e a partir de quando pode ser. */
  readonly #fila = new Map<string, number>();
  /** Quantas vezes seguidas a travessia com cada um nem começou. */
  readonly #negadas = new Map<string, number>();
  #relogio: NodeJS.Timeout | null = null;
  readonly #conferindo = new Set<SwarmStream>();
  readonly #folego = new Folego();
  /** O último da fila a ser chamado: até ele atravessar ou desistir, ninguém mais é. */
  #daVez: { readonly id: string; readonly ate: number } | null = null;
  #fechado = false;

  constructor(swarm: SwarmPorDentro) {
    this.#s = swarm;
    const { dht, server } = swarm;
    const liga = dht.connect.bind(dht);
    dht.connect = (chave, opts) => {
      const t: Tentativa = { id: Buffer.from(chave).toString('hex'), desde: performance.now(), abriu: null, combinou: null, dificil: false };
      const s = liga(chave, { ...opts, holepunch: (dele, meu) => { t.combinou = performance.now(); t.dificil = dele >= TROCA_DE_PORTA || meu >= TROCA_DE_PORTA; return true; } });
      this.#acompanha(t, s);
      return s;
    };
    // Quando é a outra pessoa que se liga, a biblioteca esquece por onde se chega a ela, e a próxima chamada, que é a de
    // depois de uma queda, teria de perguntar tudo de novo. Se já não for por ali, ela pergunta.
    const poe = swarm._upsertPeer.bind(swarm);
    swarm._upsertPeer = (chave, relays) => poe(chave, relays?.length ? relays : (swarm.peers.get(Buffer.from(chave).toString('hex'))?.relayAddresses ?? null));
    const [atende] = server.listeners('connection') as [(nova: SwarmStream) => void];
    server.off('connection', atende);
    server.on('connection', (nova: SwarmStream) => { this.#chegouUma(nova, atende); });
    // Quem chama de novo já desistiu da chamada anterior, e não avisa: no celular de quem atendia, ela seguia ocupando a única
    // vaga de travessia, por 37 segundos, e ninguém mais entrava. A que vale é a que responde: chegar por último não basta,
    // que o pedido da anterior pode ter ficado pelo caminho.
    const aperta = server.createHandshake;
    server.createHandshake = (...a) => {
      const aperto = aperta(...a);
      for (const x of server._holepunches) if (x !== null && !this.#dosOutros.has(x)) this.#dosOutros.set(x, { aperto, desde: performance.now() });
      return aperto;
    };
    const pode = server.holepunch;
    server.holepunch = (dele, meu, enderecos, ...a) => {
      const esta = server._holepunches.find((x) => x?.puncher?.remoteAddresses === enderecos);
      const dela = esta && this.#dosOutros.get(esta)?.aperto.remotePublicKey;
      if (dela) this.#solta(dela, esta);
      return pode(dele, meu, enderecos, ...a);
    };
    Object.defineProperties(dht, {
      _randomPunchLimit: { configurable: true, get: () => this.#limite.juntas },
      _randomPunchInterval: { configurable: true, get: () => (this.#folego.tem(dht.stats.punches.random, this.#limite) ? 0 : Infinity) },
    });
  }

  /** Está numa rede que troca de porta a cada destino, como a do celular? */
  get doCelular(): boolean { const { host, port } = this.#s.dht._nat; return host !== null && port === 0; }
  get #limite(): typeof DO_CELULAR | typeof DE_CASA { return this.doCelular ? DO_CELULAR : DE_CASA; }

  /** Chama já. Quem está na fila espera a hora dele: antes dela, chamar não adianta. */
  chama(id: string): void { if (!this.#fila.has(id)) this.#poe([id]); }
  #poe(ids: Iterable<string>): void {
    if (this.#fechado) return;
    const infos: PeerInfo[] = [];
    for (const id of ids) {
      const info = this.#s.peers.get(id) ?? this.#s._upsertPeer(Buffer.from(id, 'hex'), null);
      if (info === null || this.#s._allConnections.has(id)) continue;
      info.attempts = 0;
      infos.push(info);
    }
    if (infos.length > 0) this.#s._requeue(infos);
  }

  /** Acaba com as travessias desta pessoa que ainda se atendem aqui. */
  #solta(chave: Uint8Array, menos?: Chegada): void {
    for (const x of this.#s.server._holepunches) {
      const dela = x === null || x === menos ? undefined : this.#dosOutros.get(x)?.aperto.remotePublicKey;
      if (dela && Buffer.compare(dela, chave) === 0) x!.puncher?.destroy();
    }
  }

  /**
   * Alguém abriu uma ligação até aqui, e ela funciona. Se já havia uma com esta pessoa, só uma fica, e a biblioteca escolhia
   * mal: podia guardar uma minha que nunca funcionou, ou chamar a pessoa de novo ao fechar a velha e, com isso, recusar esta.
   */
  #chegouUma(nova: SwarmStream, atende: (nova: SwarmStream) => void): void {
    // Só depois de a biblioteca acabar com a travessia que trouxe esta, que ainda está entre as que chegaram.
    setImmediate(() => { this.#solta(nova.remotePublicKey); });
    const todas = this.#s._allConnections;
    const velha = todas.get(nova.remotePublicKey);
    if (velha === undefined) { atende(nova); return; }
    const nada = (): void => {};
    nova.on('error', nada);
    // Quem se ligou de novo perdeu a de antes. O lugar fica guardado para esta enquanto a velha se fecha.
    const troca = (): void => {
      todas.delete(velha);
      todas.add(nova);
      velha.on('error', nada).once('close', () => {
        todas.delete(nova);
        if (nova.destroying) return;
        nova.off('error', nada);
        atende(nova);
      });
      velha.destroy();
    };
    const t = this.#minhas.get(velha);
    // De uma minha que ainda não abriu, o outro lado nem sabe. A que não recebeu nada pode ser boa, e ter acabado de abrir.
    const resta = t === undefined || t.abriu === null || chegou(velha) > 0 ? 0 : t.abriu + SINAL_MS - performance.now();
    if (resta <= 0) { troca(); return; }
    // Os dois se chamaram no mesmo instante: fica a de quem tem a chave maior, e o outro lado escolhe o mesmo.
    if (Buffer.compare(nova.publicKey, nova.remotePublicKey) < 0) { troca(); return; }
    setTimeout(() => {
      if (nova.destroying) return;
      if (chegou(velha) > 0 && !velha.destroying) { nova.destroy(); return; }
      nova.off('error', nada);
      this.#chegouUma(nova, atende);
    }, resta).unref();
  }

  /** O roteador deste lado pode começar outra travessia? */
  get #livre(): boolean { const { dht } = this.#s; return dht._randomPunches < dht._randomPunchLimit && dht._randomPunchInterval === 0; }

  #acompanha(t: Tentativa, s: SwarmStream): void {
    const { id } = t;
    this.#tentando.add(s);
    this.#minhas.set(s, t);
    const acabou = (): boolean => { if (this.#daVez?.id === id) this.#daVez = null; return this.#tentando.delete(s); };
    s.once('open', () => {
      acabou();
      this.#fila.delete(id);
      this.#negadas.delete(id);
      t.abriu = performance.now();
      const furada = t.combinou !== null;
      // As fáceis se abrem dos dois lados no mesmo instante, e soltar a dele fecharia as duas. A difícil é uma por vez.
      if (t.dificil) this.#solta(s.remotePublicKey);
      setTimeout(() => {
        if (s.destroyed) return;
        if (chegou(s) > 0) { this.#solta(s.remotePublicKey); return; }
        s.once('close', () => { this.#poe([id]); });
        s.destroy();
      }, FANTASMA_MS[furada ? 'furada' : 'direta']).unref();
    });
    s.once('close', acabou);
    s.once('error', (e) => {
      // Com este código acaba toda travessia que não deu certo, seja qual for o motivo.
      if (!acabou() || (e as { readonly code?: string }).code !== 'HOLEPUNCH_ABORTED' || performance.now() - t.desde > TRAVESSIA_MS) return;
      const info = this.#s.peers.get(id);
      const n = this.#negadas.get(id) ?? 0;
      if (info === undefined || (n >= DESISTE_EM && !info.explicit)) { this.#negadas.delete(id); return; }
      // Não foi uma tentativa: quem chama de novo é a fila, e o hyperswarm fica de reserva.
      info.attempts = 2;
      let espera = 0;
      if (!(t.combinou !== null && t.dificil && !this.#livre)) {
        const { comeca, cresce, ate } = t.combinou !== null ? OCUPADO : NAO_COMBINOU;
        espera = Math.min(ate, comeca * cresce ** n) * (0.7 + 0.6 * Math.random());
        this.#negadas.set(id, n + 1);
      }
      this.#fila.set(id, performance.now() + espera);
      this.#relogio ??= setInterval(() => { this.#passa(); }, FILA_MS);
      this.#relogio.unref();
    });
  }
  #passa(): void {
    const agora = performance.now();
    for (const id of this.#fila.keys()) if (this.#s._allConnections.has(id)) this.#fila.delete(id);
    if (this.#fila.size === 0) { clearInterval(this.#relogio!); this.#relogio = null; return; }
    if (!this.#livre || (this.#daVez !== null && agora < this.#daVez.ate)) return;
    const prontos = [...this.#fila].filter(([, quando]) => quando <= agora).map(([id]) => id);
    // Quem se procura pela chave vem antes: está na mesma sala, ou numa conversa direta.
    const id = prontos.find((x) => this.#s.peers.get(x)?.explicit) ?? prontos[0];
    if (id === undefined) return;
    this.#fila.delete(id);
    this.#daVez = { id, ate: agora + TRAVESSIA_MS / 2 };
    this.#poe([id]);
  }

  /** A rede é outra. Ainda falta `refaz`. */
  outraRede(): void { this.#folego.recomeca(); }

  /**
   * Diz já aos nós públicos por onde se chega aqui. Sozinha, a biblioteca pode levar cinco minutos depois de uma queda, e quem
   * chama antes disso abre uma ligação que não chega a ninguém.
   */
  async anuncia(): Promise<void> {
    const a = this.#s.server._announcer;
    if (a === null) return;
    // O que se pediu sem internet ainda esperaria por respostas que não vêm.
    a._activeQuery?.destroy();
    await dorme(50);
    a.refresh();
    a._sleeper.resume();
  }

  /**
   * A rede voltou, ou é outra. As ligações que não derem sinal de vida são fechadas: enquanto existem, não se faz outra com a
   * mesma pessoa. O que se tentava antes de `desde` também não vai dar em nada. Volta quem se perdeu.
   */
  async refaz(perdidos: Iterable<string>, desde = performance.now()): Promise<readonly string[]> {
    this.#negadas.clear();
    this.#fila.clear();
    this.#daVez = null;
    const vivas = [...this.#s.connections].map((s) => ({ s, antes: chegou(s), id: s.remotePublicKey.toString('hex') }));
    // A que já combinou com o outro lado depois disso é da rede nova: recomeçá-la custaria a ele outra travessia.
    for (const s of [...this.#tentando]) if ((this.#minhas.get(s)?.combinou ?? -Infinity) < desde) s.destroy();
    for (const x of this.#s.server._holepunches) if (x !== null && (this.#dosOutros.get(x)?.desde ?? -Infinity) < desde) x.puncher?.destroy();
    await dorme(20);
    this.#poe(new Set([...perdidos, ...this.#s.peers.keys()]));
    const calada = (x: (typeof vivas)[number]): boolean => !x.s.destroyed && chegou(x.s) === x.antes;
    // Um pacote pode se perder no caminho: três perguntas antes de dar por morta.
    for (let i = 0; i < PROVA.perguntas; i++) { for (const x of vivas) if (calada(x)) x.s.sendKeepAlive?.(); await dorme(PROVA.cada); }
    await dorme(Math.max(PROVA.espera, 4 * Math.max(0, ...vivas.filter(calada).map((x) => x.s.rawStream?.rtt ?? 0))));
    const mortas = vivas.filter(calada);
    for (const x of mortas) x.s.destroy();
    if (mortas.length > 0) { await dorme(20); this.#poe(mortas.map((x) => x.id)); }
    return mortas.map((x) => x.id);
  }

  /**
   * Há sinais de que, do lado desta pessoa, a ligação que se vê daqui já acabou. Se ela não dá sinal de vida, é fechada: até
   * lá, tudo o que se mandasse por ela se perderia, e a biblioteca só nota vinte segundos depois.
   */
  async confere(id: string): Promise<void> {
    const s = this.#s._allConnections.get(Buffer.from(id, 'hex'));
    if (s === undefined || this.#conferindo.has(s)) return;
    this.#conferindo.add(s);
    const { udx } = this.#s.dht;
    try {
      const [antes, aoTodo] = [chegou(s), udx.packetsReceived];
      for (let i = 0; i < DUVIDA.perguntas; i++) {
        s.sendKeepAlive?.();
        await dorme(DUVIDA.cada);
        if (s.destroyed || chegou(s) !== antes) return;
      }
      // Se de ninguém chegou nada, quem está sem rede sou eu.
      if (udx.packetsReceived === aoTodo) return;
      s.once('close', () => { this.#poe([id]); });
      s.destroy();
    } finally { this.#conferindo.delete(s); }
  }

  fecha(): void {
    this.#fechado = true;
    if (this.#relogio !== null) clearInterval(this.#relogio);
    this.#fila.clear();
  }
}
