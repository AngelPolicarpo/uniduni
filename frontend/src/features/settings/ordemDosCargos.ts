import type { Role } from "../../domain/types";

/** Um retângulo de linha, o bastante para saber de que lado do meio o ponteiro está. */
export interface Linha {
  top: number;
  height: number;
}

/**
 * Por que este cargo não sai do lugar, ou `null` se sai (§20.3, regra 8): o Fundador é topo fixo
 * (`E_FOUNDER_TOP`), o cargo base é o piso (`RANK_BOTTOM`), e cargo no meu nível ou acima dele é
 * `E_HIERARCHY` por R-4.
 */
export function porQueNaoMove(role: Role, minhaPosicao: number): string | null {
  if (role.isFounder) return "O cargo Fundador fica sempre no topo";
  if (role.isDefault) return "O cargo base fica sempre no fim";
  if (minhaPosicao <= role.position) return "Este cargo está acima do seu na hierarquia";
  return null;
}

/** O índice em que `roleId` fica se for solto na fresta `fresta`; `null` se não pode ou não muda nada. */
export function destinoNaFresta(
  roles: Role[],
  roleId: string,
  fresta: number,
  minhaPosicao: number,
): number | null {
  const de = roles.findIndex((r) => r.id === roleId);
  if (de < 0) return null;
  // Do primeiro cargo abaixo do meu topo até a fresta colada no cargo base.
  const teto = Math.max(1, roles.findIndex((r) => minhaPosicao > r.position));
  const base = roles.findIndex((r) => r.isDefault);
  const piso = base < 0 ? roles.length : base;
  if (fresta < teto || fresta > piso) return null;
  const para = fresta > de ? fresta - 1 : fresta;
  return para === de ? null : para;
}

/** A fresta mais perto do ponteiro: antes da linha se ele está na metade de cima dela. */
export function frestaNoPonto(linhas: Linha[], y: number): number {
  const i = linhas.findIndex((l) => y < l.top + l.height / 2);
  return i < 0 ? linhas.length : i;
}
