/**
 * `backend-v2.md` §11.4 — o aviso de que o relógio deste computador está errado.
 *
 * O que se afirma: a frase diz a diferença por extenso e para que lado, o que o app já fez e o que a
 * pessoa faz. Sem a terceira parte não seria acionável.
 */

import { describe, expect, it } from "vitest";
import { diferencaPorExtenso, textoDoRelogio } from "../avisoDeRelogio";

describe("§11.4 — o relógio deste computador errado", () => {
  it("a diferença sai na maior unidade inteira, com o número concordando", () => {
    expect(diferencaPorExtenso(5 * 60_000)).toBe("5 minutos");
    expect(diferencaPorExtenso(60_000)).toBe("1 minuto");
    expect(diferencaPorExtenso(3 * 3_600_000 + 59 * 60_000)).toBe("3 horas");
    expect(diferencaPorExtenso(3_600_000)).toBe("1 hora");
    expect(diferencaPorExtenso(2 * 86_400_000)).toBe("2 dias");
    expect(diferencaPorExtenso(86_400_000)).toBe("1 dia");
  });

  it("a frase diz o que aconteceu, o que o app fez e o que fazer", () => {
    expect(textoDoRelogio(-2 * 3_600_000)).toContain("O relógio deste computador está 2 horas atrasado.");
    expect(textoDoRelogio(86_400_000)).toContain("O relógio deste computador está 1 dia adiantado.");
    expect(textoDoRelogio(86_400_000)).toContain("O Uniduni desconta a diferença no que você escreve.");
    expect(textoDoRelogio(86_400_000)).toContain("Acerte a data e a hora do sistema");
  });
});
