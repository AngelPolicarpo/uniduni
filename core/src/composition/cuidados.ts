// Os cuidados diários com o disco (§22.2): os bancos enxutos e os registros do dia a dia sem crescer para sempre.
// Uma falha aqui não atrapalha nada: amanhã se tenta de novo.
import fs from 'node:fs/promises';
import path from 'node:path';

/** Abaixo disto o próprio SQLite dá conta de reaproveitar o arquivo ao lado do banco. */
const WAL_GRANDE = 64 * 1024 * 1024;
const REGISTRO = /^core-(\d{4})-(\d{2})-(\d{2})\.ndjson$/;
const DIA_MS = 24 * 60 * 60_000;

type Banco = { readonly path: string; pragma(texto: string): unknown };

/** O que o SQLite pede para continuar rápido, e o arquivo de escrita de volta a zero quando cresceu demais. */
export async function cuidaDosBancos(bancos: readonly Banco[]): Promise<void> {
  for (const banco of bancos) {
    try {
      banco.pragma('optimize');
      const wal = await fs.stat(`${banco.path}-wal`);
      if (wal.size > WAL_GRANDE) banco.pragma('wal_checkpoint(TRUNCATE)');
    } catch {}
  }
}

/** Apaga os registros velhos, e depois os mais antigos até caberem no teto. Os que têm outro nome não são nossos. */
export async function cuidaDosRegistros(dir: string, agora: number, limites: { readonly retentionDays: number; readonly maxTotalBytes: number }): Promise<void> {
  const nomes = (await fs.readdir(dir).catch(() => [])).filter((n) => REGISTRO.test(n)).sort();
  const v = await Promise.all(nomes.map(async (nome) => ({ nome, bytes: await fs.stat(path.join(dir, nome)).then((s) => s.size, () => 0) })));
  const corte = agora - limites.retentionDays * DIA_MS;
  let total = v.reduce((a, x) => a + x.bytes, 0);
  for (const { nome, bytes } of v) {
    const [, ano, mes, dia] = REGISTRO.exec(nome)!;
    if (Date.UTC(Number(ano), Number(mes) - 1, Number(dia)) >= corte && total <= limites.maxTotalBytes) continue;
    await fs.rm(path.join(dir, nome)).then(() => { total -= bytes; }, () => {});
  }
}
