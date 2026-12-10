import { useDmStore } from "../../store/dmStore";
import { useSettingsStore } from "../../store/settingsStore";
import type { SharedCommunity } from "../../ipc/dto";

/**
 * O nome local de um contato (U-33, emenda de 2026-09-13), ou `undefined` se eu não dei
 * nenhum. O seletor devolve a string crua — nunca objeto montado — pela regra que a
 * armadilha do Zustand v5 já cobrou quatro vezes (`frontend.md`, Parte 11).
 *
 * Mora fora dos componentes pela regra de `dmRegras.ts`: um `.tsx` que exporta hook além
 * de componente quebra o Fast Refresh.
 */
export function useNomeLocalDoContato(conversationId: string | null | undefined): string | undefined {
  return useSettingsStore((s) =>
    conversationId === null || conversationId === undefined
      ? undefined
      : s.dmNomeDoContato[conversationId],
  );
}

/**
 * As comunidades em comum com o par (§31.16.3 `query.sharedCommunities`, emenda de
 * 2026-12-10). `undefined` enquanto não se perguntou. O seletor devolve a referência que já
 * está na store, nunca uma lista montada aqui — a mesma regra do Zustand v5 acima.
 */
export function useEmComum(peerKey: string | null | undefined): SharedCommunity[] | undefined {
  return useDmStore((s) => (peerKey === null || peerKey === undefined ? undefined : s.emComum[peerKey]));
}
