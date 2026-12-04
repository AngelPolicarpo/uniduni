/**
 * §7.2 regra 5 (emenda de 2026-11-30, B72) — "seu cliente está desatualizado".
 *
 * O `query.communities` sempre trouxe `partialInterpretation`, e o adaptador o jogava fora:
 * nenhuma tela dizia à pessoa que precisava atualizar, e cada envio voltava recusado. A marca
 * agora chega ao `Community`, e a recusa do núcleo tem frase.
 */

import { describe, expect, it } from "vitest";
import { comunidade, statusDoHost } from "../adaptadores";
import { dicaSemHost, FORK_HINT, motivoDaRecusa, OFFLINE_HINT, VERSION_HINT } from "../recusas";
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

  it("a recusa do núcleo não escolhe um lado: ela vale também quando é o host que está atrás", () => {
    // §16.3 (emenda de 2026-12-02, B15) — a mesma recusa vem do host em outra versão, e aí
    // "Atualize" seria falso. Quem diz o que fazer é a faixa do canal, que sabe o caso.
    const frase = motivoDaRecusa("E_VERSION_UNSUPPORTED");
    expect(frase).toContain("versões diferentes");
    expect(frase).not.toContain("Atualize");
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

  it("host em outra versão suspende (§16.3, emenda de 2026-12-02, B15), atrás das duas de cima", () => {
    const incompativel = { connectionHealth: { ...comunidade(item(false)).connectionHealth, hostStatus: "incompatible" } };
    expect(semear(incompativel)).toBe("versao-diferente");
    expect(semear({ ...incompativel, partialInterpretation: true })).toBe("desatualizado");
    expect(semear({ ...incompativel, endedAt: 1 })).toBe("historico");
  });

  it("log bifurcado suspende (§18.9, emenda de 2026-12-02, B70), atrás das duas de cima", () => {
    const bifurcada = { connectionHealth: { ...comunidade(item(false)).connectionHealth, hostStatus: "forked" } };
    expect(semear(bifurcada)).toBe("bifurcada");
    expect(semear({ ...bifurcada, partialInterpretation: true })).toBe("desatualizado");
    expect(semear({ ...bifurcada, removedReason: "banned" })).toBe("historico");
  });
});

describe("o gatilho desligado diz o porquê certo (U-02/U-23, emenda de 2026-12-02, B15)", () => {
  it("host em outra versão está conectado: a dica fala de versão, não de conexão", () => {
    expect(dicaSemHost("incompatible")).toBe(VERSION_HINT);
    expect(VERSION_HINT).not.toContain("conectado");
  });

  it("bifurcada diz do que depende, sem falar de conexão nem de versão (B70)", () => {
    expect(dicaSemHost("forked")).toBe(FORK_HINT);
    expect(FORK_HINT).not.toContain("conectado");
    // A recusa é retentável: a frase não manda refazer nada, diz o que se espera.
    expect(motivoDaRecusa("E_COMMUNITY_FORKED")).toContain("quem hospeda escolher");
  });

  it("offline, conectando e reconectando seguem com a dica de conexão", () => {
    for (const s of ["offline", "connecting", "reconnecting"] as const) expect(dicaSemHost(s)).toBe(OFFLINE_HINT);
  });
});

describe("§15.6 — os nove estados do host viram cinco na tela (emenda de 2026-12-02, B15)", () => {
  it("cada um no seu: conectar não é reconectar, e versão diferente não é offline", () => {
    expect(statusDoHost("online")).toBe("online");
    expect(statusDoHost("unknown")).toBe("connecting");
    expect(statusDoHost("connecting")).toBe("connecting");
    expect(statusDoHost("reconnecting")).toBe("reconnecting");
    expect(statusDoHost("incompatible")).toBe("incompatible");
  });

  it("os que o modo histórico explica caem em offline", () => {
    for (const s of ["offline", "ended", "unauthorized"] as const) expect(statusDoHost(s)).toBe("offline");
    expect(statusDoHost(undefined)).toBe("offline");
  });

  it("chega ao `Community` pelo adaptador", () => {
    expect(comunidade({ ...item(false), hostStatus: "incompatible" }).connectionHealth.hostStatus).toBe("incompatible");
  });

  it("bifurcada tem aparência própria (§18.9, emenda de 2026-12-02, B70): o host pode estar de pé", () => {
    expect(statusDoHost("forked")).toBe("forked");
    expect(comunidade({ ...item(false), hostStatus: "forked" }).connectionHealth.hostStatus).toBe("forked");
  });
});

describe("§11.4 — o atraso do relógio do host atravessa o adaptador", () => {
  it("`clockSkewMs` presente chega à comunidade; ausente, não vira zero inventado", () => {
    expect(comunidade({ ...item(false), isHostedByMe: true, clockSkewMs: 300_000 }).clockSkewMs).toBe(300_000);
    expect("clockSkewMs" in comunidade(item(false))).toBe(false);
  });
});
