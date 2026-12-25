// Mapa que se copia barato: 64 × 64 gavetas, e a cópia só duplica as gavetas tocadas depois.
//
// O `fold` guarda um estado por registro e hoje copia o mapa de mensagens inteiro a cada um
// (`Draft`, core/src/l1/fold/state.ts): o custo por mensagem cresce com a comunidade.
const L = 64;
type Folha<V> = Map<string, V>;
type Ramo<V> = { dono: object; folhas: (Folha<V> | undefined)[]; donos: (object | undefined)[] };

function gaveta(k: string): number {
  let h = 2166136261;
  for (let i = 0; i < k.length; i++) h = Math.imul(h ^ k.charCodeAt(i), 16777619);
  return (h ^ (h >>> 15)) & 4095;
}

export class MapaPersistente<V> {
  #dono: object = {};
  #ramos: (Ramo<V> | undefined)[] = new Array(L).fill(undefined);
  #n = 0;

  get size(): number { return this.#n; }
  get(k: string): V | undefined { const g = gaveta(k); return this.#ramos[g >> 6]?.folhas[g & 63]?.get(k); }
  has(k: string): boolean { const g = gaveta(k); return this.#ramos[g >> 6]?.folhas[g & 63]?.has(k) === true; }

  #folha(k: string): Folha<V> {
    const g = gaveta(k);
    let r = this.#ramos[g >> 6];
    if (r === undefined) r = { dono: this.#dono, folhas: new Array(L).fill(undefined), donos: new Array(L).fill(undefined) };
    else if (r.dono !== this.#dono) r = { dono: this.#dono, folhas: [...r.folhas], donos: [...r.donos] };
    this.#ramos[g >> 6] = r;
    const i = g & 63;
    if (r.donos[i] !== this.#dono) { r.folhas[i] = new Map(r.folhas[i]); r.donos[i] = this.#dono; }
    return r.folhas[i]!;
  }

  set(k: string, v: V): this { const f = this.#folha(k); const n = f.size; f.set(k, v); this.#n += f.size - n; return this; }
  delete(k: string): boolean { if (!this.has(k)) return false; this.#folha(k).delete(k); this.#n--; return true; }
  clear(): void { this.#ramos = new Array(L).fill(undefined); this.#n = 0; }

  *entries(): IterableIterator<[string, V]> { for (const r of this.#ramos) if (r) for (const f of r.folhas) if (f) yield* f; }
  [Symbol.iterator](): IterableIterator<[string, V]> { return this.entries(); }
  *keys(): IterableIterator<string> { for (const [k] of this.entries()) yield k; }
  *values(): IterableIterator<V> { for (const [, v] of this.entries()) yield v; }
  forEach(f: (v: V, k: string) => void): void { for (const [k, v] of this.entries()) f(v, k); }

  /** Depois da cópia, o original não pode mais mudar — como o `prev` do `Draft`. */
  copia(): MapaPersistente<V> {
    const c = new MapaPersistente<V>();
    c.#ramos = [...this.#ramos];
    c.#n = this.#n;
    return c;
  }
}
