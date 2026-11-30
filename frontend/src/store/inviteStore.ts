import { create } from "zustand";
import { persist } from "zustand/middleware";
import { normalizeInviteCode } from "../mocks/dataset";

/**
 * Convite pendente (§4 · fluxo A2).
 *
 * O link é aberto *fora* do app, às vezes por quem nem tem identidade ainda. O deep link
 * de §3.5 (`comunidadep2p://join/<CODE16>`, `live/deeplink.ts`) guarda o código aqui e a
 * pessoa segue para o onboarding; depois de a identidade existir, o preview (0.3) é
 * retomado a partir deste estado — sem exigir colar o código de novo.
 *
 * Persistido porque um reload no meio do onboarding não pode perder o
 * convite que trouxe a pessoa até aqui.
 */
interface PendingInviteState {
  pendingInviteCode: string | null;
  /**
   * O link trazia um código que não é código (§12.1). Distinto de "não havia link":
   * mapear os dois para `null` fazia um `comunidadep2p://join/` truncado terminar em
   * onboarding comum, sem nada na tela dizendo que um convite tinha sido perdido pelo
   * caminho — e é o convite que trouxe a pessoa até aqui.
   */
  pendingInviteInvalid: boolean;
  setPendingInvite: (rawCodeOrLink: string) => void;
  clearPendingInvite: () => void;
}

export const usePendingInviteStore = create<PendingInviteState>()(
  persist(
    (set) => ({
      pendingInviteCode: null,
      pendingInviteInvalid: false,

      setPendingInvite: (rawCodeOrLink) => {
        const code = normalizeInviteCode(rawCodeOrLink);
        set({ pendingInviteCode: code, pendingInviteInvalid: code === null });
      },

      clearPendingInvite: () =>
        set({ pendingInviteCode: null, pendingInviteInvalid: false }),
    }),
    { name: "comunidade-p2p:pending-invite", version: 2 },
  ),
);
