// A chamada de uma conversa direta (§31.15): quem está nela, e por onde as duas pontas se acham.
//
// A voz e as imagens vão de uma tela à outra, cifradas de ponta a ponta, e nada delas passa por aqui (§17.2). O que passa
// são os recados com que as telas se acham e o "estou na chamada", pela conexão que a conversa já tem. Ela já provou quem
// é a outra pessoa, e a conversa já foi aceita: é só isso que autoriza a chamada, e por isso quem não foi aceito não faz
// este computador tocar.
//
// **Cada lado serve o outro** (§17.3). O "estou na chamada" leva junto o endereço em que este computador responde, se
// houver um, e a credencial com que o outro usa este como caminho de reserva.
//
// **Cair não é desligar.** A conexão da conversa pode piscar no meio da chamada, e a mídia, que tem outro caminho, nem
// sente. Espera-se ela voltar, e cada lado diz de novo que está na chamada. Cada entrada tem um nome sorteado: é por ele
// que o mesmo aviso, repetido, não vira outra ligação.
//
// **Quem fecha o microfone conta.** Com ele fechado não sai nada, e sem saber disso a outra ponta não distingue quem se
// calou de um caminho que parou.

import { randomBytes } from 'node:crypto';

import { dmTurnSecretFrom } from '../l0/corestore/index.ts';
import { issueTurnCredential, type TurnCredential } from '../l2/relay/stunTurn.ts';
import type { DmTransport } from './dm.ts';
import type { IceServer } from './media.ts';
import type { Midia, OfertaDeMidia } from './midia.ts';

/**
 * A credencial só serve à chave que o caminho provou, e só enquanto dura a chamada. O prazo cobre uma chamada longa e o
 * relógio errado de um dos lados.
 */
const CREDENCIAL_MS = 24 * 3_600_000;
/** Quanto se espera, dentro da chamada, a volta de quem caiu. A reconexão leva de um a vinte segundos. */
export const VOLTA_EM_MS = 45_000;
/** E quanto o toque continua, para quem ainda não atendeu. */
export const TOCA_SEM_ELA_MS = 10_000;
/** A conexão voltou e ela não disse que está na chamada: é que não está mais. */
export const VOLTOU_CALADA_MS = 10_000;
/** De quanto em quanto se chama por ela, na chamada, enquanto não há conexão. */
const INSISTE_MS = 4_000;
/** Quem fala com a tecla abre e fecha o microfone a toda hora: o que muda dentro disto vai num aviso só. */
const JUNTA_MS = 1_000;

export type DmCallDeps = {
  readonly transport: Pick<DmTransport, 'diz' | 'procura'>;
  readonly midia: Pick<Midia, 'registrar' | 'esquecer' | 'ofereco' | 'paraQuemConversa'>;
  /** Quem sou eu. `null` sem identidade. */
  identity(): { readonly publicKey: Buffer } | null;
  readonly dataKey: Buffer;
  /** A outra pessoa desta conversa, se ela já foi aceita. */
  parDe(conversationId: string): Buffer | null;
  emite(topic: 'dm.callState' | 'dm.callMuted' | 'dm.signal', data: Readonly<Record<string, unknown>>): void;
  /** Estou, ou deixei de estar, numa chamada. */
  naLinha(sim: boolean): void;
  now(): number;
};

type Recusa = { readonly ok: false; readonly code: string };
export type DmCallJoinOk = {
  readonly ok: true;
  /** O escopo do serviço é a conversa. */
  readonly sessionId: string;
  readonly peerKey: string;
  /** A outra pessoa já está na chamada. Chamar antes de ela atender é o caso normal. */
  readonly peerOnCall: boolean;
  /** E está com o microfone fechado. */
  readonly peerMuted: boolean;
};

type Ela = { readonly id: string; readonly oferta: OfertaDeMidia; readonly muda: boolean; prazo: NodeJS.Timeout | null };
type Chamada = {
  /** O nome da minha entrada. `null`: não estou na chamada. */
  eu: string | null;
  /** O meu microfone está fechado, e o que ela já sabe disso. Com `junta`, acabei de contar. */
  mudo: boolean;
  dito: boolean;
  junta: NodeJS.Timeout | null;
  /** Com o que ela usa este computador. */
  ofereco: OfertaDeMidia;
  /** Ela está na chamada. Com `prazo`, caiu e ainda pode voltar. */
  ela: Ela | null;
  /** A entrada dela que já acabou para mim: ouvir falar dela de novo não é outra ligação. */
  acabou: string | null;
  /** Saí sem ter como dizer. */
  devo: boolean;
  /** Estou na chamada e não há conexão com ela. */
  insiste: NodeJS.Timeout | null;
};

const nomeValido = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x);

/** O que ela oferece, como veio do computador dela: o que não tem a forma certa fica de fora. */
function leOferta(corpo: Readonly<Record<string, unknown>>): OfertaDeMidia {
  const { stun, turn } = corpo;
  const { username, password } = (typeof turn === 'object' && turn !== null ? turn : {}) as Record<string, unknown>;
  return {
    stun: typeof stun === 'string' ? stun : null,
    turn: typeof username === 'string' && typeof password === 'string' ? { username, password } : null,
  };
}

export class DmCall {
  readonly #d: DmCallDeps;
  readonly #chamadas = new Map<string, Chamada>();
  constructor(deps: DmCallDeps) { this.#d = deps; }

  // ── O que a tela pede ─────────────────────────────────────────────────────────────────

  /** Chamar e atender são a mesma coisa: entrar na chamada desta conversa. Já nela, só o microfone pode mudar. */
  join(id: string, mudo: boolean): DmCallJoinOk | Recusa {
    const par = this.#d.parDe(id);
    if (par === null) return { ok: false, code: 'E_NOT_FOUND' };
    const c = this.#de(id);
    if (c.eu !== null) this.setSelf(id, { muted: mudo });
    else {
      c.eu = randomBytes(8).toString('hex');
      c.mudo = mudo;
      c.acabou = null;
      c.devo = false;
      // Primeiro o serviço, depois o aviso: a outra ponta pode usar a credencial assim que a recebe.
      this.#d.midia.registrar({ escopo: id, participantKeys: () => this.#asDuas(id), turnSecret: dmTurnSecretFrom(this.#d.dataKey, id) });
      this.#anuncia(id, c, par);
      this.#d.naLinha(true);
      if (c.ela !== null && c.ela.prazo !== null) this.#espera(id, c, c.ela, VOLTA_EM_MS);
    }
    return { ok: true, sessionId: id, peerKey: par.toString('hex'), peerOnCall: c.ela !== null, peerMuted: c.ela?.muda === true };
  }

  /** O meu microfone abriu ou fechou. */
  setSelf(id: string, a: { readonly muted: boolean }): { readonly ok: true } | Recusa {
    const c = this.#chamadas.get(id);
    if (c === undefined || c.eu === null) return { ok: false, code: 'E_SESSION_GONE' };
    c.mudo = a.muted;
    if (c.junta === null && c.mudo !== c.dito) this.#diz(id, c);
    return { ok: true };
  }

  /** Desligar é contado à outra pessoa. Recusar, de quem não tinha entrado, não é (L-28). */
  leave(id: string): void {
    const c = this.#chamadas.get(id);
    if (c === undefined) return;
    if (c.ela !== null) this.#esquece(c, c.ela);
    if (c.eu === null) return;
    c.eu = null;
    this.#sossega(c);
    this.#d.midia.esquecer(id);
    this.#d.naLinha(this.ativas().size > 0);
    c.devo = !this.#d.transport.diz(id, 'dm.call', { on: false });
  }

  /** Um recado da minha tela para a dela. */
  signal(id: string, a: { readonly sdp?: string; readonly ice?: string }): { readonly ok: true } | Recusa {
    if (!this.#estou(id)) return { ok: false, code: 'E_SESSION_GONE' };
    return this.#d.transport.diz(id, 'dm.signal', a) ? { ok: true } : { ok: false, code: 'E_PEER_UNREACHABLE' };
  }

  /** Por onde chegar a ela, agora. `semCaminho`: a voz com ela parou, e a conexão que se vê daqui pode já não existir. */
  async iceFor(id: string, semCaminho = false): Promise<{ readonly ok: true; readonly iceServers: readonly IceServer[] } | Recusa> {
    const eu = this.#d.identity();
    const par = this.#d.parDe(id);
    if (eu === null || par === null || !this.#estou(id)) return { ok: false, code: 'E_SESSION_GONE' };
    const minha = this.#credencial(id, eu.publicKey);
    return { ok: true, iceServers: await this.#d.midia.paraQuemConversa(par.toString('hex'), minha, this.#chamadas.get(id)?.ela?.oferta ?? null, semCaminho) };
  }

  /** As conversas em que estou na chamada: é isto que autoriza a captura da tela numa delas. */
  ativas(): ReadonlySet<string> {
    return new Set([...this.#chamadas].filter(([, c]) => c.eu !== null).map(([id]) => id));
  }

  // ── O que chega dela ──────────────────────────────────────────────────────────────────

  chegou(id: string, topico: 'dm.call' | 'dm.signal', corpo: Readonly<Record<string, unknown>>): void {
    const par = this.#d.parDe(id);
    if (par === null) return;
    if (topico === 'dm.signal') {
      const { sdp, ice } = corpo;
      if (!this.#estou(id) || (typeof sdp !== 'string' && typeof ice !== 'string')) return;
      this.#d.emite('dm.signal', { conversationId: id, peerKey: par.toString('hex'), ...(typeof sdp === 'string' ? { sdp } : {}), ...(typeof ice === 'string' ? { ice } : {}) });
      return;
    }
    const c = this.#de(id);
    if (corpo['on'] !== true) {
      this.#saiu(id, c);
      return;
    }
    const nome = corpo['id'];
    if (!nomeValido(nome) || nome === c.acabou) return;
    const antes = c.ela;
    const ela = (c.ela = { id: nome, oferta: leOferta(corpo), muda: corpo['muted'] === true, prazo: null });
    // O mesmo aviso de novo só traz o microfone dela. Responder a ele faria os dois lados se avisarem para sempre.
    if (antes?.id === nome && antes.prazo === null) {
      if (antes.muda !== ela.muda) this.#d.emite('dm.callMuted', { conversationId: id, peerKey: par.toString('hex'), muted: ela.muda });
      return;
    }
    clearTimeout(antes?.prazo ?? undefined);
    // Ela entrou depois de mim, ou voltou: o que eu tinha avisado pode não ter chegado.
    if (c.eu !== null) this.#anuncia(id, c, par);
    this.#conta(id, par, ela);
  }

  /** A conexão da conversa caiu, ou voltou. */
  conexao(id: string, ha: boolean): void {
    const c = this.#chamadas.get(id);
    if (c === undefined) return;
    if (!ha) {
      if (c.ela !== null) this.#espera(id, c, c.ela, c.eu === null ? TOCA_SEM_ELA_MS : VOLTA_EM_MS);
      if (c.eu !== null) this.#insiste(id, c);
      return;
    }
    this.#sossega(c);
    if (c.ela !== null && c.ela.prazo !== null) this.#espera(id, c, c.ela, VOLTOU_CALADA_MS);
    if (c.devo) c.devo = !this.#d.transport.diz(id, 'dm.call', { on: false });
    const par = this.#d.parDe(id);
    if (c.eu !== null && par !== null) this.#anuncia(id, c, par);
  }

  /** O app fecha: quem está do outro lado fica sabendo já, e não depois de esperar a minha volta. */
  close(): void {
    for (const [id, c] of this.#chamadas) {
      clearTimeout(c.ela?.prazo ?? undefined);
      clearTimeout(c.junta ?? undefined);
      this.#sossega(c);
      if (c.eu === null) continue;
      this.#d.transport.diz(id, 'dm.call', { on: false });
      this.#d.midia.esquecer(id);
    }
    this.#chamadas.clear();
  }

  // ── Por dentro ────────────────────────────────────────────────────────────────────────

  #de(id: string): Chamada {
    let c = this.#chamadas.get(id);
    if (c === undefined) {
      c = { eu: null, mudo: false, dito: false, junta: null, ofereco: { stun: null, turn: null }, ela: null, acabou: null, devo: false, insiste: null };
      this.#chamadas.set(id, c);
    }
    return c;
  }
  #estou(id: string): boolean { return (this.#chamadas.get(id)?.eu ?? null) !== null; }

  /** Quem pode usar este computador como caminho nesta conversa: as duas pontas dela, e só durante a chamada. */
  #asDuas(id: string): ReadonlySet<string> {
    const eu = this.#d.identity();
    const par = this.#d.parDe(id);
    return new Set(this.#estou(id) && eu !== null && par !== null ? [eu.publicKey.toString('hex'), par.toString('hex')] : []);
  }
  #credencial(id: string, chave: Buffer): TurnCredential {
    return issueTurnCredential(dmTurnSecretFrom(this.#d.dataKey, id), id, chave, this.#d.now() + CREDENCIAL_MS);
  }
  #anuncia(id: string, c: Chamada, par: Buffer): void {
    c.ofereco = { stun: this.#d.midia.ofereco(), turn: this.#credencial(id, par) };
    this.#diz(id, c);
  }
  /** Estou na chamada, e como: vai sempre tudo, porque um aviso destes pode se perder. */
  #diz(id: string, c: Chamada): void {
    c.dito = c.mudo;
    clearTimeout(c.junta ?? undefined);
    c.junta = setTimeout(() => {
      c.junta = null;
      if (c.eu !== null && c.mudo !== c.dito) this.#diz(id, c);
    }, JUNTA_MS).unref();
    if (!this.#d.transport.diz(id, 'dm.call', { on: true, id: c.eu, muted: c.mudo, ...c.ofereco })) this.#insiste(id, c);
  }
  /** Sozinha, a rede chama cada vez mais devagar quem não atende; quem está numa chamada não pode esperar por isso. */
  #insiste(id: string, c: Chamada): void {
    if (c.insiste !== null) return;
    this.#d.transport.procura(id);
    c.insiste = setInterval(() => { this.#d.transport.procura(id); }, INSISTE_MS).unref();
  }
  #sossega(c: Chamada): void {
    clearInterval(c.insiste ?? undefined);
    c.insiste = null;
  }
  #conta(id: string, par: Buffer, ela: Ela | null): void {
    this.#d.emite('dm.callState', { conversationId: id, peerKey: par.toString('hex'), on: ela !== null, ...(ela === null ? {} : { muted: ela.muda }) });
  }

  #espera(id: string, c: Chamada, ela: Ela, ms: number): void {
    clearTimeout(ela.prazo ?? undefined);
    ela.prazo = setTimeout(() => {
      // Para quem estava na chamada, ela acabou aqui: a pessoa que volta depois disso não está ligando.
      if (c.eu !== null) c.acabou = ela.id;
      this.#saiu(id, c);
    }, ms).unref();
  }
  #saiu(id: string, c: Chamada): void {
    if (c.ela === null) return;
    clearTimeout(c.ela.prazo ?? undefined);
    c.ela = null;
    const par = this.#d.parDe(id);
    if (par !== null) this.#conta(id, par, null);
  }
  #esquece(c: Chamada, ela: Ela): void {
    clearTimeout(ela.prazo ?? undefined);
    c.acabou = ela.id;
    c.ela = null;
  }
}
