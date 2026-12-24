import { numeroDaCor, numeroMaisProximo } from "../../ipc/cores";
import { numeroDaCorLivre } from "../../lib/cor";
import { trimCollapseNFKC } from "../../lib/texto";
import type { AvatarColor, Community, Permission, Role, RoleColor } from "../../domain/types";

/**
 * O que está por salvar nas Configurações da comunidade (U-23). Mora fora das abas porque trocar
 * de aba, ou de cargo, desmonta o formulário: o que a pessoa tinha mexido sumia sem aviso.
 *
 * O rascunho guarda só os campos tocados. Os outros seguem o núcleo, e salvar um cargo não desfaz
 * o que outra pessoa mudou nele enquanto o editor estava aberto.
 */
export interface CamposDoCargo {
  name: string;
  color: RoleColor;
  /** §6.4.2 — cor livre `#rrggbb`; ausente, vale `color`. */
  colorRgb?: string | undefined;
  mentionable: boolean;
  permissions: Permission[];
}
export type RascunhoDeCargo = Partial<CamposDoCargo>;
export type RascunhosDeCargo = Record<string, RascunhoDeCargo>;

/** O cargo que ainda não existe: só vira cargo no "Criar cargo" (§11, D13). */
export const ID_DO_CARGO_NOVO = "novo";
export const CARGO_EM_BRANCO: Role = {
  id: ID_DO_CARGO_NOVO,
  name: "",
  color: "role-neutral",
  position: 0,
  permissions: [],
  mentionable: false,
  memberCount: 0,
};

export function camposDoCargo(role: Role, rascunho: RascunhoDeCargo = {}): CamposDoCargo {
  const { name, color, colorRgb, mentionable, permissions } = role;
  return { name, color, colorRgb, mentionable, permissions, ...rascunho };
}

/**
 * O que continua por salvar depois de `enviado` entrar: os campos continuam ligados enquanto a
 * escrita está no ar, e o que se mexe nesse meio-tempo não foi junto.
 */
export function semOEnviado<T extends object>(atual: T, enviado: T): T {
  return Object.fromEntries(
    Object.entries(atual).filter(([campo, valor]) => (enviado as Record<string, unknown>)[campo] !== valor),
  ) as T;
}

function corNoFio(campos: CamposDoCargo): { color?: number; colorRgb?: number } {
  // A cor livre leva a curada mais próxima no `u8` (§6.4.2 regra 1); a curada sozinha a limpa (regra 2).
  const cor =
    campos.colorRgb !== undefined
      ? numeroMaisProximo(campos.colorRgb, "cargo")
      : numeroDaCor(campos.color);
  return {
    ...(cor !== null ? { color: cor } : {}),
    ...(campos.colorRgb !== undefined ? { colorRgb: numeroDaCorLivre(campos.colorRgb) } : {}),
  };
}

/** O que `role.update` precisa levar. Vazio: nada por salvar, mesmo que os campos tenham sido tocados. */
export function mudancasDoCargo(role: Role, rascunho: RascunhoDeCargo = {}) {
  const campos = camposDoCargo(role, rascunho);
  const nome = trimCollapseNFKC(campos.name);
  const salvas = new Set(role.permissions);
  const corMudou =
    campos.color !== role.color || (campos.colorRgb ?? null) !== (role.colorRgb ?? null);
  const permissoesMudaram =
    campos.permissions.length !== salvas.size || campos.permissions.some((p) => !salvas.has(p));
  return {
    ...(nome !== role.name ? { name: nome } : {}),
    ...(corMudou ? corNoFio(campos) : {}),
    ...(campos.mentionable !== role.mentionable ? { mentionable: campos.mentionable } : {}),
    ...(permissoesMudaram ? { permissions: campos.permissions } : {}),
  };
}

export function cargoSujo(role: Role, rascunho?: RascunhoDeCargo): boolean {
  return rascunho !== undefined && Object.keys(mudancasDoCargo(role, rascunho)).length > 0;
}

/** O que `role.create` leva: o cargo inteiro, de uma vez. */
export function cargoParaCriar(rascunho: RascunhoDeCargo) {
  const campos = camposDoCargo(CARGO_EM_BRANCO, rascunho);
  const { color = 6, ...livre } = corNoFio(campos);
  return {
    name: trimCollapseNFKC(campos.name),
    color,
    ...livre,
    permissions: campos.permissions,
    mentionable: campos.mentionable,
  };
}

/** Avisa as Configurações de que há uma escrita no ar: até ela responder, nada as fecha. */
export type AcompanharEscrita = (escrever: () => Promise<void>) => Promise<void>;

export type RascunhoDaIdentidade = Partial<{
  name: string;
  description: string;
  iconColor: AvatarColor;
  /** §6.4.2 — a imagem escolhida, WebP em base64; `null` tira a que está salva. */
  iconImage: string | null;
}>;

/** O que `community.update` precisa levar; vazio, nada por salvar. */
export function mudancasDaIdentidade(community: Community, rascunho: RascunhoDaIdentidade) {
  const nome = trimCollapseNFKC(rascunho.name ?? community.name);
  const descricao = (rascunho.description ?? community.description ?? "").trim();
  const cor =
    rascunho.iconColor !== undefined && rascunho.iconColor !== community.iconColor
      ? numeroDaCor(rascunho.iconColor)
      : null;
  const { iconImage } = rascunho;
  // Tirar a imagem que nem estava salva não muda nada: era só a escolhida e desistida.
  const imagemMudou = typeof iconImage === "string" || (iconImage === null && community.iconImageId !== undefined);
  return {
    ...(nome !== community.name ? { name: nome } : {}),
    // Cor é u8 na escrita (§6.4.2): constante de protocolo, não tema.
    ...(cor !== null ? { iconColor: cor } : {}),
    ...(imagemMudou ? { iconImage } : {}),
    ...(descricao !== (community.description ?? "") ? { description: descricao } : {}),
  };
}
