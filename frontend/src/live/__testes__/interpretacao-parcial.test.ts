/**
 * §7.2 regra 5 (emenda de 2026-11-30, B72) — "seu cliente está desatualizado".
 *
 * O `query.communities` sempre trouxe `partialInterpretation`, e o adaptador o jogava fora:
 * nenhuma tela dizia à pessoa que precisava atualizar, e cada envio voltava recusado. A marca
 * agora chega ao `Community`, e a recusa do núcleo tem frase.
 */

import { describe, expect, it } from "vitest";
import { comunidade } from "../adaptadores";
import { motivoDaRecusa } from "../recusas";
import { selectEscritaSuspensa, useCommunityStore } from "../../store/communityStore";
import type { CommunityListItem } from "../../ipc/dto";

function item(partialInterpretation: boolean): CommunityListItem {
  return {
    id: "c".repeat(32),
    name: "Raiz",
    iconColor: "azul",
    memberCount: 3,
    isHostedByMe: false,
    hostStatus: "online",
    replication: { state: "synced", lag: 0 },
    unread: { count: 0, mentions: 0 },
    notificationLevel: "all",
    partialInterpretation,
  };
}

describe("a comunidade que este aplicativo não lê por inteiro", () => {
  it("chega marcada ao domínio", () => {
    expect(comunidade(item(true)).partialInterpretation).toBe(true);
  });

  it("a íntegra não carrega a marca", () => {
    expect(comunidade(item(false)).partialInterpretation).toBeUndefined();
  });

  it("a recusa do núcleo diz o que fazer", () => {
    expect(motivoDaRecusa("E_VERSION_UNSUPPORTED")).toContain("Atualize");
  });
});

describe("um seletor só decide onde não se escreve — canal, thread e menu da mensagem", () => {
  const semear = (sobre: Record<string, unknown>) => {
    const c = { ...comunidade(item(false)), ...sobre };
    useCommunityStore.setState({
      remote: { ...useCommunityStore.getState().remote, communities: { [c.id]: c } },
    });
    return selectEscritaSuspensa(useCommunityStore.getState(), c.id);
  };

  it("versão mais nova suspende por desatualização", () => {
    expect(semear({ partialInterpretation: true })).toBe("desatualizado");
  });

  it("modo histórico e encerrada suspendem como histórico, e prevalecem", () => {
    expect(semear({ removedReason: "banned", partialInterpretation: true })).toBe("historico");
    expect(semear({ endedAt: 1 })).toBe("historico");
  });

  it("comunidade íntegra escreve", () => {
    expect(semear({})).toBeNull();
  });
});

describe("§11.4 — o atraso do relógio do host atravessa o adaptador", () => {
  it("`clockSkewMs` presente chega à comunidade; ausente, não vira zero inventado", () => {
    expect(comunidade({ ...item(false), isHostedByMe: true, clockSkewMs: 300_000 }).clockSkewMs).toBe(300_000);
    expect("clockSkewMs" in comunidade(item(false))).toBe(false);
  });
});
