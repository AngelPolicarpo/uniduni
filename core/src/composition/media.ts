// §17.3 — o serviço STUN/TURN deste computador, montado sobre a socket que o UDX já usa.
//
// Um processo tem UMA socket e serve VÁRIOS escopos: as salas de voz de cada comunidade e cada conversa direta em
// chamada, cada um com o seu segredo. Este módulo reconcilia as duas coisas: um `MediaServer` só, e um registro que diz,
// para cada `sessionId` que chega numa credencial TURN, de qual escopo ela é.
//
// **De quem é cada endereço.** §17.3 manda permitir só endereços de quem está na sessão, e a sessão guarda **chaves**. A
// ponte tem duas pernas, e as duas são necessárias:
//
//   1. **O transporte.** `SwarmConnection.remoteAddress` é o IP de onde a pessoa abriu a conexão autenticada pelo Noise.
//      Chave → IP, de graça, para todo mundo conectado.
//   2. **O próprio TURN.** Um Allocate/Refresh que fecha o MESSAGE-INTEGRITY prova que aquela chave está naquele IP
//      **agora**. Cobre quem manda mídia por um IP diferente do da conexão da DHT (operadora com pool de saída, máquina
//      com duas WANs), caso em que a perna (1) daria o IP errado e a permissão seria negada.
//
// A união das duas é o conjunto de IPs da sessão. Por **IP**, não por `host:port`: RFC 5766 §9 ignora a porta na
// permissão, e é o que torna a ponte possível — a porta de origem do `RTCPeerConnection` é de outra socket, com outro
// mapeamento NAT, e não há como sabê-la.
//
// **O relay pela conexão que já atravessa (emenda de 2026-12-06, B52).** O TURN deste nó
// deixou de ser alcançado pela internet. Quem pede relay é o renderer, sempre em loopback: o
// do próprio nó pela porta local (`entradaLocal`), o de quem usa este nó pelo túnel de
// `tunelDeMidia.ts`, na conexão autenticada que a replicação já mantém. Cada cliente recebe
// aqui um endereço **virtual** — um IP por caminho, a porta é o índice que a porta de loopback
// de lá deu ao socket do renderer —, e a resposta volta pelo caminho por onde ele chegou.
//
// E a porta relayada deixou de ser uma socket na internet: é **interna**. Todos os que
// relayam uma chamada alocam AQUI, então o repasse entre duas alocações é entregue por dentro,
// sem sair pela rede — e o NAT deste nó deixa de importar. O endereço relayado é um por
// sessão, numa faixa que não é roteável (RFC 2544, `198.18.0.0/15`): duas chamadas nunca
// dividem o IP, e a permissão por IP de RFC 5766 §9 não atravessa de uma para a outra.
//
// **Quem é servido, e quanto.** O que passa por aqui numa chamada minha é a minha própria mídia, e não tem teto. O que
// passa entre duas OUTRAS pessoas é favor: tem taxa por ligação e um tanto por dia, e quem decide é o `Repasse`.

import { classifyInbound, MediaServer, type MediaAddr, type RelayPort } from '../l2/relay/stunTurn.ts';
import type { MediaSocketTap } from '../l0/swarm/ports.ts';
import type { TunelDeMidia } from './tunelDeMidia.ts';
import { abrirPortaDeTurnLocal, type PortaDeTurnLocal } from './turnLocal.ts';

/** Uma entrada da lista que o `RTCPeerConnection` recebe. */
export type IceServer = {
  readonly urls: string;
  readonly username?: string;
  readonly credential?: string;
  /**
   * §17.2 — servida por alguém de fora, que assim fica sabendo o endereço de quem entra em chamada. O renderer só a usa
   * se, sem ela, não descobrir por onde é alcançado (§99.13).
   */
  readonly terceiro?: boolean;
  /** O repasse passa por outra pessoa da comunidade, que não é nenhuma das duas. */
  readonly ajuda?: string;
  /** Não há conexão com quem serve agora: só vale quando ela vier. */
  readonly espera?: true;
};

/** Clientes virtuais: `198.18.x.y` — um IP por caminho (a porta local, ou um túnel). */
const PREFIXO_DE_CLIENTE = '198.18.';
/** Endereços relayados: `198.19.x.y` — um IP por sessão. */
const PREFIXO_DE_RELAY = '198.19.';
const MAX_POR_FAIXA = 0xfffe;
/**
 * As portas relayadas vivem na faixa dinâmica (RFC 6335): o Chromium recusa par com destino em
 * porta abaixo de 1024 (salvo 53, 80 e 443), e um candidato `relay` em `198.19.0.1:3` era
 * descartado sem erro nenhum — achado pelo smoke forçado a relay.
 */
const PRIMEIRA_PORTA_RELAYADA = 49_152;
const ULTIMA_PORTA_RELAYADA = 65_535;

function ipDaFaixa(prefixo: string, n: number): string {
  return `${prefixo}${(n >>> 8) & 0xff}.${n & 0xff}`;
}

/** O caminho por onde um cliente virtual chegou: a porta local, ou o túnel com aquela chave. */
type Caminho = { readonly tipo: 'local' } | { readonly tipo: 'tunel'; readonly chaveHex: string };

/** O que este computador serve: as salas de uma comunidade, ou uma conversa direta em chamada (§31.15). */
export type EscopoDeMidia = {
  /** `communityId` ou `conversationId`. */
  readonly escopo: string;
  /** Quem está nesta sessão, se é deste escopo e este computador a serve. */
  participantKeys(sessionId: string): ReadonlySet<string>;
  readonly turnSecret: Buffer;
};

/** O que se faz pelos outros: a mídia que passa por aqui entre duas pessoas que não sou eu. */
export type Repasse = {
  /** Quanto cada ligação pode passar por aqui. */
  readonly rateKbps: number;
  /**
   * Alguém pede para usar este computador nesta sessão. `casa`: é de uma chamada em que estou. `favor`: não é, e quando a
   * ligação acabar se diz `solta`. `null`: não.
   */
  aceita(sessionId: string, chaveHex: string): 'casa' | 'favor' | null;
  solta(chaveHex: string): void;
  /** `false`: já passou o que se dá por dia. */
  passou(sessionId: string, bytes: number): boolean;
};

/**
 * Perna (1) da ponte: o que o transporte observou. Porta, e não import, porque
 * `CommunityTransport` nasce depois do `MediaHost` e a direção real é composição → os dois.
 */
export type EnderecosObservadosPort = {
  /** IP público de onde o par abriu conexão, ou `null` se ele não está conectado. */
  ipDoPar(peerKeyHex: string): string | null;
};

export type MediaHostOptions = {
  /**
   * §17.3 (emenda de 2026-12-06, B52) — o túnel por onde chegam os clientes que usam o relay
   * deste nó. Ausente na suíte que monta o serviço sozinho: aí só a porta local existe.
   */
  readonly tunel?: TunelDeMidia;
  /** A chave deste nó — a que a credencial de quem chega pela porta local tem de carregar. */
  readonly chaveLocal?: () => string | null;
  readonly enderecos?: EnderecosObservadosPort;
  /** Sem ele, este computador não repassa nada entre outras pessoas. */
  readonly repasse?: Repasse;
  /** §27.2 — `P2P_TURN_ALLOC_*`. */
  readonly allocTtlMs?: number;
  readonly maxAllocsPerMember?: number;
};

/** Teto do que passa numa chamada minha: folgado para câmera e tela, e contra um laço que mandasse sem parar. */
const TAXA_MINHA_KBPS = 40_000;

/** O serviço de mídia do processo. Nasce com a socket; os escopos se registram conforme abrem, e saem quando fecham. */
export class MediaHost {
  readonly #tap: MediaSocketTap;
  readonly #escopos = new Map<string, EscopoDeMidia>();
  readonly #server: MediaServer;
  readonly #desinstalar: () => void;

  #enderecos: EnderecosObservadosPort | null;
  /** Perna (2): `sessionId` → `peerKeyHex` → IP provado por MESSAGE-INTEGRITY. */
  readonly #observados = new Map<string, Map<string, string>>();

  readonly #tunel: TunelDeMidia | null;
  readonly #chaveLocal: () => string | null;
  #portaLocal: Promise<PortaDeTurnLocal> | null = null;
  #portaLocalAberta: PortaDeTurnLocal | null = null;
  /** Caminho → IP virtual dos clientes dele, e o inverso. Estável pela vida do processo. */
  readonly #ipDoCaminho = new Map<string, string>();
  readonly #caminhoDoIp = new Map<string, Caminho>();
  /** `sessionId` → o IP relayado da sessão. */
  readonly #ipDeRelay = new Map<string, string>();
  /** `host:port` relayado → a alocação interna que o recebe. `minha`: é do renderer deste computador. */
  readonly #portasInternas = new Map<string, { readonly sessionId: string; readonly minha: boolean; entregar(d: Uint8Array, de: MediaAddr): void }>();
  readonly #repasse: Repasse | null;
  #proximoCaminho = 1;
  #proximaSessao = 1;
  #proximaPorta = PRIMEIRA_PORTA_RELAYADA;
  #fechado = false;

  constructor(tap: MediaSocketTap, realm: string, o: MediaHostOptions) {
    this.#enderecos = o.enderecos ?? null;
    this.#tunel = o.tunel ?? null;
    this.#chaveLocal = o.chaveLocal ?? (() => null);
    this.#repasse = o.repasse ?? null;
    this.#tap = tap;
    this.#server = new MediaServer({
      realm,
      turnSecret: (sessionId) => this.#daSessao(sessionId)?.turnSecret ?? null,
      socket: { send: (d, a) => this.#responder(d, a) },
      openRelayPort: (_allocId, sessionId, cliente) => {
        const p = this.#abrirPortaInterna(sessionId, cliente);
        return p === null ? Promise.reject(new Error('sem vaga para repassar')) : Promise.resolve(p);
      },
      sessionPeerKeys: (sessionId) => this.#daSessao(sessionId)?.participantKeys(sessionId) ?? new Set<string>(),
      rosterAddresses: (sessionId) => this.ipsDaSessao(sessionId),
      chaveExigida: (addr) => {
        const c = this.#caminhoDoIp.get(addr.host);
        if (c === undefined) return null;
        return c.tipo === 'local' ? this.#chaveLocal() : c.chaveHex;
      },
      ...(o.allocTtlMs === undefined ? {} : { allocTtlMs: o.allocTtlMs }),
      ...(o.maxAllocsPerMember === undefined ? {} : { maxAllocsPerMember: o.maxAllocsPerMember }),
      rateKbps: TAXA_MINHA_KBPS,
      onPeerObserved: (sessionId, peerKeyHex, addr) => {
        // O endereço virtual de um cliente não é endereço de rede de ninguém: não vira IP
        // permitido da sessão.
        if (addr.host.startsWith(PREFIXO_DE_CLIENTE)) return;
        let porSessao = this.#observados.get(sessionId);
        if (porSessao === undefined) {
          // O mapa é índice por SESSÃO de voz, e sessão é entidade efêmera (§6.16): sem
          // poda, cada sessão morta acumulava entradas para sempre. Podar ao criar a próxima
          // entrada é O(1) amortizado e dispensa cadência nova.
          this.#podarSessoesMortas();
          porSessao = new Map();
          this.#observados.set(sessionId, porSessao);
        }
        porSessao.set(peerKeyHex, addr.host);
      },
    });
    this.#desinstalar = tap.tap((data, from) => {
      // `udx` volta ao dono da socket; STUN e dados de canal foram consumidos aqui.
      return this.#server.handleDatagram(data, { host: from.host, port: from.port }) !== 'udx';
    });
    // O lado de quem serve do túnel: o que um par manda pelo relay entra no MESMO servidor,
    // com o endereço virtual do caminho dele. A conexão que cai não leva a vaga de ninguém: quando
    // ela volta, a chamada segue de onde estava, sem combinar nada de novo. Quem não volta sai da
    // sala, e é isso que fecha o que era dele.
    this.#tunel?.aoChegarDeQuemUsa((chaveHex, cliente, d) => this.#atender({ tipo: 'tunel', chaveHex }, cliente, d));
  }

  /**
   * §17.3 (emenda de 2026-12-06, B52) — a porta de loopback onde o renderer DESTE nó pede
   * relay a este mesmo servidor. Aberta na primeira vez que alguém precisa dela.
   */
  entradaLocal(): Promise<number> {
    if (this.#portaLocal === null) {
      this.#portaLocal = abrirPortaDeTurnLocal({
        encaminhar: (cliente, d) => {
          if (this.#fechado) return false;
          this.#atender({ tipo: 'local' }, cliente, d);
          return true;
        },
      }).then((p) => {
        if (this.#fechado) p.close();
        this.#portaLocalAberta = p;
        return p;
      });
    }
    return this.#portaLocal.then((p) => p.porta);
  }

  #ipDe(caminho: Caminho): string {
    const nome = caminho.tipo === 'local' ? 'local' : `tunel:${caminho.chaveHex}`;
    const ja = this.#ipDoCaminho.get(nome);
    if (ja !== undefined) return ja;
    const ip = ipDaFaixa(PREFIXO_DE_CLIENTE, this.#proximoCaminho);
    this.#proximoCaminho = this.#proximoCaminho >= MAX_POR_FAIXA ? 1 : this.#proximoCaminho + 1;
    const anterior = this.#caminhoDoIp.get(ip);
    if (anterior !== undefined) this.#ipDoCaminho.delete(anterior.tipo === 'local' ? 'local' : `tunel:${anterior.chaveHex}`);
    this.#ipDoCaminho.set(nome, ip);
    this.#caminhoDoIp.set(ip, caminho);
    return ip;
  }

  #atender(caminho: Caminho, cliente: number, d: Uint8Array): void {
    if (this.#fechado || classifyInbound(d) === 'udx') return;
    this.#server.handleDatagram(d, { host: this.#ipDe(caminho), port: cliente });
  }

  /** A resposta do servidor volta pelo caminho por onde o cliente chegou. */
  #responder(d: Uint8Array, addr: MediaAddr): void {
    const caminho = this.#caminhoDoIp.get(addr.host);
    if (caminho === undefined) {
      // Um endereço virtual sem caminho é de um cliente que já se foi: nunca vai à internet.
      if (addr.host.startsWith(PREFIXO_DE_CLIENTE)) return;
      this.#tap.send(d, addr);
      return;
    }
    if (caminho.tipo === 'local') this.#portaLocalAberta?.responder(addr.port, d);
    else this.#tunel?.paraQuemUsa(caminho.chaveHex, addr.port, d);
  }

  /**
   * A porta relayada interna de uma alocação. O que ela manda só chega a outra alocação da MESMA sessão neste servidor;
   * o resto é descartado — não há socket na internet atrás dela. Entre duas alocações de fora, vale o `Repasse`.
   */
  #abrirPortaInterna(sessionId: string, cliente: MediaAddr): RelayPort | null {
    const caminho = this.#caminhoDoIp.get(cliente.host);
    const minha = caminho === undefined || caminho.tipo === 'local';
    const repasse = this.#repasse;
    const como = minha || repasse === null ? 'casa' : repasse.aceita(sessionId, caminho.chaveHex);
    if (como === null) return null;
    let ip = this.#ipDeRelay.get(sessionId);
    if (ip === undefined) {
      ip = ipDaFaixa(PREFIXO_DE_RELAY, this.#proximaSessao);
      this.#proximaSessao = this.#proximaSessao >= MAX_POR_FAIXA ? 1 : this.#proximaSessao + 1;
      this.#podarRelaysMortos();
      this.#ipDeRelay.set(sessionId, ip);
    }
    const seguinte = (p: number): number => (p >= ULTIMA_PORTA_RELAYADA ? PRIMEIRA_PORTA_RELAYADA : p + 1);
    let porta = this.#proximaPorta;
    while (this.#portasInternas.has(`${ip}:${porta}`)) porta = seguinte(porta);
    this.#proximaPorta = seguinte(porta);
    const addr: MediaAddr = { host: ip, port: porta };
    const chave = `${ip}:${porta}`;
    let entregar: ((d: Uint8Array, de: MediaAddr) => void) | null = null;
    this.#portasInternas.set(chave, { sessionId, minha, entregar: (d, de) => entregar?.(d, de) });
    // Balde de um segundo da taxa: o que passa dela some, e quem manda ajusta a qualidade sozinho.
    const porMs = repasse === null ? 0 : repasse.rateKbps / 8;
    let resta = porMs * 1_000;
    let em = performance.now();
    const cabe = (n: number): boolean => {
      if (repasse === null) return false;
      const agora = performance.now();
      resta = Math.min(porMs * 1_000, resta + (agora - em) * porMs);
      em = agora;
      if (resta < n || !repasse.passou(sessionId, n)) return false;
      resta -= n;
      return true;
    };
    let aberta = true;
    return {
      addr,
      send: (d, para) => {
        const alvo = this.#portasInternas.get(`${para.host}:${para.port}`);
        if (alvo === undefined || alvo.sessionId !== sessionId) return;
        if (!minha && !alvo.minha && !cabe(d.byteLength)) return;
        alvo.entregar(d, addr);
      },
      onData: (cb) => {
        entregar = cb;
      },
      close: () => {
        entregar = null;
        this.#portasInternas.delete(chave);
        if (aberta && como === 'favor' && !minha) repasse?.solta(caminho.chaveHex);
        aberta = false;
      },
    };
  }

  /** IPs relayados de sessões que nenhum escopo registrado conhece mais. */
  #podarRelaysMortos(): void {
    for (const sessionId of [...this.#ipDeRelay.keys()]) {
      if (this.#daSessao(sessionId) === null) this.#ipDeRelay.delete(sessionId);
    }
  }

  /** Perna (1) da ponte, ligada depois do boot: o transporte nasce depois deste objeto. */
  ligarEnderecos(port: EnderecosObservadosPort): void {
    this.#enderecos = port;
  }

  registrar(e: EscopoDeMidia): void {
    this.#escopos.set(e.escopo, e);
  }

  esquecer(escopo: string): void {
    this.#escopos.delete(escopo);
  }

  /** O endereço em que este computador responde STUN, se a DHT já o viu. Quem está atrás de um NAT fechado não é alcançado nele. */
  stun(): string | null {
    const addr = this.#tap.publicAddress();
    return addr === null ? null : `${addr.host}:${addr.port}`;
  }

  /**
   * §15.4 `diag.run` — há caminho relayado servível aqui? (`relayAvailable`, B11).
   *
   * Desde a emenda de 2026-12-06 (B52) a resposta não depende de rede: o relay é servido pela
   * porta local e pelo túnel, e o repasse é interno. Este nó existe, então serve.
   */
  get servindoRelay(): boolean {
    return !this.#fechado;
  }

  get counters(): MediaServer['counters'] {
    return this.#server.counters;
  }

  /**
   * §22.1 `media.sweep` — fecha as alocações vencidas e as de quem já saiu da sessão. Sem ela, o cliente cujo 5-tuple
   * ficou preso a um registro morto levaria 437 até o app reiniciar.
   */
  sweep(): number {
    return this.#server.sweep();
  }

  /**
   * Quem deixa a sala perde o caminho por aqui na hora: sem isto, quem foi banido seguia recebendo e mandando
   * mídia até a alocação vencer sozinha.
   */
  revogar(peerKeyHex: string, sessionId?: string): number {
    return this.#server.revoke(peerKeyHex, sessionId);
  }

  close(): void {
    this.#fechado = true;
    this.#desinstalar();
    this.#tunel?.aoChegarDeQuemUsa(null);
    this.#server.close();
    this.#portaLocalAberta?.close();
    this.#observados.clear();
    this.#escopos.clear();
    this.#portasInternas.clear();
  }

  /**
   * A união das duas pernas da ponte — é o que §17.3 chama de "endereços de pares presentes
   * no roster daquela sessão". Público porque é o conjunto que decide se o caminho relayado
   * abre ou não, e ficar invisível foi o que deixou B27 aberto sem ninguém notar.
   */
  ipsDaSessao(sessionId: string): ReadonlySet<string> {
    const ips = new Set<string>();
    const c = this.#daSessao(sessionId);
    if (c !== null) {
      for (const peerKeyHex of c.participantKeys(sessionId)) {
        const ip = this.#enderecos?.ipDoPar(peerKeyHex) ?? null;
        if (ip !== null) ips.add(ip);
      }
    }
    // Perna (2). Filtrada pelo roster VIVO: quem saiu da sessão perde a permissão junto,
    // que é o que §17.4 exige da revogação — o endereço observado não pode sobreviver a ela.
    const roster = c?.participantKeys(sessionId);
    for (const [peerKeyHex, ip] of this.#observados.get(sessionId) ?? []) {
      if (roster?.has(peerKeyHex) === true) ips.add(ip);
    }
    // §17.3 (emenda de 2026-12-06, B52) — o endereço relayado da própria sessão: é o destino
    // de quem relaya para quem também relaya, e o repasse entre os dois é interno.
    const relay = c === null ? undefined : this.#ipDeRelay.get(sessionId);
    if (relay !== undefined) ips.add(relay);
    return ips;
  }

  #daSessao(sessionId: string): EscopoDeMidia | null {
    for (const e of this.#escopos.values()) if (e.participantKeys(sessionId).size > 0) return e;
    return null;
  }

  /** Sessões que nenhum escopo conhece mais. */
  #podarSessoesMortas(): void {
    for (const sessionId of [...this.#observados.keys()]) {
      if (this.#daSessao(sessionId) === null) this.#observados.delete(sessionId);
    }
  }
}
