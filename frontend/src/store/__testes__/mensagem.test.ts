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
import type { Identity, Message } from "../../domain/types";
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
    expect(explicarFalha(state.errosPorRef[bolha.id]!)).toBe("algo deu errado");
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

  it("a recusada continua visível, com o motivo mais novo", () => {
    useMessageStore.getState().marcarFalha("b-1", "E_CHANNEL_READ_ONLY");
    expect(useMessageStore.getState().errosPorRef["b-1"]).toBe("E_CHANNEL_READ_ONLY");
    useMessageStore.getState().marcarFalha("b-1", "E_TIMED_OUT");
    expect(useMessageStore.getState().errosPorRef["b-1"]).toBe("E_TIMED_OUT");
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

    const falho = { ...canal, reenviar: vi.fn(() => Promise.reject(recusa("E_CHANNEL_READ_ONLY"))) };
    useMessageStore.getState().configurarEscrita(falho);

    useMessageStore.getState().retrySend(ref);
    expect(falho.reenviar).toHaveBeenCalledWith("op-7");
    await Promise.resolve();
    await Promise.resolve();
    const state = useMessageStore.getState();
    // O segundo desfecho veio: failed de novo, com o novo motivo.
    expect(state.overrides[ref]?.deliveryState).toBe("failed");
    expect(state.errosPorRef[ref]).toBe("E_CHANNEL_READ_ONLY");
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

/** Valeu aqui, e a ordem de todos a recusou: alguém tinha feito antes algo que a impede. */
describe("a mensagem gravada que deixou de valer", () => {
  const naTela = () => {
    const s = useMessageStore.getState();
    return compose([CANAL], s.sentByChannel, s.filaPorCanal, s.overrides, s.remoteMessages, s.aceitasRefs);
  };
  const ESCRITA = { communityId: COMUNIDADE, channelId: CANAL, content: "olá", mentions: [], replyToId: "msg-9" };
  const gravada = (id: string, timestamp: string): Message => ({
    id, channelId: CANAL, authorId: "key-eu", content: "olá", timestamp, edited: false, pinned: false,
    reactions: [], attachments: [], mentions: [], deliveryState: "sent",
  });
  const desfaz = (podeReenviar = true) =>
    useMessageStore.getState().desfazerAceita("msg-1", ESCRITA, "E_CHANNEL_READ_ONLY", podeReenviar);

  beforeEach(() => {
    useMessageStore.setState({
      remoteMessages: { [CANAL]: [gravada("msg-1", "2026-09-05T12:00:00.000Z"), gravada("msg-2", "2026-09-05T12:00:05.000Z")] },
    });
  });

  it("sai do lugar dela e volta como a que não foi enviada, com o motivo e o instante em que foi escrita", () => {
    desfaz();
    const [outra, minha] = naTela();
    expect(outra!.id).toBe("msg-2");
    expect(minha).toMatchObject({ content: "olá", replyToId: "msg-9", deliveryState: "failed", timestamp: "2026-09-05T12:00:00.000Z" });
    expect(useMessageStore.getState().errosPorRef[minha!.id]).toBe("E_CHANNEL_READ_ONLY");
  });

  it("a que ainda estava na tela como enviada agora há pouco é a mesma linha, e não duas", async () => {
    useMessageStore.setState({ remoteMessages: {} });
    useMessageStore.getState().configurarEscrita(canalFalso());
    await useMessageStore.getState().send(ESCRITA);
    const [{ id: ref }] = naTela() as [Message];
    useMessageStore.getState().assentarAceita(ref, "msg-1");
    desfaz();
    expect(naTela().map((m) => [m.id, m.deliveryState])).toEqual([[ref, "failed"]]);
  });

  it("Tentar de novo é mandar outra igual, e Descartar não pergunta nada ao núcleo", async () => {
    const canal = canalFalso({ opId: "op-novo" });
    useMessageStore.getState().configurarEscrita(canal);
    desfaz();
    const ref = naTela()[1]!.id;
    useMessageStore.getState().retrySend(ref);
    expect(canal.reenviar).not.toHaveBeenCalled();
    expect(canal.enviar).toHaveBeenCalledWith(expect.objectContaining({ content: "olá", replyToId: "msg-9", clientRef: ref }));
    await vi.waitFor(() => expect(useMessageStore.getState().opIdPorRef[ref]).toBe("op-novo"));

    useMessageStore.getState().assentarAceita(ref, "msg-3");
    useMessageStore.getState().desfazerAceita("msg-3", ESCRITA, "E_CHANNEL_READ_ONLY", true);
    useMessageStore.getState().descartarEnvio(ref);
    expect(naTela().map((m) => m.id)).toEqual(["msg-2"]);
    expect(canal.cancelar).not.toHaveBeenCalled();
  });

  it("a que levava um arquivo não se manda de novo daqui: o arquivo precisaria ser escolhido outra vez", () => {
    const canal = canalFalso();
    useMessageStore.getState().configurarEscrita(canal);
    desfaz(false);
    useMessageStore.getState().retrySend(naTela()[1]!.id);
    expect(canal.enviar).not.toHaveBeenCalled();
  });
});

const item = (
  sobre?: Partial<{
    ref: string;
    opId: string;
    channelId: string;
    content: string;
    timestamp: string;
    deliveryState: "queued" | "failed";
    erro: string;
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

  it("a leitura é de uma comunidade: as pendentes da outra ficam", () => {
    useMessageStore.getState().aplicarFila([item()], CANAIS);
    const daOutra = item({ ref: "b-x", opId: "op-x", channelId: "ch-da-outra" });
    useMessageStore.getState().aplicarFila([daOutra], new Set(["ch-da-outra"]));
    expect(contaPendentes(useMessageStore.getState(), CANAL)).toBe(1);

    useMessageStore.getState().aplicarFila([], new Set(["ch-da-outra"]));
    expect(contaPendentes(useMessageStore.getState(), "ch-da-outra")).toBe(0);
    expect(contaPendentes(useMessageStore.getState(), CANAL)).toBe(1);
  });

  it("a recusada traz o motivo, e quando volta a esperar ele sai", () => {
    useMessageStore.getState().aplicarFila([item({ deliveryState: "failed", erro: "E_TIMED_OUT" })], CANAIS);
    expect(useMessageStore.getState().errosPorRef["b-a"]).toBe("E_TIMED_OUT");
    useMessageStore.getState().aplicarFila([item()], CANAIS);
    expect(useMessageStore.getState().errosPorRef["b-a"]).toBeUndefined();
  });

  it("não redesenha o que já foi gravado", () => {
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
describe("a mensagem recuperada da fila que foi recusada", () => {
  const naTela = () => {
    const s = useMessageStore.getState();
    return compose(
      [CANAL], s.sentByChannel, s.filaPorCanal, s.overrides, s.remoteMessages, s.aceitasRefs,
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

  it("fica na tela com o motivo a cada releitura da fila, e só sai quando a pessoa a descarta", async () => {
    const canal = canalFalso();
    const relida = [item({ deliveryState: "failed", erro: "E_CHANNEL_READ_ONLY" }), item({ ref: "b-b", opId: "op-b" })];
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().aplicarFila([item(), item({ ref: "b-b", opId: "op-b" })], CANAIS);
    useMessageStore.getState().marcarFalha("b-a", "E_CHANNEL_READ_ONLY");
    useMessageStore.getState().aplicarFila(relida, CANAIS);
    useMessageStore.getState().reconciliarPelaFila({
      vivas: new Set(["b-b"]),
      recusadas: [{ ref: "b-a", motivo: "E_CHANNEL_READ_ONLY" }],
      canais: new Set([CANAL]),
    });

    expect(naTela().map((m) => [m.id, m.deliveryState])).toEqual([["b-a", "failed"], ["b-b", "queued"]]);
    expect(useMessageStore.getState().errosPorRef["b-a"]).toBe("E_CHANNEL_READ_ONLY");

    useMessageStore.getState().descartarEnvio("b-a");
    expect(canal.cancelar).toHaveBeenCalledWith("op-a");
    await vi.waitFor(() => expect(naTela().map((m) => m.id)).toEqual(["b-b"]));
    // O núcleo a tirou da fila: a releitura não a traz de volta.
    useMessageStore.getState().aplicarFila([relida[1]!], CANAIS);
    expect(naTela().map((m) => m.id)).toEqual(["b-b"]);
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

    const vis = compose([CANAL], { [CANAL]: [bolha] }, { [CANAL]: [daFila] }, {}, {}, {});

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
    const vis = compose([CANAL], {}, { [CANAL]: [daFila] }, {}, {}, {});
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
      { [CANAL]: [tombstone] },
      {},
    );
    expect(vis[0].deleted).toBe(true);
    expect(vis[0].content).toBe("");
  });

  /** Cinco reações de outras pessoas: o fio só diz quantas são, e se uma é minha (§15.6.1). */
  const comCinco = () => mensagemReal({ reactions: [{ emoji: "🎉", count: 5, userIds: [] }] });
  const naTela = (base: Message) =>
    compose([CANAL], {}, {}, useMessageStore.getState().overrides, { [CANAL]: [base] }, {})[0]!.reactions;

  it("reagir soma a minha às dos outros; no aceite, quem conta é a mensagem como o núcleo a mostra", () => {
    const canal = canalFalso({ opId: "op-r2" });
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().toggleReaction(comCinco(), "🎉", "key-eu");
    expect(canal.reagir).toHaveBeenLastCalledWith(expect.objectContaining({ emoji: "🎉", present: true }));
    expect(naTela(comCinco())).toEqual([{ emoji: "🎉", count: 6, userIds: ["key-eu"] }]);

    const [ref] = Object.keys(useMessageStore.getState().undoPorRef);
    useMessageStore.getState().assentarAceita(ref!, "msg-9");
    expect(naTela(mensagemReal({ reactions: [{ emoji: "🎉", count: 7, userIds: ["key-eu"] }] }))).toEqual([
      { emoji: "🎉", count: 7, userIds: ["key-eu"] },
    ]);
  });

  it("uma releitura no meio não tira da tela a reação que ainda não teve desfecho", () => {
    useMessageStore.getState().configurarEscrita(canalFalso({ opId: "op-r3" }));
    useMessageStore.getState().toggleReaction(mensagemReal(), "👍", "key-eu");
    expect(naTela(mensagemReal())).toEqual([{ emoji: "👍", count: 1, userIds: ["key-eu"] }]);
  });

  it("dois cliques são duas escritas: a segunda tira, e o aceite da primeira não a desfaz", () => {
    const canal = canalFalso({ opId: "op-r" });
    useMessageStore.getState().configurarEscrita(canal);
    useMessageStore.getState().toggleReaction(comCinco(), "🎉", "key-eu");
    useMessageStore.getState().toggleReaction(comCinco(), "🎉", "key-eu");
    expect(canal.reagir).toHaveBeenLastCalledWith(expect.objectContaining({ emoji: "🎉", present: false }));

    const [primeira, segunda] = Object.keys(useMessageStore.getState().undoPorRef);
    const comAMinha = mensagemReal({ reactions: [{ emoji: "🎉", count: 6, userIds: ["key-eu"] }] });
    useMessageStore.getState().assentarAceita(primeira!, "msg-9");
    expect(naTela(comAMinha)).toEqual([{ emoji: "🎉", count: 5, userIds: [] }]);
    useMessageStore.getState().assentarAceita(segunda!, "msg-9");
    expect(naTela(comCinco())).toEqual([{ emoji: "🎉", count: 5, userIds: [] }]);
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

  it("a que já foi gravada não se descarta: a bolha fica, e o aviso diz por quê", async () => {
    const { useToastStore } = await import("../toastStore");
    const showToast = vi.fn();
    useToastStore.setState({ showToast });
    const canal = { ...canalFalso({ opId: "op-9" }), cancelar: vi.fn(() => Promise.reject(recusa("E_NOT_FOUND"))) };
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
