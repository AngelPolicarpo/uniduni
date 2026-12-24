/**
 * `backend-v2.md` §11.4 (fecha `DS-29`, emenda de 2026-12-01, B82) — o aviso acionável da
 * interface do host quando o relógio desta máquina está atrás do último carimbo do log.
 *
 * O que se afirma: a frase diz o atraso por extenso, o que o app já fez (aceita e carimba com
 * o último horário — R-1) e o que a pessoa faz. Sem a terceira parte não seria acionável.
 */

import { describe, expect, it } from "vitest";
import { atrasoPorExtenso, textoDoRelogioAtrasado } from "../avisoDeRelogio";

describe("§11.4 — o relógio do host atrás do log", () => {
  it("o atraso sai na maior unidade inteira, com o número concordando", () => {
    expect(atrasoPorExtenso(5 * 60_000)).toBe("5 minutos");
    expect(atrasoPorExtenso(60_000)).toBe("1 minuto");
    expect(atrasoPorExtenso(3 * 3_600_000 + 59 * 60_000)).toBe("3 horas");
    expect(atrasoPorExtenso(3_600_000)).toBe("1 hora");
    expect(atrasoPorExtenso(2 * 86_400_000)).toBe("2 dias");
    expect(atrasoPorExtenso(86_400_000)).toBe("1 dia");
  });

  it("a frase diz o que aconteceu, o que o app fez e o que fazer", () => {
    const t = textoDoRelogioAtrasado("Vale do Código", 2 * 3_600_000);
    expect(t).toContain("O relógio deste computador está 2 horas atrás do último registro de Vale do Código.");
    expect(t).toContain("as mensagens novas saem com o horário desse registro");
    expect(t).toContain("Acerte a data e a hora do sistema.");
  });
});
