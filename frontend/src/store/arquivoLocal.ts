/** Uma base por conta. Nada daqui entra no transporte ou no histórico compartilhado. */
const PREFIXO = "uniduni-local@";
export type Nota = { id: string; texto: string; data: number; editada?: number; fixada?: boolean };
export type Copia = { id: string; tipo: "avatar" | "history"; nome: string; conversa?: string; conteudo: string; data: number };
type Colecoes = { notas: Nota; copias: Copia };

function abrir(conta: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(PREFIXO + conta, 1);
    r.onupgradeneeded = () => {
      for (const nome of ["notas", "copias"]) r.result.createObjectStore(nome, { keyPath: "id" });
    };
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      r.result.onversionchange = () => r.result.close();
      resolve(r.result);
    };
  });
}

export async function consultar<K extends keyof Colecoes>(conta: string, colecao: K): Promise<Colecoes[K][]> {
  const db = await abrir(conta);
  try {
    return await new Promise<Colecoes[K][]>((resolve, reject) => {
      const pedido = db.transaction(colecao).objectStore(colecao).getAll();
      pedido.onsuccess = () => resolve(pedido.result);
      pedido.onerror = () => reject(pedido.error);
    });
  } finally { db.close(); }
}

export async function atualizar<K extends keyof Colecoes>(conta: string, colecao: K, incluir: Colecoes[K][], apagar: string[] = []) {
  if (!incluir.length && !apagar.length) return;
  const db = await abrir(conta);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(colecao, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore(colecao);
      for (const id of apagar) store.delete(id);
      for (const item of incluir) store.put(item);
    });
  } finally { db.close(); }
}

export function removerBase(conta: string) {
  if (typeof indexedDB !== "undefined") indexedDB.deleteDatabase(PREFIXO + conta);
}

export function podarBases(contas: readonly string[]) {
  if (typeof indexedDB === "undefined" || !indexedDB.databases || !contas.length) return;
  void indexedDB.databases().then((bases) => {
    for (const { name } of bases) {
      if (name?.startsWith(PREFIXO) && !contas.includes(name.slice(PREFIXO.length))) indexedDB.deleteDatabase(name);
    }
  }).catch(() => undefined);
}
