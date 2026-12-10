import { describe, expect, it } from "vitest";
import { handleDaChave } from "../handle";

/**
 * §6.1 — os vetores vêm de `computeHandle` do núcleo (`core/src/l0/identity`), calculados
 * sobre as mesmas chaves; o primeiro é o par real do app sob Xvfb, que a tela mostrou como
 * "@29zw-vv35".
 */
describe("handleDaChave (§6.1) — a mesma conta do núcleo", () => {
  it.each([
    ["127fcdec659eed38065a41b80402641430c567ec834b7d8a8ab4c4d4998c90b5", "@29zw-vv35"],
    ["bb".repeat(32), "@qexv-qexv"],
    ["00".repeat(32), "@0000-0000"],
    ["ff".repeat(32), "@zzzz-zzzz"],
    ["0123456789abcdef".repeat(4), "@04hm-asw9"],
  ])("%s → %s", (chave, handle) => {
    expect(handleDaChave(chave)).toBe(handle);
    expect(handleDaChave(chave.toUpperCase())).toBe(handle);
  });

  it("o que não é chave não vira identificador", () => {
    expect(handleDaChave("")).toBeNull();
    expect(handleDaChave("canal-geral")).toBeNull();
  });
});
