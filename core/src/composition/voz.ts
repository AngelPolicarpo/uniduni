// Voz é uma só: cada pessoa fala num lugar de cada vez, seja a sala de uma comunidade ou a chamada de uma conversa.
// O que uma sala faz é dela (`l2/sala`), e o de uma conversa é da chamada (`dmCall.ts`).
import type { EuNaSala, Sala } from '../l2/sala/index.ts';
import type { Comunidade } from './comunidade.ts';
import type { Comunidades } from './comunidades.ts';
import type { DmCall } from './dmCall.ts';
import type { IceServer } from './media.ts';
import type { Midia } from './midia.ts';

export type OpcoesDaVoz = {
  readonly comunidades: Pick<Comunidades, 'de' | 'todas'>;
  readonly midia: Pick<Midia, 'para'>;
  /** As chamadas das conversas diretas. `null` enquanto não há identidade. */
  conversas(): Pick<DmCall, 'ativas' | 'leave'> | null;
};
export type PedidoDeCaptura = { readonly sessionId: string; readonly kind?: 'screen' | 'music'; readonly audio?: boolean };

export class Voz {
  readonly #o: OpcoesDaVoz;
  constructor(o: OpcoesDaVoz) { this.#o = o; }

  /** A comunidade em cuja sala estou. */
  get comunidade(): Comunidade | null { return this.#o.comunidades.todas().find((c) => c.sala.atual !== null) ?? null; }
  get sala(): Sala | null { return this.comunidade?.sala ?? null; }

  /** A recusa deixa tudo como estava: só se larga o lugar de antes quando o novo já valeu. */
  entra(communityId: string, canal: string, como: EuNaSala): ReturnType<Sala['entra']> {
    const c = this.#o.comunidades.de(communityId);
    if (c === undefined || c.estado === 'saindo') return { ok: false, code: 'E_NOT_FOUND' };
    if (c.estado !== 'dentro') return { ok: false, code: c.estado === 'entrando' ? 'E_NOT_READY' : 'E_NOT_MEMBER' };
    const antes = this.comunidade;
    const r = c.sala.entra(canal, como);
    if (!r.ok) return r;
    if (antes !== null && antes !== c) antes.sala.sai();
    const conversas = this.#o.conversas();
    for (const id of conversas?.ativas() ?? []) conversas?.leave(id);
    return r;
  }
  /** Com o nome de uma sala, só se ainda é nela que estou: um "sair" que chega atrasado não derruba a chamada seguinte. */
  sai(sessionId?: string): void {
    const { sala } = this;
    if (sala !== null && (sessionId === undefined || sala.atual?.sessionId === sessionId)) sala.sai();
  }
  /** Por onde chegar a alguém da minha sala, agora. `null`: a pessoa não está nela. */
  async caminhos(par: string, semCaminho = false): Promise<readonly IceServer[] | null> {
    const c = this.comunidade;
    return c === null ? null : this.#o.midia.para(c, par, semCaminho);
  }
  /**
   * Quem captura a tela ou o som pergunta aqui antes. Numa conversa não há sessão a conferir: o que autoriza é a chamada
   * estar de pé, e a música é só das salas.
   */
  autorizaCaptura(p: PedidoDeCaptura): ReturnType<Sala['autorizaCaptura']> {
    if (p.kind !== 'music' && this.#o.conversas()?.ativas().has(p.sessionId) === true) return { allowed: true, audio: p.audio === true };
    return this.sala?.autorizaCaptura(p) ?? { allowed: false, audio: false, reason: 'gone' };
  }
}
