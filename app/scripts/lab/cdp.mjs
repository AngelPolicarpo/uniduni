/**
 * O Chromium do app, visto por dentro: o protocolo de depuração pelos canos 3 e 4, sem abrir porta de
 * rede. Cada mensagem é um JSON que termina num byte zero.
 */
export class Cdp {
  #escreve;
  #proximo = 0;
  #resto = '';
  #fim = null;
  /** id → quem espera a resposta. */
  #esperando = new Map();
  #ouvintes = new Set();

  constructor(paraLa, deLa) {
    this.#escreve = (m) => paraLa.write(`${JSON.stringify(m)}\0`);
    deLa.setEncoding('utf8');
    deLa.on('data', (pedaco) => this.#chegou(pedaco));
    // O processo acabou: quem esperava fica sabendo, em vez de esperar para sempre.
    const acabou = () => this.#acabou();
    deLa.on('close', acabou);
    deLa.on('error', acabou);
    paraLa.on('error', acabou);
  }

  manda(metodo, params = {}, sessionId = undefined) {
    if (this.#fim !== null) return Promise.reject(this.#fim);
    const id = ++this.#proximo;
    return new Promise((resolve, reject) => {
      this.#esperando.set(id, { resolve, reject, metodo });
      this.#escreve({ id, method: metodo, params, ...(sessionId === undefined ? {} : { sessionId }) });
    });
  }

  /** `fn(metodo, params, sessionId)` a cada evento. Devolve como parar de ouvir. */
  ouve(fn) {
    this.#ouvintes.add(fn);
    return () => this.#ouvintes.delete(fn);
  }

  #chegou(pedaco) {
    this.#resto += pedaco;
    for (let fim = this.#resto.indexOf('\0'); fim >= 0; fim = this.#resto.indexOf('\0')) {
      const m = JSON.parse(this.#resto.slice(0, fim));
      this.#resto = this.#resto.slice(fim + 1);
      if (m.id === undefined) {
        for (const fn of this.#ouvintes) fn(m.method, m.params, m.sessionId);
        continue;
      }
      const quem = this.#esperando.get(m.id);
      this.#esperando.delete(m.id);
      if (m.error === undefined) quem?.resolve(m.result);
      else quem?.reject(new Error(`${quem.metodo}: ${m.error.message}`));
    }
  }

  #acabou() {
    if (this.#fim !== null) return;
    this.#fim = new Error('o app fechou');
    for (const { reject } of this.#esperando.values()) reject(this.#fim);
    this.#esperando.clear();
  }
}
