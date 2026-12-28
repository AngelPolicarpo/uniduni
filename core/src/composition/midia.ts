// Por onde duas pessoas se falam: o que este computador oferece às outras, e o que usa delas.
//
// Voz, câmera e tela vão direto de um computador ao outro (§17.2). Quando esse caminho não abre, vão pela conexão que a
// comunidade ou a conversa já mantém entre os dois (`tunelDeMidia.ts`). E, se nem ela existe, por alguém ligado aos
// dois: quem está na mesma sala, ou quem escolheu ajudar mesmo fora dela (§17.7). Ninguém é nomeado para isso, e as duas
// pontas chegam sozinhas aos mesmos nomes, porque os põem na mesma ordem.
//
// **O que cada um dá.** O que passa por aqui numa chamada minha é a minha própria mídia. O que passa entre duas outras
// pessoas é favor: vai com taxa por ligação e com um tanto por dia, e quem escolheu não ajudar não passa nada.
//
// **Quem entra.** A credencial é feita com um segredo que todos da comunidade sabem, e isso basta: o servidor exige que
// ela seja da chave que o caminho já provou (a da conexão, ou a deste computador em loopback), e que essa pessoa esteja
// na sala agora. Sair, ou ser tirado, fecha o caminho.

import type { SwarmConnection } from '../l0/swarm/ports.ts';
import type { MediaSocketTap, NatObservation } from '../l0/swarm/ports.ts';
import { resumoDe } from '../l1/ordem/corte.ts';
import { Cota } from '../l2/relay/index.ts';
import { issueTurnCredential, type TurnCredential } from '../l2/relay/stunTurn.ts';
import type { Comunidade } from './comunidade.ts';
import { MediaHost, type EnderecosObservadosPort, type EscopoDeMidia, type IceServer, type Repasse } from './media.ts';
import { criarTunelDeMidia } from './tunelDeMidia.ts';
import { abrirPortaDeTurnLocal, type PortaDeTurnLocal } from './turnLocal.ts';

const DIA = 86_400_000;
/** Quanto se espera a resposta de alguém antes de seguir sem ela: a chamada está começando. */
const PERGUNTA_MS = 600;
/** A pessoa pode mudar de ideia no meio da chamada. */
const RESPOSTA_VALE_MS = { ajuda: 15_000, naoAjuda: 5_000 };
/** A quantas pessoas se pergunta por vez, quantas servem para descobrir o próprio endereço, e por quantas se passa. */
const PERGUNTAS = 5;
const DESCOBREM = 2;
const AJUDAM = 2;
/** O que muda junto é contado junto: uma ligação que troca por outra cai e volta no mesmo instante. */
const JUNTA_MS = 50;
const NINGUEM: ReadonlySet<string> = new Set();

type Resposta = { readonly stun: string | null; readonly ajuda: boolean };
/** O que a outra ponta de uma conversa direta oferece, como ela disse. */
export type OfertaDeMidia = { readonly stun: string | null; readonly turn: TurnCredential | null };
const SEM_RESPOSTA: Resposta = { stun: null, ajuda: false };

/** Quando este computador leva a chamada entre duas outras pessoas: nas salas em que estou, em qualquer uma, ou nunca. */
export const AJUDAS = ['sala', 'sempre', 'nunca'] as const;
export type Ajuda = (typeof AJUDAS)[number];

export type OpcoesDaMidia = {
  readonly swarm: {
    onConexao(l: (conn: SwarmConnection) => void): () => void;
    /** Há sinais de que a conexão com esta pessoa já acabou: sem sinal de vida, ela é fechada, e se faz outra. */
    conferir?(id: string): void;
    readonly backend: { mediaSocket?(): MediaSocketTap | null; natObservation?(): NatObservation | null } | null;
  };
  /** Quem sou eu, se já há identidade. */
  readonly eu: () => string | null;
  readonly stunDeTerceiros: () => readonly string[];
  readonly ajuda: () => Ajuda;
  /** Quem está invisível não se oferece: seria dizer que está aqui. */
  readonly visivel: () => boolean;
  readonly limites: {
    readonly allocTtlMs: number;
    readonly maxAllocsPerMember: number;
    /** De favor: quanto cada ligação passa, quanto se passa por dia, e quantas pessoas de salas em que não estou. */
    readonly rateKbps: number;
    readonly bytesPorDia: number;
    readonly pessoas: number;
  };
  readonly agora: () => number;
  /**
   * Alguém se ligou a este computador, ou se soltou dele, ou mudou quem está ligado a quem está na minha sala: no meio de uma
   * chamada, pode haver um caminho que antes não havia.
   */
  readonly aoMudarCaminhos?: (d: { readonly ligou: readonly string[]; readonly caiu: readonly string[] }) => void;
  /** Nos testes, quantas vezes mais rápido corre o que espera. */
  readonly vezes?: number;
};

export class Midia {
  readonly #o: OpcoesDaMidia;
  readonly #vezes: number;
  readonly tunel: ReturnType<typeof criarTunelDeMidia>;
  readonly #comunidades = new Map<string, { readonly c: Comunidade; readonly solta: () => void }>();
  /** Os escopos ficam aqui e não só no serviço: ele pode nascer depois, quando a rede liga a socket. */
  readonly #escopos = new Map<string, EscopoDeMidia>();
  #host: MediaHost | null = null;
  #enderecos: EnderecosObservadosPort | null = null;
  /** Uma porta em loopback por computador que me serve, aberta quando se precisa dela. */
  readonly #portas = new Map<string, Promise<PortaDeTurnLocal>>();
  readonly #abertas = new Map<string, PortaDeTurnLocal>();
  readonly #respostas = new Map<string, { readonly r: Promise<Resposta>; ate: number }>();
  readonly #salas = new Map<string, Comunidade>();
  /** Com quem estou, por comunidade: quem some daqui perde o que tinha aberto neste computador. */
  readonly #comigo = new Map<string, { readonly sessionId: string; readonly ids: ReadonlySet<string> }>();
  readonly #cota: Cota;
  readonly #mudou = new Map<string, boolean>();
  #conta: NodeJS.Timeout | null = null;
  #fechada = false;

  constructor(o: OpcoesDaMidia) {
    this.#o = o;
    this.#vezes = o.vezes ?? 1;
    this.#cota = new Cota(o.limites);
    this.tunel = criarTunelDeMidia(o.swarm);
    this.tunel.aoChegarDeQuemServe((chave, cliente, d) => this.#abertas.get(chave)?.responder(cliente, d));
    this.tunel.aoMudar((chave, ligado) => {
      if (ligado) this.#abertas.get(chave)?.voltou();
      this.#mudou.set(chave, ligado);
      this.#contaOsCaminhos();
    });
  }
  #contaOsCaminhos(): void {
    if (this.#fechada) return;
    this.#conta ??= setTimeout(() => {
      this.#conta = null;
      const [ligou, caiu] = [true, false].map((qual) => [...this.#mudou].filter(([, v]) => v === qual).map(([id]) => id)) as [string[], string[]];
      this.#mudou.clear();
      this.#o.aoMudarCaminhos?.({ ligou, caiu });
    }, JUNTA_MS).unref();
  }

  // ── O serviço ─────────────────────────────────────────────────────────────────────────

  get host(): MediaHost | null { return this.#host; }
  /** Nasce quando há algo a servir e a rede já ligou a socket. `null`: ainda não ligou. */
  garantir(): MediaHost | null {
    if (this.#host !== null || this.#fechada) return this.#host;
    const tap = this.#o.swarm.backend?.mediaSocket?.() ?? null;
    if (tap === null) return null;
    const { limites } = this.#o;
    this.#host = new MediaHost(tap, 'uniduni', {
      tunel: this.tunel, chaveLocal: this.#o.eu, repasse: this.#repasse(),
      allocTtlMs: limites.allocTtlMs, maxAllocsPerMember: limites.maxAllocsPerMember,
      ...(this.#enderecos === null ? {} : { enderecos: this.#enderecos }),
    });
    for (const e of this.#escopos.values()) this.#host.registrar(e);
    return this.#host;
  }
  ligarEnderecos(p: EnderecosObservadosPort): void { this.#enderecos = p; this.#host?.ligarEnderecos(p); }
  registrar(e: EscopoDeMidia): void { this.#escopos.set(e.escopo, e); this.garantir()?.registrar(e); }
  esquecer(escopo: string): void { this.#escopos.delete(escopo); this.#host?.esquecer(escopo); }

  /**
   * A entrada `turn:` que leva o renderer DESTE computador ao de `servidor`. Ele pede sempre em loopback: a porta é a
   * daqui quando quem serve sou eu, e senão uma que leva tudo pela conexão com quem serve.
   */
  async entradaDeTurn(servidor: string, cred: TurnCredential): Promise<IceServer | null> {
    if (this.#fechada) return null;
    let porta: number;
    if (servidor === this.#o.eu()) {
      const host = this.garantir();
      if (host === null) return null;
      porta = await host.entradaLocal();
    } else {
      let p = this.#portas.get(servidor);
      if (p === undefined) {
        p = abrirPortaDeTurnLocal({ encaminhar: (cliente, d) => this.tunel.paraQuemServe(servidor, cliente, d) }).then((x) => {
          if (this.#fechada) x.close(); else this.#abertas.set(servidor, x);
          return x;
        });
        p.catch(() => this.#portas.delete(servidor));
        this.#portas.set(servidor, p);
      }
      porta = (await p).porta;
    }
    return { urls: `turn:127.0.0.1:${porta}?transport=udp`, username: cred.username, credential: cred.password };
  }

  // ── As salas das comunidades ──────────────────────────────────────────────────────────

  abriu(c: Comunidade): void {
    this.fechou(c.communityId);
    const atende = c.viva.atende((autor, q) => this.#respondo(c, autor, q));
    const ligacoes = (): void => { if (this.#comigo.has(c.communityId)) this.#contaOsCaminhos(); };
    c.viva.on('ligacoes', ligacoes);
    this.#comunidades.set(c.communityId, { c, solta: () => { atende(); c.viva.off('ligacoes', ligacoes); } });
    this.registrar({ escopo: c.communityId, turnSecret: segredoDe(c), participantKeys: (s) => this.#quemSirvo(c, s) });
    this.#oferece(c);
  }
  /** A escolha da pessoa mudou, ou ela passou a se mostrar, ou a se esconder. */
  mudouAAjuda(): void { for (const { c } of this.#comunidades.values()) this.#oferece(c); }
  #oferece(c: Comunidade): void { if (this.#o.ajuda() === 'sempre' && this.#o.visivel()) c.viva.diz('ajuda', {}); else c.viva.cala('ajuda'); }
  fechou(communityId: string): void {
    const x = this.#comunidades.get(communityId);
    if (x === undefined) return;
    x.solta();
    this.#comunidades.delete(communityId);
    this.mudouASala(x.c, []);
    this.esquecer(communityId);
    for (const [s, c] of this.#salas) if (c === x.c) this.#salas.delete(s);
    for (const k of this.#respostas.keys()) if (k.startsWith(communityId)) this.#respostas.delete(k);
  }
  /** Quem saiu da minha sala, ou dela foi tirado, não passa mais nada por aqui. */
  mudouASala(c: Comunidade, ids: readonly string[]): void {
    const antes = this.#comigo.get(c.communityId);
    const agora = ids.length === 0 ? null : c.sala.atual;
    const com: ReadonlySet<string> = agora === null ? NINGUEM : new Set(ids);
    if (agora === null) this.#comigo.delete(c.communityId); else this.#comigo.set(c.communityId, { sessionId: agora.sessionId, ids: com });
    if (antes !== undefined) {
      const fica = antes.sessionId === agora?.sessionId ? com : this.#ajudoDeFora() ? c.sala.naSessao(antes.sessionId) : NINGUEM;
      for (const id of antes.ids) if (!fica.has(id)) this.#host?.revogar(id, antes.sessionId);
    }
    if (agora === null) return;
    // Quem acabou de chegar vai ser chamado já: a pergunta sai antes de a tela pedir. O que respondeu de fora da sala não vale
    // mais, e quem não achava caminho até outra pessoa pode passar a achar por ela.
    const jaEstava = antes?.sessionId === agora.sessionId;
    for (const id of ids) {
      if (antes?.ids.has(id) === true || !c.viva.ligados.includes(id)) continue;
      this.#respostas.delete(nomeDaResposta(c, id, agora.sessionId));
      void this.#pergunta(c, id, agora.sessionId).then((r) => { if (r.ajuda && jaEstava) this.#contaOsCaminhos(); });
    }
  }

  #minha(c: Comunidade, sessionId: string): boolean { return c.sala.atual?.sessionId === sessionId; }
  #ajudoDeFora(): boolean { return this.#o.ajuda() === 'sempre' && !this.#cota.acabou(performance.now()); }
  #quemSirvo(c: Comunidade, sessionId: string): ReadonlySet<string> {
    if (!this.#minha(c, sessionId) && !this.#ajudoDeFora()) return NINGUEM;
    const ids = c.sala.naSessao(sessionId);
    if (ids.size > 0) this.#salas.set(sessionId, c);
    return ids;
  }
  #daSala(sessionId: string): Comunidade | null {
    const c = this.#salas.get(sessionId);
    return c !== undefined && this.#comunidades.get(c.communityId)?.c === c ? c : null;
  }

  #repasse(): Repasse {
    const { limites } = this.#o;
    return {
      rateKbps: limites.rateKbps,
      aceita: (s, k) => {
        const c = this.#daSala(s);
        // Quem está na minha sala vem falar comigo. E uma conversa direta só tem as duas pontas.
        if (c === null || this.#minha(c, s)) return 'casa';
        return this.#ajudoDeFora() && this.#cota.entra(k, performance.now()) ? 'favor' : null;
      },
      solta: (k) => { this.#cota.sai(k); },
      passou: (s, n) => {
        const c = this.#daSala(s);
        if (c === null) return true;
        const ajuda = this.#o.ajuda();
        const agora = performance.now();
        if (ajuda === 'nunca' || (ajuda === 'sala' && !this.#minha(c, s)) || this.#cota.acabou(agora)) return false;
        this.#cota.passou(n, agora);
        return true;
      },
    };
  }

  // ── Por onde chegar a alguém ──────────────────────────────────────────────────────────

  /**
   * O que o motor de voz usa para se ligar a esta pessoa da minha sala, agora. `null`: ela não está nela.
   *
   * `semCaminho`: a ligação com ela caiu. A conexão direta que se vê daqui pode já não existir, e o outro lado sabe disso ou
   * não: com quem pode ajudar também na lista, os dois têm ao menos um computador em comum. E a conexão é conferida, porque
   * por ela vão também os recados com que os dois combinam o outro caminho.
   *
   * O computador dela vai sempre: o que se pede a ele espera aqui a conexão chegar, e vale no instante em que ela chega.
   */
  async para(c: Comunidade, par: string, semCaminho = false): Promise<readonly IceServer[] | null> {
    const sala = c.sala.atual;
    if (sala === null || par === c.eu || !c.sala.naSessao(sala.sessionId).has(par)) return null;
    const { sessionId } = sala;
    const direto = this.tunel.conectado(par);
    if (semCaminho && direto) { c.viva.duvida(par); this.#o.swarm.conferir?.(par); }
    const podem = direto && !semCaminho ? [] : this.#quemPodeAjudar(c, sessionId, par);
    const ligados = c.viva.ligados.filter((id) => id !== par).sort((a, b) => Number(c.sala.naSessao(sessionId).has(b)) - Number(c.sala.naSessao(sessionId).has(a)));
    // De quem perdeu a ligação não se espera resposta: ela atrasaria a procura por outro caminho.
    const quem = [...new Set([...(!semCaminho && c.viva.ligados.includes(par) ? [par] : []), ...podem, ...ligados])].slice(0, PERGUNTAS);
    const disseram = new Map(await Promise.all(quem.map(async (id) => [id, await this.#pergunta(c, id, sessionId)] as const)));
    if (c.sala.atual?.sessionId !== sessionId) return null;
    const stun = [...new Set(quem.map((id) => disseram.get(id)!.stun).filter((s) => s !== null))].slice(0, DESCOBREM);
    const ajudam = podem.filter((id) => disseram.get(id)?.ajuda === true).slice(0, AJUDAM);
    // O nome da credencial vale para o dia todo, e a folga cobre o relógio de quem o tem errado.
    const cred = issueTurnCredential(segredoDe(c), sessionId, Buffer.from(c.eu, 'hex'), Math.ceil(this.#o.agora() / DIA) * DIA + 30 * DIA);
    const turn = await Promise.all([c.eu, par, ...ajudam].map(async (id): Promise<IceServer | null> => {
      const e = await this.entradaDeTurn(id, cred).catch(() => null);
      if (e === null || id === c.eu || (id === par && direto)) return e;
      return id === par ? { ...e, espera: true } : { ...e, ajuda: id };
    }));
    return [
      ...stun.map((s) => ({ urls: `stun:${s}` })),
      ...turn.filter((e) => e !== null),
      ...this.#deFora(),
    ];
  }
  /**
   * O mesmo, numa conversa direta. Só há as duas pontas: o que cada uma oferece vai no aviso de que está na chamada, e
   * cada uma emite a credencial com que se usa o computador dela.
   */
  async paraQuemConversa(par: string, minha: TurnCredential, dela: OfertaDeMidia | null, semCaminho = false): Promise<readonly IceServer[]> {
    if (semCaminho) this.#o.swarm.conferir?.(par);
    const eu = this.#o.eu();
    const turn = await Promise.all([
      eu === null ? null : this.entradaDeTurn(eu, minha).catch(() => null),
      dela === null || dela.turn === null ? null : this.entradaDeTurn(par, dela.turn).catch(() => null),
    ]);
    const stun = this.#enderecoDe(par, dela?.stun);
    return [...(stun === null ? [] : [{ urls: `stun:${stun}` }]), ...turn.filter((e) => e !== null), ...this.#deFora()];
  }
  /** Onde este computador responde a quem quer descobrir o próprio endereço. `null`: ninguém chega a ele de fora. */
  ofereco(): string | null {
    return this.#o.swarm.backend?.natObservation?.()?.firewalled === false ? (this.garantir()?.stun() ?? null) : null;
  }
  #deFora(): IceServer[] { return this.#o.stunDeTerceiros().map((urls) => ({ urls, terceiro: true })); }

  /** Quem está ligado aos dois e pode servir esta sala, na ordem em que o outro lado também os põe. */
  #quemPodeAjudar(c: Comunidade, sessionId: string, par: string): string[] {
    const naSala = c.sala.naSessao(sessionId);
    const serve = (id: string): boolean => naSala.has(id) || c.viva.um('ajuda', id) !== null;
    const dois = [c.eu, par].sort().map((id) => Buffer.from(id, 'hex'));
    const vez = (id: string): string => resumoDe('ajuda/1', c.key, Buffer.from(sessionId, 'hex'), ...dois, Buffer.from(id, 'hex')).toString('hex');
    return c.viva.entre(par).filter((id) => serve(id) && this.tunel.conectado(id)).map((id) => [vez(id), id] as const).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, id]) => id);
  }
  #pergunta(c: Comunidade, id: string, sessionId: string): Promise<Resposta> {
    const nome = nomeDaResposta(c, id, sessionId);
    const agora = performance.now();
    const ja = this.#respostas.get(nome);
    if (ja !== undefined && ja.ate > agora) return ja.r;
    for (const [k, x] of this.#respostas) if (x.ate <= agora) this.#respostas.delete(k);
    const r = c.viva.pede(id, { midia: 1, sala: sessionId }, PERGUNTA_MS).then((v: unknown): Resposta => {
      // Quem não respondeu a tempo é perguntado de novo na próxima vez.
      if (typeof v !== 'object' || v === null) { this.#respostas.delete(nome); return SEM_RESPOSTA; }
      const { s, ajuda } = v as Record<string, unknown>;
      if (ajuda !== true) x.ate = Math.min(x.ate, performance.now() + RESPOSTA_VALE_MS.naoAjuda / this.#vezes);
      return { stun: this.#enderecoDe(id, s), ajuda: ajuda === true };
    });
    const x = { r, ate: agora + RESPOSTA_VALE_MS.ajuda / this.#vezes };
    this.#respostas.set(nome, x);
    return r;
  }
  /** Só vale um endereço da própria pessoa: ninguém manda este computador bater na porta de outro. */
  #enderecoDe(id: string, s: unknown): string | null {
    if (typeof s !== 'string') return null;
    const m = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(s);
    return m !== null && Number(m[2]) > 0 && Number(m[2]) < 65_536 && this.#enderecos?.ipDoPar(id) === m[1] ? s : null;
  }
  #respondo(c: Comunidade, autor: string, q: { midia?: unknown; sala?: unknown }): object | null {
    if (q.midia !== 1 || typeof q.sala !== 'string') return null;
    return {
      s: this.ofereco(),
      ajuda: this.#quemSirvo(c, q.sala).has(autor) && this.#o.ajuda() !== 'nunca' && !this.#cota.acabou(performance.now()),
    };
  }

  // ── O tempo, e o fim ──────────────────────────────────────────────────────────────────

  /** De tempos em tempos: fecha o que venceu e o que é de quem já saiu. */
  varre(): void { this.#host?.sweep(); }
  fecha(): void {
    if (this.#fechada) return;
    this.#fechada = true;
    if (this.#conta !== null) clearTimeout(this.#conta);
    for (const x of this.#comunidades.values()) x.solta();
    this.#comunidades.clear();
    this.#host?.close();
    this.#host = null;
    for (const p of this.#abertas.values()) p.close();
    this.#abertas.clear();
    this.#portas.clear();
    this.tunel.close();
  }
}

const nomeDaResposta = (c: Comunidade, id: string, sessionId: string): string => `${c.communityId}:${id}:${sessionId}`;
/** Todos da comunidade o sabem. O que o limita a quem está na sala é o servidor, que confere a chave de quem pede. */
const segredoDe = (c: Comunidade): Buffer => resumoDe('turn/1', c.key);
