// `swarm` — o backend real de §14.1/§14.3(4): um `Hyperswarm` de verdade atrás da fachada.
//
// A fachada de `index.ts` continua sendo a superfície: os módulos de L2 falam com `Swarm`,
// não com esta classe. O que muda é de onde vêm os pares — de `simulatePeer` na suíte
// unitária, do DHT aqui. A separação existe porque as regras de §14.2/§14.3 são **puras**
// (`quantosLigados`, `firewallShouldRejectConnection`) e precisam continuar testáveis sem rede;
// este arquivo só liga a rede a elas.
//
// §4: `swarm` depende de `config`. Nada aqui interpreta payload — a conexão é entregue crua
// a quem monta o grafo, que decide o que abrir em cima dela (§16.1).

import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import Hyperswarm, { type DiscoverySession, type SwarmStream } from 'hyperswarm';

import { DEFAULT_SWARM_BUDGET, firewallShouldRejectConnection, type SwarmTopic } from './index.ts';
import type { MediaSocketTap, NatObservation, SwarmBackendPort, SwarmConnection } from './ports.ts';
import { Pulso, type Visto, type Volta } from './pulso.ts';
import { Religa, type SwarmPorDentro } from './religa.ts';

/** Quanto se espera, ao fechar, por quem está longe ou já caiu. */
const DESPEDE_MS = 500;
/** Sair do diretório público é cortesia: o registro vence sozinho, e um servidor que não responde não prende o app. */
const SAI_DA_REDE_MS = 1_500;
/** Quantos se tentam ao mesmo tempo: quem não está em casa demora a não atender, e uma travessia leva até meio minuto. */
const TENTA_JUNTOS = 12;
/** Uma queda mais curta que isto não derruba as ligações, nem faz os outros esquecerem onde este computador está. */
const QUEDA_CURTA_MS = 10_000;
/** Até isto entre um pacote e outro, a rede não parou. */
const SEM_PARAR_MS = 2_000;
/** As ligações só morrem um tempo depois de a internet cair, e quem se perdeu nela é chamado quando ela volta. */
const MORRE_EM_MS = 20_000;
/** Só os que a rede usa: os da versão nova do protocolo trocam sozinhos, e a biblioteca não fala por eles. */
const meusEnderecos = (): string => Object.values(networkInterfaces()).flatMap((v) => (v ?? []).filter((x) => x.family === 'IPv4' && !x.internal).map((x) => x.address)).sort().join();
const ouPassa = (p: Promise<unknown>, ms: number): Promise<void> => new Promise((fim) => {
  const t = setTimeout(fim, ms);
  void p.catch(() => {}).then(() => { clearTimeout(t); fim(); });
});

/** O tanto da socket UDX que §17.3 usa. Declarado aqui porque `udx-native` não tipa isto. */
type UdxSocketLike = {
  address(): { readonly host: string; readonly port: number };
  send(buf: Buffer, port: number, host: string): void;
  on(ev: 'message', fn: (data: Buffer, addr: { host: string; port: number }) => void): void;
  listeners(ev: 'message'): Array<(data: Buffer, addr: { host: string; port: number }) => void>;
  removeListener(ev: 'message', fn: (data: Buffer, addr: { host: string; port: number }) => void): void;
};

export type HyperswarmBackendOptions = {
  readonly bootstrap?: ReadonlyArray<{ readonly host: string; readonly port: number }>;
  /**
   * **A identidade de §5.5.** Não é uma escolha de conveniência: §14.3(1) manda cada nó
   * decidir a autorização consultando o próprio `DecisionState`, onde o par é a chave
   * Ed25519 de identidade — e §5.2, que é a tabela fechada de derivações, não tem prefixo
   * para uma chave de rede separada. Se o keypair do swarm fosse outro, `remotePublicKey`
   * não diria nada sobre membro nenhum e §14.3 precisaria de um handshake de identidade em
   * banda que a spec não declara. §12.6 já lê `remotePublicKey` como "chave pública do par".
   */
  readonly keyPair?: { readonly publicKey: Buffer; readonly secretKey: Buffer };
  readonly maxPeers?: number;
  /**
   * §14.3(4) emendada — quantas conexões simultâneas este nó aceita **só para recusar**
   * (entregar `E_NOT_AUTHORIZED_FOR_COMMUNITY` a quem foi banido). Default: o
   * `PREMEMBER_CONN_BUDGET` de §12.6, que é o mesmo teto que (5) já usa para o preview.
   */
  readonly refusalBudget?: number;
  /**
   * §14.3(4) — as duas metades do firewall de conexão, injetadas porque a decisão mora no
   * `DecisionState` de cada comunidade e §4 não deixa `swarm` lê-lo. A regra que combina as
   * duas é `firewallShouldRejectConnection`, que já é pura e testada.
   */
  readonly firewall?: {
    commonCommunityIds(remotePublicKeyHex: string): readonly string[];
    bannedIn(remotePublicKeyHex: string, communityId: string): boolean;
  };
}

/**
 * O endereço de onde o par fala, para a metade por /24 do rate limit (§12.6, §31.18) e para a
 * perna de transporte da ponte do TURN (§17.3, B27).
 *
 * **Vem do stream UDX, não do `PeerInfo` (emenda de 2026-12-07).** Esta função lia
 * `info.peer.address`, que o hyperswarm 4 não tem: o campo nunca foi preenchido em produção,
 * os dois tetos por rede nunca valeram, e a suíte não via porque o cabo de teste entrega o
 * endereço à mão. O `rawStream` é o stream UDX conectado ao par, e `remoteHost` é o IP dele.
 */
export function enderecoDoPar(
  stream: { readonly rawStream?: { readonly remoteHost?: string | null } | null },
  info: { peer?: { address?: unknown } | null },
): string | undefined {
  const host = stream.rawStream?.remoteHost;
  // IPv4 mapeado em IPv6 (`::ffff:a.b.c.d`) vira o IPv4: é ele que o roster do TURN compara
  // com o `XOR-PEER-ADDRESS` (RFC 5766 §9), e é por ele que se conta a /24.
  if (typeof host === 'string' && host.length > 0) return host.toLowerCase().startsWith('::ffff:') && host.includes('.') ? host.slice(7) : host;
  const addr = info.peer?.address;
  if (addr === undefined || addr === null) return undefined;
  if (typeof addr === 'string') return addr;
  if (typeof addr === 'object' && 'host' in (addr as Record<string, unknown>)) {
    const h = (addr as { host?: unknown }).host;
    return typeof h === 'string' ? h : undefined;
  }
  return undefined;
}

/**
 * **O IP local recusado num travamento volta a ser testado (emenda de 2026-12-08).** O
 * `hyperdht` só anuncia um IP local a quem disca depois de testá-lo — 1 byte de uma socket
 * para ela mesma, com 500 ms de espera — e guarda a resposta para a vida do nó, sem limpar nem
 * na troca de rede. Um event loop parado mais de 500 ms nesse intervalo (o boot do núcleo, com
 * SQLite e `fold`, logo depois de o nó começar a escutar) faz o timer vencer antes da leitura:
 * todo IP local fica recusado pela sessão inteira, o nó se anuncia só pelo endereço que a DHT
 * viu, e quem disca da mesma rede vê a conexão "abrir" e morrer em ~13 s, em toda tentativa.
 *
 * A cada `REVALIDAR_IP_LOCAL_MS`, as recusas saem do cache e o handshake seguinte testa de
 * novo, com o loop calmo. As aceitações ficam. Uma interface que de fato não recebe custa até
 * 500 ms a um handshake por ciclo, que é o preço que o próprio `hyperdht` já cobra no primeiro.
 * O cache é interno do `hyperdht` (`_validatedLocalAddresses`), lido como `mediaSocket()` lê a
 * socket: sem ele, nada a fazer, e nada quebra.
 */
export const REVALIDAR_IP_LOCAL_MS = 10_000;

export function esquecerIpsLocaisRecusados(cache: unknown): void {
  if (!(cache instanceof Map)) return;
  const validados = cache as Map<string, unknown>;
  for (const [host, valido] of validados) {
    const esquecer = (): void => {
      if (validados.get(host) === valido) validados.delete(host);
    };
    void Promise.resolve(valido).then((ok) => {
      if (ok !== true) esquecer();
    }, esquecer);
  }
}

/** Backend de produto: `Hyperswarm` sobre o `hyperdht`. */
export class HyperswarmBackend implements SwarmBackendPort {
  readonly #swarm: Hyperswarm;
  readonly #sessions = new Map<string, DiscoverySession>();
  readonly #listeners = new Set<(conn: SwarmConnection) => void>();
  /** Assinantes de `onPeerTopics` — tópico novo num par que já está conectado. */
  readonly #topicListeners = new Set<(conn: SwarmConnection) => void>();
  /** `topicHex` → tópico, para dizer a cada conexão quais tópicos ela tem em comum. */
  readonly #topics = new Map<string, SwarmTopic>();
  readonly #live = new Set<SwarmStream>();
  /** §31.8 — pares procurados por chave, sem tópico. `joinPeer` não é idempotente lá dentro. */
  readonly #pares = new Set<string>();
  /**
   * §14.3(5) — este nó tem superfície pré-membro (hospeda convite ativo)? Enquanto tiver,
   * o firewall de conexão **cede** ao canal de admissão: recusar a conexão na porta seria
   * tornar o preview `banned` inalcançável, que é exatamente o que (5) existe para evitar.
   * A autorização por comunidade (§14.3(1)) não muda — ela continua valendo canal a canal,
   * e é quem impede um banido de receber bloco. Quem assina é a composição, depois do boot.
   */
  #preMemberSurface: (() => boolean) | null = null;
  /**
   * §14.3(4) emendada — as conexões VIVAS que só existem para entregar a recusa de (1). A
   * contagem é por stream, não por chave decidida no firewall: um handshake que não fecha
   * nunca emitiria `close`, e a vaga ficaria ocupada para sempre (a família de acumulador
   * de §97/B17).
   */
  readonly #streamsDeRecusa = new Set<object>();
  readonly #refusalBudget: number;
  readonly #revalidacao: ReturnType<typeof setInterval>;
  readonly #porDentro: SwarmPorDentro;
  readonly #religa: Religa;
  readonly #pulso: Pulso;
  /** Quem estava ligado e caiu, e quando. */
  readonly #perdidos = new Map<string, number>();
  /** Nós públicos que costumam responder. A lista da biblioteca se esvazia durante uma queda, e esta não. */
  #nos: ReadonlyArray<{ readonly host: string; readonly port: number }> = [];
  /** O aviso de que a rede mudou partiu daqui. */
  #aviseiEu = false;
  #naLinha = false;

  constructor(opts: HyperswarmBackendOptions = {}) {
    const firewall = opts.firewall;
    this.#refusalBudget = opts.refusalBudget ?? DEFAULT_SWARM_BUDGET.preMemberBudget;
    this.#swarm = new Hyperswarm({
      ...(opts.bootstrap !== undefined ? { bootstrap: [...opts.bootstrap] } : {}),
      ...(opts.keyPair !== undefined ? { keyPair: opts.keyPair } : {}),
      // **Sem teto escondido (emenda de 2026-12-07).** Sem `maxPeers`, o hyperswarm aplica o
      // dele — 64 conexões —, dividido por um fator que cresce com os pares de `joinPeer`
      // (1, 2, 3 e 4 a partir de quatro conversas diretas). Com quatro conversas, o nó parava
      // de abrir conexão por tópico ao chegar a 16 vivas, e nada dizia por quê. Quantas conexões
      // há é decidido por comunidade (`quantosLigados`), e não aqui.
      maxPeers: opts.maxPeers ?? Number.POSITIVE_INFINITY,
      maxParallel: TENTA_JUNTOS,
      ...(firewall !== undefined
        ? {
            // §14.4: aplicado ANTES de qualquer trabalho criptográfico ou de decode.
            firewall: (remotePublicKey: Buffer): boolean => {
              const hex = remotePublicKey.toString('hex');
              if (this.#preMemberSurface?.() === true) return false;
              return firewallShouldRejectConnection({
                commonCommunityIds: firewall.commonCommunityIds(hex),
                bannedIn: (communityId) => firewall.bannedIn(hex, communityId),
                isPreMemberChannel: false,
                refusalBudgetLeft: this.#streamsDeRecusa.size < this.#refusalBudget,
              });
            },
          }
        : {}),
    });

    this.#porDentro = this.#swarm as unknown as SwarmPorDentro;
    const { dht } = this.#porDentro;
    this.#religa = new Religa(this.#porDentro);
    this.#pulso = new Pulso({
      chegaram: () => dht.udx.packetsReceived, pergunta: (insiste) => this.#pergunta(insiste), voltou: (v) => { this.#voltou(v); },
      enderecos: meusEnderecos, naLinha: () => this.#naLinha,
    });
    this.#pulso.comeca();
    this.#revalidacao = setInterval(() => esquecerIpsLocaisRecusados(dht._validatedLocalAddresses), REVALIDAR_IP_LOCAL_MS);
    this.#revalidacao.unref?.();
    let online = true;
    dht.on('network-update', () => {
      const antes = online;
      online = dht.online;
      if (online && !antes && !this.#aviseiEu) this.redeMudou();
    });
    for (const ev of ['network-change', 'wakeup']) dht.on(ev, () => { if (!this.#aviseiEu) this.redeMudou(); });

    // A recusa vale para aquela conexão, e não para sempre: o hyperswarm guarda quem foi recusado e o
    // recusaria até o app reiniciar, mesmo depois de perdoado e de volta com um convite novo.
    const interno = this.#swarm as unknown as {
      on(ev: 'ban', fn: (info: { ban(v: boolean): void }) => void): void;
      _maybeDeletePeer?(info: unknown): void;
    };
    interno.on('ban', (info) => {
      info.ban(false);
      setImmediate(() => interno._maybeDeletePeer?.(info));
    });

    this.#swarm.on('connection', (stream, info) => {
      this.#live.add(stream);
      // `info.topics` são as discovery keys que trouxeram este par; o cruzamento com o que
      // este nó anunciou é o que diz "em comum" — nunca o que o par afirma.
      //
      // A leitura é **na hora**, não uma cópia do instante da conexão: o `PeerInfo` é vivo e
      // o hyperswarm empurra para ele (`_handlePeer` → `peerInfo._topic`) todo tópico em que
      // o par é redescoberto, mesmo quando não emite `connection` de novo — e ele não emite,
      // porque já existe conexão com aquela chave. Com a lista congelada, o convite de alguém com
      // quem já se fala (§12.3) nunca chegaria ao canal de admissão.
      const topicsHex = (): readonly string[] =>
        info.topics.map((t) => t.toString('hex')).filter((hex) => this.#topics.has(hex));
      const endereco = enderecoDoPar(stream, info as { peer?: { address?: unknown } | null });
      const conn: SwarmConnection = {
        remotePublicKeyHex: stream.remotePublicKey.toString('hex'),
        stream,
        get topicsHex(): readonly string[] {
          return topicsHex();
        },
        ...(endereco !== undefined ? { remoteAddress: endereco } : {}),
        datagramas: {
          enviar: (d) => stream.trySend?.(d),
          aoReceber: (ouvinte) => {
            const l = (b: Buffer): void => ouvinte(b);
            stream.on('message', l);
            return () => {
              stream.off('message', l);
            };
          },
        },
        close: () => stream.destroy(),
      };
      // O par ganhou tópico depois de conectado: avisa quem reavalia canais. O `PeerInfo`
      // vive mais que a conexão (o hyperswarm o mantém no cadastro de pares), então o
      // ouvinte sai junto com o stream — senão sobra apontando para um mux morto.
      const aoTopico = (): void => {
        for (const l of this.#topicListeners) l(conn);
      };
      info.on('topic', aoTopico);
      // A conexão que só passou pelo firewall por causa do orçamento de recusa ocupa uma
      // vaga enquanto viver — é o que faz o teto de §12.6 poder se esgotar E se liberar.
      const soParaRecusar =
        firewall !== undefined &&
        firewallShouldRejectConnection({
          commonCommunityIds: firewall.commonCommunityIds(conn.remotePublicKeyHex),
          bannedIn: (communityId) => firewall.bannedIn(conn.remotePublicKeyHex, communityId),
          isPreMemberChannel: false,
        });
      if (soParaRecusar) this.#streamsDeRecusa.add(stream);
      this.#perdidos.delete(conn.remotePublicKeyHex);
      stream.once('close', () => {
        this.#live.delete(stream);
        this.#streamsDeRecusa.delete(stream);
        info.off('topic', aoTopico);
        this.#perdidos.delete(conn.remotePublicKeyHex);
        this.#perdidos.set(conn.remotePublicKeyHex, Date.now());
        if (this.#perdidos.size > 500) this.#perdidos.delete(this.#perdidos.keys().next().value!);
      });
      for (const l of this.#listeners) l(conn);
    });
  }

  /** Chave pública deste nó no swarm — é por ela que o par o identifica na conexão. */
  get publicKey(): Buffer {
    return Buffer.from(this.#swarm.keyPair.publicKey);
  }

  /** §14.3(5) — assinado pela composição quando há convite ativo hospedado. */
  setPreMemberSurface(fn: (() => boolean) | null): void {
    this.#preMemberSurface = fn;
  }

  /**
   * §24.3 — a observação de NAT que o DHT já fez. Não é sonda nova: o `dht-rpc` amostra o
   * endereço externo a cada resposta que recebe e consolida no `nat-sampler`, e é dele que
   * saem os três sinais. Ler o interno aqui é a mesma escolha de `mediaSocket()`, e pelo
   * mesmo motivo: a alternativa seria mandar tráfego só para medir o que já está medido.
   */
  natObservation(): NatObservation | null {
    const dht = (this.#swarm as unknown as {
      dht?: {
        firewalled?: boolean;
        _nat?: { host?: string | null; port?: number } | null;
        host?: string | null;
        port?: number | null;
      };
    }).dht;
    if (dht === undefined) return null;
    const amostra = dht._nat ?? null;
    // Sem amostrador (ainda não subiu), `dht.host/port` é o que o DHT publica de si.
    const host = amostra?.host ?? dht.host ?? null;
    const port = amostra?.port ?? dht.port ?? 0;
    return { firewalled: dht.firewalled === true, host, port };
  }

  /**
   * §17.3 — a socket UDP do UDX, para o STUN/TURN deste computador dividir com o DHT.
   *
   * A spec manda os dois serviços na MESMA socket, demultiplexados pelo cabeçalho. Este
   * método entrega a socket sem interpretar nada: quem classifica é L2 (`classifyInbound`),
   * porque a gramática de STUN não é assunto de transporte. `tap` recebe cada datagrama
   * ANTES do DHT e devolve `true` quando consumiu; devolvendo `false`, o datagrama segue
   * para o listener original, intacto.
   *
   * A socket do servidor é a que interessa: é a porta que o par do outro lado alcança, e é
   * dela que sai o endereço anunciado em `iceServers`. `null` antes do DHT ligar.
   */
  mediaSocket(): MediaSocketTap | null {
    const dht = (this.#swarm as unknown as {
      dht?: {
        io?: { serverSocket?: UdxSocketLike | null; clientSocket?: UdxSocketLike | null };
        host?: string | null;
        port?: number | null;
      };
    }).dht;
    const io = dht?.io;
    // **As DUAS sockets, e isso não é excesso de zelo.** O `hyperdht` usa a de servidor
    // quando é alcançável e a de cliente quando está `firewalled` — e `dht.port`, que é o
    // endereço que os outros veem, é o mapeamento NAT de UMA delas. Medido: com
    // `firewalled: true`, `dht.port` (56057) não era nem a porta da socket de servidor
    // (49738) nem a da de cliente (45361); é o mapeamento externo da que fala. Escutar só
    // uma significava anunciar em §17.3 um endereço que o classificador não atende.
    const sockets = [io?.serverSocket, io?.clientSocket].filter(
      (x): x is UdxSocketLike => x !== null && x !== undefined,
    );
    if (sockets.length === 0) return null;

    // Responder pela MESMA socket que recebeu é o que preserva o mapeamento NAT: sair por
    // outra porta faria o pacote chegar de um endereço que o cliente não está esperando.
    let atual: UdxSocketLike = sockets[0]!;

    return {
      address: () => sockets[0]!.address(),
      publicAddress: () => {
        const host = dht?.host ?? null;
        const port = dht?.port ?? null;
        return host === null || port === null || port === 0 ? null : { host, port };
      },
      send: (datagram, addr) => {
        try {
          atual.send(Buffer.from(datagram), addr.port, addr.host);
        } catch {
          // Socket fechando: perder um datagrama UDP é o comportamento do meio, não erro.
        }
      },
      tap: (handler) => {
        const desfazer: Array<() => void> = [];
        for (const socket of sockets) {
          // O DHT registra um listener de `message` por socket. Tirá-lo e reinstalá-lo por
          // baixo do nosso é o que garante ordem: nada chega ao DHT antes de classificarmos.
          const anteriores = socket.listeners('message');
          for (const l of anteriores) socket.removeListener('message', l);
          const nosso = (data: Buffer, addr: { host: string; port: number }): void => {
            atual = socket;
            if (handler(data, addr)) return;
            for (const l of anteriores) l(data, addr);
          };
          socket.on('message', nosso);
          desfazer.push(() => {
            socket.removeListener('message', nosso);
            for (const l of anteriores) socket.on('message', l);
          });
        }
        return () => {
          for (const f of desfazer) f();
        };
      },
    };
  }

  join(topicHex: string, topic: SwarmTopic, role: { server: boolean; client: boolean }): void {
    if (this.#sessions.has(topicHex)) return;
    this.#topics.set(topicHex, topic);
    this.#sessions.set(topicHex, this.#swarm.join(Buffer.from(topicHex, 'hex'), { server: role.server, client: role.client }));
  }

  leave(topicHex: string): void {
    const session = this.#sessions.get(topicHex);
    if (session === undefined) return;
    this.#sessions.delete(topicHex);
    this.#topics.delete(topicHex);
    void this.#swarm.leave(Buffer.from(topicHex, 'hex'));
  }

  papel(topicHex: string, role: { server: boolean; client: boolean }): void {
    void this.#sessions.get(topicHex)?.refresh(role).catch(() => {});
  }

  /**
   * §22.3 — a consulta que reencontra o par também zera as tentativas dele, e é isso que o faz
   * ser chamado de novo. Consulta ainda em curso não se repete: o hyperswarm devolve a mesma.
   */
  procurar(topicHex: string): void {
    this.#sessions.get(topicHex)?.refresh().catch(() => {});
  }

  /**
   * §31.8 — a descoberta da conversa direta: conectar à **chave de identidade** do par, sem
   * tópico. `joinPeer` do hyperswarm mantém a tentativa viva e reconecta sozinho, que é o
   * comportamento que uma conversa quer — o par pode estar offline por horas.
   */
  listenSelf(): void {
    void this.#swarm.listen();
  }

  joinPeer(peerKeyHex: string): void {
    if (this.#pares.has(peerKeyHex)) return;
    this.#pares.add(peerKeyHex);
    this.#swarm.joinPeer(Buffer.from(peerKeyHex, 'hex'));
  }

  leavePeer(peerKeyHex: string): void {
    if (!this.#pares.delete(peerKeyHex)) return;
    this.#swarm.leavePeer(Buffer.from(peerKeyHex, 'hex'));
  }

  chamar(peerKeyHex: string): void { if (this.#pares.has(peerKeyHex)) this.#religa.chama(peerKeyHex); }
  conferir(peerKeyHex: string): void { void this.#religa.confere(peerKeyHex); }
  naLinha(sim: boolean): void { this.#naLinha = sim; }

  /** Houve um aviso sobre a rede. O que mudou de fato, `pulso` descobre. */
  redeMudou(): void { this.#pulso.desconfia(); }

  /** Dois nós de uma vez: um sozinho pode ter saído. Basta um responder. Sem resposta, também um dos de partida. */
  async #pergunta(insiste: boolean): Promise<Visto | null> {
    const { dht } = this.#porDentro;
    const conhecidos = dht.toArray({ limit: 20 });
    if (conhecidos.length > 0) this.#nos = conhecidos;
    // O endereço de um nó de partida vem como `ip@nome`.
    const partida = dht.bootstrapNodes.map((n) => ({ host: n.host.split('@')[0]!, port: n.port })).filter((n) => isIPv4(n.host));
    const um = <T>(v: readonly T[]): T[] => (v.length === 0 ? [] : [v[Math.floor(Math.random() * v.length)]!]);
    const quem = [...um(this.#nos), ...um(this.#nos), ...(insiste || this.#nos.length === 0 ? um(partida) : [])];
    return Promise.any(quem.map(async (n) => {
      const saida = (await dht.ping(n, { retry: false })).to?.host;
      return saida === undefined ? null : { por: `${n.host}:${n.port}`, saida };
    }));
  }
  /** A internet voltou, a rede é outra, ou o computador acordou. */
  #voltou({ silencioMs, mudou, pareceOutra }: Volta): void {
    const desde = Date.now() - silencioMs - MORRE_EM_MS;
    const perdidos = [...this.#perdidos].filter(([, quando]) => quando >= desde).map(([id]) => id);
    const tudo = mudou || silencioMs > QUEDA_CURTA_MS || this.#live.size === 0;
    if (tudo) this.#procuraTudo();
    if (mudou || pareceOutra) this.#religa.outraRede();
    // Se o que chega não parou de chegar, o que já combinou uma travessia segue com ela.
    const valeDesde = mudou || pareceOutra ? performance.now() : silencioMs > SEM_PARAR_MS ? performance.now() - silencioMs : -Infinity;
    void this.#religa.refaz(perdidos, valeDesde).then((mortas) => { if (mortas.length > 0 && !tudo) this.#procuraTudo(); });
  }
  /** Diz de novo aos nós públicos onde este computador está, e procura em todos os pontos de encontro. */
  #procuraTudo(): void {
    // Uma consulta que começou sem internet ainda esperaria alguns segundos por respostas que não vêm.
    for (const d of this.#porDentro._discovery.values()) d._activeQuery?.destroy();
    void this.#religa.anuncia();
    setTimeout(() => {
      const { dht } = this.#porDentro;
      this.#aviseiEu = true;
      try { dht.health.reset(); dht.emit('network-change', []); } finally { this.#aviseiEu = false; }
    }, 20).unref();
  }

  async flush(): Promise<void> {
    for (const session of [...this.#sessions.values()]) await session.flushed();
    await this.#swarm.flush();
  }

  onConnection(listener: (conn: SwarmConnection) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** §12.3 — o par já conectado passou a ser conhecido por um tópico novo. */
  onPeerTopics(listener: (conn: SwarmConnection) => void): () => void {
    this.#topicListeners.add(listener);
    return () => this.#topicListeners.delete(listener);
  }

  connectionCount(): number {
    return this.#live.size;
  }

  async destroy(): Promise<void> {
    clearInterval(this.#revalidacao);
    this.#pulso.para();
    this.#religa.fecha();
    this.#sessions.clear();
    this.#topics.clear();
    this.#listeners.clear();
    this.#topicListeners.clear();
    await this.#despede();
    await ouPassa(this.#swarm.destroy(), SAI_DA_REDE_MS);
  }
  /**
   * Espera chegar o que já foi mandado, e só então desliga. Fechar a rede direto perde os dois: o último recado, e o aviso
   * de que esta pessoa saiu, que os outros só notariam vários segundos depois, pelo silêncio.
   */
  async #despede(): Promise<void> {
    const vivas = [...this.#live];
    await ouPassa(Promise.allSettled(vivas.map((s) => s.flush())), DESPEDE_MS);
    await ouPassa(Promise.allSettled(vivas.map((s) => new Promise<void>((fim) => {
      if (s.destroyed) { fim(); return; }
      s.once('close', () => { fim(); });
      s.destroy();
    }))), DESPEDE_MS);
  }
}
