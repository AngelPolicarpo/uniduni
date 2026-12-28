/** Quantas pessoas ligadas têm o arquivo agora (§13.4 passo 4), ou `null` quando não se sabe de nenhuma. */
export function quemTem(pares: number | undefined): string | null {
  if (pares === undefined || pares <= 0) return null;
  return pares === 1 ? "1 pessoa conectada" : `${pares} pessoas conectadas`;
}
