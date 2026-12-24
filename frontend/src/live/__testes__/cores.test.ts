/**
 * O catálogo de §6.4.2 é constante de protocolo.
 *
 * O teste que importa não é "o azul é azul": é que o **número** de cada cor não pode mudar,
 * porque ele viaja em material assinado. Reordenar o catálogo mudaria a cor de todo cargo já
 * gravado em todo log — e este arquivo é o que faz esse erro doer aqui em vez de lá.
 */

import { describe, expect, it } from "vitest";
import {
  CATALOGO,
  CORES_DE_CARGO,
  HEX_DO_CATALOGO,
  numeroDaCor,
  numeroMaisProximo,
  tokenDaCor,
  varDeCor,
} from "../../ipc/cores";
import { contraste } from "../../lib/cor";
import tokens from "../../styles/tokens.css?raw";

describe("catálogo de cores (§6.4.2)", () => {
  it("os oito números são exatamente os da tabela normativa", () => {
    expect([...CATALOGO]).toEqual([
      "role-gold",
      "role-blue",
      "role-green",
      "role-red",
      "role-purple",
      "role-pink",
      "role-neutral",
      "accent",
    ]);
  });

  it("cargo vai só até 6: `accent` não é atribuível a cargo", () => {
    expect(CORES_DE_CARGO).toHaveLength(7);
    expect(CORES_DE_CARGO).not.toContain("accent");
    expect(numeroDaCor("accent")).toBe(7);
  });

  it("token → número e volta", () => {
    for (const [i, token] of CATALOGO.entries()) {
      expect(numeroDaCor(token)).toBe(i);
      expect(tokenDaCor(i)).toBe(token);
    }
  });

  it("aceita a string de número que `UserRef.avatarColor` traz do fio", () => {
    expect(tokenDaCor("3")).toBe("role-red");
    expect(tokenDaCor(3)).toBe("role-red");
  });

  it("fora da faixa é `null`, não uma cor inventada", () => {
    for (const bruto of [8, -1, 1.5, "role-red", "", null, undefined, {}]) {
      expect(tokenDaCor(bruto)).toBeNull();
    }
    expect(numeroDaCor("azul-que-nao-existe")).toBeNull();
  });

  it("`varDeCor` cai num fallback NOMEADO, nunca numa variável inexistente", () => {
    expect(varDeCor(1)).toBe("var(--color-role-blue)");
    expect(varDeCor(99)).toBe("var(--color-role-neutral)");
    // A cor 7 é dado do log: tem variável própria, que a cor de destaque da conta não mexe.
    expect(varDeCor(99, "accent")).toBe("var(--color-avatar-accent)");
    expect(varDeCor(7)).toBe("var(--color-avatar-accent)");
  });
});

describe("cor curada mais próxima de uma cor livre (§6.4.2, emenda de 2026-12-08)", () => {
  it("o espelho em TS é o mesmo hex de `tokens.css`", () => {
    for (const token of CATALOGO) {
      const variavel = token === "accent" ? "--color-avatar-accent" : `--color-${token}`;
      const m = new RegExp(`${variavel}:\\s*(#[0-9a-fA-F]{6})`).exec(tokens);
      expect(m?.[1]?.toLowerCase(), variavel).toBe(HEX_DO_CATALOGO[token]);
    }
  });

  it("toda cor curada de cargo lê como texto em qualquer superfície, inclusive a do cartão (§5.4)", () => {
    const superficies = [...tokens.matchAll(/--color-surface-(?:app|sidebar|primary|elevated): (#[0-9a-f]{6});/g)].map((m) => m[1]!);
    expect(superficies).toHaveLength(4);
    for (const token of CORES_DE_CARGO) {
      for (const superficie of superficies) {
        expect(contraste(HEX_DO_CATALOGO[token], superficie), `${token} sobre ${superficie}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("cada cor do catálogo é a mais próxima de si mesma", () => {
    for (const [i, token] of CATALOGO.entries()) {
      expect(numeroMaisProximo(HEX_DO_CATALOGO[token], "avatar")).toBe(i);
    }
  });

  it("cargo nunca recebe `accent`, mesmo com a cor livre colada nele", () => {
    expect(numeroMaisProximo(HEX_DO_CATALOGO.accent, "avatar")).toBe(7);
    expect(numeroMaisProximo(HEX_DO_CATALOGO.accent, "cargo")).toBeLessThan(7);
  });

  it("um vermelho livre cai no vermelho, um verde no verde", () => {
    expect(numeroMaisProximo("#ff0000", "avatar")).toBe(numeroDaCor("role-red"));
    expect(numeroMaisProximo("#00aa55", "cargo")).toBe(numeroDaCor("role-green"));
  });
});
