/**
 * O prazo do que vence no futuro (§10, 3.1b). A lista de convites usava o carimbo de
 * passado (`formatRelativeTime`), que prende o futuro em zero: todo convite com prazo
 * aparecia "expira agora mesmo".
 */

import { describe, expect, it } from "vitest";
import { formatRelativeTime, formatTimeUntil } from "../format";

const AGORA = new Date("2026-12-07T12:00:00.000Z");
const daqui = (ms: number) => new Date(AGORA.getTime() + ms).toISOString();
const MIN = 60_000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;

describe("formatTimeUntil", () => {
  it("as três escolhas do formulário voltam com o número escolhido", () => {
    expect(formatTimeUntil(daqui(1 * DIA), AGORA)).toBe("em 1 dia");
    expect(formatTimeUntil(daqui(7 * DIA), AGORA)).toBe("em 7 dias");
    expect(formatTimeUntil(daqui(30 * DIA), AGORA)).toBe("em 30 dias");
  });

  it("o prazo encolhe em horas, minutos e menos de um minuto", () => {
    expect(formatTimeUntil(daqui(23 * HORA), AGORA)).toBe("em 23 h");
    expect(formatTimeUntil(daqui(5 * MIN), AGORA)).toBe("em 5 min");
    expect(formatTimeUntil(daqui(20_000), AGORA)).toBe("em menos de 1 min");
  });

  it("prazo longo vira meses e, além de um ano, data", () => {
    expect(formatTimeUntil(daqui(90 * DIA), AGORA)).toBe("em 3 meses");
    expect(formatTimeUntil(daqui(400 * DIA), AGORA)).toMatch(/^em \d+ de [a-zç]+ de 2028$/);
  });

  it("vencido é null: o texto do vencido é de quem chama", () => {
    expect(formatTimeUntil(daqui(0), AGORA)).toBeNull();
    expect(formatTimeUntil(daqui(-5 * MIN), AGORA)).toBeNull();
  });

  it("o carimbo de passado continua prendendo o futuro — é por isso que ele não serve aqui", () => {
    expect(formatRelativeTime(daqui(7 * DIA), AGORA)).toBe("agora mesmo");
  });
});
