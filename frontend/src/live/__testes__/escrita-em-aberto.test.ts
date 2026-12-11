/**
 * B18 — §15.2 passo 5 (emenda de 2026-12-01): a escrita de mensagem cuja resposta se perdeu.
 *
 * Quando o núcleo reinicia com um comando em voo, o cliente IPC o falha com
 * `E_CORE_RESTARTED` (§15.2 4a) — mas o núcleo grava a op na fila ANTES de responder, então ela
 * pode ter entrado e ser entregue depois. O mesmo vale para `E_TIMEOUT` (§15.1 r. 6: o núcleo
 * segue processando). A store tratava os dois como recusa:
 *
 * - a reação sumia com "Não foi possível reagir", a op era entregue, todo mundo via a reação
 *   menos quem reagiu — e o chip não voltava, porque o aceite chegava para um alvo esquecido;
 * - o envio virava "falhou" e "Tentar novamente", sem `opId`, mandava uma mensagem NOVA: a
 *   comunidade recebia duas.
 *
 * O que se afirma: a escrita fica EM ABERTO, com o otimismo de pé e sem aviso, até uma leitura
 * da fila feita depois da falha decidir pelo `clientRef` — na fila (pendente, com o `opId`
 * dali), em `accepted` (aceita, com a mensagem) ou em nenhuma das duas (nunca entrou: só aí é
 * falha, com o motivo). Uma leitura mais velha que a falha, ou de outra comunidade, não julga.
 *
 * Verificado por mutação, cada uma derrubando ao menos um caso: tratar `E_CORE_RESTARTED` como
 * recusa (volta o toast falso e o chip some); ignorar `lidaEm` (a leitura velha condena a
 * escrita que entrou); ignorar `canais` (a fila de outra comunidade a condena); não adotar o
 * `opId` (o "Tentar novamente" depois de um descarte volta a mandar mensagem nova); ignorar
 * `accepted` (a reação aceita vira falha); tirar `undoPorRef` de `temOtimismo` (o apagar
 * descartado fica escondido para sempre); e marcar a leitura DEPOIS da consulta em
 * `sincronizarFila` (a resposta da consulta que já estava a caminho julga a falha).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ outbox: vi.fn<(communityId: string) => Promise<unknown>>() }));
vi.mock("../../ipc/api", () => ({ api, cliente: { subscribe: vi.fn() } }));

import { IpcCommandError } from "../../ipc/frames";
import { motivoDaRecusa } from "../recusas";
import { sincronizarFila } from "../sincronizacao";
import { compose, marcarLeituraDaFila, useMessageStore } from "../../store/messageStore";
import { useCommunityStore } from "../../store/communityStore";
import { useToastStore } from "../../store/toastStore";
import type { Message } from "../../domain/types";

const COMUNIDADE = "co-1";
const CANAL = "ch-1";
const EU = "aa".repeat(32);
const reiniciou = () =>
  new IpcCommandError({ code: "E_CORE_RESTARTED", message: "O núcleo reiniciou; a ação em voo não foi reenviada" });
const demorou = () => new IpcCommandError({ code: "E_TIMEOUT", message: "timeout" });

function msg(id: string, extra: Partial<Message> = {}): Message {
  return {
    id,
    channelId: CANAL,
    authorId: "bb",
    content: "oi",
    timestamp: new Date(0).toISOString(),
    edited: false,
    pinned: false,
    reactions: [],
    attachments: [],
    mentions: [],
    deliveryState: "sent",
    seq: 1,
    ...extra,
  };
}

function canal(sobre: Record<string, unknown> = {}) {
  const c = {
    enviar: vi.fn(async () => ({ opId: "op-novo" })),
    reenviar: vi.fn(async () => undefined),
    cancelar: vi.fn(async () => undefined),
    editar: vi.fn(async () => ({ opId: "op-e" })),
    apagar: vi.fn(async () => ({ opId: "op-a" })),
    fixar: vi.fn(async () => ({ opId: "op-f" })),
    reagir: vi.fn(async () => ({ opId: "op-r" })),
    abrirThread: vi.fn(async () => ({ opId: "op-t" })),
    observarReacoes: vi.fn(),
    observarReatores: vi.fn(),
    observarThread: vi.fn(),
    marcarThreadLida: vi.fn(),
    ...sobre,
  };
  useMessageStore.getState().configurarEscrita(c as never);
  return c;
}

const tela = () => {
  const s = useMessageStore.getState();
  return compose([CANAL], s.sentByChannel, s.filaPorCanal, s.overrides, s.deletedIds, s.remoteMessages, s.aceitasRefs, s.remoteReactions);
};
const avisos = () => useToastStore.getState().toasts.map((t) => t.message);
const assentar = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const CANAIS = new Set([CANAL]);
const refDe = (fn: { mock: { calls: unknown[][] } }) => (fn.mock.calls[0]![0] as { clientRef: string }).clientRef;

beforeEach(() => {
  vi.clearAllMocks();
  useMessageStore.getState().reset();
  useToastStore.setState({ toasts: [] });
  useMessageStore.setState({ remoteMessages: { [CANAL]: [msg("m1")] }, remoteReactions: { m1: [] } });
});

describe("B18 — reação em voo quando o núcleo reinicia", () => {
  it("a falha deixa a reação de pé e sem aviso; a fila diz pendente, e o aceite relê o chip", async () => {
    const c = canal({ reagir: vi.fn(async () => { throw reiniciou(); }) });
    useMessageStore.getState().toggleReaction(msg("m1"), "👍", EU);
    await assentar();

    expect(avisos()).toEqual([]);
    expect(tela()[0]!.reactions.map((r) => r.emoji)).toEqual(["👍"]);
    const ref = refDe(c.reagir);

    // O núcleo novo: a op está na fila, pendente.
    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set([ref]), desfeitas: [], canais: CANAIS, opIds: new Map([[ref, "op-r9"]]), aceitas: [], lidaEm: marcarLeituraDaFila(),
    });
    expect(useMessageStore.getState().opIdPorRef[ref]).toBe("op-r9");
    expect(useMessageStore.getState().emAbertoPorRef[ref]).toBeUndefined();
    expect(tela()[0]!.reactions.map((r) => r.emoji)).toEqual(["👍"]);

    // O aceite chega pelo caminho normal: o alvo foi lembrado, e a reação é relida.
    useMessageStore.getState().assentarAceita(ref, "m1");
    expect(c.observarReacoes).toHaveBeenCalledWith(CANAL, "m1");
    expect(avisos()).toEqual([]);
  });

  it("aceita antes da releitura: `accepted` responde, e o desfecho é o do aceite", async () => {
    const c = canal({ reagir: vi.fn(async () => { throw reiniciou(); }) });
    useMessageStore.getState().toggleReaction(msg("m1"), "👍", EU);
    await assentar();
    const ref = refDe(c.reagir);

    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set(), desfeitas: [], canais: CANAIS, opIds: new Map(), aceitas: [{ clientRef: ref, messageId: "m1" }], lidaEm: marcarLeituraDaFila(),
    });
    expect(c.observarReacoes).toHaveBeenCalledWith(CANAL, "m1");
    expect(useMessageStore.getState().undoPorRef[ref]).toBeUndefined();
    expect(avisos()).toEqual([]);
  });

  it("nunca entrou (nem na fila, nem nos aceites): só agora é falha, e o motivo diz por quê", async () => {
    const c = canal({ reagir: vi.fn(async () => { throw reiniciou(); }) });
    useMessageStore.getState().toggleReaction(msg("m1"), "👍", EU);
    await assentar();

    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set(), desfeitas: [], canais: CANAIS, opIds: new Map(), aceitas: [], lidaEm: marcarLeituraDaFila(),
    });
    expect(tela()[0]!.reactions).toEqual([]);
    expect(avisos()).toEqual(["Não foi possível reagir à mensagem (o núcleo reiniciou antes de registrar)"]);
    expect(useMessageStore.getState().emAbertoPorRef[refDe(c.reagir)]).toBeUndefined();
  });

  it("uma leitura mais velha que a falha, ou de outra comunidade, não julga nada", async () => {
    const c = canal({ reagir: vi.fn(async () => { throw reiniciou(); }) });
    const velha = marcarLeituraDaFila();
    useMessageStore.getState().toggleReaction(msg("m1"), "👍", EU);
    await assentar();
    const ref = refDe(c.reagir);

    useMessageStore.getState().reconciliarPelaFila({ vivas: new Set(), desfeitas: [], canais: CANAIS, opIds: new Map(), aceitas: [], lidaEm: velha });
    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set(), desfeitas: [], canais: new Set(["ch-de-outra"]), opIds: new Map(), aceitas: [], lidaEm: marcarLeituraDaFila(),
    });
    expect(useMessageStore.getState().emAbertoPorRef[ref]).toBeDefined();
    expect(tela()[0]!.reactions.map((r) => r.emoji)).toEqual(["👍"]);
    expect(avisos()).toEqual([]);
  });

  it("recusa de verdade continua sendo recusa, na hora", async () => {
    canal({ reagir: vi.fn(async () => { throw new IpcCommandError({ code: "E_PERMISSION_DENIED", message: "E_PERMISSION_DENIED" }); }) });
    useMessageStore.getState().toggleReaction(msg("m1"), "👍", EU);
    await assentar();
    expect(tela()[0]!.reactions).toEqual([]);
    expect(avisos()).toEqual(["Não foi possível reagir à mensagem (seu cargo não tem permissão para esta ação)"]);
  });
});

describe("B18 — envio em voo quando o núcleo reinicia", () => {
  const enviar = () => useMessageStore.getState().send({ communityId: COMUNIDADE, channelId: CANAL, content: "olá", mentions: [] });

  it("a bolha segue enviando; aceita antes da releitura, ela some e sobra UMA mensagem", async () => {
    const c = canal({ enviar: vi.fn(async () => { throw reiniciou(); }) });
    await enviar();
    const ref = refDe(c.enviar);
    const bolha = () => tela().find((m) => m.id === ref);
    expect(bolha()?.deliveryState).toBe("sending");
    expect(useMessageStore.getState().errosPorRef[ref]).toBeUndefined();

    // O núcleo novo já entregou: a fila está vazia, `accepted` tem o ref, a página tem a linha.
    useMessageStore.setState({ remoteMessages: { [CANAL]: [msg("m1"), msg("m-real", { authorId: EU, content: "olá", seq: 2 })] } });
    useMessageStore.getState().aplicarFila([]);
    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set(), desfeitas: [], canais: CANAIS, opIds: new Map(), aceitas: [{ clientRef: ref, messageId: "m-real" }], lidaEm: marcarLeituraDaFila(),
    });
    expect(tela().map((m) => m.id)).toEqual(["m1", "m-real"]);
    expect(c.enviar).toHaveBeenCalledTimes(1);
  });

  it("pendente na fila: adota o `opId`, e tentar de novo depois de uma falha é o MESMO envelope", async () => {
    const c = canal({ enviar: vi.fn(async () => { throw reiniciou(); }) });
    await enviar();
    const ref = refDe(c.enviar);
    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set([ref]), desfeitas: [], canais: CANAIS, opIds: new Map([[ref, "op-fila"]]), aceitas: [], lidaEm: marcarLeituraDaFila(),
    });
    expect(useMessageStore.getState().opIdPorRef[ref]).toBe("op-fila");
    expect(tela().find((m) => m.id === ref)?.deliveryState).toBe("sending");

    useMessageStore.getState().marcarFalha(ref, "E_HOST_UNAVAILABLE");
    useMessageStore.getState().retrySend(ref);
    await assentar();
    expect(c.reenviar).toHaveBeenCalledWith("op-fila");
    expect(c.enviar).toHaveBeenCalledTimes(1);
  });

  it("nunca entrou: falha com o motivo, e aí sim tentar de novo é enviar de novo", async () => {
    const c = canal({ enviar: vi.fn(async () => { throw reiniciou(); }) });
    await enviar();
    const ref = refDe(c.enviar);
    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set(), desfeitas: [], canais: CANAIS, opIds: new Map(), aceitas: [], lidaEm: marcarLeituraDaFila(),
    });
    expect(tela().find((m) => m.id === ref)?.deliveryState).toBe("failed");
    expect(useMessageStore.getState().errosPorRef[ref]).toBe("o núcleo reiniciou antes de registrar");

    c.enviar.mockImplementation(async () => ({ opId: "op-2" }));
    useMessageStore.getState().retrySend(ref);
    await assentar();
    expect(c.enviar).toHaveBeenCalledTimes(2);
  });
});

describe("B18 — o prazo estourado e os vizinhos", () => {
  it("`E_TIMEOUT` também fica em aberto, e o evento que chega depois fecha o caso", async () => {
    const c = canal({ editar: vi.fn(async () => { throw demorou(); }) });
    useMessageStore.getState().editMessage(msg("m1", { authorId: EU }), "novo");
    await assentar();
    expect(tela()[0]!.content).toBe("novo");
    expect(avisos()).toEqual([]);
    const ref = refDe(c.editar);

    useMessageStore.getState().assentarAceita(ref, "m1");
    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set(), desfeitas: [], canais: CANAIS, opIds: new Map(), aceitas: [], lidaEm: marcarLeituraDaFila(),
    });
    expect(avisos()).toEqual([]);
  });

  it("apagar descartado que só a fila contou volta a mostrar a mensagem, com aviso", async () => {
    canal();
    useMessageStore.getState().deleteMessage(msg("m1", { authorId: EU }));
    await assentar();
    const ref = Object.keys(useMessageStore.getState().undoPorRef)[0]!;
    expect(tela()[0]!.deleted).toBe(true);

    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set(), desfeitas: [{ ref, motivo: "descartada (expired)" }], canais: CANAIS,
    });
    expect(tela()[0]!.deleted).not.toBe(true);
    expect(avisos()).toEqual(["Não foi possível apagar a mensagem (ficou tempo demais na fila sem chegar ao registro da comunidade)"]);
  });

  it("as escritas de estrutura não mandam mais tentar de novo às cegas", () => {
    expect(motivoDaRecusa("E_CORE_RESTARTED")).toBe("O núcleo reiniciou antes de responder. Confira se a mudança aconteceu antes de tentar de novo.");
    expect(motivoDaRecusa("E_TIMEOUT")).toContain("Confira se a mudança aconteceu");
  });
});

describe("B18 — `sincronizarFila` marca a leitura ANTES da consulta", () => {
  beforeEach(() => {
    const remoto = useCommunityStore.getState().remote;
    useCommunityStore.setState({
      remote: { ...remoto, channels: { ...remoto.channels, [CANAL]: { id: CANAL, communityId: COMUNIDADE } as never } },
    });
  });

  it("a resposta da consulta que já estava a caminho não condena a escrita que falhou depois", async () => {
    let responder: (dto: unknown) => void = () => {};
    api.outbox.mockImplementationOnce(() => new Promise((r) => (responder = r)));
    const lendo = sincronizarFila(COMUNIDADE);

    const c = canal({ reagir: vi.fn(async () => { throw reiniciou(); }) });
    useMessageStore.getState().toggleReaction(msg("m1"), "👍", EU);
    await assentar();
    // A consulta saiu antes da falha: a fila dela não tem o ref, e isso não prova nada.
    responder({ items: [], counts: { queued: 0, sending: 0, failed: 0 }, accepted: [] });
    await lendo;
    expect(useMessageStore.getState().emAbertoPorRef[refDe(c.reagir)]).toBeDefined();
    expect(avisos()).toEqual([]);

    // A consulta seguinte, já no núcleo novo, encontra a op e passa os campos adiante.
    const ref = refDe(c.reagir);
    api.outbox.mockResolvedValueOnce({
      items: [{ opId: "op-n", clientRef: ref, communityId: COMUNIDADE, channelId: CANAL, kind: 13, kindLabel: "Reação", state: "queued", attempts: 0, enqueuedAt: 0, nextAttemptAt: 0, preview: { emoji: "👍", targetMessageId: "m1" } }],
      counts: { queued: 1, sending: 0, failed: 0 },
      accepted: [],
    });
    await sincronizarFila(COMUNIDADE);
    expect(useMessageStore.getState().opIdPorRef[ref]).toBe("op-n");
    expect(useMessageStore.getState().emAbertoPorRef[ref]).toBeUndefined();
  });
});
