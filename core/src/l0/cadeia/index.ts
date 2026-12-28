// Onde uma comunidade guarda a cadeia de cortes: o que já está confirmado, por quem, e o que este
// computador votou. Um arquivo por comunidade, na mesma pasta dos registros das pessoas.
//
// O que está aqui não se refaz sozinho: sem a cadeia, este computador só volta a saber o que está
// confirmado perguntando aos outros. Já a `view.db` é derivada dela e dos registros.
//
// Este módulo só guarda bytes. O que eles dizem é de `l1/ordem`, e quem os usa é `l2/consenso`.
import Database from 'better-sqlite3';

/** Um corte e o que é preciso para voltar atrás dele. */
export type LinhaDaCadeia = {
  readonly hash: Buffer;
  readonly bytes: Buffer;
  /** Quem o confirmou. `null`: um corte seguinte, com os mesmos guardiões, já o cobre. */
  readonly cert: Buffer | null;
  /** Onde cada registro do corte estava antes, na mesma ordem em que o corte os lista. */
  readonly de: Buffer;
  /** Tamanho da ordem confirmada, e o resumo dela toda. */
  readonly n: number;
  readonly rol: Buffer;
  readonly pontas: Buffer;
  /** Em que altura a lista de guardiões mudou pela última vez. */
  readonly guardas: number;
  /** Quando foi aplicado aqui. */
  readonly quando: number;
  /** Os itens cuja assinatura não vale, ou nem chegou a ser conferida. `null`: nenhum. */
  readonly semAssinatura: Buffer | null;
};

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS cortes (
  h INTEGER PRIMARY KEY, hash BLOB NOT NULL, bytes BLOB NOT NULL, cert BLOB, de BLOB NOT NULL,
  n INTEGER NOT NULL, rol BLOB NOT NULL, pontas BLOB NOT NULL, guardas INTEGER NOT NULL, quando INTEGER NOT NULL,
  semAssinatura BLOB
);
CREATE TABLE IF NOT EXISTS relogio (w BLOB PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS lembra (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
`;

/** Lança se o arquivo não se lê: quem abre decide se começa outro. */
export class Cadeia {
  readonly #db: Database.Database;
  readonly #sql;
  #altura: number;

  constructor(arquivo: string) {
    const db = new Database(arquivo);
    this.#db = db;
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.exec(ESQUEMA);
    this.#sql = {
      linha: db.prepare<[number], LinhaDaCadeia>('SELECT hash, bytes, cert, de, n, rol, pontas, guardas, quando, semAssinatura FROM cortes WHERE h = ?'),
      hash: db.prepare<[number], { hash: Buffer }>('SELECT hash FROM cortes WHERE h = ?'),
      poe: db.prepare('INSERT INTO cortes (h, hash, bytes, cert, de, n, rol, pontas, guardas, quando, semAssinatura) VALUES (@h, @hash, @bytes, @cert, @de, @n, @rol, @pontas, @guardas, @quando, @semAssinatura)'),
      coberto: db.prepare('UPDATE cortes SET cert = NULL WHERE h = ?'),
      corta: db.prepare('DELETE FROM cortes WHERE h > ?'),
      anda: db.prepare('INSERT INTO relogio (w, n) VALUES (?, ?) ON CONFLICT (w) DO UPDATE SET n = excluded.n'),
      some: db.prepare('DELETE FROM relogio WHERE w = ?'),
      relogio: db.prepare<[], { w: Buffer; n: number }>('SELECT w, n FROM relogio'),
      lembra: db.prepare<[string], { v: string }>('SELECT v FROM lembra WHERE k = ?'),
      guarda: db.prepare('INSERT INTO lembra (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v'),
    };
    this.#altura = db.prepare<[], { h: number | null }>('SELECT max(h) AS h FROM cortes').get()?.h ?? 0;
  }

  get altura(): number { return this.#altura; }
  linha(h: number): LinhaDaCadeia | null { return this.#sql.linha.get(h) ?? null; }
  hash(h: number): Buffer | null { return this.#sql.hash.get(h)?.hash ?? null; }

  /** O corte seguinte. `andam`: onde ficam os registros dele. `coberto`: o corte cujo certificado deixou de ser preciso. */
  poe(linha: LinhaDaCadeia, andam: readonly (readonly [w: Buffer, n: number])[], coberto: number | null): void {
    const h = this.#altura + 1;
    this.#db.transaction(() => {
      this.#sql.poe.run({ h, ...linha });
      for (const [w, n] of andam) this.#sql.anda.run(w, n);
      if (coberto !== null) this.#sql.coberto.run(coberto);
    })();
    this.#altura = h;
  }
  /** Volta à altura `h`. `voltam`: onde ficam os registros, com zero para o que ainda não existia. */
  corta(h: number, voltam: Iterable<readonly [w: Buffer, n: number]>): void {
    this.#db.transaction(() => {
      this.#sql.corta.run(h);
      for (const [w, n] of voltam) if (n === 0) this.#sql.some.run(w); else this.#sql.anda.run(w, n);
    })();
    this.#altura = Math.min(this.#altura, h);
  }
  relogio(): { w: Buffer; n: number }[] { return this.#sql.relogio.all(); }

  lembra<T>(k: string): T | null {
    const v = this.#sql.lembra.get(k);
    return v === undefined ? null : (JSON.parse(v.v) as T);
  }
  /**
   * `jaNoDisco`: só volta com a gravação no disco, e não na memória do sistema. É para o que não pode ser
   * esquecido nem se faltar luz: quem esquece o que votou pode votar o contrário.
   */
  guarda(k: string, v: unknown, jaNoDisco = false): void {
    if (jaNoDisco) this.#db.pragma('synchronous = FULL');
    try { this.#sql.guarda.run(k, JSON.stringify(v)); } finally { if (jaNoDisco) this.#db.pragma('synchronous = NORMAL'); }
  }
  fecha(): void { if (this.#db.open) this.#db.close(); }
}
