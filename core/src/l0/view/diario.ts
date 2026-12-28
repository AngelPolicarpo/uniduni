// O diário de desfazer: como estavam as linhas que a parte ainda não definitiva da ordem mudou.
//
// Gatilhos anotam, linha por linha, o que cada posição da ordem fez às tabelas de uma comunidade ou de uma conversa
// direta (o escopo). Voltar é aplicar as anotações de trás para a frente. Elas ficam no disco, na mesma transação das
// mudanças: quem é fechado no meio volta do mesmo jeito.
//
// O que sai é o que entrou, byte a byte: as anotações são valores, e não texto SQL, que cortaria um texto
// com o caractere zero no meio.
import type Database from 'better-sqlite3';

import { COLUNAS_DO_DIARIO, escopoDaTabela, TABELAS_DO_DIARIO, type TabelaDoDiario } from './schema.ts';

const LOTE = 1000;
const APAGADA = -1;

type Linha = { readonly id: number; readonly tabela: number; readonly linha: number; readonly mudou: number | null } & Readonly<Record<string, unknown>>;

export class Diario {
  readonly #db: Database.Database;
  /** As colunas de cada tabela, na ordem em que o diário as guarda. */
  #colunas: string[][] = [];
  readonly #sql = new Map<string, Database.Statement>();

  constructor(db: Database.Database) { this.#db = db; }

  /** Refeito sempre que as tabelas são criadas de novo: apagar uma tabela leva os gatilhos dela. */
  instala(): void {
    const db = this.#db;
    this.#sql.clear();
    db.exec('CREATE TEMP TABLE IF NOT EXISTS projetando (pos INT); DELETE FROM projetando; INSERT INTO projetando VALUES (NULL);');
    const pos = '(SELECT pos FROM projetando)';
    this.#colunas = TABELAS_DO_DIARIO.map((t, i) => {
      const cols = (db.pragma(`table_info(${t})`) as { name: string }[]).map((c) => c.name);
      if (cols.length > COLUNAS_DO_DIARIO) throw new Error(`o diário não comporta as ${cols.length} colunas de ${t}`);
      const escopo = escopoDaTabela(t);
      const guarda = `INSERT INTO desfazer(escopo, pos, tabela, linha, mudou, ${cols.map((_, k) => `c${k}`).join(', ')})`;
      const difere = (c: string): string => `old.${c} IS NOT new.${c}`;
      db.exec(`
        CREATE TEMP TRIGGER IF NOT EXISTS diario_${t}_nasce AFTER INSERT ON main.${t} WHEN ${pos} IS NOT NULL BEGIN
          INSERT INTO desfazer(escopo, pos, tabela, linha) VALUES (new.${escopo}, ${pos}, ${i}, new.rowid);
        END;
        CREATE TEMP TRIGGER IF NOT EXISTS diario_${t}_muda AFTER UPDATE ON main.${t} WHEN ${pos} IS NOT NULL AND (${cols.map(difere).join(' OR ')}) BEGIN
          ${guarda} VALUES (new.${escopo}, ${pos}, ${i}, new.rowid, ${cols.map((c, k) => `(${difere(c)}) * ${2 ** k}`).join(' + ')},
            ${cols.map((c) => `CASE WHEN ${difere(c)} THEN old.${c} END`).join(', ')});
        END;
        CREATE TEMP TRIGGER IF NOT EXISTS diario_${t}_some AFTER DELETE ON main.${t} WHEN ${pos} IS NOT NULL BEGIN
          ${guarda} VALUES (old.${escopo}, ${pos}, ${i}, old.rowid, ${APAGADA}, ${cols.map((c) => `old.${c}`).join(', ')});
        END;`);
      return cols;
    });
  }

  #prepara(sql: string): Database.Statement {
    let s = this.#sql.get(sql);
    if (s === undefined) this.#sql.set(sql, (s = this.#db.prepare(sql)));
    return s;
  }

  /** O que mudar daqui em diante fica anotado como feito pela posição `pos`. `null`: nada se anota. */
  anota(pos: number | null): void { this.#prepara('UPDATE projetando SET pos = ?').run(pos); }

  /** Desfaz o que as posições depois de `pos` mudaram. Devolve as linhas de `tabela` em que se mexeu. */
  desfaz(escopo: string, pos: number, tabela: TabelaDoDiario): ReadonlySet<number> {
    this.anota(null);
    const t = TABELAS_DO_DIARIO.indexOf(tabela);
    const mexidas = new Set<number>();
    for (;;) {
      const linhas = this.#prepara(`SELECT * FROM desfazer WHERE escopo = ? AND pos > ? ORDER BY pos DESC, id DESC LIMIT ${LOTE}`).all(escopo, pos) as Linha[];
      if (linhas.length === 0) return mexidas;
      for (const l of linhas) {
        if (l.tabela === t) mexidas.add(l.linha);
        this.#desfazUma(l);
      }
      this.#prepara('DELETE FROM desfazer WHERE escopo = ? AND pos > ? AND id >= ?').run(escopo, pos, linhas.at(-1)!.id);
    }
  }
  #desfazUma(l: Linha): void {
    const tabela = TABELAS_DO_DIARIO[l.tabela]!;
    if (l.mudou === null) { this.#prepara(`DELETE FROM ${tabela} WHERE rowid = ?`).run(l.linha); return; }
    const cols = this.#colunas[l.tabela]!;
    if (l.mudou === APAGADA) {
      this.#prepara(`INSERT INTO ${tabela}(rowid, ${cols.join(', ')}) VALUES (?${', ?'.repeat(cols.length)})`).run(l.linha, ...cols.map((_, k) => l[`c${k}`]));
      return;
    }
    const quais = cols.map((_, k) => k).filter((k) => (l.mudou! & 2 ** k) !== 0);
    this.#prepara(`UPDATE ${tabela} SET ${quais.map((k) => `${cols[k]} = ?`).join(', ')} WHERE rowid = ?`).run(...quais.map((k) => l[`c${k}`]), l.linha);
  }

  /** As linhas de `tabela` que nasceram depois da posição `pos`. */
  nascidas(escopo: string, pos: number, tabela: TabelaDoDiario): number[] {
    return (this.#prepara('SELECT linha FROM desfazer WHERE escopo = ? AND pos > ? AND tabela = ? AND mudou IS NULL').all(escopo, pos, TABELAS_DO_DIARIO.indexOf(tabela)) as { linha: number }[]).map((l) => l.linha);
  }

  /** O que as posições até `ate` fizeram passa a ser definitivo. */
  esquece(escopo: string, ate: number): void { this.#prepara('DELETE FROM desfazer WHERE escopo = ? AND pos <= ?').run(escopo, ate); }
}
