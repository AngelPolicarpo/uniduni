/**
 * A cor de destaque da conta (aba Aparência, emenda de 2026-12-08): os papéis de §5.3
 * sobrescritos em `:root`, e removidos ao voltar ao padrão.
 */

import { describe, expect, it } from "vitest";
import { TINTA_CLARA, contraste } from "../cor";
import { DESTAQUE_PADRAO, aplicarCorDeDestaque, coresDoDestaque, destaqueLegivel } from "../tema";

function raizFalsa() {
  const props = new Map<string, string>();
  return {
    props,
    style: {
      setProperty: (k: string, v: string) => void props.set(k, v),
      removeProperty: (k: string) => void props.delete(k),
    },
  } as unknown as HTMLElement & { props: Map<string, string> };
}

describe("coresDoDestaque", () => {
  it("o padrão mantém o texto branco de `tokens.css`", () => {
    expect(coresDoDestaque(DESTAQUE_PADRAO).textoSobre).toBe(TINTA_CLARA);
  });

  it("um destaque claro troca o texto branco por uma tinta legível", () => {
    const c = coresDoDestaque("#f5e663");
    expect(c.textoSobre).not.toBe(TINTA_CLARA);
    expect(contraste(c.padrao, c.textoSobre)).toBeGreaterThanOrEqual(4.5);
  });

  it("clareia ações com texto escuro e escurece ações com texto claro", () => {
    for (const hex of ["#e5636b", "#999999", "#ffffff", "#4cc38a"]) {
      const cores = coresDoDestaque(hex);
      expect(cores.baseDaAcao).toBe(TINTA_CLARA);
      expect(contraste(cores.padrao, cores.textoSobre)).toBeGreaterThanOrEqual(4.5);
    }
    expect(coresDoDestaque(DESTAQUE_PADRAO).baseDaAcao).toBe("#000000");
  });

  it("deriva hover e pressionado da própria cor", () => {
    const c = coresDoDestaque("#4cc38a");
    expect(c.padrao).toBe("#4cc38a");
    expect(c.hover).not.toBe(c.padrao);
    expect(c.pressionado).not.toBe(c.padrao);
    expect(c.fundoSuave).toBe("rgba(76, 195, 138, 0.16)");
  });

  it("legibilidade sobre o fundo do app", () => {
    expect(destaqueLegivel(DESTAQUE_PADRAO)).toBe(true);
    expect(destaqueLegivel("#1a1030")).toBe(false);
  });
});

describe("aplicarCorDeDestaque", () => {
  it("aplica os papéis e remove todos ao voltar ao padrão", () => {
    const raiz = raizFalsa();
    aplicarCorDeDestaque("#4fa3d1", raiz);
    expect([...raiz.props.keys()].sort()).toEqual([
      "--color-accent-action-base",
      "--color-accent-active",
      "--color-accent-default",
      "--color-accent-hover",
      "--color-accent-muted-bg",
      "--color-text-on-accent",
    ]);
    expect(raiz.props.get("--color-accent-default")).toBe("#4fa3d1");

    aplicarCorDeDestaque(null, raiz);
    expect(raiz.props.size).toBe(0);
  });

  it("nunca toca a cor 7 do catálogo, que é dado do log", () => {
    const raiz = raizFalsa();
    aplicarCorDeDestaque("#e5636b", raiz);
    expect(raiz.props.has("--color-avatar-accent")).toBe(false);
  });

  it("valor que não é cor equivale a voltar ao padrão", () => {
    const raiz = raizFalsa();
    aplicarCorDeDestaque("#4fa3d1", raiz);
    aplicarCorDeDestaque("azul", raiz);
    expect(raiz.props.size).toBe(0);
  });
});
