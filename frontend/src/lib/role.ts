import type { CSSProperties } from "react";

import type { RoleColor } from "../domain/types";
import { AVATAR_BG_CLASS } from "./avatar";
import { ajustarLuminosidade, contraste, TINTA_ESCURA } from "./cor";

/**
 * As 7 cores curadas de cargo (§5.4) aplicadas como **texto** — nome do autor
 * no chat, nome do membro na lista, pill de cargo. É o uso para o qual elas
 * foram pré-validadas de contraste; como preenchimento, quem manda é
 * `AVATAR_BG_CLASS` (`lib/avatar.ts`), que troca a tinta.
 */
export const ROLE_TEXT_CLASS: Record<RoleColor, string> = {
  "role-gold": "text-role-gold",
  "role-blue": "text-role-blue",
  "role-green": "text-role-green",
  "role-red": "text-role-red",
  "role-purple": "text-role-purple",
  "role-pink": "text-role-pink",
  "role-neutral": "text-role-neutral",
};

/**
 * §6.4.2 (emenda de 2026-12-08) — o cargo pode ter cor livre, que não tem classe: vai em
 * `style`. Como **texto** ela passa antes pelo piso de legibilidade — clareada até
 * `CONTRASTE_DO_NOME` sobre o fundo escuro —, porque o editor só avisa e uma cor escolhida no
 * escuro deixaria o nome ilegível em toda linha do chat. As curadas já são pré-validadas.
 */
export const CONTRASTE_DO_NOME = 4.5;

export interface CorAplicada {
  className: string;
  style?: CSSProperties;
}

/** A cor livre clareada até ser legível como texto sobre `TINTA_ESCURA`. */
export function legivelComoTexto(hex: string): string {
  let atual = hex;
  for (let i = 0; i < 25 && contraste(atual, TINTA_ESCURA) < CONTRASTE_DO_NOME; i++) {
    atual = ajustarLuminosidade(atual, 0.04);
  }
  return atual;
}

export function corDoCargoComoTexto(role: { color: RoleColor; colorRgb?: string }): CorAplicada {
  return role.colorRgb !== undefined
    ? { className: "", style: { color: legivelComoTexto(role.colorRgb) } }
    : { className: ROLE_TEXT_CLASS[role.color] };
}

/** Como preenchimento (o ponto ao lado do nome do cargo): a cor como foi escolhida. */
export function corDoCargoComoFundo(role: { color: RoleColor; colorRgb?: string }): CorAplicada {
  return role.colorRgb !== undefined
    ? { className: "", style: { backgroundColor: role.colorRgb } }
    : { className: AVATAR_BG_CLASS[role.color] };
}
