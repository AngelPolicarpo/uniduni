import { describe, expect, it } from "vitest";
import { quemReagiu } from "../quemReagiu";

describe("quem reagiu (§9 2.1)", () => {
  it("sem os nomes, diz a contagem", () => {
    expect(quemReagiu("👍", 1)).toBe("1 pessoa reagiu com 👍");
    expect(quemReagiu("👍", 5)).toBe("5 pessoas reagiram com 👍");
  });
  it("concorda com quantas pessoas são, e agrega depois de seis nomes", () => {
    expect(quemReagiu("👍", 1, ["Ana"])).toBe("Ana reagiu com 👍");
    expect(quemReagiu("👍", 2, ["Ana", "Bia"])).toBe("Ana e Bia reagiram com 👍");
    expect(quemReagiu("👍", 9, ["A", "B", "C", "D", "E", "F", "G"])).toBe("A, B, C, D, E, F e mais 3 reagiram com 👍");
  });
});
