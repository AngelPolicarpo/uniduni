import { formatTimeUntil } from "../../lib/format";
import type { Invite } from "../../domain/types";

/** Delta U-04 — texto obrigatório, e a razão de o código de terceiros não aparecer. */
export const TEXTO_U04 =
  "Só quem criou um convite vê o código dele. Isso impede que alguém emita convites em nome de outra pessoa.";

/**
 * Delta U-05 — a tela declara que não há aprovação manual, e o que fazer se o link vazar. Fica
 * no diálogo, e não na seção: todo convite passa por ele, inclusive o de "Convidar pessoas" no
 * rail, que o abre direto.
 */
export const TEXTO_U05 =
  "Quem tem o link entra direto, sem aprovação. Se ele vazar, revogue o convite.";

const usosPorExtenso = (n: number) => `${n} ${n === 1 ? "uso" : "usos"}`;

/** "2 usos", "1 uso", "3 de 10 usos". */
export function textoDosUsos({ uses, maxUses }: Invite): string {
  return maxUses ? `${uses} de ${usosPorExtenso(maxUses)}` : usosPorExtenso(uses);
}

/** A expiração da linha do convite: o prazo que falta, não o que passou. */
export function textoDaExpiracao(expiresAt: string | undefined): string {
  if (!expiresAt) return "sem expiração";
  const prazo = formatTimeUntil(expiresAt);
  return prazo === null ? "expirado" : `expira ${prazo}`;
}

/** Até quando vale o convite que acabou de ser criado, na resposta de `invite.create`. */
export function validadeDoConvite({ expiresAt, maxUses }: { expiresAt?: number; maxUses?: number }): string {
  const prazo = expiresAt === undefined ? null : formatTimeUntil(new Date(expiresAt).toISOString());
  if (prazo !== null && maxUses) return `Expira ${prazo} ou depois de ${usosPorExtenso(maxUses)}.`;
  if (prazo !== null) return `Expira ${prazo}, sem limite de usos.`;
  if (maxUses) return `Não expira, e vale para ${usosPorExtenso(maxUses)}.`;
  return "Não expira nem tem limite de usos.";
}
