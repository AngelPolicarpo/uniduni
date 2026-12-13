/**
 * O rascunho da aba Permissões (§10 3.4, emenda de 2026-12-11): o que cada cargo nega,
 * herda ou permite num canal ou numa categoria, e o que sai dele quando se salva. Puro, para
 * ser testado sem tela.
 */
import { PERMISSOES_DE_TEXTO, PERMISSOES_DE_VOZ } from "../../domain/permissoes";
import type { ChannelType, Permission, Sobrescrita } from "../../domain/types";

export type EstadoDaPermissao = "negar" | "herdar" | "permitir";

/** Por cargo, só o que não é "herdar". Imutável: cada mudança devolve outro. */
export type Rascunho = Readonly<Record<string, Readonly<Partial<Record<Permission, "negar" | "permitir">>>>>;

export function rascunhoDe(lista: readonly Sobrescrita[]): Rascunho {
  const r: Record<string, Partial<Record<Permission, "negar" | "permitir">>> = {};
  for (const o of lista) {
    const e: Partial<Record<Permission, "negar" | "permitir">> = {};
    for (const p of o.deny) e[p] = "negar";
    for (const p of o.allow) e[p] = "permitir";
    if (Object.keys(e).length > 0) r[o.roleId] = e;
  }
  return r;
}

export function estadoDe(r: Rascunho, roleId: string, p: Permission): EstadoDaPermissao {
  return r[roleId]?.[p] ?? "herdar";
}

export function comEstado(r: Rascunho, roleId: string, p: Permission, estado: EstadoDaPermissao): Rascunho {
  const e = { ...(r[roleId] ?? {}) };
  if (estado === "herdar") delete e[p];
  else e[p] = estado;
  const next: Record<string, Partial<Record<Permission, "negar" | "permitir">>> = { ...r };
  if (Object.keys(e).length === 0) delete next[roleId];
  else next[roleId] = e;
  return next;
}

/** A entrada inteira do cargo, como `overwrite.set` a leva (§15.4); listas em ordem estável. */
export function entradaDe(r: Rascunho, roleId: string): { allow: Permission[]; deny: Permission[] } {
  const e = r[roleId] ?? {};
  const de = (estado: "negar" | "permitir") =>
    (Object.keys(e) as Permission[]).filter((p) => e[p] === estado).sort();
  return { allow: de("permitir"), deny: de("negar") };
}

export function listaDe(r: Rascunho): Sobrescrita[] {
  return Object.keys(r).map((roleId) => ({ roleId, ...entradaDe(r, roleId) }));
}

/** Os cargos cuja entrada mudou — uma `overwrite.set` para cada. */
export function cargosMudados(original: Rascunho, atual: Rascunho): string[] {
  const ids = new Set([...Object.keys(original), ...Object.keys(atual)]);
  return [...ids].filter((id) => JSON.stringify(entradaDe(original, id)) !== JSON.stringify(entradaDe(atual, id)));
}

/** §10 3.4 — só o que faz sentido ali: texto no canal de texto, voz na sala, as duas na categoria. */
export function permissoesDoEscopo(tipo: ChannelType | "categoria"): readonly Permission[] {
  if (tipo === "text") return PERMISSOES_DE_TEXTO;
  if (tipo === "voice") return PERMISSOES_DE_VOZ;
  return [...PERMISSOES_DE_TEXTO, ...PERMISSOES_DE_VOZ];
}
