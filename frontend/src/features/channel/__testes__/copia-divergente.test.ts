/**
 * §18.9 (emenda de 2026-12-02, B70) — as frases da comunidade bifurcada.
 *
 * O que se fixa é o que cada lado pode fazer de verdade: quem hospeda escolhe o computador que
 * fica; o membro não escolhe ramo nenhum (quem escreve no log é o host) e só verifica de novo.
 * E nenhuma frase diz que algo se perdeu — a cópia local fica inteira até ser excluída.
 */

import { describe, expect, it } from "vitest";
import { textosDaCopiaDivergente } from "../textosDaCopiaDivergente";

describe("§18.9 — a faixa da comunidade bifurcada", () => {
  it("quem hospeda escolhe o computador, e a frase diz o que fazer em cada um", () => {
    const t = textosDaCopiaDivergente("Forquilha", true);
    expect(t.titulo).toContain("Forquilha");
    expect(t.botaoManter).toBe("Continuar hospedando aqui");
    expect(t.corpo).toContain("Continuar hospedando aqui");
    expect(t.corpo).toContain("Excluir esta cópia");
    // Manter decide o destino de quem ficou com a outra cópia: a confirmação diz qual é.
    expect(t.confirmarManter.corpo).toContain("convite novo");
  });

  it("o membro não escolhe ramo: verifica de novo, e sabe o que o aviso de volta significa", () => {
    const t = textosDaCopiaDivergente("Forquilha", false);
    expect(t.botaoManter).toBe("Verificar de novo");
    expect(t.corpo).toContain("Verificar de novo");
    expect(t.corpo).toContain("convite novo");
    expect(t.corpo).not.toMatch(/escolha qual|escolher qual ramo/);
  });

  it("nada diz que algo se perdeu antes de a pessoa excluir", () => {
    for (const hospedo of [true, false]) {
      const t = textosDaCopiaDivergente("Forquilha", hospedo);
      expect(t.corpo).toContain("continua legível");
      expect(`${t.titulo} ${t.corpo}`).not.toMatch(/perd/);
      expect(t.confirmarExcluir).toContain("Não pode ser desfeito.");
    }
  });
});
