// Ligações na memória, para testar o que se diz por elas sem rede: chegam na ordem, demoram o que se pedir, e podem morrer
// caladas, que é como uma ligação de verdade costuma acabar.
import { setTimeout as dorme } from 'node:timers/promises';
import SecretStream from '@hyperswarm/secret-stream';
import Protomux from 'protomux';

export class Fio {
  readonly a: Protomux;
  readonly b: Protomux;
  readonly #pontas: InstanceType<typeof SecretStream>[];
  #calado = false;

  constructor(atrasoMs = 0) {
    const [a, b] = [new SecretStream(true), new SecretStream(false)];
    this.#pontas = [a, b];
    for (const [de, para] of [[a, b], [b, a]] as const) {
      de.on('error', () => { /* fechada no meio de uma frase */ });
      de.rawStream.on('data', (d: Buffer) => {
        const leva = (): void => { if (!this.#calado && !para.destroyed) para.rawStream.write(d); };
        if (atrasoMs === 0) leva(); else setTimeout(leva, atrasoMs);
      });
    }
    this.a = Protomux.from(a as never);
    this.b = Protomux.from(b as never);
  }
  /** Daqui em diante nada mais chega, e nenhum dos dois lados é avisado. */
  cala(): void { this.#calado = true; }
  fecha(): void { for (const p of this.#pontas) p.destroy(); }
}

/** Espera até ser verdade. */
export async function ate(oQue: string, verdade: () => boolean, noMaximo = 3_000): Promise<number> {
  const desde = performance.now();
  while (!verdade()) {
    if (performance.now() - desde > noMaximo) throw new Error(`não aconteceu em ${noMaximo} ms: ${oQue}`);
    await dorme(2);
  }
  return performance.now() - desde;
}
