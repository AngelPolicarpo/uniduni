// §17.3 — o serviço STUN/TURN do host, montado sobre a socket que o UDX já usa.
//
// Uma instalação tem UMA socket (§17.3) e pode hospedar VÁRIAS comunidades, cada uma com o
// seu `hostTurnSecret` (§5.2 deriva por comunidade). Este módulo é o que reconcilia as duas
// coisas: um `MediaServer` por processo, e um registro de sessões de voz que diz, para cada
// `sessionId` que chega numa credencial TURN, de qual comunidade ela é.
//
// **A ponte par→endereço, que era o que faltava (B27, fechado em 2026-08-28).** §17.3 manda
// permitir só endereços de pares do roster daquela sessão, e o roster de `voiceCoordinator`
// guarda **chaves**. A ponte tem duas pernas, e as duas são necessárias:
//
//   1. **O transporte.** `SwarmConnection.remoteAddress` é o IP de onde o par abriu a
//      conexão autenticada pelo Noise — o mesmo que §12.6 já usa para a metade por /24 do
//      rate limit pré-membro. Chave → IP, de graça, para todo par conectado.
//   2. **O próprio TURN.** Um Allocate/Refresh que fecha o MESSAGE-INTEGRITY prova que
//      aquela chave está naquele IP **agora**. Cobre o par cujo tráfego de mídia sai por um
//      IP diferente do da conexão do DHT (operadora com pool de saída, máquina com duas
//      WANs) — caso em que a perna (1) daria o IP errado e a permissão seria negada.
//
// A união das duas é o conjunto de IPs da sessão. Por **IP**, não por `host:port`: RFC 5766
// §9 ignora a porta na permissão, e é o que torna a ponte possível — a porta de origem do
// `RTCPeerConnection` é de outra socket, com outro mapeamento NAT, e o host não tem como
// sabê-la.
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

import { classifyInbound, MediaServer, type MediaAddr, type RelayPort } from '../l2/communityHost/stunTurn.ts';
import type { MediaSocketTap } from '../l0/swarm/ports.ts';
import type { IceServer } from '../l2/voiceCoordinator/index.ts';
import { resolveConfig } from '../l0/config/index.ts';
import type { TunelDeMidia } from './tunelDeMidia.ts';
import { abrirPortaDeTurnLocal, type PortaDeTurnLocal } from './turnLocal.ts';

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

/**
 * Quem é o roster de uma sessão que este nó serve. Porta mínima, e não `VoiceHostSessions`,
 * desde §109: §31.15 manda o serviço de §17.3 valer **por nó** numa conversa direta, e ali
 * não existe `voiceCoordinator` nenhum — o roster de uma chamada de dois é a própria
 * conversa. O `MediaServer` sempre consumiu só este método; declará-lo é o que deixa a
 * conversa direta se registrar sem inventar uma comunidade de mentira para carregá-la.
 */
export type RosterDeSessao = {
  participantKeys(sessionId: string): ReadonlySet<string>;
};

type ComunidadeHospedada = {
  /** O escopo do serviço: `communityId` (§17.3) ou `conversationId` (§31.15). */
  readonly communityId: string;
  readonly voice: RosterDeSessao;
  readonly turnSecret: Buffer;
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
  /**
   * §17.2 — o STUN de terceiro. Função quando a lista pode mudar com o processo vivo (a chave
   * da aba Rede, emenda de 2026-12-01): ela é lida a cada `iceServers()`, a cada porta de
   * relay e a cada `servindoRelay`. Default: a da config (ambiente ou default), fixa.
   */
  readonly stunDeTerceiros?: readonly string[] | (() => readonly string[]);
  readonly enderecos?: EnderecosObservadosPort;
  /**
   * §27.2 — os controles operacionais do TURN. Default: os da config (`P2P_TURN_*`).
   * Antes eram lidos na config e jogados fora: ajustá-los por ambiente não tinha efeito
   * nenhum, e o default de §27.2 continuava valendo por coincidência.
   */
  readonly turnKnobs?: {
    readonly allocTtlMs: number;
    readonly maxAllocsPerMember: number;
    readonly rateKbps: number;
    readonly sessionMaxBytes: number;
  };
};

/**
 * O serviço de mídia do processo. Nasce com a socket; as comunidades hospedadas se
 * registram conforme abrem, e saem quando fecham.
 */
export class MediaHost {
  readonly #tap: MediaSocketTap;
  readonly #hospedadas = new Map<string, ComunidadeHospedada>();
  readonly #server: MediaServer;
  readonly #desinstalar: () => void;

  readonly #terceiros: () => readonly string[];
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
  /** `host:port` relayado → a alocação interna que o recebe. */
  readonly #portasInternas = new Map<string, { readonly sessionId: string; entregar(d: Uint8Array, de: MediaAddr): void }>();
  #proximoCaminho = 1;
  #proximaSessao = 1;
  #proximaPorta = PRIMEIRA_PORTA_RELAYADA;
  #fechado = false;

  constructor(tap: MediaSocketTap, realm: string, opts: MediaHostOptions | readonly string[] = {}) {
    // A forma antiga (terceiro parâmetro = lista de STUN) continua aceita: é o que a suíte
    // de §17.2 usa para isolar o `iceServers` do host do de terceiro.
    const o: MediaHostOptions = Array.isArray(opts) ? { stunDeTerceiros: opts as readonly string[] } : (opts as MediaHostOptions);
    // O núcleo vivo entrega tudo da configuração congelada do boot (§27.2); resolver aqui só
    // acontece no rig que monta o serviço sozinho.
    const cfg = o.stunDeTerceiros !== undefined && o.turnKnobs !== undefined ? null : resolveConfig();
    const terceiros = o.stunDeTerceiros ?? cfg!.stunServers;
    this.#terceiros = typeof terceiros === 'function' ? terceiros : () => terceiros;
    this.#enderecos = o.enderecos ?? null;
    this.#tunel = o.tunel ?? null;
    this.#chaveLocal = o.chaveLocal ?? (() => null);
    const knobs = o.turnKnobs ?? {
      allocTtlMs: cfg!.turnAllocTtlMs,
      maxAllocsPerMember: cfg!.turnAllocPerMember,
      rateKbps: cfg!.turnRateKbps,
      sessionMaxBytes: cfg!.turnSessionMaxBytes,
    };
    this.#tap = tap;
    this.#server = new MediaServer({
      realm,
      hostTurnSecret: (sessionId) => this.#daSessao(sessionId)?.turnSecret ?? null,
      socket: { send: (d, a) => this.#responder(d, a) },
      openRelayPort: (_allocId, sessionId) => Promise.resolve(this.#abrirPortaInterna(sessionId)),
      sessionPeerKeys: (sessionId) => this.#daSessao(sessionId)?.voice.participantKeys(sessionId) ?? new Set<string>(),
      rosterAddresses: (sessionId) => this.ipsDaSessao(sessionId),
      chaveExigida: (addr) => {
        const c = this.#caminhoDoIp.get(addr.host);
        if (c === undefined) return null;
        return c.tipo === 'local' ? this.#chaveLocal() : c.chaveHex;
      },
      allocTtlMs: knobs.allocTtlMs,
      maxAllocsPerMember: knobs.maxAllocsPerMember,
      rateKbps: knobs.rateKbps,
      sessionMaxBytes: knobs.sessionMaxBytes,
      onPeerObserved: (sessionId, peerKeyHex, addr) => {
        // O endereço virtual de um cliente não é endereço de rede de ninguém: não vira IP
        // permitido da sessão.
        if (addr.host.startsWith(PREFIXO_DE_CLIENTE)) return;
        let porSessao = this.#observados.get(sessionId);
        if (porSessao === undefined) {
          // O mapa é índice por SESSÃO de voz, e sessão é entidade efêmera (§6.16): sem
          // poda, cada sessão morta acumulava entradas para sempre num host de longa
          // duração — o acumulador silencioso de B17. Podar ao criar a próxima entrada é
          // O(1) amortizado e dispensa cadência nova.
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
    // com o endereço virtual do caminho dele. A conexão que cai leva as alocações junto —
    // elas não têm mais por onde responder, e esperar o prazo seria servir a ninguém.
    this.#tunel?.aoChegarDeQuemUsa((chaveHex, cliente, d) => this.#atender({ tipo: 'tunel', chaveHex }, cliente, d));
    this.#tunel?.aoCair((chaveHex) => {
      this.#server.revoke(chaveHex);
    });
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
   * A porta relayada interna de uma alocação. O que ela manda só chega a outra alocação da
   * MESMA sessão neste servidor; o resto é descartado — não há socket na internet atrás dela.
   */
  #abrirPortaInterna(sessionId: string): RelayPort {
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
    this.#portasInternas.set(chave, { sessionId, entregar: (d, de) => entregar?.(d, de) });
    return {
      addr,
      send: (d, para) => {
        const alvo = this.#portasInternas.get(`${para.host}:${para.port}`);
        if (alvo === undefined || alvo.sessionId !== sessionId) return;
        alvo.entregar(d, addr);
      },
      onData: (cb) => {
        entregar = cb;
      },
      close: () => {
        entregar = null;
        this.#portasInternas.delete(chave);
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

  registrar(c: ComunidadeHospedada): void {
    this.#hospedadas.set(c.communityId, c);
  }

  esquecer(communityId: string): void {
    this.#hospedadas.delete(communityId);
  }

  /**
   * O que `voice.join` entrega ao renderer (§17.4): o `stun:` deste nó e o STUN de terceiro.
   * Sem endereço público observado a parte do host vai vazia — e vazia é honesto: anunciar um
   * `0.0.0.0` seria pior do que não anunciar nada.
   *
   * **O `turn:` não sai daqui (emenda de 2026-12-06, B52).** Anunciar o TURN no endereço
   * público quebrou chamada em 2026-08-28 e ficou desligado desde então: o pedido de relay
   * chegava não solicitado e o NAT de quem hospeda o descartava. O relay passou a ser pedido
   * em loopback, e quem compõe a entrada é o núcleo de cada renderer — é ele que sabe qual
   * porta local leva a qual servidor (`entradaLocal` aqui; o túnel, no núcleo de quem usa).
   */
  iceServers(): readonly IceServer[] {
    const addr = this.#tap.publicAddress();
    const doHost: IceServer[] = addr === null ? [] : [{ urls: `stun:${addr.host}:${addr.port}` }];
    // §17.2 — o do host vem primeiro, e **a ordem não é garantia de privacidade nenhuma**.
    //
    // A emenda de 2026-08-25 ligou o STUN de terceiro por default apoiada em três guardas, e
    // a primeira delas era: "o ICE tenta em ordem; quando o do host resolve, o de terceiro
    // não é consultado e o IP não sai da comunidade". O libwebrtc não se comporta assim.
    // `UDPPort::SendStunBindingRequests()` percorre `server_addresses_` mandando um Binding
    // Request para CADA servidor configurado, e `ServerAddresses` é
    // `std::set<rtc::SocketAddress>` — a ordem deste array é descartada na entrada. RFC 8445
    // §5.1.1.2: "the agent pairs each host candidate with the STUN or TURN servers with
    // which it is configured or has discovered by some means". Não há curto-circuito.
    //
    // **A garantia foi devolvida por outro caminho (§99.13):** quem a entrega é a coleta em
    // DUAS FASES do renderer — ele monta a primeira `RTCPeerConnection` só com o que NÃO
    // está marcado `terceiro`, e só reconfigura com o resto (`setConfiguration` +
    // `restartIce`) se nenhum `srflx` aparecer no prazo. Por isso a marca existe: posição
    // não identifica o host, porque `doHost` é vazio sob L-11 e o terceiro passa a ser
    // `servers[0]`.
    return [...doHost, ...this.#terceiros().map((urls) => ({ urls, terceiro: true }))];
  }

  /** §17.2 "com aviso" — a tela precisa saber que um terceiro está no caminho. */
  get usaStunDeTerceiros(): boolean {
    return this.#terceiros().length > 0;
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
   * §22.1 `media.sweep` — a varredura de alocações do TURN, que **nunca teve chamador**.
   * `MediaServer.sweep` existia com teste que o chamava direto, e nada na composição o
   * agendava: alocação vencida vazava a socket relayada até o fim do processo, e o cliente
   * cujo 5-tuple ficou preso a um registro morto levava 437 até o host reiniciar.
   */
  sweep(): number {
    return this.#server.sweep();
  }

  /**
   * §17.4 — a revogação alcança o transporte relayado. Chamada pela composição no mesmo
   * `onRevoked` que emite `voice.revoked`: sem ela o banido seguia recebendo e mandando
   * mídia pelo relay do host até a alocação vencer sozinha.
   */
  revogar(peerKeyHex: string, sessionId?: string): number {
    return this.#server.revoke(peerKeyHex, sessionId);
  }

  close(): void {
    this.#fechado = true;
    this.#desinstalar();
    this.#tunel?.aoChegarDeQuemUsa(null);
    this.#tunel?.aoCair(null);
    this.#server.close();
    this.#portaLocalAberta?.close();
    this.#observados.clear();
    this.#hospedadas.clear();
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
      for (const peerKeyHex of c.voice.participantKeys(sessionId)) {
        const ip = this.#enderecos?.ipDoPar(peerKeyHex) ?? null;
        if (ip !== null) ips.add(ip);
      }
    }
    // Perna (2). Filtrada pelo roster VIVO: quem saiu da sessão perde a permissão junto,
    // que é o que §17.4 exige da revogação — o endereço observado não pode sobreviver a ela.
    const roster = c?.voice.participantKeys(sessionId);
    for (const [peerKeyHex, ip] of this.#observados.get(sessionId) ?? []) {
      if (roster?.has(peerKeyHex) === true) ips.add(ip);
    }
    // §17.3 (emenda de 2026-12-06, B52) — o endereço relayado da própria sessão: é o destino
    // de quem relaya para quem também relaya, e o repasse entre os dois é interno.
    const relay = c === null ? undefined : this.#ipDeRelay.get(sessionId);
    if (relay !== undefined) ips.add(relay);
    return ips;
  }

  #daSessao(sessionId: string): ComunidadeHospedada | null {
    for (const c of this.#hospedadas.values()) {
      if (c.voice.participantKeys(sessionId).size > 0) return c;
    }
    return null;
  }

  /** Sessões cujo `sessionId` nenhuma comunidade hospedada conhece mais — aposentadas. */
  #podarSessoesMortas(): void {
    for (const sessionId of [...this.#observados.keys()]) {
      if (this.#daSessao(sessionId) === null) this.#observados.delete(sessionId);
    }
  }
}
