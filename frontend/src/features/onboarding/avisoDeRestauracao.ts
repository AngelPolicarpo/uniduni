/** O que a 0.1 diz depois de restaurar: quantas comunidades voltam (§5.5 "reabre os cores"). */
export function avisoDeRestauracao(comunidades: number): string {
  if (comunidades === 0) return "Identidade restaurada";
  if (comunidades === 1) return "Identidade restaurada — 1 comunidade volta a abrir";
  return `Identidade restaurada — ${comunidades} comunidades voltam a abrir`;
}
