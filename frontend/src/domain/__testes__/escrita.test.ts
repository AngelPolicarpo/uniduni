/**
 * Quando não se escreve numa comunidade, e o que se diz. Uma regra só decide o canal, a thread, o menu
 * da mensagem e os gatilhos de estrutura: não ter ninguém online nunca é motivo.
 */

import { describe, expect, it } from "vitest";
import type { CommunityListItem, ConnectionStatus } from "../../ipc/dto";
import { comunidade } from "../../live/adaptadores";
import { motivoDaRecusa, motivoParada } from "../../live/recusas";
import { selectEscritaSuspensa, useCommunityStore } from "../../store/communityStore";
import { escritaSuspensa, type EscritaSuspensa } from "../escrita";

const item = (status: ConnectionStatus, sobre: Partial<CommunityListItem> = {}): CommunityListItem => ({
  id: "c".repeat(32),
  name: "Raiz",
  iconColor: 2,
  memberCount: 3,
  isFounder: false,
  connection: { status, peers: 0 },
  unread: { count: 0, mentions: 0 },
  notificationLevel: "all",
  ...sobre,
});
const de = (status: ConnectionStatus, sobre: Partial<CommunityListItem> = {}) => comunidade(item(status, sobre));

describe("quando não se escreve", () => {
  it.each<ConnectionStatus>(["searching", "alone", "connected", "opening", "incompatible"])(
    "%s não impede nada: o que se faz vale aqui e chega aos outros depois",
    (status) => {
      expect(escritaSuspensa(de(status))).toBeNull();
      expect(motivoParada(de(status))).toBeNull();
    },
  );

  it.each<[ConnectionStatus, EscritaSuspensa, RegExp]>([
    ["joining", "entrando", /ainda está entrando/],
    ["elsewhere", "noutro-computador", /outro computador/],
    ["failed", "nao-abriu", /não abriu neste computador/],
  ])("%s impede, e diz por quê", (status, suspensa, frase) => {
    expect(escritaSuspensa(de(status))).toBe(suspensa);
    expect(motivoParada(de(status))).toMatch(frase);
  });

  it("o que virou histórico prevalece sobre a ligação", () => {
    expect(escritaSuspensa(de("elsewhere", { removedReason: "banned" }))).toBe("historico");
    expect(escritaSuspensa(de("joining", { endedAt: 1 }))).toBe("historico");
    expect(motivoParada(de("connected", { removedReason: "kicked" }))).toBe("Não dá mais para mudar nada nesta comunidade");
  });

  it("a comunidade que a tela ainda não conhece não fica parada", () => {
    expect(escritaSuspensa(undefined)).toBeNull();
  });

  it("o seletor da store responde pela mesma regra", () => {
    const c = de("elsewhere");
    useCommunityStore.setState({ remote: { ...useCommunityStore.getState().remote, communities: { [c.id]: c } } });
    expect(selectEscritaSuspensa(useCommunityStore.getState(), c.id)).toBe("noutro-computador");
  });
});

describe("a ligação atravessa o adaptador inteira", () => {
  it("quantas pessoas, o que falta receber, quem está atrasado e o que houve", () => {
    const c = de("connected", {
      connection: { status: "connected", peers: 2, syncing: { done: 1, total: 9 }, outdatedPeers: 1 },
    });
    expect(c.connection).toEqual({ status: "connected", peers: 2, syncing: { done: 1, total: 9 }, outdatedPeers: 1 });
    expect(de("failed", { connection: { status: "failed", peers: 0, reason: "E_INTERNAL" } }).connection.reason).toBe("E_INTERNAL");
  });

  it("o relógio adiantado chega à comunidade; ausente, não vira zero inventado", () => {
    expect(de("connected", { clockSkewMs: 300_000 }).clockSkewMs).toBe(300_000);
    expect("clockSkewMs" in de("connected")).toBe(false);
  });
});

it("a recusa por versão não escolhe um lado: quem está atrás pode ser o outro", () => {
  const frase = motivoDaRecusa("E_VERSION_UNSUPPORTED");
  expect(frase).toContain("versões diferentes");
  expect(frase).not.toContain("Atualize");
});
