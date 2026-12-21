import type { AvatarColor, PresenceStatus } from "../domain/types";

/**
 * Avatares e ícones de comunidade — §7 (0.1, 0.4) e §6 (Avatar).
 *
 * A spec pede "iniciais sobre cor gerada a partir do ID do usuário", sem
 * upload de imagem no v1. A paleta reaproveita as 7 cores curadas de cargo
 * (§5.4) + o accent do produto, em vez de inventar uma paleta paralela.
 */
export const AVATAR_COLORS: AvatarColor[] = [
  "accent",
  "role-blue",
  "role-green",
  "role-gold",
  "role-red",
  "role-purple",
  "role-pink",
  "role-neutral",
];

/**
 * Preenchimento sólido + tinta escura. As cores de §5.4 são validadas para
 * contraste *como texto sobre superfície escura*; usadas como fundo, o par
 * legível nas 8 é a tinta `surface-app`, não branco (branco sobre
 * `role-gold` ficaria ilegível).
 */
export const AVATAR_BG_CLASS: Record<AvatarColor, string> = {
  // Variável fixa, não o accent do tema: a cor de destaque da conta não repinta os outros.
  accent: "bg-avatar-accent",
  "role-gold": "bg-role-gold",
  "role-blue": "bg-role-blue",
  "role-green": "bg-role-green",
  "role-red": "bg-role-red",
  "role-purple": "bg-role-purple",
  "role-pink": "bg-role-pink",
  "role-neutral": "bg-role-neutral",
};

export const PRESENCE_BG_CLASS: Record<PresenceStatus, string> = {
  online: "bg-presence-online",
  idle: "bg-presence-idle",
  dnd: "bg-presence-dnd",
  // Invisível se mostra como offline para os outros (§2).
  invisible: "bg-transparent",
  offline: "bg-transparent",
};

export const PRESENCE_LABEL: Record<PresenceStatus, string> = {
  online: "Online",
  idle: "Ausente",
  dnd: "Ocupado",
  invisible: "Invisível",
  offline: "Offline",
};

/** Conectores que não viram inicial: "Vale do Código" → "VC". */
const IGNORED_WORDS = new Set(["de", "da", "do", "das", "dos", "e", "d"]);

function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

/**
 * "Ana Torres" → "AT" · "Vale do Código" → "VC" · "Ateliê" → "AT".
 * Nunca devolve string vazia enquanto houver ao menos uma letra/dígito.
 */
export function initialsFrom(name: string): string {
  // Evita cortar pares substitutos em nomes com emojis, letras fora do BMP
  // ou ideogramas. Símbolos no começo não escondem a primeira letra do nome.
  const words = stripDiacritics(name).match(/[\p{L}\p{N}]+/gu) ?? [];
  const relevantes = words.filter((word) => !IGNORED_WORDS.has(word.toLowerCase()));
  const nomes = relevantes.length > 0 ? relevantes : words;
  const primeiro = nomes[0];
  const ultimo = nomes.at(-1);
  if (!primeiro || !ultimo) return "?";

  const letras = nomes.length === 1
    ? Array.from(primeiro).slice(0, 2).join("")
    : Array.from(primeiro)[0] + Array.from(ultimo)[0];
  return Array.from(letras.toUpperCase()).slice(0, 2).join("");
}

/** Hash estável (djb2) — mesma seed sempre gera a mesma cor. */
function hash(seed: string): number {
  let value = 5381;
  for (let i = 0; i < seed.length; i += 1) {
    value = (value * 33) ^ seed.charCodeAt(i);
  }
  return Math.abs(value);
}

export function avatarColorFromSeed(seed: string): AvatarColor {
  return AVATAR_COLORS[hash(seed) % AVATAR_COLORS.length];
}

/**
 * "Gerar outra cor" (§7, 0.1) — sempre devolve uma cor diferente da atual,
 * senão o clique parece não ter funcionado.
 */
export function nextAvatarColor(current: AvatarColor): AvatarColor {
  const options = AVATAR_COLORS.filter((color) => color !== current);
  return options[Math.floor(Math.random() * options.length)];
}
