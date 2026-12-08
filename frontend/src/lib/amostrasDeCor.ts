import type { AmostraDeCor } from "../components/ui/ColorPicker";
import type { AvatarColor, RoleColor } from "../domain/types";
import { HEX_DO_CATALOGO } from "../ipc/cores";
import { AVATAR_COLORS } from "./avatar";

/**
 * As cores curadas de §6.4.2 como amostras do seletor (`ColorPicker`). O `id` é o token: é o
 * que o fio leva no `u8`; a cor livre vai ao lado dele.
 */
export const NOME_DA_COR: Record<AvatarColor, string> = {
  accent: "Violeta",
  "role-blue": "Azul",
  "role-green": "Verde",
  "role-gold": "Dourado",
  "role-red": "Vermelho",
  "role-purple": "Roxo",
  "role-pink": "Rosa",
  "role-neutral": "Cinza",
};

export const AMOSTRAS_DE_AVATAR: readonly AmostraDeCor[] = AVATAR_COLORS.map((cor) => ({
  id: cor,
  hex: HEX_DO_CATALOGO[cor],
  label: NOME_DA_COR[cor],
}));

/** `accent` não é cor de cargo (§6.4.2): um cargo nela se confundiria com o sistema. */
export const AMOSTRAS_DE_CARGO: readonly AmostraDeCor[] = AVATAR_COLORS.filter(
  (cor): cor is RoleColor => cor !== "accent",
).map((cor) => ({ id: cor, hex: HEX_DO_CATALOGO[cor], label: NOME_DA_COR[cor] }));
