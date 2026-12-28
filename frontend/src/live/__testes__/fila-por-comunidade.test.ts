/**
 * `query.outbox` se lê uma comunidade por vez, e o que foi recusado fica nela até a pessoa decidir.
 *
 * O que se afirma: a releitura da fila de uma comunidade não mexe nas pendentes da outra; a
 * mensagem recusada numa comunidade que não está aberta espera lá, com o motivo, até a pessoa a
 * descartar (§18: "nunca some calada"); e o que não tem mais linha onde aparecer, por ser de um
 * canal que não existe mais ou por não ser mensagem, vira um aviso, uma vez, e sai da fila.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OutboxItem } from "../../ipc/dto";

const api = vi.hoisted(() => ({
  outbox: vi.fn<(communityId: string) => Promise<unknown>>(),
  messageCancelQueued: vi.fn<(opId: string) => Promise<unknown>>(),
}));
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
  kind: "message.send",
  state: "queued",
  enqueuedAt: 1_757_030_400_000,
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
/** A regra recusa: o evento, a linha com o motivo na fila e o `outbox.changed` do mesmo passe. */
const recusar = async (communityId: string, refs: string[], code: string) => {
  for (const i of fila[communityId]!.filter((x) => refs.includes(x.clientRef!))) {
    Object.assign(i, { state: "failed", lastError: code });
    ouvintes.get("message.failed")!({ opId: i.opId, clientRef: i.clientRef, code, terminal: true });
  }
  await mudouAFila(communityId);
};
const tela = (canal: string) => {
  const s = useMessageStore.getState();
  return compose([canal], s.sentByChannel, s.filaPorCanal, s.overrides, s.remoteMessages, s.aceitasRefs)
    .map((m) => [m.content, m.deliveryState]);
};
const avisos = () => useToastStore.getState().toasts.map((t) => [t.message, t.variant]);
/** Os avisos de uma mesma mudança saem juntos, pouco depois. */
const esperaOsAvisos = () => new Promise((r) => setTimeout(r, 350));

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
    items: fila[communityId]!.map((i) => ({ ...i })), counts: { queued: 0, failed: 0 },
  }));
  const tira = async (opId: string): Promise<void> => {
    for (const c of [A, B]) fila[c] = fila[c]!.filter((i) => i.opId !== opId);
  };
  api.messageCancelQueued.mockImplementation(tira);
  useMessageStore.getState().configurarEscrita({ cancelar: tira } as never);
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

describe("a mensagem recusada numa comunidade que não está aberta", () => {
  it("espera lá com o motivo, e só sai quando a pessoa a descarta", async () => {
    fila[B] = [item(B, "caiu"), item(B, "espera")];
    await recusar(B, ["caiu"], "E_TIMED_OUT");
    expect(tela(CANAL_B)).toEqual([["caiu", "failed"], ["espera", "queued"]]);
    expect(useMessageStore.getState().errosPorRef["caiu"]).toBe("E_TIMED_OUT");

    await mudouAFila(B);
    expect(tela(CANAL_B)).toHaveLength(2);
    expect(api.messageCancelQueued).not.toHaveBeenCalled();

    useMessageStore.getState().descartarEnvio("caiu");
    await mudouAFila(B);
    expect(tela(CANAL_B)).toEqual([["espera", "queued"]]);
    await esperaOsAvisos();
    expect(avisos()).toEqual([]);
  });

  it("aparece com o motivo mesmo quando o evento se perdeu, ou se foi noutra sessão", async () => {
    fila[B] = [item(B, "caiu")];
    await mudouAFila(B);
    fila[B] = [item(B, "caiu", { state: "failed", lastError: "E_CHANNEL_READ_ONLY" }), item(B, "de ontem", { state: "failed", lastError: "E_TIMED_OUT" })];
    await mudouAFila(B);
    expect(tela(CANAL_B)).toEqual([["caiu", "failed"], ["de ontem", "failed"]]);
    expect(useMessageStore.getState().errosPorRef).toMatchObject({ caiu: "E_CHANNEL_READ_ONLY", "de ontem": "E_TIMED_OUT" });
  });
});

describe("§18 — o que foi recusado e não tem linha onde ficar", () => {
  it("canal excluído: um aviso diz quantas e onde, uma vez, e nenhuma fica na fila", async () => {
    fila[B] = [item(B, "uma"), item(B, "duas")];
    await mudouAFila(B);
    await recusar(B, ["uma", "duas"], "E_CHANNEL_NOT_FOUND");
    await esperaOsAvisos();
    expect(avisos()).toEqual([["2 mensagens não foram enviadas: #geral de Vale do Código não existe mais.", "error"]]);
    expect(tela(CANAL_B)).toEqual([]);
    expect(fila[B]).toEqual([]);

    await mudouAFila(B);
    await esperaOsAvisos();
    expect(avisos()).toHaveLength(1);
  });

  it("fala de uma só no singular", async () => {
    fila[A] = [item(A, "sozinha")];
    await recusar(A, ["sozinha"], "E_CHANNEL_NOT_FOUND");
    await esperaOsAvisos();
    expect(avisos()).toEqual([["1 mensagem não foi enviada: #geral de Estúdio Norte não existe mais.", "error"]]);
  });

  it("a que já estava recusada na linha dela não ganha outro aviso quando o canal some", async () => {
    fila[A] = [item(A, "de antes")];
    await recusar(A, ["de antes"], "E_TIMED_OUT");
    // Outro canal ficou, e o dela não: é assim que se sabe que ele foi excluído.
    const { remote } = useCommunityStore.getState();
    useCommunityStore.setState({ remote: { ...remote, channels: { outro: { id: "outro", communityId: A } as never } } });
    await mudouAFila(A);
    await esperaOsAvisos();
    expect(fila[A]).toEqual([]);
    expect(avisos()).toEqual([]);
  });

  it("uma edição escrita antes de reabrir o app: um aviso diz o que não valeu, e ela sai da fila", async () => {
    fila[B] = [item(B, "edição", { kind: "message.edit", preview: { content: undefined as never, targetMessageId: "m1" } })];
    delete fila[B][0]!.preview!.content;
    await mudouAFila(B);
    await recusar(B, ["edição"], "E_MESSAGE_DELETED");
    await esperaOsAvisos();
    expect(avisos()).toHaveLength(1);
    expect(avisos()[0]![0]).toMatch(/^Você tinha editado uma mensagem em Vale do Código, mas isso não valeu: /);
    expect(fila[B]).toEqual([]);
  });
});
