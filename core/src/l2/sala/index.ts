// `sala` — L2. As salas de voz de uma comunidade: quem está em cada uma, e como, e a tela de quem apresenta.
//
// Ninguém manda na sala. Cada pessoa diz em que sala está e como (`viva`), e cada computador confere sozinho, pelas
// regras da comunidade, se ela pode: quem não pode não aparece, e ninguém se liga a essa pessoa. Só a vez na fila
// pede uma decisão única. Ela é de quem modera a sala, ou de quem está nela há mais tempo; quando essa pessoa sai, a
// próxima segue da última fila que viu.
import { randomBytes } from 'node:crypto';
import { CHANNEL_TYPE, SPEECH_MODE, type DecisionState } from '../../l1/fold/index.ts';
import { resumoDe } from '../../l1/ordem/index.ts';
import { authorizeOverTarget, memberHasChannelPermission, memberHasPermission, topRank } from '../../l1/permissions/index.ts';
import type { Fim, NomeDeClasse, Viva } from '../viva/index.ts';
import { ACOES_DA_FILA, ESCOLHAS_DA_FILA, FILA_VAZIA, anda, entra, escolhe, esperaNela, leFila, modera, sai, sobra, type AcaoDaFila, type EscolhaDaFila, type Fila } from './fila.ts';
import { MinhaTela, type Amostra, type Qualidade } from './tela.ts';

export { ACOES_DA_FILA, type AcaoDaFila } from './fila.ts';
export { QUALIDADES, ehQualidade, type Amostra, type Qualidade } from './tela.ts';

/** Quem some da sala sem se despedir continua nela por este tempo: a voz entre os dois pode ainda estar de pé. */
const GRACA_MS = 30_000;
/** Um sinal que chega antes de quem o mandou aparecer na sala espera por ele. */
const CEDO = { ms: 15_000, max: 64 };
/** De quanto em quanto se repete que ainda está falando, e quanto isso vale sem repetir. */
const FALA = { repete: 4_000, vale: 8_000 };
/** Quem modera só assume a fila depois deste tempo na sala: até lá, já ouviu a de quem a conduzia. */
const ASSUME_MS = 5_000;
/** Por quanto tempo quem acabou de entrar confere se não passou do limite, junto com outra pessoa. */
const CHEGANDO_MS = 10_000;
const OCUPACAO = { cada: 250, chaves: 5 };
const SAUDE_MS = 2_000;
const VEZ_PADRAO_S = 300;
/** Quem recebeu o pedido não é quem conduz a fila: pergunta-se a outro. */
const NAO_SOU_EU = 'E_NOT_CONDUCTING';

export type Participante = {
  readonly plateia?: { chat: boolean; reacoes: boolean };
  readonly keyHex: string; readonly muted: boolean; readonly deafened: boolean; readonly sharing: boolean; readonly cameraOn: boolean; readonly speaking: boolean;
  /** A sala não deixa esta pessoa falar agora: quem recebe não toca a voz dela, diga o app dela o que disser. */
  readonly semVez?: true;
  /** Só na minha linha: quem modera fechou o meu microfone, e eu posso abri-lo de novo. */
  readonly calado?: true;
  /** Sumiu há pouco: a voz pode continuar, mas dela não se tem notícia. */
  readonly semSinal?: true;
};
export type Nao = { readonly ok: false; readonly code: string };
export type Sim = { readonly ok: true };
export type EuNaSala = { readonly muted?: boolean; readonly deafened?: boolean; readonly cameraOn?: boolean; readonly speaking?: boolean };
export type Sinal = { readonly sdp?: string; readonly ice?: string };
export type FilaNaTela = {
  readonly channelId: string; readonly open: boolean; readonly paused: boolean; readonly items: Fila['itens'];
  readonly turn: (Omit<NonNullable<Fila['vez']>, 'inicio' | 'pausaEm'> & { durationMs: number; pausedRemainingMs?: number }) | null;
};
export type Captura = { readonly allowed: boolean; readonly audio: boolean; readonly reason?: 'gone' };

/** O que cada pessoa diz de si. */
type Dito = { readonly canal: string; readonly desde: number; readonly mudo: boolean; readonly surdo: boolean; readonly camera: boolean; readonly tela: string | null; readonly assiste: readonly string[] };
type Eu = {
  readonly canal: string; readonly desde: number; readonly chegando: number;
  /** Fechado por mim ou por quem modera. Só eu posso reabrir. */
  mudo: boolean; calado: boolean;
  surdo: boolean; camera: boolean; falando: boolean; repeteFala: number; musica: boolean;
  tela: MinhaTela | null; saudeEm: number; readonly assiste: Set<string>;
};

export type OpcoesDaSala = {
  readonly chave: Buffer;
  readonly communityId: string;
  readonly viva: Viva;
  readonly estado: () => DecisionState;
  readonly agora: () => number;
  readonly emite: (topico: string, dado: Record<string, unknown>) => void;
  /** Com quem estou na sala mudou: é com essas pessoas que convém ter ligação direta. */
  readonly aoMudar?: (ids: readonly string[]) => void;
  /** Só nos ensaios: tudo mais depressa. */
  readonly vezes?: number;
};

const SIM: Sim = { ok: true };
/** O que outro computador pode responder a um pedido meu. */
const RECUSAS = new Set(['E_SESSION_GONE', 'E_PERMISSION_DENIED', 'E_QUEUE_CLOSED', 'E_VALIDATION', 'E_CHANNEL_FULL']);
const nao = (code: string): Nao => ({ ok: false, code });
const TELA = /^[0-9a-f]{32}$/;

function le(v: any): Dito | null {
  if (typeof v !== 'object' || v === null || typeof v.canal !== 'string' || v.canal.length > 64 || !Number.isSafeInteger(v.desde)) return null;
  const tela = (x: unknown): x is string => typeof x === 'string' && TELA.test(x);
  return { canal: v.canal, desde: v.desde, mudo: v.mudo === true, surdo: v.surdo === true, camera: v.camera === true, tela: tela(v.tela) ? v.tela : null, assiste: Array.isArray(v.assiste) ? v.assiste.filter(tela).slice(0, 64) : [] };
}

/** Quem chegou antes vem antes; no mesmo instante, a chave decide igual para todos. */
const porChegada = (a: readonly [string, Dito], b: readonly [string, Dito]): number => a[1].desde - b[1].desde || (a[0] < b[0] ? -1 : 1);

export class Sala {
  readonly id: string;
  readonly #o: OpcoesDaSala;
  readonly #viva: Viva;
  readonly #vezes: number;
  #eu: Eu | null = null;
  /** Os outros da minha sala. */
  #comigo = new Map<string, Dito>();
  readonly #admitidos = new Map<string, number>();
  readonly #semSinal = new Map<string, { dito: Dito; ate: number }>();
  readonly #falando = new Map<string, number>();
  readonly #cedo = new Map<string, Array<{ sinal: Sinal; ate: number }>>();
  #telas = new Map<string, { quem: string; assistem: string[] }>();
  #fila: Fila = FILA_VAZIA;
  /** Quem disse a fila que vale agora. */
  #filaDeQuem = '';
  #queroVez = false;
  #conduzo = false;
  readonly #pedidos = new Map<string, Nao | Sim>();
  readonly #ocupacoes = new Map<string, { dita: string; em: number }>();
  readonly #lidos = new WeakMap<object, { d: Dito | null }>();
  readonly #sessoes = new Map<string, string>();
  #rosterDito = '';
  #filaDita = '';
  #pessoas = '';
  #revendo = false;
  #relogio: NodeJS.Timeout | null = null;
  #quando = Infinity;
  #fechada = false;
  readonly #solta: () => void;

  constructor(o: OpcoesDaSala) {
    this.#o = o;
    this.#viva = o.viva;
    this.#vezes = o.vezes ?? 1;
    this.id = o.viva.id;
    const recado = (k: NomeDeClasse, autor: string, corpo: unknown, fim?: Fim): void => { this.#ouve(k, autor, corpo, fim); };
    const dirigido = (k: NomeDeClasse, autor: string, corpo: any): void => { this.#ouveDirigido(k, autor, corpo); };
    this.#viva.on('recado', recado);
    this.#viva.on('dirigido', dirigido);
    const solta = this.#viva.atende((autor, q) => this.#atende(autor, q));
    this.#solta = () => { this.#viva.off('recado', recado); this.#viva.off('dirigido', dirigido); solta(); };
  }

  // ── Quem pode ─────────────────────────────────────────────────────────────────────────

  #porQueNao(canal: string, id: string): string | null {
    const ds = this.#o.estado();
    if (!ds.community.exists) return 'E_NOT_FOUND';
    if (ds.community.endedAt !== undefined) return 'E_COMMUNITY_ENDED';
    const c = ds.channels.get(canal);
    if (c === undefined || c.deletedAt !== undefined) return 'E_CHANNEL_NOT_FOUND';
    if (c.type !== CHANNEL_TYPE.voice) return 'E_CHANNEL_NOT_VOICE';
    const m = ds.members.get(id);
    if (m === undefined || m.state === 'left') return 'E_NOT_MEMBER';
    if (m.state === 'banned') return 'E_BANNED';
    if (m.timeoutUntil !== undefined && m.timeoutUntil > this.#o.agora()) return 'E_TIMED_OUT';
    return memberHasChannelPermission(ds, id, canal, 'voice_speak') ? null : 'E_PERMISSION_DENIED';
  }
  #podeFalar(canal: string, id: string): boolean {
    const ds = this.#o.estado();
    if (ds.members.get(id)?.roomVoiceMuted) return false;
    switch (ds.channels.get(canal)?.speechMode) {
      case SPEECH_MODE.admins: return memberHasChannelPermission(ds, id, canal, 'voice_mute_others');
      case SPEECH_MODE.queue: return this.#fila.vez?.keyHex === id;
      default: return true;
    }
  }
  /** O `id` da tela que esta pessoa apresenta, se pode. */
  #telaDe(id: string, d: Dito): string | null {
    return d.tela !== null && memberHasChannelPermission(this.#o.estado(), id, d.canal, 'voice_share_screen') ? this.#idDaTela(id, d.tela) : null;
  }
  #idDaTela(id: string, sorteio: string): string { return resumoDe('tela/1', this.#o.chave, Buffer.from(id, 'hex'), Buffer.from(sorteio, 'hex')).toString('hex', 0, 16); }

  // ── Quem está ─────────────────────────────────────────────────────────────────────────

  /** A sala de um canal tem sempre o mesmo nome, em todos os computadores. */
  sessaoDe(canal: string): string {
    let s = this.#sessoes.get(canal);
    if (s === undefined) this.#sessoes.set(canal, (s = resumoDe('sala/1', this.#o.chave, Buffer.from(canal, 'utf8')).toString('hex', 0, 16)));
    return s;
  }
  get atual(): { readonly channelId: string; readonly sessionId: string } | null { return this.#eu === null ? null : { channelId: this.#eu.canal, sessionId: this.sessaoDe(this.#eu.canal) }; }

  #dito(e: Eu): Dito { return { canal: e.canal, desde: e.desde, mudo: e.mudo || e.calado, surdo: e.surdo, camera: e.camera, tela: e.tela?.sorteio ?? null, assiste: [...e.assiste] }; }
  /** Todas as salas com alguém, do que se sabe e do que as regras deixam. */
  #salas(): Map<string, Array<[string, Dito]>> {
    const todos = new Map<string, Dito>();
    for (const [id, x] of this.#semSinal) todos.set(id, x.dito);
    for (const [id, corpo] of this.#viva.de('sala')) {
      if (typeof corpo !== 'object' || corpo === null) continue;
      let l = this.#lidos.get(corpo);
      if (l === undefined) this.#lidos.set(corpo, (l = { d: le(corpo) }));
      if (l.d !== null) todos.set(id, l.d);
    }
    todos.delete(this.id);
    if (this.#eu !== null) todos.set(this.id, this.#dito(this.#eu));
    const salas = new Map<string, Array<[string, Dito]>>();
    for (const [id, d] of todos) {
      if (this.#porQueNao(d.canal, id) !== null) continue;
      const v = salas.get(d.canal);
      if (v === undefined) salas.set(d.canal, [[id, d]]); else v.push([id, d]);
    }
    for (const v of salas.values()) v.sort(porChegada);
    return salas;
  }
  /** Quem está em cada sala, para quem olha de fora. */
  ocupacao(): Map<string, string[]> { return new Map([...this.#salas()].map(([canal, v]) => [canal, v.map(([id]) => id)])); }
  /** As pessoas de uma sala pelo nome dela, esteja eu lá ou não. */
  naSessao(sessionId: string): ReadonlySet<string> {
    this.#emDia();
    const e = this.#eu;
    if (e !== null && this.sessaoDe(e.canal) === sessionId) return new Set([this.id, ...this.#comigo.keys()]);
    for (const [canal, v] of this.#salas()) if (this.sessaoDe(canal) === sessionId) return new Set(v.map(([id]) => id));
    return new Set();
  }

  #participantes(): Participante[] {
    const e = this.#eu;
    if (e === null) return [];
    const agora = performance.now();
    const de = (id: string, d: Dito, falando: boolean): Participante => {
      const pode = this.#podeFalar(d.canal, id);
      const muted = d.mudo || !pode;
      return {
        // Cada receptor consulta as regras locais antes de aceitar a participação no chat da chamada.
        ...(this.#emFila(d.canal) ? { plateia: {
          chat: memberHasChannelPermission(this.#o.estado(), id, d.canal, 'send_messages'),
          reacoes: memberHasChannelPermission(this.#o.estado(), id, d.canal, 'add_reactions'),
        } } : {}),
        keyHex: id, muted, deafened: d.surdo, sharing: this.#telaDe(id, d) !== null, cameraOn: d.camera, speaking: falando && !muted,
        ...(pode ? {} : { semVez: true as const }), ...(id === this.id && e.calado ? { calado: true as const } : {}), ...(this.#semSinal.has(id) ? { semSinal: true as const } : {}),
      };
    };
    return [de(this.id, this.#dito(e), e.falando), ...[...this.#comigo].map(([id, d]) => de(id, d, (this.#falando.get(id) ?? 0) > agora))].sort((a, b) => (a.keyHex < b.keyHex ? -1 : 1));
  }

  // ── Rever ─────────────────────────────────────────────────────────────────────────────

  #ouve(k: NomeDeClasse, autor: string, corpo: unknown, fim: Fim | undefined): void {
    if (autor === this.id || (k !== 'sala' && k !== 'fila')) return;
    if (k === 'sala') {
      const d = this.#comigo.get(autor);
      if (corpo === null && fim === 'venceu' && d !== undefined) this.#semSinal.set(autor, { dito: d, ate: performance.now() + GRACA_MS / this.#vezes });
      else this.#semSinal.delete(autor);
    }
    this.#reveLogo();
  }
  #reveLogo(): void {
    if (this.#revendo || this.#fechada) return;
    this.#revendo = true;
    setImmediate(() => { if (this.#revendo) this.reve(); });
  }
  /** Uma rajada é contada uma vez só. Quem decide pela lista agora não pode usar a de antes: quem acabou de chegar já pergunta. */
  #emDia(): void { if (this.#revendo) this.reve(); }
  /** Refaz tudo do que se sabe agora e conta o que mudou. Também quando as regras da comunidade mudam. */
  reve(): void {
    this.#revendo = false;
    if (this.#fechada) return;
    const e = this.#eu;
    if (e !== null) { const motivo = this.#porQueNao(e.canal, this.id); if (motivo !== null) { this.#cai(motivo); return; } }
    const agora = performance.now();
    for (const [id, x] of this.#semSinal) if (x.ate <= agora) this.#semSinal.delete(id); else this.#agenda(x.ate);
    const salas = this.#salas();
    if (e !== null) {
      if (!this.#quemFica(e, salas.get(e.canal) ?? [])) return;
      this.#conduz(e);
      this.#reveTelas(e);
      this.#contaSala();
    }
    this.#contaOcupacao(salas);
  }
  /** `false`: a sala encheu junto comigo, e quem sobra sou eu. */
  #quemFica(e: Eu, aqui: ReadonlyArray<readonly [string, Dito]>): boolean {
    const ds = this.#o.estado();
    const limite = ds.channels.get(e.canal)?.maxParticipants ?? Infinity;
    const passa = (id: string): boolean => memberHasPermission(ds, id, 'manage_channels');
    const com = new Map<string, Dito>();
    let n = 0;
    for (const [id, d] of aqui) {
      if (id === this.id) {
        if (n >= limite && performance.now() < e.chegando && !passa(id)) { this.#cai('E_CHANNEL_FULL'); return false; }
      } else {
        // Baixar o limite não tira ninguém. Quem chega depois de cheia não entra para quem já estava.
        if (n >= limite && d.desde > e.desde && this.#admitidos.get(id) !== d.desde && !passa(id)) continue;
        this.#admitidos.set(id, d.desde);
        com.set(id, d);
      }
      n++;
    }
    this.#comigo = com;
    for (const id of this.#admitidos.keys()) if (!com.has(id)) this.#admitidos.delete(id);
    for (const id of this.#falando.keys()) if (!com.has(id)) this.#falando.delete(id);
    for (const id of [...this.#cedo.keys()]) if (com.has(id)) this.#entregaCedo(id);
    const pessoas = [...com.keys()].sort().join();
    if (pessoas !== this.#pessoas) { this.#pessoas = pessoas; this.#o.aoMudar?.([...com.keys()]); if (e.falando) this.#dizFala(e); }
    return true;
  }
  #contaOcupacao(salas: ReadonlyMap<string, ReadonlyArray<readonly [string, Dito]>>): void {
    const agora = performance.now();
    for (const canal of new Set([...salas.keys(), ...this.#ocupacoes.keys()])) {
      const ids = (salas.get(canal) ?? []).map(([id]) => id);
      const dita = ids.join();
      const antes = this.#ocupacoes.get(canal);
      if ((antes?.dita ?? '') === dita) { if (dita === '' && antes !== undefined && agora - antes.em > OCUPACAO.cada) this.#ocupacoes.delete(canal); continue; }
      const pode = (antes?.em ?? -Infinity) + OCUPACAO.cada / this.#vezes;
      if (pode > agora) { this.#agenda(pode); continue; }
      this.#ocupacoes.set(canal, { dita, em: agora });
      this.#emite('voice.occupancyChanged', { channelId: canal, count: ids.length, firstKeys: ids.slice(0, OCUPACAO.chaves) });
    }
  }
  #contaSala(): void {
    const e = this.#eu;
    if (e === null) return;
    const participants = this.#participantes();
    const dito = JSON.stringify(participants);
    if (dito === this.#rosterDito) return;
    this.#rosterDito = dito;
    this.#emite('voice.roster', { sessionId: this.sessaoDe(e.canal), channelId: e.canal, participants });
  }
  #emite(topico: string, dado: Record<string, unknown>): void { this.#o.emite(topico, { communityId: this.#o.communityId, ...dado }); }

  // ── Entrar, sair, dizer de si ─────────────────────────────────────────────────────────

  entra(canal: string, como: EuNaSala = {}): Nao | (Sim & { readonly sessionId: string; readonly channelId: string; readonly roster: readonly Participante[] }) {
    const motivo = this.#porQueNao(canal, this.id);
    if (motivo !== null) return nao(motivo);
    if (this.#eu?.canal === canal) this.#recomeca(this.#eu, como);
    else {
      const ds = this.#o.estado();
      const limite = ds.channels.get(canal)?.maxParticipants;
      if (limite !== undefined && (this.#salas().get(canal)?.length ?? 0) >= limite && !memberHasPermission(ds, this.id, 'manage_channels')) return nao('E_CHANNEL_FULL');
      this.#larga();
      this.#eu = {
        canal, desde: Math.floor(this.#o.agora()), chegando: performance.now() + CHEGANDO_MS / this.#vezes,
        mudo: como.muted === true, calado: false, surdo: como.deafened === true, camera: false, falando: false, repeteFala: 0, musica: false, tela: null, saudeEm: 0, assiste: new Set(),
      };
      this.#diz(this.#eu);
      if (!this.#quemFica(this.#eu, this.#salas().get(canal) ?? [])) return nao('E_CHANNEL_FULL');
      this.#reveLogo();
    }
    return { ok: true, sessionId: this.sessaoDe(canal), channelId: canal, roster: this.#participantes() };
  }
  /**
   * A tela entra de novo na sala em que já está: a chamada dela recomeçou do zero. O lugar é o mesmo, e a vez na fila
   * também. O que ela mostrava acabou, e tudo o que há na sala é contado outra vez, porque ela já não sabe de nada.
   */
  #recomeca(e: Eu, como: EuNaSala): void {
    e.mudo = como.muted === true;
    e.surdo = como.deafened === true;
    e.camera = e.musica = false;
    e.tela = null;
    e.assiste.clear();
    if (e.falando) { e.falando = false; this.#dizFala(e); }
    this.#telas = new Map();
    this.#rosterDito = this.#filaDita = '';
    this.#diz(e);
    this.#reveLogo();
  }
  sai(): void {
    if (this.#eu === null) return;
    this.#larga();
    this.#viva.cala('sala');
    this.reve();
  }
  #diz(e: Eu): void {
    const d = this.#dito(e);
    this.#viva.diz('sala', {
      canal: d.canal, desde: d.desde, ...(d.mudo ? { mudo: true } : {}), ...(d.surdo ? { surdo: true } : {}), ...(d.camera ? { camera: true } : {}),
      ...(d.tela === null ? {} : { tela: d.tela }), ...(d.assiste.length === 0 ? {} : { assiste: d.assiste }),
    });
  }
  /** Deixo a sala deste lado; quem chama avisa os outros. */
  #larga(): void {
    if (this.#eu === null) return;
    this.#eu = null;
    for (const [id, t] of this.#telas) this.#emite('share.stopped', { sessionId: id, presenterKey: t.quem, channelId: null });
    this.#telas = new Map();
    this.#comigo = new Map();
    for (const m of [this.#admitidos, this.#semSinal, this.#falando, this.#cedo, this.#pedidos]) m.clear();
    if (this.#conduzo) { this.#conduzo = false; this.#viva.cala('fila'); }
    this.#fila = FILA_VAZIA;
    this.#queroVez = false;
    this.#rosterDito = this.#filaDita = this.#filaDeQuem = this.#pessoas = '';
    this.#o.aoMudar?.([]);
  }
  /** Deixei de poder estar aqui, sem ter pedido para sair. O código é o mesmo que uma entrada receberia agora. */
  #cai(code: string): void {
    const sessionId = this.sessaoDe(this.#eu!.canal);
    this.sai();
    this.#emite('voice.revoked', { sessionId, code });
  }

  eu(p: EuNaSala): Nao | Sim {
    const e = this.#eu;
    if (e === null) return nao('E_SESSION_GONE');
    const antes = JSON.stringify(this.#dito(e));
    // Quem foi calado por quem modera pode abrir de novo; se não é a vez dela, a sala continua sem ouvi-la.
    if (p.muted !== undefined) { e.mudo = p.muted; if (!p.muted) e.calado = false; }
    if (p.deafened !== undefined) e.surdo = p.deafened;
    if (p.cameraOn !== undefined) e.camera = p.cameraOn;
    if (JSON.stringify(this.#dito(e)) !== antes) this.#diz(e);
    if (p.speaking !== undefined && p.speaking !== e.falando) { e.falando = p.speaking; this.#dizFala(e); }
    this.#contaSala();
    return SIM;
  }
  /** Só a quem está na sala: ninguém mais precisa saber, e muda a toda hora. */
  #dizFala(e: Eu): void {
    const fala = e.falando && !e.mudo && !e.calado && this.#podeFalar(e.canal, this.id);
    for (const id of this.#comigo.keys()) this.#viva.manda(id, 'falando', fala ? 1 : 0);
    e.repeteFala = fala ? performance.now() + FALA.repete / this.#vezes : 0;
    if (fala) this.#agenda(e.repeteFala);
  }

  #podeGerir(autor: string, alvo: string, canal: string): boolean {
    if (this.#porQueNao(canal, autor) !== null || !this.#modera(canal, autor)) return false;
    const ds = this.#o.estado();
    const topo = (id: string) => topRank([...(ds.members.get(id)?.roleIds ?? [])], (key) => {
      const r = ds.roles.get(key);
      return r === undefined || r.deletedAt !== undefined ? undefined :
        { id: key, rank: r.rank, isFounder: r.isFounder, isDefault: r.isDefault, permissions: [] };
    });
    return authorizeOverTarget({
      authorTopRank: topo(autor), targetTopRank: topo(alvo),
      targetIsSelf: alvo === autor, targetIsOriginalFounder: alvo === ds.community.founderKey.toString('hex'),
    }) === null;
  }

  /** O pedido só vale para a entrada observada. Cada ponta confere os dois canais. */
  async moderarVoz(canal: string, alvo: string, acao: 'move' | 'disconnect' | 'mute', destino?: string): Promise<Nao | Sim> {
    this.#emDia();
    if (!this.#podeGerir(this.id, alvo, canal)) return nao('E_PERMISSION_DENIED');
    const dito = this.#salas().get(canal)?.find(([id]) => id === alvo)?.[1];
    if (!dito) return nao('E_SESSION_GONE');
    if (acao === 'move' && !this.#podeMover(this.id, alvo, canal, destino)) return nao('E_PERMISSION_DENIED');
    return this.#resposta(await this.#viva.pede(alvo, { o: 'gestao', canal, desde: dito.desde, acao, ...(destino ? { destino } : {}) }));
  }
  #podeMover(autor: string, alvo: string, canal: string, destino: unknown): destino is string {
    return typeof destino === 'string' && destino !== canal && this.#porQueNao(destino, alvo) === null &&
      this.#porQueNao(destino, autor) === null && this.#modera(destino, autor);
  }

  /** A moderação só fecha. Abrir é um gesto da pessoa em voice.setSelf. */
  async cala(alvo: string, mudo: boolean): Promise<Nao | Sim> {
    const e = this.#eu;
    if (e === null) return nao('E_SESSION_GONE');
    if (!mudo) return nao('E_PERMISSION_DENIED');
    if (!this.#podeGerir(this.id, alvo, e.canal)) return nao('E_PERMISSION_DENIED');
    if (!this.#comigo.has(alvo)) return nao('E_SESSION_GONE');
    return this.#resposta(await this.#viva.pede(alvo, { o: 'calar', canal: e.canal, mudo, desde: this.#comigo.get(alvo)!.desde }));
  }
  #fuiCalado(e: Eu, mudo: boolean): void {
    if (e.calado === mudo) return;
    e.calado = mudo;
    this.#diz(e);
    if (e.falando) this.#dizFala(e);
    this.#contaSala();
  }
  #resposta(r: any): Nao | Sim { return r?.ok === true ? SIM : nao(RECUSAS.has(r?.code) ? r.code : 'E_PEER_UNREACHABLE'); }

  // ── Uma ligação sendo combinada ───────────────────────────────────────────────────────

  /** O que o motor de voz de um precisa dizer ao do outro. O núcleo não lê o que vai dentro. */
  sinal(para: string, s: Sinal): Nao | Sim {
    const e = this.#eu;
    if (e === null || !this.#comigo.has(para)) return nao('E_SESSION_GONE');
    return this.#viva.manda(para, 'sinal', { canal: e.canal, ...s }) ? SIM : nao('E_PEER_UNREACHABLE');
  }
  #ouveDirigido(k: NomeDeClasse, autor: string, corpo: any): void {
    if (this.#eu === null) return;
    if (k === 'falando') {
      if (!this.#comigo.has(autor)) return;
      if (corpo === 1) { const ate = performance.now() + FALA.vale / this.#vezes; this.#falando.set(autor, ate); this.#agenda(ate); } else this.#falando.delete(autor);
      this.#contaSala();
      return;
    }
    if (k !== 'sinal' || typeof corpo !== 'object' || corpo === null || corpo.canal !== this.#eu.canal) return;
    const sinal: Sinal = { ...(typeof corpo.sdp === 'string' ? { sdp: corpo.sdp } : {}), ...(typeof corpo.ice === 'string' ? { ice: corpo.ice } : {}) };
    if (sinal.sdp === undefined && sinal.ice === undefined) return;
    if (this.#comigo.has(autor)) { this.#entrega(autor, sinal); return; }
    if (this.#porQueNao(this.#eu.canal, autor) !== null) return;
    const v = this.#cedo.get(autor) ?? [];
    if (v.length < CEDO.max) v.push({ sinal, ate: performance.now() + CEDO.ms / this.#vezes });
    this.#cedo.set(autor, v);
  }
  #entrega(autor: string, s: Sinal): void { this.#emite('voice.signal', { sessionId: this.sessaoDe(this.#eu!.canal), peerKey: autor, ...s }); }
  #entregaCedo(id: string): void {
    const v = this.#cedo.get(id) ?? [];
    this.#cedo.delete(id);
    // Depois da lista de quem está: é por ela que a tela sabe que essa pessoa pode falar comigo.
    setImmediate(() => { for (const x of v) if (x.ate > performance.now() && this.#comigo.has(id)) this.#entrega(id, x.sinal); });
  }

  // ── A fila ────────────────────────────────────────────────────────────────────────────

  #emFila(canal: string): boolean { return this.#o.estado().channels.get(canal)?.speechMode === SPEECH_MODE.queue; }
  #dura(canal: string): number { return (this.#o.estado().channels.get(canal)?.queueTurnSeconds ?? VEZ_PADRAO_S) * 1000; }
  #modera(canal: string, id: string): boolean { return memberHasChannelPermission(this.#o.estado(), id, canal, 'voice_mute_others'); }
  #condutor(e: Eu): string {
    const agora = this.#o.agora();
    const peso = ([id, d]: readonly [string, Dito]): number => (agora - d.desde >= ASSUME_MS / this.#vezes && this.#modera(e.canal, id) ? 0 : 1);
    const v: Array<[string, Dito]> = [[this.id, this.#dito(e)], ...[...this.#comigo].filter(([id]) => !this.#semSinal.has(id))];
    return v.sort((a, b) => peso(a) - peso(b) || porChegada(a, b))[0]![0];
  }
  #conduz(e: Eu): void {
    if (!this.#emFila(e.canal)) {
      if (this.#filaDita) e.musica = false;
      if (this.#conduzo) { this.#conduzo = false; this.#viva.cala('fila'); }
      this.#fila = FILA_VAZIA;
      this.#filaDita = '';
      return;
    }
    const agora = this.#o.agora();
    for (const [id, d] of [[this.id, this.#dito(e)] as const, ...this.#comigo]) { const falta = d.desde + ASSUME_MS / this.#vezes - agora; if (falta > 0 && this.#modera(e.canal, id)) this.#agenda(performance.now() + falta + 20); }
    const quem = this.#condutor(e);
    if (quem === this.id) {
      const dura = this.#dura(e.canal);
      const f = anda(sobra(this.#fila, new Set([this.id, ...this.#comigo.keys()]), agora, dura), agora, dura);
      this.#filaDeQuem = this.id;
      if (f !== this.#fila || !this.#conduzo) { this.#conduzo = true; this.#fila = f; this.#viva.diz('fila', { canal: e.canal, ...f }); }
      if (f.vez !== null && f.vez.pausaEm === undefined) this.#agenda(performance.now() + Math.max(20, f.vez.endsAt - agora + 5));
    } else {
      if (this.#conduzo) { this.#conduzo = false; this.#viva.cala('fila'); }
      const dita = this.#viva.um('fila', quem);
      const f = dita?.canal === e.canal ? leFila(dita) : null;
      if (f !== null) {
        // Quem passou a conduzir pode não saber que eu esperava: chegamos juntos, ou a rede nos tinha separado.
        const perdi = this.#queroVez && quem !== this.#filaDeQuem && esperaNela(this.#fila, this.id, agora) && !esperaNela(f, this.id, agora);
        this.#fila = f;
        this.#filaDeQuem = quem;
        if (perdi) void this.entraNaFila(e.canal);
      }
    }
    // A autorização de capturar o computador pertence a esta vez no palco.
    if (this.#fila.vez?.keyHex !== this.id) e.musica = false;
    const dita = JSON.stringify(this.#fila);
    if (dita === this.#filaDita) return;
    this.#filaDita = dita;
    this.#emite('voice.queueChanged', this.#filaNaTela(e.canal));
    if (e.falando) this.#dizFala(e);
  }
  #filaNaTela(canal: string): FilaNaTela {
    const { aberta, pausada, itens, vez } = this.#fila;
    // A hora do fim da vez, no relógio deste computador: é com ele que a tela conta quanto falta.
    return { channelId: canal, open: aberta, paused: !!pausada, items: itens, turn: vez === null ? null : {
      keyHex: vez.keyHex, endsAt: Math.round(vez.endsAt - this.#o.agora() + Date.now()), durationMs: vez.endsAt - vez.inicio,
      ...(vez.pausaEm === undefined ? {} : { pausedRemainingMs: vez.endsAt - vez.pausaEm }),
      ...(vez.repetir ? { repetir: true } : {}),
    } };
  }
  filaDe(canal: string): FilaNaTela | null { return this.#eu?.canal === canal && this.#emFila(canal) ? this.#filaNaTela(canal) : null; }

  entraNaFila(canal: string): Promise<Nao | Sim> { this.#queroVez = true; return this.#pedeNaFila(canal, 'entra'); }
  saiDaFila(canal: string): Promise<Nao | Sim> { this.#queroVez = false; return this.#pedeNaFila(canal, 'sai'); }
  escolheNaFila(canal: string, acao: EscolhaDaFila): Promise<Nao | Sim> {
    return this.#pedeNaFila(canal, acao);
  }
  async moderaFila(canal: string, acao: AcaoDaFila, alvo?: string, segundos?: number, posicao?: number): Promise<Nao | Sim> {
    if (this.#eu?.canal === canal && !this.#modera(canal, this.id)) return nao('E_PERMISSION_DENIED');
    return this.#pedeNaFila(canal, acao, alvo, segundos, posicao);
  }
  /** Quem conduz pode sair no meio do pedido: pergunta-se à próxima pessoa, e o pedido leva um número para não valer duas vezes. */
  async #pedeNaFila(canal: string, acao: string, alvo?: string, segundos?: number, posicao?: number): Promise<Nao | Sim> {
    const q = { o: 'fila', ...(posicao === undefined ? {} : { posicao }), n: randomBytes(9).toString('base64url'), canal, acao, ...(alvo === undefined ? {} : { alvo }), ...(segundos === undefined ? {} : { segundos }) };
    for (let i = 0; i < 4; i++) {
      this.#emDia();
      const e = this.#eu;
      if (e?.canal !== canal) return nao('E_SESSION_GONE');
      const quem = this.#condutor(e);
      const r = quem === this.id ? this.#naFila(e, this.id, q) : await this.#viva.pede(quem, q, 3_000);
      // Quem conduzia pode ter acabado de sair: ela já não está na sala, e a fila é de outra pessoa.
      if (r !== null && r.code !== NAO_SOU_EU && r.code !== 'E_SESSION_GONE') return this.#resposta(r);
      await new Promise((f) => setTimeout(f, 400 / this.#vezes));
    }
    return nao('E_PEER_UNREACHABLE');
  }
  #naFila(e: Eu, quem: string, q: any): Nao | Sim {
    if (this.#condutor(e) !== this.id) return nao(NAO_SOU_EU);
    const chavePedido = typeof q.n === 'string' && q.n.length <= 24 ? quem + '/' + q.n : null;
    const feito = chavePedido === null ? undefined : this.#pedidos.get(chavePedido);
    if (feito !== undefined) return feito;
    const [agora, dura] = [this.#o.agora(), this.#dura(e.canal)];
    const alvo = typeof q.alvo === 'string' ? q.alvo : undefined;
    const segundos = typeof q.segundos === 'number' ? q.segundos : undefined;
    let r: Nao | Sim = SIM;
    if (!this.#emFila(e.canal)) r = nao('E_QUEUE_CLOSED');
    else if (q.acao === 'entra' || q.acao === 'sai') {
      const f = q.acao === 'entra' ? entra(this.#fila, quem, agora, dura) : sai(this.#fila, quem, agora, dura);
      if (f === 'fechada') r = nao('E_QUEUE_CLOSED'); else this.#mudaFila(e, f);
    } else if (ESCOLHAS_DA_FILA.includes(q.acao)) {
      const f = escolhe(this.#fila, quem, q.acao, agora, dura);
      if (f === 'invalida') r = nao('E_VALIDATION'); else this.#mudaFila(e, f);
    } else if (!ACOES_DA_FILA.includes(q.acao)) r = nao('E_VALIDATION');
    else if (!this.#modera(e.canal, quem)) r = nao('E_PERMISSION_DENIED');
    else {
      const f = modera(this.#fila, q.acao, alvo, segundos, agora, dura, q.posicao);
      if (f === 'invalida') r = nao('E_VALIDATION'); else this.#mudaFila(e, f);
    }
    if (chavePedido !== null) {
      this.#pedidos.set(chavePedido, r);
      if (this.#pedidos.size > 200) this.#pedidos.delete(this.#pedidos.keys().next().value!);
    }
    return r;
  }
  #mudaFila(e: Eu, f: Fila): void {
    if (f === this.#fila) return;
    this.#fila = f;
    this.#conduzo = false;
    this.#conduz(e);
    this.#contaSala();
  }

  #atende(autor: string, q: any): Nao | Sim | null {
    if (q.o !== 'calar' && q.o !== 'fila' && q.o !== 'gestao') return null;
    this.#emDia();
    const e = this.#eu;
    if (e === null || q.canal !== e.canal) return nao('E_SESSION_GONE');
    if (q.o === 'gestao') {
      if (q.desde !== e.desde) return nao('E_SESSION_GONE');
      if (!this.#podeGerir(autor, this.id, e.canal)) return nao('E_PERMISSION_DENIED');
      if (q.acao === 'mute') { this.#fuiCalado(e, true); return SIM; }
      if (q.acao === 'disconnect') { this.#cai('E_VOICE_DISCONNECTED'); return SIM; }
      if (q.acao !== 'move') return nao('E_VALIDATION');
      if (!this.#podeMover(autor, this.id, e.canal, q.destino)) return nao('E_PERMISSION_DENIED');
      const r = this.entra(q.destino, { muted: true, deafened: e.surdo });
      if (!r.ok) return r;
      this.#emite('voice.moved', { sessionId: this.sessaoDe(e.canal), channelId: q.destino, destinationSessionId: r.sessionId });
      return SIM;
    }
    if (!this.#comigo.has(autor)) return nao('E_SESSION_GONE');
    if (q.o === 'fila') return this.#naFila(e, autor, q);
    if (q.desde !== undefined && q.desde !== e.desde) return nao('E_SESSION_GONE');
    if (!this.#podeGerir(autor, this.id, e.canal)) return nao('E_PERMISSION_DENIED');
    if (q.mudo !== true) return nao('E_PERMISSION_DENIED');
    this.#fuiCalado(e, true);
    return SIM;
  }

  // ── A tela ────────────────────────────────────────────────────────────────────────────

  apresenta(canal: string, qualidade: Qualidade = 'balanced'): Nao | (Sim & { readonly sessionId: string }) {
    const motivo = this.#porQueNao(canal, this.id);
    if (motivo !== null) return nao(motivo);
    if (!memberHasChannelPermission(this.#o.estado(), this.id, canal, 'voice_share_screen')) return nao('E_PERMISSION_DENIED');
    const e = this.#eu;
    if (e?.canal !== canal) return nao('E_SESSION_GONE');
    if (e.tela !== null) return nao('E_ALREADY_SHARING');
    const sorteio = randomBytes(16).toString('hex');
    e.tela = new MinhaTela(this.#idDaTela(this.id, sorteio), sorteio, qualidade);
    this.#diz(e);
    this.#reveLogo();
    return { ok: true, sessionId: e.tela.id };
  }
  /** A minha, eu paro de mostrar, mesmo que ela mal tenha começado; a de outra pessoa, paro de ver. */
  fechaTela(id: string): Nao | Sim {
    const e = this.#eu;
    if (e === null || (e.tela?.id !== id && !this.#telas.has(id))) return nao('E_SESSION_GONE');
    if (e.tela?.id === id) e.tela = null; else if (!e.assiste.delete(id)) return SIM;
    this.#diz(e);
    this.#reveLogo();
    return SIM;
  }
  assiste(id: string): Nao | (Sim & { readonly presenterKey: string }) {
    const e = this.#eu;
    const t = this.#telas.get(id);
    if (e === null || t === undefined) return nao('E_SESSION_GONE');
    if (t.quem === this.id) return nao('E_ALREADY_SHARING');
    if (!e.assiste.has(id)) { e.assiste.add(id); this.#diz(e); this.#reveLogo(); }
    return { ok: true, presenterKey: t.quem };
  }
  /** Só quem apresenta escolhe a qualidade, e quem mede a rede de cada um é o computador dela. */
  escolheQualidade(id: string, q: Qualidade): Nao | Sim { return this.#naMinha(id, (t) => { t.escolhe(q); }); }
  relata(id: string, amostras: readonly Amostra[]): Nao | Sim { return this.#naMinha(id, (t) => { t.mede(amostras, performance.now()); }); }
  #naMinha(id: string, faz: (t: MinhaTela) => void): Nao | Sim {
    const e = this.#eu;
    if (e?.tela == null || e.tela.id !== id) return nao(this.#telas.has(id) ? 'E_PERMISSION_DENIED' : 'E_SESSION_GONE');
    faz(e.tela);
    this.#contaSaude(e);
    return SIM;
  }
  #contaSaude(e: Eu): void {
    if (e.tela?.tem !== true) { e.saudeEm = Infinity; return; }
    this.#emite('share.health', { sessionId: e.tela.id, viewers: e.tela.saude() });
    this.#agenda((e.saudeEm = performance.now() + SAUDE_MS));
  }
  #reveTelas(e: Eu): void {
    const todos: Array<readonly [string, Dito]> = [[this.id, this.#dito(e)], ...this.#comigo];
    const telas = new Map<string, { quem: string; assistem: string[] }>();
    for (const [id, d] of todos) { const t = this.#telaDe(id, d); if (t !== null) telas.set(t, { quem: id, assistem: [] }); }
    for (const [id, d] of todos) for (const t of d.assiste) { const x = telas.get(t); if (x !== undefined && x.quem !== id) x.assistem.push(id); }
    const antes = this.#telas;
    this.#telas = telas;
    for (const [id, t] of antes) if (!telas.has(id)) {
      if (e.tela?.id === id) { e.tela = null; this.#diz(e); this.#emite('share.failed', { sessionId: id, reason: 'revoked' }); }
      if (e.assiste.delete(id)) this.#diz(e);
      this.#emite('share.stopped', { sessionId: id, presenterKey: t.quem, channelId: e.canal });
    }
    for (const [id, t] of telas) {
      if (!antes.has(id)) this.#emite('share.started', { sessionId: id, presenterKey: t.quem, channelId: e.canal });
      if ((antes.get(id)?.assistem.length ?? 0) !== t.assistem.length) this.#emite('share.viewersChanged', { sessionId: id, viewerCount: t.assistem.length });
      if (e.tela?.id === id && e.tela.assistem(t.assistem)) { this.#emite('share.health', { sessionId: id, viewers: e.tela.saude() }); this.#agenda((e.saudeEm = performance.now() + SAUDE_MS)); }
    }
  }

  // ── Som e tela deste computador ───────────────────────────────────────────────────────

  /** O som do computador, sem a tela: a mesma permissão de mostrá-la. */
  musica(): Nao | (Sim & { readonly sessionId: string }) {
    this.#emDia();
    const e = this.#eu;
    if (e === null) return nao('E_SESSION_GONE');
    if (!memberHasChannelPermission(this.#o.estado(), this.id, e.canal, 'voice_share_screen')) return nao('E_PERMISSION_DENIED');
    if (this.#emFila(e.canal) && this.#fila.vez?.keyHex !== this.id) return nao('E_PERMISSION_DENIED');
    e.musica = true;
    return { ok: true, sessionId: this.sessaoDe(e.canal) };
  }
  /** Quem captura a tela ou o som pergunta aqui antes: só com a sala de pé e a permissão de agora. */
  autorizaCaptura(p: { readonly sessionId: string; readonly kind?: 'screen' | 'music'; readonly audio?: boolean }): Captura {
    if (p.kind === 'music') this.#emDia();
    const e = this.#eu;
    const minha = e !== null && (p.kind === 'music' ? e.musica && this.sessaoDe(e.canal) === p.sessionId : e.tela?.id === p.sessionId);
    if (!minha || !memberHasChannelPermission(this.#o.estado(), this.id, e.canal, 'voice_share_screen')) return { allowed: false, audio: false, reason: 'gone' };
    return { allowed: true, audio: p.kind === 'music' || p.audio === true };
  }

  // ── O tempo ───────────────────────────────────────────────────────────────────────────

  #agenda(quando: number): void {
    if (this.#fechada || quando >= this.#quando) return;
    if (this.#relogio !== null) clearTimeout(this.#relogio);
    this.#quando = quando;
    this.#relogio = setTimeout(() => { this.#relogio = null; this.#quando = Infinity; this.#ronda(); }, Math.max(5, Math.min(quando - performance.now(), 60_000)));
    this.#relogio.unref();
  }
  #ronda(): void {
    const e = this.#eu;
    const agora = performance.now();
    if (e !== null) {
      if (e.repeteFala > 0) { if (e.repeteFala <= agora) this.#dizFala(e); else this.#agenda(e.repeteFala); }
      if (e.tela !== null) { if (e.saudeEm <= agora) this.#contaSaude(e); else this.#agenda(e.saudeEm); }
      for (const ate of this.#falando.values()) if (ate > agora) this.#agenda(ate);
    }
    this.reve();
  }

  fecha(): void {
    if (this.#fechada) return;
    this.sai();
    this.#fechada = true;
    if (this.#relogio !== null) clearTimeout(this.#relogio);
    this.#solta();
  }
}
