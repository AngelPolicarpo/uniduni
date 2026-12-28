// A rede das comunidades: quem encontra quem, e o que corre em cada conexão.
//
//   · cada comunidade tem um ponto de encontro na DHT, e todos os membros se anunciam e se procuram nele (§14.1);
//   · entre duas pessoas há uma conexão só, e por ela passam todas as comunidades que elas têm em comum, os anexos e a
//     conversa direta;
//   · quem pode receber o quê é decidido por cada comunidade, com o que ela sabe: aqui só se ligam as pontas;
//   · quem chega com um convite fala com quem já é de lá por um canal à parte, e o que se diz nele é de `admission.ts`.
import type Protomux from 'protomux';
import { quantosLigados, type Swarm } from '../l0/swarm/index.ts';
import type { SwarmConnection } from '../l0/swarm/ports.ts';
import type { BlobManager } from '../l2/blobs/index.ts';
import { muxOf, protomuxChannelAcceptor, protomuxChannelTransport, type ProtomuxTransport } from '../l3/rpcServer/protomux.ts';
import type { Comunidade } from './comunidade.ts';
import type { Comunidades } from './comunidades.ts';

/** Um canal de entrada que acabou de nascer, dos dois lados. */
export type AdmissionChannelInfo = {
  readonly transport: ProtomuxTransport;
  /** O ponto de encontro do convite que trouxe o canal. */
  readonly topicHex: string;
  /** A identidade que a conexão provou. */
  readonly peerKeyHex: string;
  /** De onde a pessoa fala, quando se sabe: é por rede que se limita quem insiste demais (§12.6). */
  readonly address?: string;
  /** Quem abriu o canal é quem quer entrar. */
  readonly role: 'candidate' | 'member';
};

/** O que a rede precisa do app em volta. */
export type RuntimeDaRede = {
  readonly comunidades: Comunidades;
  readonly blobs: Pick<BlobManager, 'serveMux' | 'serve' | 'reavaliar' | 'forgetMux'>;
  readonly config: { readonly preMemberMaxFrameBytes: number; readonly swarmMaxConnections: number };
  readonly espaco: { classificar(erro: unknown): Promise<unknown> } | null;
  /** Esta pessoa pode receber os anexos desta conversa direta? */
  anexoDaConversa(peerKeyHex: string, conversationId: string): boolean;
  /** Há uma conversa direta com esta pessoa? */
  temConversa(peerKeyHex: string): boolean;
  /** A comunidade que está na tela. */
  comunidadeEmFoco(): string | null;
  attachTransport(t: CommunityTransport): void;
};

export type CommunityTransport = {
  /** Os anúncios e as procuras em curso terminaram. */
  flush(): Promise<void>;
  /** O endereço de onde esta pessoa fala agora, se está ligada. */
  ipDoPar(peerKeyHex: string): string | null;
  /** Mudou a comunidade que está na tela: ela passa a procurar mais gente, e a anterior menos. */
  mudouOFoco(): void;
  /**
   * Procura quem receba por um convite. Com `pergunta`, abre um canal com cada um que aparecer; sem, só mantém por perto
   * quem já apareceu.
   */
  seekInviteTopic(topicHex: string, pergunta: boolean): void;
  releaseInviteTopic(topicHex: string): void;
  /** Os convites que este computador recebe agora. */
  serveInviteTopics(topicsHex: readonly string[]): void;
  /** Entrega cada canal de entrada que nasce. Devolver `false` o recusa. */
  onAdmissionChannel(cb: (info: AdmissionChannelInfo) => boolean): () => void;
  /** Com quantas pessoas há conexão. */
  connectionCount(): number;
  stop(): Promise<void>;
};

type Ponta = {
  readonly conn: SwarmConnection;
  readonly mux: Protomux;
  readonly id: string;
  readonly desde: number;
  /** As comunidades que já conhecem esta conexão, e se a conversa partiu daqui. */
  readonly em: Map<Comunidade, boolean>;
  /** Convites pelos quais já se pediu para entrar por aqui. */
  readonly pediu: Map<string, ProtomuxTransport>;
  readonly recebe: Set<string>;
};

/** Sem ninguém, procura de novo cada vez mais espaçado: a biblioteca sozinha desiste depois de meio minuto. */
const PROCURA_MS = 2_000;
const PROCURA_MAX_MS = 60_000;
/**
 * Por que se quer alguém ligado direto, e não só por meio de outros. `sala`: está na mesma sala, e a voz vai melhor sem
 * atalho. `perto`: está por aí, e com ele a comunidade se segura quando outro sair. `guarda`: os guardiões, entre si.
 */
const MOTIVOS = ['sala', 'perto', 'guarda'] as const;
type Motivo = (typeof MOTIVOS)[number];
/** Quem se sabe que está por aí, e não se ligou, é chamado de novo, cada vez mais espaçado. Quem não se sabe chama ao voltar. */
const CHAMA: Partial<Record<Motivo, { readonly comeca: number; readonly ate: number }>> = { sala: { comeca: 2_000, ate: 15_000 }, perto: { comeca: 10_000, ate: 300_000 } };
/** Pela rede do celular cada ligação custa caro. Com estas, tudo já chega. */
const PELO_CELULAR = 4;
/** Quem chega e quem sai se vê aos poucos: revê-se de uma vez. */
const REVE_MS = 1_500;
/** De quanto em quanto tempo se fecham as conexões que não servem para nada. */
const VARRE_MS = 30_000;
/** Uma conexão nova pode demorar a mostrar para que serve. */
const PACIENCIA_MS = 60_000;

/** O endereço vem ora só, ora com a porta. Quem limita por rede e quem repassa voz precisam só do endereço. */
function soIp(endereco: string): string | null {
  // Endereço novo sem colchete e sem porta tem mais de um `:` e vai inteiro.
  const cru = !endereco.startsWith('[') && endereco.indexOf(':') !== endereco.lastIndexOf(':');
  const sem = cru ? endereco : endereco.startsWith('[') ? endereco.slice(1, endereco.indexOf(']')) : endereco.split(':')[0];
  return sem !== undefined && sem.length > 0 ? sem : null;
}

/** Liga as comunidades abertas à rede, e as mantém ligadas. */
export function startCommunityTransport(deps: { readonly runtime: RuntimeDaRede; readonly swarm: Swarm; readonly vezes?: number }): CommunityTransport {
  const { runtime, swarm } = deps;
  const { comunidades, blobs, config } = runtime;
  const vezes = deps.vezes ?? 1;
  const { backend } = swarm;
  if (backend === null) throw new Error('sem rede não há o que ligar (§14.1)');

  const pontas = new Map<object, Ponta>();
  /** As comunidades que estão na rede agora, e o que se faz nela por cada uma. */
  const naRede = new Map<Comunidade, { procurando: boolean; vez: number; timer: NodeJS.Timeout | null; motivos: Map<Motivo, Set<string>>; reve: NodeJS.Timeout | null; solta: () => void }>();
  /** Quem se quer ligado direto e não está: por quê, quantas vezes já se chamou, e quando se chama de novo. */
  const faltam = new Map<string, { motivo: Motivo; vez: number; quando: number }>();
  let chamando: NodeJS.Timeout | null = null;
  /** Convites pelos quais se quer entrar, com ou sem pergunta em curso, e os que este computador recebe. */
  const quero = new Map<string, boolean>();
  let recebo: readonly string[] = [];
  let aoCanal: ((info: AdmissionChannelInfo) => boolean) | null = null;
  let parada = false;

  // ── O que corre em cada conexão ───────────────────────────────────────────────────────

  /** Quem pode receber os anexos de uma comunidade são os membros dela; os de uma conversa, só o outro lado. */
  const anexos = (id: string) => (escopo: string | null): boolean => {
    if (escopo === null) return false;
    const c = comunidades.de(escopo);
    if (c !== undefined) return naRede.has(c) && c.ds.members.get(id)?.state === 'active';
    return runtime.anexoDaConversa(id, escopo);
  };

  /** Apresenta esta conexão a cada comunidade, uma vez, e de novo se passou a haver motivo para começar a conversa. */
  function liga(p: Ponta): void {
    const emComum = new Set(p.conn.topicsHex);
    for (const c of naRede.keys()) {
      // Quem procurou no mesmo ponto de encontro conhece a comunidade, mesmo que daqui ainda não se saiba que é
      // membro. Quem está entrando ainda não conhece ninguém.
      const abre = c.estado === 'entrando' || emComum.has(c.topicoHex);
      const antes = p.em.get(c);
      if (antes === undefined || (abre && !antes)) { p.em.set(c, abre); c.conexao(p.mux, p.id, abre); }
    }
    blobs.serveMux(p.mux, anexos(p.id));
    for (const topico of emComum) if (quero.get(topico) === true) pedeEntrada(p, topico);
    for (const topico of recebo) recebePor(p, topico);
  }

  const info = (p: Ponta, topicHex: string, transport: ProtomuxTransport, role: AdmissionChannelInfo['role']): AdmissionChannelInfo => ({
    transport, topicHex, role, peerKeyHex: p.id, ...(p.conn.remoteAddress === undefined ? {} : { address: p.conn.remoteAddress }),
  });
  const canal = (topico: string): { protocol: 'admission'; id: Buffer; maxFrameBytes: number } => ({ protocol: 'admission', id: Buffer.from(topico, 'hex'), maxFrameBytes: config.preMemberMaxFrameBytes });
  function pedeEntrada(p: Ponta, topico: string): void {
    if (p.pediu.has(topico)) return;
    const t = protomuxChannelTransport(p.mux, canal(topico));
    if (t === null) return;
    p.pediu.set(topico, t);
    // O canal que cai pode ser aberto de novo nesta mesma conexão.
    t.onDown(() => { if (p.pediu.get(topico) === t) p.pediu.delete(topico); });
    if (aoCanal?.(info(p, topico, t, 'candidate')) !== true) t.close();
  }
  function recebePor(p: Ponta, topico: string): void {
    if (p.recebe.has(topico)) return;
    p.recebe.add(topico);
    protomuxChannelAcceptor(p.mux, canal(topico), (t) => { if (!recebo.includes(topico) || aoCanal?.(info(p, topico, t, 'member')) !== true) t.close(); });
  }

  const soltaConexoes = backend.onConnection((conn) => {
    if (parada) { conn.close(); return; }
    const stream = conn.stream as unknown as object;
    const p: Ponta = { conn, mux: muxOf(conn.stream), id: conn.remotePublicKeyHex, desde: performance.now(), em: new Map(), pediu: new Map(), recebe: new Set() };
    pontas.set(stream, p);
    // Um registro pedido pelo outro lado: a comunidade de que ele é decide se entrega; se não é de nenhuma, pode ser de
    // anexos. O pedido espera a resposta.
    p.mux.pair({ protocol: 'hypercore/alpha' }, (dk) => {
      if (dk === null) return undefined;
      const v = [...p.em.keys()].map((c) => c.ordem.serve(dk, p.mux)).filter((x) => x !== null);
      return v.length > 0 ? Promise.all(v) : (blobs.serve(dk, p.mux) ?? undefined);
    });
    // Um bloco baixado que não coube no disco derruba a conexão, e é só aqui que se fica sabendo.
    conn.stream.on('error', (e: unknown) => { void runtime.espaco?.classificar(e); });
    conn.stream.once('close', () => {
      pontas.delete(stream);
      for (const c of p.em.keys()) c.desconexao(p.mux);
      blobs.forgetMux(p.mux);
    });
    liga(p);
  });
  // Alguém com quem já se falava apareceu também em outro ponto de encontro: a conexão é a mesma.
  const soltaTopicos = backend.onPeerTopics?.((conn) => { const p = pontas.get(conn.stream as unknown as object); if (p !== undefined) liga(p); }) ?? (() => {});

  // ── Encontrar as pessoas ──────────────────────────────────────────────────────────────

  function entra(c: Comunidade): void {
    if (parada || naRede.has(c)) return;
    const ouve = (): void => { cuida(c); };
    const presenca = (k: string): void => {
      const x = naRede.get(c);
      if (k !== 'presenca' || x === undefined || x.reve !== null) return;
      x.reve = setTimeout(() => { x.reve = null; cuida(c); }, REVE_MS / vezes);
      x.reve.unref();
    };
    const perdida = (id: string): void => { swarm.conferir(id); };
    for (const ev of ['vizinhos', 'membros', 'corte'] as const) c.ordem.on(ev, ouve);
    c.viva.on('recado', presenca).on('perdida', perdida);
    naRede.set(c, { procurando: true, vez: 0, timer: null, reve: null, motivos: new Map(), solta: () => { for (const ev of ['vizinhos', 'membros', 'corte'] as const) c.ordem.off(ev, ouve); c.viva.off('recado', presenca).off('perdida', perdida); } });
    swarm.join(c.topicoHex, { topicHex: c.topicoHex, kind: 'community-log', communityId: c.communityId }, { server: true, client: true });
    for (const p of pontas.values()) liga(p);
    for (const x of naRede.keys()) cuida(x);
  }
  function sai(c: Comunidade): void {
    const x = naRede.get(c);
    if (x === undefined) return;
    naRede.delete(c);
    x.solta();
    for (const t of [x.timer, x.reve]) if (t !== null) clearTimeout(t);
    for (const m of [...x.motivos.keys()]) quer(c, x.motivos, m, []);
    swarm.naLinha(c.communityId, false);
    swarm.leave(c.topicoHex);
    for (const p of pontas.values()) if (p.em.delete(c)) c.desconexao(p.mux);
    blobs.reavaliar(c.communityId);
    for (const y of naRede.keys()) cuida(y);
  }
  const reve = (c: Comunidade): void => { if (comunidades.naRede(c)) entra(c); else sai(c); };

  function quer(c: Comunidade, motivos: Map<Motivo, Set<string>>, motivo: Motivo, ids: readonly string[]): void {
    const antes = motivos.get(motivo) ?? new Set();
    const agora = new Set(ids);
    for (const id of agora) if (!antes.has(id)) swarm.joinPeer(id, `${motivo}:${c.communityId}`);
    for (const id of antes) if (!agora.has(id)) swarm.leavePeer(id, `${motivo}:${c.communityId}`);
    if (agora.size === 0) motivos.delete(motivo); else motivos.set(motivo, agora);
    if (agora.size > 0 && CHAMA[motivo] !== undefined && chamando === null) {
      chamando = setInterval(chamaQuemFalta, 1_000 / vezes);
      chamando.unref();
    }
  }
  function chamaQuemFalta(): void {
    const ligados = new Set([...pontas.values()].map((p) => p.id));
    const porque = new Map<string, Motivo>();
    // O motivo que tem mais pressa vem primeiro.
    for (const m of MOTIVOS) if (CHAMA[m] !== undefined) for (const x of naRede.values()) for (const id of x.motivos.get(m) ?? []) if (!ligados.has(id) && !porque.has(id)) porque.set(id, m);
    for (const id of faltam.keys()) if (!porque.has(id)) faltam.delete(id);
    if (porque.size === 0 && chamando !== null) { clearInterval(chamando); chamando = null; }
    const agora = performance.now();
    for (const [id, motivo] of porque) {
      const { comeca, ate } = CHAMA[motivo]!;
      const f = faltam.get(id);
      // Quem acabou de fazer falta já foi chamado.
      if (f?.motivo !== motivo) { faltam.set(id, { motivo, vez: 0, quando: agora + comeca / vezes }); continue; }
      if (agora < f.quando) continue;
      swarm.chamar(id);
      f.vez++;
      f.quando = agora + (Math.min(ate, comeca * 1.5 ** f.vez) * (0.8 + 0.4 * Math.random())) / vezes;
    }
  }
  /**
   * De quem está por aí e só se alcança por meio de outros, com quem se ligar: se eu sou guardião, os outros guardiões; e dos
   * demais, os que faltam para o alvo. Cada um escolhe os mais próximos de si, e a escolha dos dois lados costuma bater.
   */
  function porPerto(c: Comunidade, guardas: readonly string[], faltaGente: number): string[] {
    const ligados = new Set(c.ordem.conectados);
    if (ligados.size === 0) return [];
    const fora = [...c.gente.presencas().keys()].filter((id) => id !== c.eu && !ligados.has(id));
    const distancia = (id: string): bigint => BigInt(`0x${id.slice(0, 16)}`) ^ BigInt(`0x${c.eu.slice(0, 16)}`);
    const outros = fora.filter((id) => !guardas.includes(id)).map((id) => ({ id, d: distancia(id) })).sort((a, b) => (a.d < b.d ? -1 : 1));
    return [...fora.filter((id) => guardas.includes(id)), ...outros.slice(0, Math.max(0, faltaGente)).map((x) => x.id)];
  }

  /** Quantos há, e se é preciso procurar mais. */
  function cuida(c: Comunidade): void {
    const x = naRede.get(c);
    if (x === undefined) return;
    const ligados = c.ordem.conectados.length;
    const nat = backend!.natObservation?.() ?? null;
    const alvo = Math.min(
      nat !== null && nat.host !== null && nat.port === 0 ? PELO_CELULAR : Infinity,
      quantosLigados({ comunidades: naRede.size, emFoco: runtime.comunidadeEmFoco() === c.communityId, total: config.swarmMaxConnections }),
    );
    // Entre uma coisa e outra há uma folga: sem ela, cada pessoa que chega ou sai mudaria tudo.
    if (x.procurando ? ligados >= alvo : ligados < 0.75 * alvo) {
      x.procurando = !x.procurando;
      swarm.papel(c.topicoHex, { server: true, client: x.procurando });
    }
    const guardas = c.ordem.guardas.includes(c.eu) ? c.ordem.guardas.filter((id) => id !== c.eu) : [];
    quer(c, x.motivos, 'guarda', guardas);
    quer(c, x.motivos, 'perto', porPerto(c, guardas, x.procurando ? alvo - ligados : 0));
    if (ligados > 0) { x.vez = 0; if (x.timer !== null) { clearTimeout(x.timer); x.timer = null; } } else procura(c);
  }
  function procura(c: Comunidade): void {
    const x = naRede.get(c);
    if (x === undefined || x.timer !== null) return;
    const espera = Math.min(PROCURA_MAX_MS, PROCURA_MS * 2 ** x.vez++) * (0.8 + 0.4 * Math.random());
    x.timer = setTimeout(() => { x.timer = null; if (naRede.get(c) !== x || c.ordem.conectados.length > 0) return; swarm.procurar(c.topicoHex); procura(c); }, espera / vezes);
    x.timer.unref();
  }

  /** Uma conexão que não serve a nenhuma comunidade, conversa ou convite só ocupa lugar. */
  function serve(p: Ponta): boolean {
    if (performance.now() - p.desde < PACIENCIA_MS / vezes || p.pediu.size > 0 || p.conn.topicsHex.some((t) => quero.has(t))) return true;
    if (swarm.listPeers().includes(p.id) || runtime.temConversa(p.id)) return true;
    return [...p.em.keys()].some((c) => c.ds.members.get(p.id)?.state === 'active' || [...c.ordem.vizinhos].some((v) => v.mux === p.mux));
  }
  const varre = setInterval(() => { for (const p of [...pontas.values()]) if (!serve(p)) p.conn.close(); }, VARRE_MS / vezes);
  varre.unref();

  const ouvintes = {
    abriu: (c: Comunidade): void => { reve(c); },
    fechou: (c: Comunidade): void => { sai(c); },
    situacao: (c: Comunidade): void => { reve(c); },
    membros: (c: Comunidade): void => { blobs.reavaliar(c.communityId); },
    sala: (c: Comunidade, ids: readonly string[]): void => {
      const x = naRede.get(c);
      const outros = ids.filter((id) => id !== c.eu);
      swarm.naLinha(c.communityId, x !== undefined && outros.length > 0);
      if (x !== undefined) quer(c, x.motivos, 'sala', outros);
    },
  };
  comunidades.on('abriu', ouvintes.abriu).on('fechou', ouvintes.fechou).on('situacao', ouvintes.situacao).on('membros', ouvintes.membros).on('sala', ouvintes.sala);
  for (const c of comunidades.todas()) reve(c);

  const transporte: CommunityTransport = {
    flush: () => swarm.flush(),
    ipDoPar(peerKeyHex) {
      for (const p of pontas.values()) {
        const ip = p.id === peerKeyHex && p.conn.remoteAddress !== undefined ? soIp(p.conn.remoteAddress) : null;
        if (ip !== null) return ip;
      }
      return null;
    },
    mudouOFoco() { for (const c of naRede.keys()) cuida(c); },
    seekInviteTopic(topicHex, pergunta) {
      const antes = quero.has(topicHex);
      quero.set(topicHex, pergunta);
      if (!antes) swarm.join(topicHex, { topicHex, kind: 'invite', communityId: null }, { server: false, client: true });
      else if (pergunta) swarm.procurar(topicHex);
      // Quem recebe pode ser alguém com quem já há conexão.
      if (pergunta) for (const p of pontas.values()) liga(p);
    },
    releaseInviteTopic(topicHex) { if (quero.delete(topicHex) && !recebo.includes(topicHex)) swarm.leave(topicHex); },
    serveInviteTopics(topicsHex) {
      const antes = recebo;
      recebo = [...topicsHex];
      for (const t of antes) if (!recebo.includes(t) && !quero.has(t)) swarm.leave(t);
      for (const t of recebo) if (!antes.includes(t)) swarm.join(t, { topicHex: t, kind: 'invite', communityId: null }, { server: true, client: false });
      for (const p of pontas.values()) for (const t of recebo) recebePor(p, t);
    },
    onAdmissionChannel(cb) { aoCanal = cb; return () => { if (aoCanal === cb) aoCanal = null; }; },
    connectionCount: () => pontas.size,
    async stop() {
      if (parada) return;
      parada = true;
      clearInterval(varre);
      if (chamando !== null) clearInterval(chamando);
      soltaConexoes();
      soltaTopicos();
      comunidades.off('abriu', ouvintes.abriu).off('fechou', ouvintes.fechou).off('situacao', ouvintes.situacao).off('membros', ouvintes.membros).off('sala', ouvintes.sala);
      for (const c of [...naRede.keys()]) sai(c);
      for (const t of [...quero.keys(), ...recebo]) swarm.leave(t);
      quero.clear();
      recebo = [];
      for (const p of pontas.values()) blobs.forgetMux(p.mux);
      pontas.clear();
      await backend.destroy();
    },
  };
  runtime.attachTransport(transporte);
  return transporte;
}
