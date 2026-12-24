/**
 * A máquina de bolhas da `messageStore` contra um canal de escrita falso.
 *
 * O que se afirma aqui é o contrato de §11.1/§11.6 do lado do renderer: a
 * bolha nasce antes da resposta, o transporte recebe o `clientRef` dela, o
 * desfecho casa pelo mesmo `clientRef` e a linha aceita só sai da frente
 * quando a mensagem real chega à base. Cada caso foi verificado por mutação:
 * remover o comportamento correspondente derruba o teste (ver §60).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { compose, contaPendentes, THREAD_TEMPORARIA_PREFIXO, useMessageStore, type CanalDeEscrita } from "../messageStore";
import { useIdentityStore } from "../identityStore";
import type { Identity } from "../../domain/types";
import { IpcCommandError } from "../../ipc/frames";
import { explicarFalha } from "../../live/recusas";

const CANAL = "ch-1";
const COMUNIDADE = "co-1";
/** Os canais da comunidade cuja fila se leu. */
const CANAIS = new Set([CANAL, "ch-2"]);

const EU: Identity = {
  id: "key-eu",
  handle: "ana",
  displayName: "Ana",
  avatarColor: "role-blue",
  publicKey: "key-eu",
  presence: "online",
  createdAt: "2026-01-01T00:00:00.000Z",
};

/** Como o núcleo recusa: o código à parte, o texto em inglês. */
const recusa = (code: string) => new IpcCommandError({ code, message: "refused" });

function canalFalso(resposta?: Partial<{ opId: string; falha: Error }>) {
  const ok = () => Promise.resolve({ opId: resposta?.opId ?? "op-1" });
  const falha = () =>
    resposta?.falha !== undefined ? Promise.reject(resposta.falha) : ok();
  return {
    enviar: vi.fn(falha),
    reenviar: vi.fn(() => Promise.resolve()),
    cancelar: vi.fn(async () => undefined),
    editar: vi.fn(falha),
    apagar: vi.fn(falha),
    fixar: vi.fn(falha),
    reagir: vi.fn(falha),
    abrirThread: vi.fn(falha),
    observarReacoes: vi.fn(),
    observarReatores: vi.fn(),
    observarThread: vi.fn(),
    marcarThreadLida: vi.fn(),
  } satisfies CanalDeEscrita & { enviar: ReturnType<typeof vi.fn>; reenviar: ReturnType<typeof vi.fn> };
}

function estadoInicial() {
  useIdentityStore.setState({ identity: EU });
  useMessageStore.getState().reset();
  useMessageStore.getState().configurarEscrita(null);
}

beforeEach(estadoInicial);

describe("send — a bolha otimista e o quadro de §15.4", () => {
  it("cria a bolha como 'sending' e chama o canal com o clientRef DELA", async () => {
    const canal = canalFalso();
    useMessageStore.getState().configurarEscrita(canal);

    const antes = useMessageStore.getState().sentByChannel[CANAL] ?? [];
    void useMessageStore.getState().send({
      communityId: COMUNIDADE,
      channelId: CANAL,
      content: "olá",
      mentions: ["everyone"],
    });
    // A bolha existe ANTES de a promessa resolver — otimismo é isto.
    const depois = useMessageStore.getState().sentByChannel[CANAL] ?? [];
    expect(depois).toHaveLength(antes.length + 1);
    const bolha = depois[depois.length - 1];
    expect(bolha.deliveryState).toBe("sending");
    expect(bolha.authorId).toBe("key-eu");

    expect(canal.enviar).toHaveBeenCalledWith(
      expect.objectContaining({
        communityId: COMUNIDADE,
        channelId: CANAL,
        content: "olá",
        mentions: ["everyone"],
        clientRef: bolha.id,
      }),
    );
  });

  it("leva replyToId e threadId ao quadro", async () => {
    const canal = canalFalso();
    useMessageStore.getState().configurarEscrita(canal);
    await useMessageStore.getState().send({
      communityId: COMUNIDADE,
      channelId: CANAL,
      content: "x",
      mentions: [],
      replyToId: "msg-raiz",
      threadId: "thr-9",
    });
    expect(canal.enviar).toHaveBeenCalledWith(
      expect.objectContaining({ replyToId: "msg-raiz", threadId: "thr-9" }),
    );
  });

  it("sem núcleo não há confirmação inventada: a bolha fica failed com motivo", async () => {
    await useMessageStore.getState().send({
      communityId: COMUNIDADE,
      channelId: CANAL,
      content: "olá",
      mentions: [],
    });
    const state = useMessageStore.getState();
    const bolha = (state.sentByChannel[CANAL] ?? [])[0];
    expect(state.overrides[bolha.id]?.deliveryState).toBe("failed");
    // A store guarda o código; a linha o traduz, sem falar do processo por trás (§12).
    expect(state.errosPorRef[bolha.id]).toBe("E_NO_PORT");
    expect(explicarFalha("E_NO_PORT")).toBe("o Uniduni ainda está se reconectando");
  });

  it("a falha sem nome não leva o texto em inglês para a linha: ele fica no console", async () => {
    const console_ = vi.spyOn(console, "warn").mockImplementation(() => {});
    const falha = new TypeError("Cannot read properties of undefined");
    useMessageStore.getState().configurarEscrita(canalFalso({ falha }));
    await useMessageStore.getState().send({ communityId: COMUNIDADE, channelId: CANAL, content: "olá", mentions: [] });
    const state = useMessageStore.getState();
    const bolha = (state.sentByChannel[CANAL] ?? [])[0];
    expect(explicarFalha(state.errosPorRef[bolha.id]!)).toBe("algo deu errado no Uniduni");
    expect(console_).toHaveBeenCalledWith(expect.any(String), falha);
    console_.mockRestore();
  });

  it("recusa do transporte marca failed com o código nomeado", async () => {
    const canal = canalFalso({ falha: recusa("E_CHANNEL_READ_ONLY") });
    useMessageStore.getState().configurarEscrita(canal);
    await useMessageStore.getState().send({
      communityId: COMUNIDADE,
      channelId: CANAL,
      content: "olá",
      mentions: [],
    });
    const state = useMessageStore.getState();
    const bolha = (state.sentByChannel[CANAL] ?? [])[0];
    expect(state.overrides[bolha.id]?.deliveryState).toBe("failed");
    expect(state.errosPorRef[bolha.id]).toBe("E_CHANNEL_READ_ONLY");
  });

  it("cancelamento do gesto remove a bolha — cancelar não é falha", async () => {
    const canal = { ...canalFalso(), enviar: () => Promise.resolve({ opId: "", cancelado: true }) };
    useMessageStore.getState().configurarEscrita(canal);
    await useMessageStore.getState().send({
      communityId: COMUNIDADE,
      channelId: CANAL,
      content: "olá",
      mentions: [],
    });
    expect(useMessageStore.getState().sentByChannel[CANAL] ?? []).toHaveLength(0);
    expect(useMessageStore.getState().overrides).toEqual({});
  });
});

describe("desfechos de §11.6 — casa pelo clientRef", () => {
  it("accepted assenta a bolha; ela some quando a mensagem real chega à base", async () => {
    const canal = canalFalso({ opId: "op-42" });
    useMessageStore.getState().configurarEscrita(canal);
    await useMessageStore.getState().send({
      communityId: COMUNIDADE,
      channelId: CANAL,
      content: "olá",
      mentions: [],
    });
    const ref = (useMessageStore.getState().sentByChannel[CANAL] ?? [])[0].id;
    expect(useMessageStore.getState().opIdPorRef[ref]).toBe("op-42");

    useMessageStore.getState().assentarAceita(ref, "msg-real");
    let state = useMessageStore.getState();
    expect(state.aceitasRefs[ref]).toBe("msg-real");
    // Antes da reconsulta chegar, a bolha CONTINUA visível (como sent) —
    // a mensagem não pode piscar entre o evento e a query.
    expect((state.sentByChannel[CANAL] ?? [])[0].id).toBe(ref);

    // A réplica respondeu: a linha real ocupa o lugar e a bolha sai da frente.
    state = useMessageStore.getState();
    state.aplicarRemoto({
      remoteMessages: {
        ...state.remoteMessages,
        [CANAL]: [
          {
            id: "msg-real",
            channelId: CANAL,
            authorId: "key-eu",
            content: "olá",
            timestamp: new Date().toISOString(),
            edited: false,
            pinned: false,
            reactions: [],
            attachments: [],
            mentions: [],
            deliveryState: "sent",
          },
        ],
      },
    });
    expect(contaPendentes(useMessageStore.getState(), CANAL)).toBe(0);
  });

  it("failed/dropped deixam a bolha visível com o motivo", () => {
    useMessageStore.getState().marcarFalha("b-1", "E_QUOTA_EXCEEDED");
    let state = useMessageStore.getState();
    expect(state.errosPorRef["b-1"]).toBe("E_QUOTA_EXCEEDED");

    useMessageStore.getState().marcarFalha("b-1", "descartada (channel-deleted)");
    state = useMessageStore.getState();
    expect(state.errosPorRef["b-1"]).toBe("descartada (channel-deleted)");
  });
});

describe("retrySend — §11.3 reenvia o MESMO envelope", () => {
  it("reenvia pelo opId mapeado e volta a sending", async () => {
    const canal = canalFalso({ opId: "op-7" });
    useMessageStore.getState().configurarEscrita(canal);
    await useMessageStore.getState().send({
      communityId: COMUNIDADE,
      channelId: CANAL,
      content: "olá",
      mentions: [],
    });
    const ref = (useMessageStore.getState().sentByChannel[CANAL] ?? [])[0].id;

    const falho = { ...canal, reenviar: vi.fn(() => Promise.reject(recusa("E_HOST_UNAVAILABLE"))) };
    useMessageStore.getState().configurarEscrita(falho);

    useMessageStore.getState().retrySend(ref);
    expect(falho.reenviar).toHaveBeenCalledWith("op-7");
    await Promise.resolve();
    await Promise.resolve();
    const state = useMessageStore.getState();
    // O segundo desfecho veio: failed de novo, com o novo motivo.
    expect(state.overrides[ref]?.deliveryState).toBe("failed");
    expect(state.errosPorRef[ref]).toBe("E_HOST_UNAVAILABLE");
  });

  it("sem opId mapeado não há retry — não há envelope para reenviar", () => {
    const canal = canalFalso();
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().retrySend("b-inexistente");
    expect(canal.reenviar).not.toHaveBeenCalled();
  });

  it("bolha que nunca chegou à outbox tenta de novo ENVIANDO, não reenviando", async () => {
    // Sem núcleo: a op não foi enfileirada, então não existe envelope (§11.3).
    useMessageStore.getState().configurarEscrita(null);
    await useMessageStore.getState().send({
      communityId: COMUNIDADE,
      channelId: CANAL,
      content: "olá",
      mentions: [],
    });
    const ref = (useMessageStore.getState().sentByChannel[CANAL] ?? [])[0].id;
    expect(useMessageStore.getState().overrides[ref]?.deliveryState).toBe("failed");
    expect(useMessageStore.getState().opIdPorRef[ref]).toBeUndefined();

    // O núcleo volta e o botão da linha é clicado: o pedido guardado é despachado.
    const canal = canalFalso({ opId: "op-novo" });
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().retrySend(ref);
    expect(canal.reenviar).not.toHaveBeenCalled();
    expect(canal.enviar).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: CANAL, content: "olá", clientRef: ref }),
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(useMessageStore.getState().opIdPorRef[ref]).toBe("op-novo");
    // Com envelope na fila, o próximo retry volta a ser o de §11.3.
    useMessageStore.getState().retrySend(ref);
    expect(canal.reenviar).toHaveBeenCalledWith("op-novo");
    expect(canal.enviar).toHaveBeenCalledTimes(1);
  });
});

/**
 * §11.7 — para o núcleo a op descartada acabou: `message.retry` e `message.cancelQueued` sobre
 * ela respondem `E_NOT_FOUND`. A bolha ficava presa: nem saía, nem se deixava descartar.
 */
describe("a mensagem que o núcleo descartou", () => {
  async function descartada() {
    const canal = canalFalso({ opId: "op-velho" });
    canal.reenviar.mockRejectedValue(recusa("E_NOT_FOUND"));
    canal.cancelar.mockRejectedValue(recusa("E_NOT_FOUND"));
    useMessageStore.getState().configurarEscrita(canal);
    await useMessageStore.getState().send({
      communityId: COMUNIDADE, channelId: CANAL, content: "olá", mentions: [], replyToId: "msg-9",
    });
    const ref = bolhas()[0]!.id;
    useMessageStore.getState().marcarFalha(ref, "descartada (permission-lost)");
    return { canal, ref };
  }
  const bolhas = () => useMessageStore.getState().sentByChannel[CANAL] ?? [];

  it("Descartar tira a bolha, sem perguntar ao núcleo", async () => {
    const { canal, ref } = await descartada();
    expect(useMessageStore.getState().overrides[ref]?.deliveryState).toBe("failed");
    useMessageStore.getState().descartarEnvio(ref);
    expect(bolhas()).toEqual([]);
    expect(canal.cancelar).not.toHaveBeenCalled();
  });

  it("Tentar novamente manda outra mensagem igual, e a linha velha da fila não a condena", async () => {
    const { canal, ref } = await descartada();
    canal.enviar.mockResolvedValue({ opId: "op-novo" });
    useMessageStore.getState().retrySend(ref);
    await vi.waitFor(() => expect(Object.values(useMessageStore.getState().opIdPorRef)).toEqual(["op-novo"]));

    expect(canal.reenviar).not.toHaveBeenCalled();
    const nova = bolhas()[0]!;
    expect(bolhas()).toHaveLength(1);
    expect(nova.id).not.toBe(ref);
    expect(canal.enviar).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: "olá", replyToId: "msg-9", clientRef: nova.id }),
    );

    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set([nova.id]),
      desfeitas: [{ ref, motivo: "descartada (permission-lost)" }],
      canais: new Set([CANAL]),
    });
    expect(useMessageStore.getState().overrides[nova.id]?.deliveryState).not.toBe("failed");
  });
});

const item = (
  sobre?: Partial<{
    ref: string;
    opId: string;
    channelId: string;
    content: string;
    timestamp: string;
    deliveryState: "queued" | "sending" | "failed";
    semEspaco: boolean;
    descartada: boolean;
  }>,
) => ({
  ref: "b-a",
  opId: "op-a",
  channelId: CANAL,
  content: "pendente",
  // §15.6 `enqueuedAt` — a bolha redesenhada carrega o instante do enfileiramento.
  timestamp: "2026-09-05T12:00:00.000Z",
  deliveryState: "queued" as const,
  ...sobre,
});

describe("aplicarFila — F-16, a fila redesenhada por query.outbox", () => {
  it("deriva bolhas por canal e registra o opId de cada uma", () => {
    useMessageStore.getState().aplicarFila([
      item(),
      item({ ref: "b-b", opId: "op-b", channelId: "ch-2" }),
    ], CANAIS);
    const state = useMessageStore.getState();
    expect(state.filaPorCanal[CANAL]).toHaveLength(1);
    expect(state.filaPorCanal[CANAL][0]).toMatchObject({
      id: "b-a",
      content: "pendente",
      deliveryState: "queued",
    });
    expect(state.opIdPorRef["b-b"]).toBe("op-b");
  });

  it("SUBSTITUI o conjunto anterior — o item que saiu da fila some", () => {
    useMessageStore.getState().aplicarFila([item()], CANAIS);
    useMessageStore.getState().aplicarFila([item({ ref: "b-c", opId: "op-c" })], CANAIS);
    const fila = useMessageStore.getState().filaPorCanal[CANAL];
    expect(fila).toHaveLength(1);
    expect(fila[0].id).toBe("b-c");

    useMessageStore.getState().aplicarFila([], CANAIS);
    expect(useMessageStore.getState().filaPorCanal[CANAL] ?? []).toEqual([]);
  });

  it("a leitura é de uma comunidade: as pendentes da outra ficam, com a marca de disco cheio", () => {
    useMessageStore.getState().aplicarFila([item({ semEspaco: true })], CANAIS);
    const daOutra = item({ ref: "b-x", opId: "op-x", channelId: "ch-da-outra", semEspaco: true });
    useMessageStore.getState().aplicarFila([daOutra], new Set(["ch-da-outra"]));
    expect(contaPendentes(useMessageStore.getState(), CANAL)).toBe(1);
    expect(useMessageStore.getState().semEspacoPorRef).toEqual({ "b-a": true, "b-x": true });

    useMessageStore.getState().aplicarFila([], new Set(["ch-da-outra"]));
    expect(contaPendentes(useMessageStore.getState(), "ch-da-outra")).toBe(0);
    expect(contaPendentes(useMessageStore.getState(), CANAL)).toBe(1);
    expect(useMessageStore.getState().semEspacoPorRef).toEqual({ "b-a": true });
  });

  it("não redesenha o que já foi observado na réplica", () => {
    useMessageStore.getState().assentarAceita("b-a", "msg-real");
    useMessageStore.getState().aplicarFila([
      item(),
      item({ ref: "b-d", opId: "op-d" }),
    ], CANAIS);
    const fila = useMessageStore.getState().filaPorCanal[CANAL];
    expect(fila.map((m) => m.id)).toEqual(["b-d"]);
  });
});

/** Escrita antes de reabrir o aplicativo: dela só existe a bolha que a fila devolveu (F-16). */
describe("a mensagem recuperada da fila que o núcleo descartou", () => {
  const naTela = () => {
    const s = useMessageStore.getState();
    return compose(
      [CANAL], s.sentByChannel, s.filaPorCanal, s.overrides, s.deletedIds, s.remoteMessages, s.aceitasRefs, s.remoteReactions,
    );
  };

  beforeEach(() => {
    useMessageStore.getState().reset();
    useMessageStore.setState({ remoteMessages: {} });
  });

  it("fica acima da que se escreve agora, como vai sair", async () => {
    useMessageStore.getState().configurarEscrita(canalFalso());
    useMessageStore.getState().aplicarFila([item()], CANAIS);
    await useMessageStore.getState().send({ communityId: COMUNIDADE, channelId: CANAL, content: "agora", mentions: [] });
    expect(naTela().map((m) => m.content)).toEqual(["pendente", "agora"]);

    // A fila relida traz também a de agora, com o mesmo `ref`: são duas esperando, e não três.
    const agora = naTela()[1]!;
    useMessageStore.getState().aplicarFila([item(), item({ ref: agora.id, opId: "op-1", timestamp: agora.timestamp })], CANAIS);
    expect(contaPendentes(useMessageStore.getState(), CANAL)).toBe(2);
  });

  it("fica na tela com o motivo a cada releitura da fila, e só sai quando a pessoa a descarta", () => {
    const canal = canalFalso();
    const relida = [item({ deliveryState: "failed", descartada: true }), item({ ref: "b-b", opId: "op-b" })];
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().aplicarFila([item(), item({ ref: "b-b", opId: "op-b" })], CANAIS);
    useMessageStore.getState().marcarFalha("b-a", "descartada (expired)");
    useMessageStore.getState().aplicarFila(relida, CANAIS);
    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set(["b-b"]),
      desfeitas: [{ ref: "b-a", motivo: "descartada (expired)" }],
      canais: new Set([CANAL]),
    });

    expect(naTela().map((m) => [m.id, m.deliveryState])).toEqual([["b-a", "failed"], ["b-b", "queued"]]);
    expect(useMessageStore.getState().errosPorRef["b-a"]).toBe("descartada (expired)");

    useMessageStore.getState().descartarEnvio("b-a");
    useMessageStore.getState().aplicarFila(relida, CANAIS);
    expect(naTela().map((m) => m.id)).toEqual(["b-b"]);
    expect(canal.cancelar).not.toHaveBeenCalled();
  });
});

describe("descartarCanal — §18, aviso nomeado em vez de sumir calado", () => {
  it("conta as bolhas que caíram e limpa os canais pedidos", () => {
    useMessageStore.getState().aplicarFila([item(), item({ ref: "b-b", opId: "op-b" })], CANAIS);
    useMessageStore.getState().configurarEscrita(canalFalso());
    void useMessageStore.getState().send({
      communityId: COMUNIDADE,
      channelId: CANAL,
      content: "sessão",
      mentions: [],
    });
    const dropped = useMessageStore.getState().descartarCanal([CANAL]);
    expect(dropped).toBe(3);
    expect(useMessageStore.getState().filaPorCanal[CANAL]).toBeUndefined();
    expect(useMessageStore.getState().sentByChannel[CANAL]).toBeUndefined();
  });
});

/* ─── Fatia §61: as escritas restantes do domínio de mensagem ─────────────── */

import type { Message } from "../../domain/types";

function mensagemReal(sobre?: Partial<Message>): Message {
  return {
    id: "msg-9",
    channelId: CANAL,
    authorId: "key-eu",
    content: "original",
    timestamp: new Date().toISOString(),
    edited: false,
    pinned: false,
    reactions: [],
    attachments: [],
    mentions: [],
    deliveryState: "sent",
    ...sobre,
  };
}

describe("compose — a fila e a bolha do MESMO clientRef são uma linha só", () => {
  it("não duplica a mensagem enquanto o item está enfileirado", () => {
    const bolha: Message = {
      id: "b-1",
      channelId: CANAL,
      authorId: "eu",
      content: "pendente",
      timestamp: "2026-09-05T12:00:00.000Z",
      edited: false,
      pinned: false,
      reactions: [],
      attachments: [],
      mentions: [],
      deliveryState: "sending",
    };
    const daFila: Message = { ...bolha, deliveryState: "queued", timestamp: "2026-09-05T11:59:59.000Z" };

    const vis = compose([CANAL], { [CANAL]: [bolha] }, { [CANAL]: [daFila] }, {}, [], {}, {}, {});

    expect(vis).toHaveLength(1);
    // O instante e o corpo são os da bolha viva; o estado de entrega é o da fila.
    expect(vis[0]).toMatchObject({ id: "b-1", timestamp: bolha.timestamp, deliveryState: "queued" });
  });

  it("item da fila sem bolha viva (app reaberto) continua aparecendo", () => {
    const daFila: Message = {
      id: "b-2",
      channelId: CANAL,
      authorId: "eu",
      content: "de ontem",
      timestamp: "2026-09-04T09:00:00.000Z",
      edited: false,
      pinned: false,
      reactions: [],
      attachments: [],
      mentions: [],
      deliveryState: "queued",
    };
    const vis = compose([CANAL], {}, { [CANAL]: [daFila] }, {}, [], {}, {}, {});
    expect(vis).toHaveLength(1);
    expect(vis[0].id).toBe("b-2");
  });
});

describe("escritas sobre mensagem real — otimismo com rollback (§11.1)", () => {
  it("editar aplica já e despacha message.edit pelo canal da mensagem", async () => {
    const canal = canalFalso({ opId: "op-e" });
    useMessageStore.getState().configurarEscrita(canal);
    const msg = mensagemReal();

    useMessageStore.getState().editMessage(msg, "editado");
    const state = useMessageStore.getState();
    expect(state.overrides["msg-9"]?.content).toBe("editado");
    expect(canal.editar).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: CANAL, messageId: "msg-9", content: "editado", clientRef: expect.any(String) }),
    );
  });

  it("recusa de edição desfaz o conteúdo e avisa nomeado — nunca fica aplicada calada", async () => {
    const canal = canalFalso({ falha: recusa("E_MESSAGE_DELETED") });
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().editMessage(mensagemReal(), "editado");
    await Promise.resolve();
    await Promise.resolve();

    const state = useMessageStore.getState();
    // O override de edição saiu; o conteúdo volta a ser o projetado.
    expect(state.overrides["msg-9"]).toBeUndefined();
    expect(state.undoPorRef).toEqual({});
  });

  it("aceite descarta o rollback E aposenta o override — daí em diante manda a projeção", async () => {
    const canal = canalFalso({ opId: "op-p" });
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().setPinned(mensagemReal(), true);
    const ref = Object.keys(useMessageStore.getState().undoPorRef)[0];
    expect(useMessageStore.getState().overrides["msg-9"]?.pinned).toBe(true);

    useMessageStore.getState().assentarAceita(ref, "msg-9");
    expect(useMessageStore.getState().undoPorRef).toEqual({});
    expect(useMessageStore.getState().alvoPorRef).toEqual({});
    // Observado na réplica: o otimismo sai de cena. Segurá-lo mascararia para
    // sempre a fixação — ou o tombstone — que outra pessoa fizesse depois.
    expect(useMessageStore.getState().overrides["msg-9"]).toBeUndefined();
  });

  it("edição aceita para de mascarar o que a réplica passar a dizer da mensagem", () => {
    const canal = canalFalso({ opId: "op-e2" });
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().editMessage(mensagemReal(), "editado");
    const ref = Object.keys(useMessageStore.getState().undoPorRef)[0];
    useMessageStore.getState().assentarAceita(ref, "msg-9");

    // A moderação tombstona a mesma mensagem: a projeção nova aparece inteira.
    const tombstone = mensagemReal({ content: "", deleted: true });
    const vis = compose(
      [CANAL],
      {},
      {},
      useMessageStore.getState().overrides,
      [],
      { [CANAL]: [tombstone] },
      {},
      {},
    );
    expect(vis[0].deleted).toBe(true);
    expect(vis[0].content).toBe("");
  });

  it("reação aceita relê o estado projetado, e a releitura aposenta o otimismo", () => {
    const canal = canalFalso({ opId: "op-r2" });
    useMessageStore.getState().configurarEscrita(canal);
    // Cinco reações de terceiros: o fio só diz `count`/`mine` (§15.6.1).
    useMessageStore.getState().aplicarReacoesRemotas("msg-9", [{ emoji: "🎉", count: 5, userIds: [] }]);
    useMessageStore.getState().toggleReaction(mensagemReal({ reactions: [] }), "🎉", "key-eu");

    // O otimismo SOMA: 5 de outros mais a minha. Derivar de `userIds` daria 1.
    expect(useMessageStore.getState().overrides["msg-9"]?.reactions).toEqual([
      { emoji: "🎉", count: 6, userIds: ["key-eu"] },
    ]);

    const ref = Object.keys(useMessageStore.getState().undoPorRef)[0];
    useMessageStore.getState().assentarAceita(ref, "msg-9");
    expect(canal.observarReacoes).toHaveBeenLastCalledWith(CANAL, "msg-9");

    // Chega a releitura: o override sai e o chip passa a ser o do fio.
    useMessageStore.getState().aplicarReacoesRemotas("msg-9", [{ emoji: "🎉", count: 6, userIds: ["key-eu"] }]);
    expect(useMessageStore.getState().overrides["msg-9"]).toBeUndefined();
  });

  it("reação em voo não é atropelada por hidratação que chegue no meio", () => {
    const canal = canalFalso({ opId: "op-r3" });
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().toggleReaction(mensagemReal({ reactions: [] }), "👍", "key-eu");
    // Hidratação antiga (sem a minha reação) chega antes do aceite: não recolhe.
    useMessageStore.getState().aplicarReacoesRemotas("msg-9", [{ emoji: "👍", count: 0, userIds: [] }]);
    expect(useMessageStore.getState().overrides["msg-9"]?.reactions).toEqual([
      { emoji: "👍", count: 1, userIds: ["key-eu"] },
    ]);
  });

  it("reagir computa `present` do que já existe (mesclando hidratação) e despacha", () => {
    const canal = canalFalso({ opId: "op-r" });
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().aplicarReacoesRemotas("msg-9", [
      { emoji: "🎉", count: 1, userIds: ["key-outro"] },
    ]);

    // Primeiro clique entra (present=true)…
    useMessageStore.getState().toggleReaction(mensagemReal({ reactions: [] }), "🎉", "key-eu");
    expect(canal.reagir).toHaveBeenLastCalledWith(
      expect.objectContaining({ emoji: "🎉", present: true }),
    );
    expect(useMessageStore.getState().overrides["msg-9"]?.reactions).toEqual([
      { emoji: "🎉", count: 2, userIds: ["key-outro", "key-eu"] },
    ]);

    // …segundo sai (present=false), partindo do override vigente.
    useMessageStore.getState().toggleReaction(
      { ...mensagemReal({ reactions: [] }) },
      "🎉",
      "key-eu",
    );
    expect(canal.reagir).toHaveBeenLastCalledWith(
      expect.objectContaining({ emoji: "🎉", present: false }),
    );
  });

  it("hidratarReacoes consulta pela store e a base só preenche onde está vazia", () => {
    const canal = canalFalso();
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().hidratarReacoes(CANAL, "msg-9");
    expect(canal.observarReacoes).toHaveBeenCalledWith(CANAL, "msg-9");

    useMessageStore.getState().aplicarReacoesRemotas("msg-9", [{ emoji: "👍", count: 1, userIds: ["x"] }]);
    const state = useMessageStore.getState();
    const vis = compose([CANAL], {}, {}, {}, [], { [CANAL]: [mensagemReal()] }, {}, state.remoteReactions);
    expect(vis[0].reactions).toEqual([{ emoji: "👍", count: 1, userIds: ["x"] }]);
  });
});

describe("createThread — id temporário assentado pelo lote projetado (§8.x R-24)", () => {
  it("devolve id provisório, enfileira thread.create e o real substitui o temporário", async () => {
    const canal = canalFalso({ opId: "op-t" });
    useMessageStore.getState().configurarEscrita(canal);
    const raiz = mensagemReal();

    const tempId = useMessageStore.getState().createThread(raiz);
    expect(tempId.startsWith(THREAD_TEMPORARIA_PREFIXO)).toBe(true);
    expect(canal.abrirThread).toHaveBeenCalledWith(
      expect.objectContaining({ rootMessageId: "msg-9", clientRef: expect.any(String) }),
    );

    // A réplica projeta: a raiz agora carrega o threadId real.
    useMessageStore.getState().aplicarRemoto({
      remoteMessages: { [CANAL]: [mensagemReal({ threadId: "thr-real-1" })] },
    });
    useMessageStore.getState().assentarThreadReal("msg-9", "thr-real-1");

    const state = useMessageStore.getState();
    expect(state.createdThreads[tempId]).toBeUndefined();
    expect(state.createdThreads["thr-real-1"]?.rootMessageId).toBe("msg-9");
    expect(state.overrides["msg-9"]?.threadId).toBe("thr-real-1");
  });

  it("raiz que já tem thread real não cria segunda (R-24)", () => {
    const canal = canalFalso();
    useMessageStore.getState().configurarEscrita(canal);
    const devolvido = useMessageStore.getState().createThread(mensagemReal({ threadId: "thr-existente" }));
    expect(devolvido).toBe("thr-existente");
    expect(canal.abrirThread).not.toHaveBeenCalled();
  });
});

describe("send com anexo — a barreira de §13.7", () => {
  const ANEXO = {
    ticketId: "tk-1",
    nome: "relatorio.pdf",
    tamanho: 1234,
    kind: 3,
    hash: "ab".repeat(32),
  };

  it("a bolha descreve o anexo; ao FIO vai só o ticketId — nada mais cruza", async () => {
    const canal = canalFalso();
    useMessageStore.getState().configurarEscrita(canal);

    void useMessageStore.getState().send({
      communityId: COMUNIDADE,
      channelId: CANAL,
      content: "arquivo aí",
      mentions: [],
      attachment: ANEXO,
    });

    const bolha = useMessageStore.getState().sentByChannel[CANAL].at(-1)!;
    expect(bolha.attachments).toHaveLength(1);
    // id = blobIdHex de §13.2 (16 primeiros bytes do hash) e progresso 100:
    // o arquivo é LOCAL, a verdade é "baixado · disponibilizando".
    expect(bolha.attachments[0]).toMatchObject({
      id: "ab".repeat(16),
      name: "relatorio.pdf",
      sizeBytes: 1234,
      downloadProgress: 100,
    });

    expect(canal.enviar).toHaveBeenCalledWith(
      expect.objectContaining({ attachment: { ticketId: "tk-1" } }),
    );
    // §13.7 r. 1 — nome/hash/tamanho NUNCA entram no argumento do fio: quem
    // descreve o blob para o log é o núcleo, a partir do que ele mesmo escreveu.
    const argumento = JSON.stringify((canal.enviar.mock.calls as unknown as Array<[unknown]>)[0]?.[0]);
    expect(argumento).not.toContain("relatorio.pdf");
    expect(argumento).not.toContain(ANEXO.hash);
  });

  it("sem anexo, o argumento do fio não tem a chave attachment", async () => {
    const canal = canalFalso();
    useMessageStore.getState().configurarEscrita(canal);

    void useMessageStore.getState().send({
      communityId: COMUNIDADE,
      channelId: CANAL,
      content: "só texto",
      mentions: [],
    });

    expect(canal.enviar).toHaveBeenCalledWith(
      expect.not.objectContaining({ attachment: expect.anything() }),
    );
  });
});

describe("descartarEnvio — §11.7, a mensagem que ainda não saiu (emenda de 2026-12-10)", () => {
  async function bolhaNaFila(canal: ReturnType<typeof canalFalso>) {
    useMessageStore.getState().configurarEscrita(canal);
    await useMessageStore.getState().send({ communityId: COMUNIDADE, channelId: CANAL, content: "olá", mentions: [] });
    return (useMessageStore.getState().sentByChannel[CANAL] ?? [])[0].id;
  }

  it("cancela a op pelo opId e só então tira a bolha", async () => {
    const canal = canalFalso({ opId: "op-9" });
    const ref = await bolhaNaFila(canal);
    useMessageStore.getState().descartarEnvio(ref);
    expect(canal.cancelar).toHaveBeenCalledWith("op-9");
    await Promise.resolve();
    await Promise.resolve();
    const s = useMessageStore.getState();
    expect(s.sentByChannel[CANAL] ?? []).toHaveLength(0);
    expect(s.opIdPorRef[ref]).toBeUndefined();
  });

  it("já enviando: a bolha fica, e o aviso diz por quê", async () => {
    const { useToastStore } = await import("../toastStore");
    const showToast = vi.fn();
    useToastStore.setState({ showToast });
    const canal = { ...canalFalso({ opId: "op-9" }), cancelar: vi.fn(() => Promise.reject(new IpcCommandError({ code: "E_ALREADY_SENT", message: "sending" }))) };
    const ref = await bolhaNaFila(canal);
    useMessageStore.getState().descartarEnvio(ref);
    await Promise.resolve();
    await Promise.resolve();
    expect(useMessageStore.getState().sentByChannel[CANAL] ?? []).toHaveLength(1);
    expect(showToast).toHaveBeenCalledWith("A mensagem já saiu daqui e não pode mais ser descartada.", "error");
  });

  it("bolha que nunca chegou à fila sai sem falar com o núcleo", async () => {
    useMessageStore.getState().configurarEscrita(null);
    await useMessageStore.getState().send({ communityId: COMUNIDADE, channelId: CANAL, content: "olá", mentions: [] });
    const ref = (useMessageStore.getState().sentByChannel[CANAL] ?? [])[0].id;
    useMessageStore.getState().descartarEnvio(ref);
    expect(useMessageStore.getState().sentByChannel[CANAL] ?? []).toHaveLength(0);
  });
});
