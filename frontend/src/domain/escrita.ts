import type { Community } from "./types";

/**
 * Por que não se escreve nesta comunidade por este computador, por cargo nenhum:
 *
 * - `historico`: encerrada, ou eu não faço mais parte (§18.4 passo 5, §18.5);
 * - `entrando`: ninguém que possa me receber respondeu ainda;
 * - `noutro-computador`: esta conta está em uso em outro, e dois não escrevem ao mesmo tempo;
 * - `nao-abriu`: o que está neste computador não pôde ser lido.
 */
export type EscritaSuspensa = "historico" | "entrando" | "noutro-computador" | "nao-abriu";

export function escritaSuspensa(c: Community | undefined): EscritaSuspensa | null {
  if (c === undefined) return null;
  if (c.removedReason !== undefined || c.endedAt !== undefined) return "historico";
  switch (c.connection.status) {
    case "joining":
      return "entrando";
    case "elsewhere":
      return "noutro-computador";
    case "failed":
      return "nao-abriu";
    default:
      return null;
  }
}
