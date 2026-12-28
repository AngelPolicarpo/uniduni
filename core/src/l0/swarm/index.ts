// `swarm` — L0. Orquestração de rede P2P de §14.
//
// §4: depende só de `config`. Não contém regra de domínio: quem pode receber o quê é da comunidade
// e da conversa, e quem monta o grafo pergunta a elas.
// §14.2: com quantas pessoas de cada comunidade se procura ligação.
// §14.3: o firewall de conexão.

import type { SwarmBackendPort, SwarmConnection } from './ports.ts';

export type SwarmConnectionBudget = {
  /** Quantas ligações este computador procura ter, somando todas as comunidades. */
  readonly swarmMaxConnections: number;
  readonly preMemberBudget: number;
};

export const DEFAULT_SWARM_BUDGET: SwarmConnectionBudget = {
  swarmMaxConnections: 128,
  preMemberBudget: 8,
};

/**
 * §14.3(4): firewall de conexão (`hyperswarm.firewall`) corrigido.
 * Só recusa a conexão TCP/UDX quando o par está banido em **todas** as comunidades
 * que este nó tem em comum com ele. Banido em A e membro de B → abre e replica só B.
 * Pré-membro (§12.3) é exceto de (4) — aceita qualquer par.
 *
 * **Emenda de 2026-09-05 — a porta fechada escondia o desfecho.** §14.3(1) manda recusar o
 * canal **com** `E_NOT_AUTHORIZED_FOR_COMMUNITY`, e §14.5/§18.4 dependem desse código
 * chegar ao banido para ele sair de `reconnecting` e ver a tela de histórico. Recusar a
 * conexão na porta tornava isso impossível para quem foi removido enquanto estava offline.
 * A saída é a que (5) já tinha tomado para o preview `banned`: abrir a porta sob orçamento.
 * `refusalBudgetLeft` é `false` quando o teto de §12.6 (`PREMEMBER_CONN_BUDGET`) já está
 * ocupado por conexões admitidas só para recusar — daí a porta volta a fechar. Nenhum dado
 * atravessa em caso nenhum: quem nega é (1), canal a canal.
 */
export function firewallShouldRejectConnection(args: {
  readonly commonCommunityIds: readonly string[];
  readonly bannedIn: (communityId: string) => boolean;
  readonly isPreMemberChannel: boolean;
  readonly refusalBudgetLeft?: boolean;
}): boolean {
  if (args.isPreMemberChannel) return false;
  if (args.commonCommunityIds.length === 0) return false;
  if (!args.commonCommunityIds.every((id) => args.bannedIn(id))) return false;
  return args.refusalBudgetLeft !== true;
}

/**
 * §14.2 — com quantas pessoas de uma comunidade vale a pena procurar ligação. O que se escreve chega a qualquer um
 * passando pelos outros, então numa comunidade pequena se fala com todos e numa grande com alguns: ligação a mais só
 * gasta rede. A que está na tela leva a maior parte, e nenhuma fica com menos do que precisa para continuar inteira.
 *
 * É até onde se procura, e não um teto: quem procura este computador é sempre atendido.
 */
export function quantosLigados(a: { readonly comunidades: number; readonly emFoco: boolean; readonly total?: number }): number {
  const total = a.total ?? DEFAULT_SWARM_BUDGET.swarmMaxConnections;
  const entre = (min: number, max: number, n: number): number => Math.max(min, Math.min(max, Math.floor(n)));
  return a.emFoco ? entre(8, 64, 0.4 * total) : entre(6, 32, (0.6 * total) / Math.max(1, a.comunidades - 1));
}

export type SwarmTopicKind = 'community-log' | 'invite';

export type SwarmTopic = {
  readonly topicHex: string;
  readonly kind: SwarmTopicKind;
  readonly communityId: string | null;
};

export type SwarmPeer = {
  readonly publicKeyHex: string;
  readonly address?: string;
};

export type SwarmStats = {
  readonly peerCount: number;
  readonly degraded: boolean;
  readonly byCommunity: ReadonlyArray<{ readonly communityId: string; readonly peers: number }>;
};

export type SwarmOptions = {
  readonly budget?: SwarmConnectionBudget;
  readonly bootstrapReachable?: boolean;
  /**
   * Backend de rede. Ausente = modo memória (`simulatePeer`), que é o da suíte unitária de
   * §14.2/§14.3. Presente = `HyperswarmBackend`, e os pares vêm da DHT. A fachada é a mesma
   * nos dois casos — é isso que mantém as regras puras testáveis sem rede.
   */
  readonly backend?: SwarmBackendPort;
};

/**
 * `Swarm` L0 — fachada injetável sobre Hyperswarm.
 *
 * Em produção envolve `hyperdht`/`hyperswarm` real (§14.1). Na suíte unitária opera
 * em modo memória, com `join`/`leave` e contagem de peers simulada — o suficiente
 * para exercitar §14.2/§14.3 sem rede.
 */
export class Swarm {
  readonly #budget: SwarmConnectionBudget;
  #backend: SwarmBackendPort | null;
  #bootstrapReachable: boolean;
  #topics = new Map<string, SwarmTopic>();
  /** Papel de §14.1 por tópico — o que `attachBackend` repete ao backend que chega depois. */
  #roles = new Map<string, { server: boolean; client: boolean }>();
  #peerCountByTopic = new Map<string, Set<string>>();
  /**
   * §31.8 — pares procurados por chave, sem tópico, e por quem: uma conversa direta e a sala de
   * uma comunidade podem querer o mesmo par, e uma não pode soltar o da outra.
   */
  #pares = new Map<string, Set<string>>();
  #anunciando = false;
  readonly #naLinha = new Set<string>();
  #onConnection: ((peer: SwarmPeer) => void) | undefined = undefined;
  /**
   * Assinantes da conexão **crua** — os que precisam do stream para montar canal em cima
   * dele (§16.1, §31.8), e não só da chave do par.
   */
  #conexoes = new Set<(conn: SwarmConnection) => void>();
  #offConexoesDoBackend: (() => void) | null = null;

  constructor(opts: SwarmOptions = {}) {
    this.#budget = opts.budget ?? DEFAULT_SWARM_BUDGET;
    this.#bootstrapReachable = opts.bootstrapReachable ?? true;
    this.#backend = opts.backend ?? null;
  }

  /**
   * Liga o backend de produto DEPOIS do construtor. O caso é o shell que só tem rede quando
   * tem identidade (§14.3 — o par do swarm É o par da identidade, então não há backend antes
   * dela): o boot nasce em modo memória e este método anexa o backend quando o par existe.
   * Reemite os tópicos já pedidos com o papel de §14.1 — join anterior ao anexo não pode
   * morrer na memória. Idempotente: o primeiro backend vence.
   */
  attachBackend(backend: SwarmBackendPort): void {
    if (this.#backend !== null) return;
    this.#backend = backend;
    for (const [topicHex, topic] of this.#topics) {
      const role = this.#roles.get(topicHex);
      if (role === undefined) continue;
      backend.join(topicHex, topic, role);
    }
    // §31.8 — pelo mesmo motivo dos tópicos: um `joinPeer` anterior ao anexo não pode morrer
    // na memória, senão a conversa aberta antes de haver rede nunca encontraria o par.
    if (this.#anunciando) backend.listenSelf?.();
    for (const peerKeyHex of this.#pares.keys()) backend.joinPeer?.(peerKeyHex);
    // E pela terceira vez o mesmo motivo: quem se inscreveu em `onConexao` antes de haver
    // rede não pode ficar surdo depois que ela chega. É o caso da conversa direta montada
    // junto com a identidade (§31, emenda de 2026-09-03), que pode preceder o anexo.
    this.#ligarConexoesDoBackend();
  }

  /** O backend real, quando existe — quem monta o grafo põe o `Protomux` nas conexões dele. */
  get backend(): SwarmBackendPort | null {
    return this.#backend;
  }

  /**
   * §14.1 — `role` diz se este nó se anuncia no tópico (`server`) e se procura quem está nele
   * (`client`). Numa comunidade faz as duas coisas; num convite, quem recebe anuncia e quem
   * chega procura.
   */
  join(topicHex: string, topic: SwarmTopic, role: { server: boolean; client: boolean } = { server: false, client: true }): void {
    this.#topics.set(topicHex, topic);
    this.#roles.set(topicHex, role);
    if (!this.#peerCountByTopic.has(topicHex)) {
      this.#peerCountByTopic.set(topicHex, new Set());
    }
    this.#backend?.join(topicHex, topic, role);
  }

  leave(topicHex: string): void {
    this.#topics.delete(topicHex);
    this.#roles.delete(topicHex);
    this.#peerCountByTopic.delete(topicHex);
    this.#backend?.leave(topicHex);
  }

  /** §14.2 — passa a procurar, ou a só ser achado, num tópico em que este nó já está. */
  papel(topicHex: string, role: { server: boolean; client: boolean }): void {
    const antes = this.#roles.get(topicHex);
    if (antes === undefined || (antes.server === role.server && antes.client === role.client)) return;
    this.#roles.set(topicHex, role);
    this.#backend?.papel?.(topicHex, role);
  }

  /** §22.3 (emenda de 2026-12-25) — consulta de novo um tópico em que este nó já está. */
  procurar(topicHex: string): void {
    if (this.#topics.has(topicHex)) this.#backend?.procurar?.(topicHex);
  }

  /** §31.8 — anuncia-se sob o próprio par de identidade. Idempotente no backend. */
  announceSelf(): void {
    this.#anunciando = true;
    this.#backend?.listenSelf?.();
  }

  /**
   * §31.8 — passa a procurar **um par** pela chave de identidade dele, sem tópico. É a
   * descoberta da conversa direta, e ela não acrescenta peça nenhuma: por **L-24** a chave
   * já é o nó na DHT. Idempotente; o backend que não sabe fazer isso simplesmente não faz, e
   * a conversa fica `peer-offline` em vez de fingir conexão.
   */
  joinPeer(peerKeyHex: string, motivo = 'dm'): void {
    const motivos = this.#pares.get(peerKeyHex);
    if (motivos !== undefined) {
      if (motivos.has(motivo)) return;
      motivos.add(motivo);
      // Um motivo novo é uma falta nova: quem estava à espera da vez é chamado já.
      this.#backend?.chamar?.(peerKeyHex);
      return;
    }
    this.#pares.set(peerKeyHex, new Set([motivo]));
    this.#backend?.joinPeer?.(peerKeyHex);
  }

  leavePeer(peerKeyHex: string, motivo = 'dm'): void {
    const motivos = this.#pares.get(peerKeyHex);
    if (motivos === undefined || !motivos.delete(motivo) || motivos.size > 0) return;
    this.#pares.delete(peerKeyHex);
    this.#backend?.leavePeer?.(peerKeyHex);
  }

  /** Esta pessoa faz falta agora. Só vale para quem já se procura pela chave. */
  chamar(peerKeyHex: string): void {
    if (this.#pares.has(peerKeyHex)) this.#backend?.chamar?.(peerKeyHex);
  }

  /** Há sinais de que, do lado desta pessoa, a ligação que se vê daqui já acabou. */
  conferir(peerKeyHex: string): void { this.#backend?.conferir?.(peerKeyHex); }

  /** `quem` está, ou deixou de estar, com gente na linha: uma sala, ou uma conversa direta. */
  naLinha(quem: string, sim: boolean): void {
    if (sim) this.#naLinha.add(quem); else this.#naLinha.delete(quem);
    this.#backend?.naLinha?.(this.#naLinha.size > 0);
  }

  listPeers(): string[] {
    return [...this.#pares.keys()];
  }

  /** Anúncio/consulta concluídos na DHT. Sem backend não há o que esperar. */
  async flush(): Promise<void> {
    await this.#backend?.flush();
  }

  isJoined(topicHex: string): boolean {
    return this.#topics.has(topicHex);
  }

  listTopics(): SwarmTopic[] {
    return [...this.#topics.values()];
  }

  /** Simula chegada de peer para teste — em produção vem do Hyperswarm. */
  simulatePeer(topicHex: string, peerKeyHex: string): void {
    const set = this.#peerCountByTopic.get(topicHex);
    if (set === undefined) return;
    set.add(peerKeyHex);
    this.#onConnection?.({ publicKeyHex: peerKeyHex });
  }

  simulatePeerLeave(topicHex: string, peerKeyHex: string): void {
    this.#peerCountByTopic.get(topicHex)?.delete(peerKeyHex);
  }

  /**
   * A conexão inteira, para quem monta canal sobre o stream. Diferente de `onConnection`,
   * que entrega só a chave do par: sobrevive ao `attachBackend`, e é essa sobrevivência que
   * a torna necessária — ler `swarm.backend` uma vez amarra o assinante à ordem em que o
   * grafo foi montado.
   */
  onConexao(listener: (conn: SwarmConnection) => void): () => void {
    this.#conexoes.add(listener);
    this.#ligarConexoesDoBackend();
    return () => {
      this.#conexoes.delete(listener);
    };
  }

  #ligarConexoesDoBackend(): void {
    if (this.#offConexoesDoBackend !== null || this.#backend === null) return;
    const off = this.#backend.onConnection((conn) => {
      for (const cb of [...this.#conexoes]) cb(conn);
    });
    this.#offConexoesDoBackend = off ?? null;
  }

  onConnection(listener: (peer: SwarmPeer) => void): () => void {
    this.#onConnection = listener;
    const offBackend = this.#backend?.onConnection((conn) => listener({ publicKeyHex: conn.remotePublicKeyHex }));
    return () => {
      offBackend?.();
      if (this.#onConnection === listener) this.#onConnection = undefined;
    };
  }

  getStats(byCommunityPeers?: ReadonlyMap<string, number>): SwarmStats {
    const byCommunity: Array<{ communityId: string; peers: number }> = [];
    let total = 0;
    if (byCommunityPeers !== undefined) {
      for (const [cid, peers] of byCommunityPeers) {
        byCommunity.push({ communityId: cid, peers });
        total += peers;
      }
    } else {
      // deriva de tópicos do tipo community-log
      const perCommunity = new Map<string, number>();
      for (const [topicHex, peers] of this.#peerCountByTopic) {
        const t = this.#topics.get(topicHex);
        if (t?.kind !== 'community-log' || t.communityId === null) continue;
        perCommunity.set(t.communityId, (perCommunity.get(t.communityId) ?? 0) + peers.size);
      }
      for (const [cid, peers] of perCommunity) {
        byCommunity.push({ communityId: cid, peers });
        total += peers;
      }
    }
    const degraded = !this.#bootstrapReachable;
    // Com backend real, `peerCount` é o número de conexões vivas — não a soma por tópico:
    // um par que traz duas comunidades é **uma** conexão, e §14.2 conta conexões.
    const peerCount = this.#backend === null ? total : this.#backend.connectionCount();
    return { peerCount, degraded, byCommunity };
  }

  setBootstrapReachable(v: boolean): void {
    this.#bootstrapReachable = v;
  }

  get budget(): SwarmConnectionBudget {
    return this.#budget;
  }
}
