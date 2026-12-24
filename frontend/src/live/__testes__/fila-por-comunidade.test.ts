/**
 * `query.outbox` se lê uma comunidade por vez, e a linha `dropped` nunca sai da fila (§11.2).
 *
 * O que se afirma: a releitura da fila de uma comunidade não mexe nas pendentes da outra; a
 * mensagem que o núcleo descarta numa comunidade que não está aberta espera lá, com o motivo, até
 * a pessoa a descartar (§18: "nunca some calada"); e a do canal que outra pessoa excluiu, que não
 * tem mais linha onde aparecer, vira um aviso, uma vez.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OutboxItem } from "../../ipc/dto";

const api = vi.hoisted(() => ({ outbox: vi.fn<(communityId: string) => Promise<unknown>>() }));
const ouvintes = vi.hoisted(() => new Map<string, (d: unknown) => void>());
vi.mock("../../ipc/api", () => ({
  api,
  cliente: {
    subscribe: vi.fn((topico: string, f: (d: unknown) => void) => ouvintes.set(topico, f)),
    onResync: vi.fn(),
    handleCoreEpoch: vi.fn(),
  },
}));

import { ESPELHO_VAZIO, useCommunityStore } from "../../store/communityStore";
import { compose, contaPendentes, useMessageStore } from "../../store/messageStore";
import { useToastStore } from "../../store/toastStore";
import { assinarSincronizacao } from "../sincronizacao";

const A = "co-a";
const B = "co-b";
const CANAL_A = "ch-a";
const CANAL_B = "ch-b";

const item = (communityId: string, ref: string, sobre: Partial<OutboxItem> = {}): OutboxItem => ({
  opId: `op-${ref}`,
  clientRef: ref,
  communityId,
  channelId: communityId === A ? CANAL_A : CANAL_B,
  channelName: "geral",
  kind: 1,
  kindLabel: "Mensagem",
  state: "queued",
  attempts: 0,
  enqueuedAt: 1_757_030_400_000,
  nextAttemptAt: 0,
  preview: { content: ref },
  ...sobre,
});

/** A fila que o núcleo tem agora, por comunidade. */
let fila: Record<string, OutboxItem[]>;
const mudouAFila = async (communityId: string) => {
  ouvintes.get("outbox.changed")!({ communityId });
  await vi.waitFor(() => expect(api.outbox).toHaveBeenLastCalledWith(communityId));
  await new Promise((r) => setTimeout(r, 0));
};
/** O núcleo descarta: o evento, a linha `dropped` na fila e o `outbox.changed` do mesmo passe. */
const descartar = async (communityId: string, refs: string[], reason: string) => {
  for (const i of fila[communityId]!.filter((x) => refs.includes(x.clientRef!))) {
    i.state = "dropped";
    i.droppedReason = reason;
    ouvintes.get("message.dropped")!({ opId: i.opId, clientRef: i.clientRef, reason, channelId: i.channelId });
  }
  await mudouAFila(communityId);
};
const tela = (canal: string) => {
  const s = useMessageStore.getState();
  return compose([canal], s.sentByChannel, s.filaPorCanal, s.overrides, s.deletedIds, s.remoteMessages, s.aceitasRefs, s.remoteReactions)
    .map((m) => [m.content, m.deliveryState]);
};
const avisos = () => useToastStore.getState().toasts.map((t) => [t.message, t.variant]);

const mensagens = useMessageStore.getState();
beforeEach(() => {
  vi.clearAllMocks();
  useMessageStore.setState(mensagens, true);
  useToastStore.setState({ toasts: [] });
  useCommunityStore.setState({
    remote: {
      ...ESPELHO_VAZIO,
      communities: { [A]: { id: A, name: "Estúdio Norte" } as never, [B]: { id: B, name: "Vale do Código" } as never },
      channels: { [CANAL_A]: { id: CANAL_A, communityId: A } as never, [CANAL_B]: { id: CANAL_B, communityId: B } as never },
    },
  });
  fila = { [A]: [], [B]: [] };
  api.outbox.mockImplementation(async (communityId) => ({
    items: fila[communityId]!.map((i) => ({ ...i })), counts: { queued: 0, sending: 0, failed: 0 }, accepted: [],
  }));
  assinarSincronizacao();
});

describe("a fila de cada comunidade", () => {
  it("o que muda numa não tira da tela as pendentes da outra", async () => {
    fila[A] = [item(A, "de A")];
    fila[B] = [item(B, "de B")];
    await mudouAFila(A);
    await mudouAFila(B);
    expect(tela(CANAL_A)).toEqual([["de A", "queued"]]);
    expect(tela(CANAL_B)).toEqual([["de B", "queued"]]);

    fila[B] = [];
    await mudouAFila(B);
    expect(tela(CANAL_B)).toEqual([]);
    expect(contaPendentes(useMessageStore.getState(), CANAL_A)).toBe(1);
  });
});

describe("a mensagem que o núcleo descarta numa comunidade que não está aberta", () => {
  it("espera lá com o motivo, e só sai quando a pessoa a descarta", async () => {
    fila[B] = [item(B, "caiu"), item(B, "espera")];
    await descartar(B, ["caiu"], "expired");
    expect(tela(CANAL_B)).toEqual([["caiu", "failed"], ["espera", "queued"]]);
    expect(useMessageStore.getState().errosPorRef["caiu"]).toBe("descartada (expired)");

    await mudouAFila(B);
    expect(tela(CANAL_B)).toHaveLength(2);

    useMessageStore.getState().descartarEnvio("caiu");
    await mudouAFila(B);
    expect(tela(CANAL_B)).toEqual([["espera", "queued"]]);
  });

  it("aparece com o motivo mesmo quando o evento se perdeu", async () => {
    fila[B] = [item(B, "caiu")];
    await mudouAFila(B);
    fila[B] = [item(B, "caiu", { state: "dropped", droppedReason: "banned" })];
    await mudouAFila(B);
    expect(tela(CANAL_B)).toEqual([["caiu", "failed"]]);
    expect(useMessageStore.getState().errosPorRef["caiu"]).toBe("descartada (banned)");
  });

  it("a que caiu numa sessão anterior e a que a própria pessoa descartou não voltam", async () => {
    fila[B] = [item(B, "do mês passado", { state: "dropped", droppedReason: "expired" }), item(B, "desisti"), item(B, "espera")];
    await descartar(B, ["desisti"], "cancelled");
    expect(tela(CANAL_B)).toEqual([["espera", "queued"]]);
  });
});

describe("§18 — o canal foi excluído com mensagens minhas na fila", () => {
  it("um aviso diz quantas e onde, uma vez, e nenhuma fica pendente", async () => {
    fila[B] = [item(B, "uma"), item(B, "duas"), item(B, "antiga", { state: "dropped", droppedReason: "channel-deleted" })];
    await mudouAFila(B);
    await descartar(B, ["uma", "duas"], "channel-deleted");
    expect(avisos()).toEqual([["2 mensagens não foram enviadas: #geral de Vale do Código não existe mais.", "error"]]);
    expect(tela(CANAL_B)).toEqual([]);

    await mudouAFila(B);
    expect(avisos()).toHaveLength(1);
  });

  it("fala de uma só no singular", async () => {
    fila[A] = [item(A, "uma")];
    await descartar(A, ["uma"], "channel-deleted");
    expect(avisos()).toEqual([["1 mensagem não foi enviada: #geral de Estúdio Norte não existe mais.", "error"]]);
  });

  it("quem excluiu o canal já leu o número no próprio aviso: a fila não repete", async () => {
    fila[A] = [item(A, "uma")];
    await mudouAFila(A);
    ouvintes.get("message.dropped")!({ opId: "op-uma", clientRef: "uma", reason: "channel-deleted", channelId: CANAL_A });
    expect(useMessageStore.getState().descartarCanal([CANAL_A])).toBe(1);
    fila[A] = [item(A, "uma", { state: "dropped", droppedReason: "channel-deleted" })];
    await mudouAFila(A);
    expect(avisos()).toEqual([]);
  });
});
