// Por onde os avisos do núcleo chegam à tela (§15.5). Ele não muda a ordem, não guarda e não inventa nada: entrega na hora,
// com o dado como veio. É por isso que `messages.appended` chega sempre antes do `message.accepted` da mesma mensagem.
//
// Duas assinaturas do mesmo tópico com filtros diferentes são independentes (§15.1 regra 2), e quem decide é a **rota**, e
// não o dado: `message.accepted` não diz a comunidade, e ela vai ao lado.

import type { IpcServer } from './index.ts';

export type FanoutEvent = {
  readonly topic: string;
  readonly data: Readonly<Record<string, unknown>>;
};

/**
 * Chave de roteamento do evento. Serve **só** para casar o filtro da assinatura; nunca entra
 * no payload. Ausente = o evento não sabe responder por esse recorte.
 */
export type FanoutRoute = {
  readonly communityId?: string;
  readonly channelId?: string;
  readonly conversationId?: string;
};

const ROUTE_KEYS = ['communityId', 'channelId', 'conversationId'] as const;

export class EventFanout {
  readonly #server: Pick<IpcServer, 'emit'>;

  constructor(server: Pick<IpcServer, 'emit'>) {
    this.#server = server;
  }

  /**
   * Entrega um evento às assinaturas do tópico. O filtro casa quando **todo** campo que ele
   * declara tem o mesmo valor na rota; um filtro que o evento não sabe responder **não**
   * casa — entregar seria vazar sinal de outra comunidade para uma assinatura recortada.
   * Filtro ausente recebe tudo do tópico.
   */
  emit(ev: FanoutEvent, route: FanoutRoute = {}): void {
    const chave: Record<string, unknown> = {};
    for (const k of ROUTE_KEYS) {
      const v = route[k] ?? ev.data[k];
      if (v !== undefined && v !== null) chave[k] = v;
    }
    this.#server.emit(ev.topic, ev.data, (filter) => {
      if (filter === undefined || filter === null || typeof filter !== 'object') return true;
      for (const [k, v] of Object.entries(filter as Record<string, unknown>)) {
        if (v === undefined) continue;
        if (chave[k] !== v) return false;
      }
      return true;
    });
  }
}
