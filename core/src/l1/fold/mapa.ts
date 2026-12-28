// Mapa que se copia barato: 64 × 64 gavetas, e a cópia só duplica as gavetas tocadas depois.
//
// O `fold` devolve um estado novo a cada registro. Com um `Map` comum, cada um copiaria o mapa de
// mensagens inteiro, e o custo por mensagem cresceria com a comunidade.
const L = 64;
type Folha<K, V> = Map<K, V>;
type Ramo<K, V> = { dono: object; folhas: (Folha<K, V> | undefined)[]; donos: (object | undefined)[] };

function gaveta(k: string): number {
  let h = 2166136261;
  for (let i = 0; i < k.length; i++) h = Math.imul(h ^ k.charCodeAt(i), 16777619);
  return (h ^ (h >>> 15)) & 4095;
}

export class MapaPersistente<V, K extends string = string> {
  #dono: object = {};
  #ramos: (Ramo<K, V> | undefined)[] = new Array(L).fill(undefined);
  #n = 0;

  get size(): number { return this.#n; }
  get(k: K): V | undefined { const g = gaveta(k); return this.#ramos[g >> 6]?.folhas[g & 63]?.get(k); }
  has(k: K): boolean { const g = gaveta(k); return this.#ramos[g >> 6]?.folhas[g & 63]?.has(k) === true; }

  #folha(k: K): Folha<K, V> {
    const g = gaveta(k);
    let r = this.#ramos[g >> 6];
    if (r === undefined) r = { dono: this.#dono, folhas: new Array(L).fill(undefined), donos: new Array(L).fill(undefined) };
    else if (r.dono !== this.#dono) r = { dono: this.#dono, folhas: [...r.folhas], donos: [...r.donos] };
    this.#ramos[g >> 6] = r;
    const i = g & 63;
    if (r.donos[i] !== this.#dono) { r.folhas[i] = new Map(r.folhas[i]); r.donos[i] = this.#dono; }
    return r.folhas[i]!;
  }

  set(k: K, v: V): this { const f = this.#folha(k); const n = f.size; f.set(k, v); this.#n += f.size - n; return this; }
  delete(k: K): boolean { if (!this.has(k)) return false; this.#folha(k).delete(k); this.#n--; return true; }
  clear(): void { this.#ramos = new Array(L).fill(undefined); this.#n = 0; }

  *entries(): IterableIterator<[K, V]> { for (const r of this.#ramos) if (r) for (const f of r.folhas) if (f) yield* f; }
  [Symbol.iterator](): IterableIterator<[K, V]> { return this.entries(); }
  *keys(): IterableIterator<K> { for (const [k] of this.entries()) yield k; }
  *values(): IterableIterator<V> { for (const [, v] of this.entries()) yield v; }
  forEach(f: (v: V, k: K) => void): void { for (const [k, v] of this.entries()) f(v, k); }

  /** Depois da cópia, o original não pode mais mudar — como o `prev` do `Draft`. */
  copia(): MapaPersistente<V, K> {
    const c = new MapaPersistente<V, K>();
    c.#ramos = [...this.#ramos];
    c.#n = this.#n;
    return c;
  }
}
