// @vitest-environment jsdom
/**
 * §15.2 — o núcleo cai e volta sozinho em um ou dois segundos. O que a pessoa escreve nesse meio-tempo espera e sai, uma vez
 * só e na ordem em que foi escrito; e o que estava no ar quando ele caiu vai de novo com o mesmo nome (`clientRef`), que é
 * por onde o núcleo reconhece o que já tinha gravado. O produto está ligado inteiro; o núcleo é de mentira.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** O núcleo: o que gravou, e como está agora. */
const nucleo = vi.hoisted(() => ({
  estado: "de pé" as "de pé" | "fora" | "cai antes" | "cai depois" | "demora",
  recusa: null as string | null,
  /** Pedidos feitos sem haver a quem pedir. */
  emVao: 0,
  /** Todo pedido que chegou até ele. */
  pedidos: [] as Array<{ comando: string; clientRef?: string; arg: unknown }>,
  /** O que ele gravou, uma vez por nome. */
  gravou: [] as Array<{ comando: string; clientRef?: string; arg: unknown }>,
}));
const ouvintes = vi.hoisted(() => new Map<string, (d: unknown) => void>());
const consultas = vi.hoisted(() => ({
  outbox: vi.fn(async (): Promise<unknown> => ({ items: [], counts: { queued: 0, failed: 0 } })),
  dmMessages: vi.fn(async (): Promise<unknown> => ({ messages: [], hasMore: false, sync: "synced", readUpTo: 0, deliveredUpTo: 0 })),
  dmMessage: vi.fn(async (): Promise<unknown> => null),
}));
const ESCREVE = vi.hoisted(() => [
  "messageSend", "messageEdit", "messageDelete", "messagePin", "messageReact", "threadCreate", "messageRetry", "messageCancelQueued",
  "dmSend", "dmEdit", "dmDelete", "dmReact",
]);

vi.mock("../../ipc/api", async (original) => {
  const { IpcCommandError } = await import("../../ipc/frames");
  const cai = (code: string): never => { throw new IpcCommandError({ code, message: code }); };
  const pede = (comando: string) => async (arg: unknown): Promise<unknown> => {
    if (nucleo.estado === "fora") { nucleo.emVao++; cai("E_NO_PORT"); }
    const clientRef = (arg as { clientRef?: string }).clientRef;
    const pedido = { comando, arg, ...(clientRef === undefined ? {} : { clientRef }) };
    nucleo.pedidos.push(pedido);
    if (nucleo.recusa !== null) cai(nucleo.recusa);
    if (nucleo.estado === "cai antes") cai("E_CORE_RESTARTED");
    if (clientRef === undefined || !nucleo.gravou.some((g) => g.clientRef === clientRef)) nucleo.gravou.push(pedido);
    if (nucleo.estado === "cai depois") cai("E_CORE_RESTARTED");
    if (nucleo.estado === "demora") cai("E_TIMEOUT");
    return { opId: `op-${clientRef}`, state: "accepted", messageId: "m", ordSum: 1 };
  };
  const escritas = Object.fromEntries(ESCREVE.map((c) => [c, pede(c)]));
  return {
    ...(await original<typeof import("../../ipc/api")>()),
    // O que o teste não pergunta fica sem resposta.
    api: new Proxy({}, { get: (_a, nome: string) => escritas[nome] ?? (consultas as Record<string, unknown>)[nome] ?? (() => new Promise(() => undefined)) }),
    cliente: { subscribe: (topico: string, f: (d: unknown) => void) => ouvintes.set(topico, f), onResync: vi.fn(), onDesconectado: vi.fn() },
  };
});

import { ESPELHO_VAZIO, useCommunityStore } from "../../store/communityStore";
import { compose, useMessageStore } from "../../store/messageStore";
import { useToastStore } from "../../store/toastStore";
import type { Channel, Message } from "../../domain/types";
import { apagarMensagem, editarMensagem, enviarMensagem, reagir } from "../dm";
import { explicarFalha, motivoDaRecusa } from "../recusas";
import { useSessao } from "../sessao";
import { iniciarSincronizacao, sincronizarFila } from "../sincronizacao";

const [C, CH, EU] = ["c1", "ch1", "aa".repeat(32)];
function msg(id: string, extra: Partial<Message> = {}): Message {
  return {
    id, channelId: CH, authorId: "bb", content: "oi", timestamp: new Date(0).toISOString(), edited: false, pinned: false,
    reactions: [], attachments: [], mentions: [], deliveryState: "sent", seq: 1, ...extra,
  };
}
const tela = () => {
  const s = useMessageStore.getState();
  return compose([CH], s.sentByChannel, s.filaPorCanal, s.overrides, s.remoteMessages, s.aceitasRefs);
};
const avisos = () => useToastStore.getState().toasts.map((t) => t.message);
const gravadas = () => nucleo.gravou.map((g) => g.comando);
const manda = (content: string) => useMessageStore.getState().send({ communityId: C, channelId: CH, content, mentions: [] });
const passa = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const cai = () => { nucleo.estado = "fora"; useSessao.setState({ estado: "reconectando" }); };
const volta = async () => { nucleo.estado = "de pé"; useSessao.setState({ estado: "pronto" }); await passa(10); };

let ligado: ReturnType<typeof useMessageStore.getState>;
beforeAll(async () => {
  useSessao.setState({ estado: "pronto", iniciar: async () => {} } as never);
  void iniciarSincronizacao();
  await vi.waitFor(() => expect(ouvintes.has("message.accepted")).toBe(true));
  ligado = useMessageStore.getState();
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(nucleo, { estado: "de pé", recusa: null, emVao: 0, pedidos: [], gravou: [] });
  useSessao.setState({ estado: "pronto" });
  useToastStore.setState({ toasts: [] });
  useMessageStore.setState({ ...ligado, remoteMessages: { [CH]: [msg("m1", { authorId: EU })] } }, true);
  useCommunityStore.setState({ remote: { ...ESPELHO_VAZIO, channels: { [CH]: { id: CH, communityId: C, name: "geral" } as Channel }, euId: EU } });
});
afterEach(() => vi.useRealTimers());

describe("o que se escreve com o núcleo fora do ar", () => {
  it("espera sem aviso nem erro, e sai uma vez só, na ordem em que foi escrito", async () => {
    cai();
    void manda("um");
    const s = useMessageStore.getState();
    s.toggleReaction(msg("m1"), "👍", EU);
    s.editMessage(msg("m1", { authorId: EU }), "novo");
    s.setPinned(msg("m1"), true);
    s.createThread(msg("m1"));
    void manda("dois");
    s.deleteMessage(msg("m2"));
    await passa(3_000);
    expect(avisos()).toEqual([]);
    expect(nucleo.pedidos).toEqual([]);
    expect(tela().map((m) => [m.content, m.deliveryState])).toEqual([["novo", "sent"], ["um", "sending"], ["dois", "sending"]]);
    expect(tela()[0]).toMatchObject({ pinned: true, reactions: [{ emoji: "👍" }] });

    await volta();
    expect(gravadas()).toEqual(["messageSend", "messageReact", "messageEdit", "messagePin", "threadCreate", "messageSend", "messageDelete"]);
    expect(nucleo.pedidos).toHaveLength(7);
    const refs = nucleo.pedidos.map((p) => p.clientRef);
    expect(new Set(refs).size).toBe(7);
    await passa(60_000);
    expect(nucleo.pedidos).toHaveLength(7);

    ouvintes.get("message.accepted")!({ communityId: C, opId: "op", clientRef: refs[0], messageId: "real-1", seq: 9, channelId: CH });
    expect(tela().filter((m) => m.content === "um").map((m) => m.deliveryState)).toEqual(["sent"]);
    expect(avisos()).toEqual([]);
  });

  it("espera quanto for preciso: também quando a tela já disse que ele não respondeu", async () => {
    cai();
    void manda("um");
    await passa(60_000);
    useSessao.setState({ estado: "falhou" });
    await passa(60_000);
    useSessao.setState({ estado: "reconectando" });
    await passa(1_000);
    expect([nucleo.pedidos.length, nucleo.emVao]).toEqual([0, 1]);
    await volta();
    expect(gravadas()).toEqual(["messageSend"]);
  });

  it("volta e cai de novo antes de responder: continua esperando, e na mesma ordem", async () => {
    cai();
    void manda("um");
    void manda("dois");
    useSessao.setState({ estado: "pronto" });
    useSessao.setState({ estado: "reconectando" });
    await passa(1_000);
    expect(nucleo.pedidos).toEqual([]);
    await volta();
    expect(nucleo.gravou.map((g) => (g.arg as { content: string }).content)).toEqual(["um", "dois"]);
  });
});

describe("o que estava no ar quando ele caiu", () => {
  it.each(["cai antes", "cai depois"] as const)("%s de gravar: vai de novo com o mesmo nome, e fica gravado uma vez", async (como) => {
    nucleo.estado = como;
    void manda("um");
    useMessageStore.getState().toggleReaction(msg("m1"), "👍", EU);
    cai();
    await passa(1_500);
    expect(avisos()).toEqual([]);
    expect(tela().map((m) => m.deliveryState)).toEqual(["sent", "sending"]);
    await volta();
    expect(gravadas()).toEqual(["messageSend", "messageReact"]);
    const [a, b, c, d] = nucleo.pedidos.map((p) => p.clientRef);
    expect([c, d]).toEqual([a, b]);
    expect(useMessageStore.getState().opIdPorRef[a!]).toBe(`op-${a}`);
  });

  it("o que demora demais é perguntado de novo, sem insistir sem parar", async () => {
    nucleo.estado = "demora";
    void manda("um");
    await passa(400);
    expect(nucleo.pedidos).toHaveLength(1);
    await passa(2_200);
    expect(nucleo.pedidos.length).toBeGreaterThan(2);
    expect(nucleo.pedidos.length).toBeLessThan(8);
    nucleo.estado = "de pé";
    await passa(1_000);
    const quantos = nucleo.pedidos.length;
    await passa(10_000);
    expect(nucleo.pedidos).toHaveLength(quantos);
    expect(gravadas()).toEqual(["messageSend"]);
  });
});

describe("o que ele responde que não", () => {
  it("é recusa na hora, sem repetir", async () => {
    nucleo.recusa = "E_PERMISSION_DENIED";
    useMessageStore.getState().toggleReaction(msg("m1"), "👍", EU);
    void manda("um");
    await passa(0);
    expect(tela()[0]!.reactions).toEqual([]);
    expect(avisos()).toEqual(["Não foi possível reagir à mensagem: seu cargo não tem permissão para esta ação."]);
    expect(tela()[1]!.deliveryState).toBe("failed");
    await passa(10_000);
    expect(nucleo.pedidos).toHaveLength(2);
  });

  it("vale também para o que esperou por ele", async () => {
    cai();
    void manda("um");
    await passa(1_000);
    nucleo.recusa = "E_CHANNEL_READ_ONLY";
    await volta();
    const [bolha] = tela().slice(1);
    expect(bolha!.deliveryState).toBe("failed");
    expect(useMessageStore.getState().errosPorRef[bolha!.id]).toBe("E_CHANNEL_READ_ONLY");
  });
});

describe("tentar de novo e descartar com o núcleo fora", () => {
  const recusada = async (): Promise<string> => {
    void manda("um");
    await passa(0);
    const ref = tela()[1]!.id;
    useMessageStore.getState().marcarFalha(ref, "E_CHANNEL_READ_ONLY");
    cai();
    return ref;
  };
  it("esperam por ele", async () => {
    const ref = await recusada();
    useMessageStore.getState().retrySend(ref);
    await passa(2_000);
    expect(tela()[1]!.deliveryState).toBe("sending");
    await volta();
    expect(nucleo.pedidos.at(-1)).toEqual({ comando: "messageRetry", arg: `op-${ref}` });

    useMessageStore.getState().marcarFalha(ref, "E_CHANNEL_READ_ONLY");
    cai();
    useMessageStore.getState().descartarEnvio(ref);
    await passa(2_000);
    expect(tela()).toHaveLength(2);
    await volta();
    expect(nucleo.pedidos.at(-1)).toEqual({ comando: "messageCancelQueued", arg: `op-${ref}` });
    expect(tela()).toHaveLength(1);
    expect(avisos()).toEqual([]);
  });
  it("no ar quando ele caiu: não se repetem, porque não têm nome por onde ele os reconheça", async () => {
    const ref = await recusada();
    nucleo.estado = "cai depois";
    useSessao.setState({ estado: "pronto" });
    useMessageStore.getState().descartarEnvio(ref);
    await passa(0);
    cai();
    await volta();
    expect(nucleo.pedidos.filter((p) => p.comando === "messageCancelQueued")).toHaveLength(1);
    expect(avisos()).toHaveLength(1);
  });
});

describe("na conversa direta", () => {
  it("a mensagem espera no campo, e o que se faz numa mensagem também; cada um uma vez", async () => {
    cai();
    let saiu: boolean | null = null;
    void enviarMensagem("d1", "oi").then((r) => (saiu = r));
    void reagir("d1", "m1", "👍", true);
    void editarMensagem("d1", "m1", "novo");
    void apagarMensagem("d1", "m2");
    await passa(3_000);
    expect(saiu).toBe(null);
    expect(avisos()).toEqual([]);
    await volta();
    expect(gravadas()).toEqual(["dmSend", "dmReact", "dmEdit", "dmDelete"]);
    const refs = nucleo.pedidos.map((p) => p.clientRef);
    expect([refs.includes(undefined), new Set(refs).size]).toEqual([false, 4]);
    await passa(1_000);
    expect(saiu).toBe(true);
  });
  it("no ar quando ele caiu: vai de novo com o mesmo nome", async () => {
    nucleo.estado = "cai depois";
    const saiu = enviarMensagem("d1", "oi");
    cai();
    await volta();
    await passa(1_000);
    expect(await saiu).toBe(true);
    expect(gravadas()).toEqual(["dmSend"]);
    expect(nucleo.pedidos.map((p) => p.clientRef)).toEqual([nucleo.gravou[0]!.clientRef, nucleo.gravou[0]!.clientRef]);
    // A mesma frase, escrita outra vez, é outra mensagem.
    await enviarMensagem("d1", "oi");
    expect(gravadas()).toEqual(["dmSend", "dmSend"]);
  });
  it("a recusa é dita, e o texto fica no campo", async () => {
    nucleo.recusa = "E_PAYLOAD_TOO_LARGE";
    expect(await enviarMensagem("d1", "oi")).toBe(false);
    expect(avisos()[0]).toMatch(/^A mensagem não foi escrita/);
  });
});

describe("a fila lida depois", () => {
  it("apagar recusado que só a fila contou volta a mostrar a mensagem, com aviso", async () => {
    useMessageStore.getState().deleteMessage(msg("m1", { authorId: EU }));
    await passa(0);
    const ref = nucleo.pedidos[0]!.clientRef;
    expect(tela()[0]!.deleted).toBe(true);
    consultas.outbox.mockResolvedValueOnce({
      items: [{ opId: `op-${ref}`, clientRef: ref, communityId: C, channelId: CH, kind: "message.delete", state: "failed", enqueuedAt: 0, lastError: "E_CHANNEL_READ_ONLY" }],
      counts: { queued: 0, failed: 1 },
    });
    await sincronizarFila(C);
    expect(tela()[0]!.deleted).not.toBe(true);
    expect(avisos()).toEqual([`Não foi possível apagar a mensagem: ${explicarFalha("E_CHANNEL_READ_ONLY")}.`]);
  });
  it("com o pedido ainda esperando, a fila sem ele não diz nada", async () => {
    cai();
    void manda("um");
    useMessageStore.getState().toggleReaction(msg("m1"), "👍", EU);
    await sincronizarFila(C);
    expect(avisos()).toEqual([]);
    expect(tela().map((m) => [m.deliveryState, m.reactions.length])).toEqual([["sent", 1], ["sending", 0]]);
  });
});

it("as mudanças de estrutura não mandam tentar de novo às cegas", () => {
  expect(motivoDaRecusa("E_CORE_RESTARTED")).toBe("O Uniduni reiniciou antes de responder. Confira se a mudança aconteceu antes de tentar de novo.");
  expect(motivoDaRecusa("E_TIMEOUT")).toContain("Confira se a mudança aconteceu");
});
