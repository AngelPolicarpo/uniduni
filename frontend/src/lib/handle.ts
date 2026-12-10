/**
 * §6.1 — o `handle` é **derivado** da chave pública: `@` + os 8 primeiros caracteres
 * Crockford-Base32 (minúsculos) dos 5 primeiros bytes, em dois grupos de 4 (`@k3f9-2mqa`). É a
 * mesma conta de `computeHandle` no núcleo (`core/src/l0/identity`).
 *
 * Existe aqui só para onde o fio traz a chave e não o `handle`: o alvo de uma entrada do log
 * de moderação (`query.auditLog` dá `targetKey` e `targetLabel`), que **L-5** (a) manda
 * mostrar com o identificador. Onde o núcleo manda o `handle`, vale o dele.
 */
const CROCKFORD = "0123456789abcdefghjkmnpqrstvwxyz";

export function handleDaChave(chaveHex: string): string | null {
  if (!/^[0-9a-fA-F]{10}/.test(chaveHex)) return null;
  let bits = 0n;
  for (let i = 0; i < 5; i++) bits = (bits << 8n) | BigInt(parseInt(chaveHex.slice(i * 2, i * 2 + 2), 16));
  let saida = "";
  for (let i = 7; i >= 0; i--) saida += CROCKFORD[Number((bits >> BigInt(i * 5)) & 31n)];
  return `@${saida.slice(0, 4)}-${saida.slice(4)}`;
}
