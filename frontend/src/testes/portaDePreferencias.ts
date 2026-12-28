import { vi } from "vitest";

import type { PortaDeEscritaPreferencias } from "../store/settingsStore";

type Espioes = { [K in keyof PortaDeEscritaPreferencias]: ReturnType<typeof vi.fn<PortaDeEscritaPreferencias[K]>> };

/** O núcleo que guarda as preferências e aceita tudo; `sobre` troca o que o teste precisa ver responder de outro jeito. */
export function portaDePreferencias(sobre: Partial<PortaDeEscritaPreferencias> = {}): Espioes {
  const porta: PortaDeEscritaPreferencias = {
    setDevice: async () => ({}),
    setVolume: async () => ({}),
    setParticipantVolume: async () => ({}),
    setNotifications: async () => ({}),
    setThirdPartyStun: async () => ({}),
    setCallHelp: async () => ({}),
    diagnosticar: async () => ({ natType: "moderate", peerCount: 3 }),
    lerRede: async () => ({
      thirdPartyStun: { enabled: true, servers: [], source: "default" },
      callHelp: "sala",
      nonDefault: [],
      integrity: [],
      invalidConfig: [],
    }),
    ...sobre,
  };
  return Object.fromEntries(Object.entries(porta).map(([nome, f]) => [nome, vi.fn(f as never)])) as unknown as Espioes;
}
