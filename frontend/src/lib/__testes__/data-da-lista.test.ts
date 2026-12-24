/** A data da lista de conversas (U-33): "12:00" de três dias atrás parecia de hoje. */

import { describe, expect, it } from "vitest";
import { formatListTimestamp } from "../format";

const AGORA = new Date(2026, 2, 12, 9, 30);

describe("formatListTimestamp", () => {
  it("hoje é a hora, e ontem é ontem, mesmo com poucos minutos entre os dois", () => {
    expect(formatListTimestamp(new Date(2026, 2, 12, 0, 5), AGORA)).toBe("00:05");
    expect(formatListTimestamp(new Date(2026, 2, 11, 23, 55), AGORA)).toBe("ontem");
  });

  it("antes disso é o dia, e o ano só entra quando é outro", () => {
    expect(formatListTimestamp(new Date(2026, 2, 9, 12, 0), AGORA)).toBe("9 mar");
    expect(formatListTimestamp(new Date(2025, 11, 31, 12, 0), AGORA)).toBe("31 dez 2025");
  });
});
