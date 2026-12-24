/** §31.16.3 — reações e citação da conversa direta: quando a tela volta a perguntar por elas. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  dmMessage: vi.fn<(a: unknown) => Promise<unknown>>(),
  dmMessages: vi.fn<() => Promise<unknown>>(async () => null),
  dmReact: vi.fn<(a: unknown) => Promise<unknown>>(async () => ({ ordSum: 9 })),
}));
const cliente = vi.hoisted(() => ({ subscribe: vi.fn() }));
vi.mock("../../ipc/api", () => ({ api, cliente }));
vi.mock("../dmVoz", () => ({ desligar: vi.fn() }));

import { useDmStore } from "../../store/dmStore";
import { assinarDm, carregarComplemento, reagir, resyncDm } from "../dm";

const inicial = useDmStore.getState();
const joinha = { emoji: "👍", count: 1, mine: false, reactors: [] };
const guardado = () => useDmStore.getState().complementos["m1"];

function emitir(topic: string, d: unknown) {
  for (const [t, fn] of cliente.subscribe.mock.calls as Array<[string, (d: unknown) => void]>) if (t === topic) fn(d);
}

beforeEach(() => {
  vi.clearAllMocks();
  useDmStore.setState(inicial, true);
  api.dmMessage.mockResolvedValue({ id: "m1", reactions: [joinha] });
  assinarDm();
});

describe("reações e citação da conversa direta", () => {
  it("guarda o que a consulta trouxe; a que falha não apaga o que já se sabia", async () => {
    await carregarComplemento("c1", "m1");
    expect(guardado()).toEqual({ reactions: [joinha] });
    api.dmMessage.mockRejectedValue(new Error("rede"));
    await carregarComplemento("c1", "m1");
    expect(guardado()).toEqual({ reactions: [joinha] });
  });

  it("a reação da outra pessoa chega por evento, mesmo com a conversa fechada", async () => {
    await carregarComplemento("c1", "m1");
    api.dmMessage.mockClear();
    api.dmMessage.mockResolvedValue({ id: "m1", reactions: [] });
    emitir("dm.messageUpdated", { conversationId: "c1", messageId: "m1", fields: ["reactions"] });
    await vi.waitFor(() => expect(guardado()).toEqual({ reactions: [] }));
    // A mensagem que nunca apareceu na tela não é consultada.
    api.dmMessage.mockClear();
    emitir("dm.messageUpdated", { conversationId: "c1", messageId: "m2", fields: ["reactions"] });
    expect(api.dmMessage).not.toHaveBeenCalled();
  });

  it("reagir relê a mensagem", async () => {
    await reagir("c1", "m1", "👍", true);
    expect(api.dmReact).toHaveBeenCalledWith({ conversationId: "c1", messageId: "m1", emoji: "👍", present: true });
    expect(guardado()).toEqual({ reactions: [joinha] });
  });

  it("com eventos perdidos, esquece o que sabia: as linhas na tela perguntam de novo", async () => {
    await carregarComplemento("c1", "m1");
    await resyncDm({ tipo: "stale", topic: "dm.messageUpdated" } as never);
    expect(guardado()).toBeUndefined();
  });
});
