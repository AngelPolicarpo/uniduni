import { expect, it } from "vitest";
import { initialsFrom } from "../avatar";

it.each([
  ["Vale do Código", "VC"],
  ["Ateliê", "AT"],
  ["🎨 Ana da Costa", "AC"],
  ["🖋️ Álvaro", "AL"],
  ["𠀀 Lu", "𠀀L"],
  ["D", "D"],
  ["🌟", "?"],
])("gera iniciais completas para %s", (name, initials) => {
  expect(initialsFrom(name)).toBe(initials);
});
