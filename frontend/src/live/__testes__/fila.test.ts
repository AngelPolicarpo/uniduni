/**
 * A tradução da fila de §15.6 para bolhas de UI: o que vira linha de canal, e como.
 */

import { describe, expect, it } from "vitest";
import { bolhaDaFila } from "../adaptadores";
import type { OutboxItem } from "../../ipc/dto";

const item = (sobre?: Partial<OutboxItem>): OutboxItem => ({
  opId: "op-1",
  communityId: "co-1",
  kind: "message.send",
  state: "queued",
  enqueuedAt: 1_757_030_400_000,
  preview: { content: "olá" },
  ...sobre,
});

describe("bolhaDaFila — o recorte de F-16", () => {
  it("item com clientRef, canal e conteúdo vira bolha casável", () => {
    expect(bolhaDaFila(item({ clientRef: "b-9", channelId: "ch-1" }))).toEqual({
      ref: "b-9",
      opId: "op-1",
      channelId: "ch-1",
      content: "olá",
      timestamp: new Date(1_757_030_400_000).toISOString(),
      deliveryState: "queued",
    });
  });

  it("a recusada é bolha que falhou, com o motivo; a que espera não traz o de antes", () => {
    const de = (sobre: Partial<OutboxItem>) => bolhaDaFila(item({ clientRef: "b-9", channelId: "ch-1", lastError: "E_TIMED_OUT", ...sobre }));
    expect(de({ state: "failed" })).toMatchObject({ content: "olá", deliveryState: "failed", erro: "E_TIMED_OUT" });
    expect(de({ state: "queued" })).not.toHaveProperty("erro");
  });

  it("o carimbo da bolha é o do enfileiramento — nunca 1970", () => {
    const b = bolhaDaFila(item({ clientRef: "b-9", channelId: "ch-1", enqueuedAt: 1_700_000_000_000 }));
    expect(b?.timestamp).toBe(new Date(1_700_000_000_000).toISOString());
  });

  it("sem clientRef não há bolha — correlação é a razão dela existir", () =>
    expect(bolhaDaFila(item({ channelId: "ch-1" }))).toBeNull());

  it("reação/edição/thread têm targetMessageId, não conteúdo: nunca viram linha", () =>
    expect(
      bolhaDaFila(item({ clientRef: "b-9", channelId: "ch-1", preview: { emoji: "👍", targetMessageId: "msg-1" } })),
    ).toBeNull());
});
