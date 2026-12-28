/**
 * A ponte de §31.16 entre o núcleo e a store da conversa direta — U-33 / B60.
 *
 * O que se afirma aqui é o comportamento que os testes de regra não alcançam, porque
 * depende de ordem e de chamada ao fio. As corridas entre o que se lê e o que chega estão em
 * `dm-caminhos.test.ts`, com a ordem sorteada; aqui ficam os casos que valem ser ditos um a um.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  dmConversations: vi.fn<() => Promise<unknown>>(),
  dmConversation: vi.fn<() => Promise<unknown>>(),
  dmMessages: vi.fn<(a: { cursor?: string }) => Promise<unknown>>(),
  dmPrefs: vi.fn<() => Promise<unknown>>(),
  sharedCommunities: vi.fn<(keys: string[]) => Promise<unknown>>(),
  dmActivate: vi.fn<() => Promise<unknown>>(),
  dmMarkRead: vi.fn<() => Promise<unknown>>(),
  dmAccept: vi.fn<() => Promise<unknown>>(),
  dmOpen: vi.fn<() => Promise<unknown>>(),
  dmSend: vi.fn<() => Promise<unknown>>(),
  dmForget: vi.fn<() => Promise<unknown>>(),
  dmBlock: vi.fn<() => Promise<unknown>>(),
  dmMessage: vi.fn<(a: { messageId: string }) => Promise<unknown>>(),
  dmReact: vi.fn<() => Promise<unknown>>(),
  dmEdit: vi.fn<() => Promise<unknown>>(),
  dmDelete: vi.fn<() => Promise<unknown>>(),
  blobDownload: vi.fn<() => Promise<unknown>>(),
}));
const cliente = vi.hoisted(() => ({ subscribe: vi.fn() }));
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
// §31.15 — a mídia mora no renderer, e `live/dm.ts` a desliga ao bloquear ou esquecer.
// O que se afirma aqui é a ORDEM (desligar antes do comando), não o WebRTC.
const voz = vi.hoisted(() => ({ desligar: vi.fn<() => Promise<void>>() }));

vi.mock("../../ipc/api", () => ({ api, cliente }));
vi.mock("../dmVoz", () => voz);
vi.mock("../../store/toastStore", () => ({
  useToastStore: { getState: () => toast },
}));

import {
  abrirConversa,
  abrirConversaCom,
  marcarConversaLida,
  TEXTO_TETO_DE_CONVERSAS,
  aceitarConversa,
  apagarMensagem,
  assinarDm,
  bloquearConversa,
  carregarAnteriores,
  editarMensagem,
  enviarMensagem,
  esquecerConversa,
  reabrirUltimaConversa,
  reagir,
  relerConversa,
  resyncDm,
  sincronizarConversas,
  sincronizarEmComum,
} from "../dm";
import { anexo as paraDominio } from "../adaptadores";
import { useDmStore } from "../../store/dmStore";
import { useDmCallStore } from "../../store/dmCallStore";
import { useDownloadStore } from "../../store/downloadStore";
import type { DmMessageDto } from "../../ipc/dto";

const par = { key: "aa", displayName: "Ana", handle: "@ana", avatarColor: 0 };

function msg(id: string, ordSum: number): DmMessageDto {
  return {
    id,
    ordSum,
    authorSeq: ordSum,
    conversationId: "c1",
    author: par,
    content: id,
    ts: 1,
    clockSkewed: false,
    ackAhead: false,
    reactions: [],
    deleted: false,
  };
}
const faixa = (de: number, ate: number) =>
  Array.from({ length: ate - de + 1 }, (_, i) => msg(`m${String(de + i)}`, de + i));

/** `query.dmMessages` sobre uma conversa inteira: a página é a das 50 anteriores ao cursor. */
function paginaDe(conversa: readonly DmMessageDto[], cursor?: string) {
  const fim = cursor === undefined ? conversa.length : conversa.findIndex((m) => m.id === cursor);
  const inicio = Math.max(0, fim - 50);
  return {
    messages: conversa.slice(inicio, fim),
    hasMore: inicio > 0,
    ...(inicio > 0 ? { nextCursor: conversa[inicio]!.id } : {}),
    sync: "synced",
    readUpTo: 0,
    deliveredUpTo: 0,
  };
}
const naTela = (id: string) => useDmStore.getState().porConversa["c1"]?.mensagens.find((m) => m.id === id);
const ids = () => useDmStore.getState().porConversa["c1"]?.mensagens.map((m) => m.id);

function ouvinte(topic: string): (d: unknown) => void {
  const chamada = cliente.subscribe.mock.calls.find((c) => c[0] === topic);
  if (chamada === undefined) throw new Error(`sem assinatura de ${topic}`);
  return chamada[1] as (d: unknown) => void;
}

beforeEach(() => {
  vi.clearAllMocks();
  useDmStore.setState({
    conversas: [],
    detalhe: null,
    ativa: null,
    ultima: null,
    porConversa: {},
    falhouAoCarregar: {},
    contactPolicy: "anyone",
    digitando: {},
    emComum: {},
    leuAte: {},
    entregueAte: {},
    atrasadas: {},
  });
  api.dmConversations.mockResolvedValue({ conversations: [] });
  api.dmMessages.mockResolvedValue(paginaDe([]));
  api.dmConversation.mockResolvedValue(null);
  api.dmMessage.mockResolvedValue(null);
  api.dmPrefs.mockResolvedValue({ contactPolicy: "anyone" });
  api.dmActivate.mockResolvedValue({});
  api.dmMarkRead.mockResolvedValue({ unreadCount: 0 });
  api.sharedCommunities.mockResolvedValue({});
});

describe("§31.16.3 `query.sharedCommunities` (emenda de 2026-12-10) — em lote e sem rajada", () => {
  const item = (id: string, key: string) => ({
    conversationId: id,
    peer: { ...par, key },
    state: "accepted",
    sync: "synced",
    unread: { count: 0 },
  });
  const clã = { communityId: "k1", name: "Clã", displayName: "Ana" };

  it("a lista de conversas chega e a consulta vai UMA vez, com cada chave uma vez", async () => {
    api.dmConversations.mockResolvedValue({
      conversations: [item("c1", "aa"), item("c2", "bb"), item("c3", "aa")],
    });
    api.sharedCommunities.mockResolvedValue({ aa: [clã], bb: [] });
    await sincronizarConversas();
    await vi.waitFor(() => expect(useDmStore.getState().emComum).toEqual({ aa: [clã], bb: [] }));
    expect(api.sharedCommunities).toHaveBeenCalledTimes(1);
    expect(api.sharedCommunities).toHaveBeenCalledWith(["aa", "bb"]);
  });

  it("sem conversa, não pergunta nada e esvazia o que havia", async () => {
    useDmStore.setState({ conversas: [], emComum: { aa: [clã] } });
    await sincronizarEmComum();
    expect(api.sharedCommunities).not.toHaveBeenCalled();
    expect(useDmStore.getState().emComum).toEqual({});
  });

  it("gatilhos em rajada viram uma releitura no fim, nunca uma por gatilho", async () => {
    useDmStore.setState({ conversas: [item("c1", "aa")] as never });
    let soltar: (v: unknown) => void = () => {};
    api.sharedCommunities.mockImplementationOnce(() => new Promise((r) => (soltar = r)));
    api.sharedCommunities.mockResolvedValueOnce({ aa: [clã] });
    const primeira = sincronizarEmComum();
    void sincronizarEmComum();
    void sincronizarEmComum();
    void sincronizarEmComum();
    soltar({ aa: [] });
    await primeira;
    expect(api.sharedCommunities).toHaveBeenCalledTimes(2);
    expect(useDmStore.getState().emComum).toEqual({ aa: [clã] });
  });

  it("membro, comunidade e entrada/saída disparam a releitura", async () => {
    useDmStore.setState({ conversas: [item("c1", "aa")] as never });
    assinarDm();
    for (const topico of ["members.changed", "community.changed", "community.joined", "community.left"]) {
      api.sharedCommunities.mockClear();
      ouvinte(topico)({ communityId: "k1" });
      await vi.waitFor(() => expect(api.sharedCommunities).toHaveBeenCalledTimes(1));
    }
  });
});

describe("§31.16.1 — abrir uma conversa", () => {
  it("mostra as mensagens sem esperar que se procure a outra pessoa, e não marca nada como lido", async () => {
    api.dmActivate.mockReturnValue(new Promise(() => {}));
    api.dmMessages.mockResolvedValue(paginaDe(faixa(1, 1)));

    await abrirConversa("c1");

    expect(api.dmActivate).toHaveBeenCalledWith("c1");
    expect(useDmStore.getState().ativa).toBe("c1");
    expect(ids()).toEqual(["m1"]);
    // Quem sabe que se leu é a lista, com a conversa no fim e a janela na frente.
    expect(api.dmMarkRead).not.toHaveBeenCalled();
  });
});

describe("a conversa que não carregou, e a que estava aberta", () => {
  const item = (state = "accepted") =>
    ({ conversationId: "c1", peer: par, state, sync: "synced", unread: { count: 0 } }) as never;

  it("a página que não veio é um estado, e abrir de novo o limpa", async () => {
    api.dmMessages.mockRejectedValueOnce(new Error("sem núcleo"));
    await abrirConversa("c1");
    expect(useDmStore.getState().falhouAoCarregar["c1"]).toBe(true);

    await abrirConversa("c1");
    expect(useDmStore.getState().falhouAoCarregar["c1"]).toBeUndefined();
    expect(useDmStore.getState().porConversa["c1"]).toBeDefined();
  });

  it("sair das conversas e voltar reabre a que estava na tela", async () => {
    useDmStore.setState({ conversas: [item()] });
    await abrirConversa("c1");
    useDmStore.getState().setAtiva(null);
    // Fora da tela ela não é a ativa: é a ativa que marca mensagem como lida.
    expect(useDmStore.getState().ativa).toBeNull();

    await reabrirUltimaConversa();
    expect(useDmStore.getState().ativa).toBe("c1");
  });

  it("não reabre conversa esquecida, nem toma o lugar da que acabou de ser aberta", async () => {
    useDmStore.setState({ conversas: [item("left")], ultima: "c1" });
    await reabrirUltimaConversa();
    expect(useDmStore.getState().ativa).toBeNull();

    useDmStore.setState({ conversas: [item()], ultima: "c1", ativa: "c2" });
    await reabrirUltimaConversa();
    expect(useDmStore.getState().ativa).toBe("c2");
  });
});

describe("§31.16.1 `dm.open` — a porta de entrada, que faltava", () => {
  it("colar uma chave abre a conversa: sincronizar e parar seria pedir para escolher de novo o que se acabou de pedir", async () => {
    api.dmOpen.mockResolvedValue({ conversationId: "c9", state: "pending-out" });
    const id = await abrirConversaCom("bb".repeat(32));
    expect(id).toBe("c9");
    expect(api.dmOpen).toHaveBeenCalledWith("bb".repeat(32));
    // O que confirma que ela abriu.
    expect(api.dmActivate).toHaveBeenCalledWith("c9");
    expect(useDmStore.getState().ativa).toBe("c9");
  });

  it("`E_LIMIT_EXCEEDED` de `dm.open` é o teto de conversas (§31.18), e diz isso", async () => {
    // Acendia a faixa de "fila de pedidos cheia", que é outro teto (§31.9 regra 4) e não
    // chega a comando nenhum (B92).
    api.dmOpen.mockRejectedValue(Object.assign(new Error("x"), { code: "E_LIMIT_EXCEEDED" }));
    expect(await abrirConversaCom("bb".repeat(32))).toBeNull();
    expect(toast.showToast).toHaveBeenCalledWith(TEXTO_TETO_DE_CONVERSAS, "error");
    expect(useDmStore.getState().ativa).toBeNull();
  });

  it("uma recusa não deixa conversa aberta pela metade", async () => {
    api.dmOpen.mockRejectedValue(Object.assign(new Error("x"), { code: "E_DM_BLOCKED" }));
    expect(await abrirConversaCom("bb".repeat(32))).toBeNull();
    expect(api.dmActivate).not.toHaveBeenCalled();
    expect(useDmStore.getState().ativa).toBeNull();
  });
});

describe("a conversa relida", () => {
  let conversa: DmMessageDto[] = [];
  const mudar = (id: string, campos: Partial<DmMessageDto>) => {
    conversa = conversa.map((m) => (m.id === id ? { ...m, ...campos } : m));
  };
  const avisa = (topico: string, d: object) => ouvinte(topico)({ conversationId: "c1", ...d });
  const historico = () => useDmStore.getState().porConversa["c1"];

  beforeEach(async () => {
    conversa = faixa(1, 130);
    api.dmMessages.mockImplementation(async ({ cursor }) => paginaDe(conversa, cursor));
    api.dmMessage.mockImplementation(async ({ messageId }) => conversa.find((m) => m.id === messageId) ?? null);
    api.dmEdit.mockResolvedValue({});
    api.dmDelete.mockResolvedValue({});
    assinarDm();
    await abrirConversa("c1");
  });
  const rolarAteOComeco = async () => {
    while (historico()?.temMais) await carregarAnteriores("c1");
    expect(ids()).toHaveLength(130);
  };

  it('chegar mensagem não devolve o "Carregar anteriores" a quem já tinha tudo', async () => {
    await rolarAteOComeco();
    conversa = faixa(1, 131);
    await relerConversa("c1");
    expect(ids()).toEqual(conversa.map((m) => m.id));
    expect(historico()).toMatchObject({ temMais: false });
  });

  it("nem faz o próximo clique reler o que já está na tela", async () => {
    await carregarAnteriores("c1");
    conversa = faixa(1, 131);
    api.dmMessages.mockClear();
    await relerConversa("c1");
    expect(api.dmMessages).toHaveBeenCalledTimes(1);
    expect(historico()).toMatchObject({ temMais: true, cursorAnterior: "m31" });
  });

  it("chegaram mais que uma página de uma vez: lê até encostar no que já se via, sem deixar um vão", async () => {
    conversa = faixa(1, 250);
    await relerConversa("c1");
    expect(ids()).toEqual(faixa(81, 250).map((m) => m.id));
    expect(historico()).toMatchObject({ temMais: true, cursorAnterior: "m81" });
  });

  it("chegaram milhares: recomeça do fim, em vez de ler tudo ou de esconder um vão", async () => {
    conversa = faixa(1, 5_000);
    api.dmMessages.mockClear();
    await relerConversa("c1");
    expect(api.dmMessages).toHaveBeenCalledTimes(40);
    expect(ids()).toEqual(faixa(3_001, 5_000).map((m) => m.id));
    expect(historico()).toMatchObject({ temMais: true, cursorAnterior: "m3001" });
  });

  it("uma página pedida antes de a conversa recomeçar não abre um vão", async () => {
    let responder!: (p: unknown) => void;
    api.dmMessages.mockReturnValueOnce(new Promise((ok) => { responder = ok; }));
    const antiga = carregarAnteriores("c1");
    const pedida = paginaDe(conversa, "m81");
    conversa = faixa(1, 5_000);
    await relerConversa("c1");
    responder(pedida);
    expect(await antiga).toBe(true);
    expect(ids()?.[0]).toBe("m3001");
  });

  it("a página anterior que não veio é dita a quem a pediu, e nada muda", async () => {
    api.dmMessages.mockRejectedValueOnce(new Error("prazo"));
    expect(await carregarAnteriores("c1")).toBe(false);
    expect(ids()).toHaveLength(50);
  });

  it("editei: quando o editor fecha, o texto novo já está na linha", async () => {
    await rolarAteOComeco();
    mudar("m5", { content: "texto novo", editedAt: 9 });
    expect(await editarMensagem("c1", "m5", "texto novo")).toBe(true);
    expect(naTela("m5")).toMatchObject({ content: "texto novo", editedAt: 9 });
    // E o resto da conversa fica onde estava.
    expect(ids()).toEqual(conversa.map((m) => m.id));
  });

  it("apagar, reagir e a edição da outra pessoa chegam pelo aviso, sem reler a conversa", async () => {
    await rolarAteOComeco();
    api.dmMessages.mockClear();
    mudar("m7", { content: "corrigida" });
    avisa("dm.messageUpdated", { messageId: "m7", fields: ["content"] });
    await vi.waitFor(() => expect(naTela("m7")?.content).toBe("corrigida"));

    mudar("m9", { content: null, deleted: true });
    await apagarMensagem("c1", "m9");
    avisa("dm.messageUpdated", { messageId: "m9", fields: ["deletedAt"] });
    await vi.waitFor(() => expect(naTela("m9")?.deleted).toBe(true));
    expect(api.dmMessages).not.toHaveBeenCalled();
    expect(api.dmMessage).toHaveBeenCalledTimes(2);
  });

  it("com a conversa fechada, o que mudou é relido quando se volta a ela", async () => {
    await rolarAteOComeco();
    useDmStore.getState().setAtiva(null);
    mudar("m8", { content: null, deleted: true });
    api.dmMessages.mockClear();
    avisa("dm.messageUpdated", { messageId: "m8", fields: ["deletedAt"] });
    expect(api.dmMessage).not.toHaveBeenCalled();
    expect(api.dmMessages).not.toHaveBeenCalled();

    await abrirConversa("c1");
    expect(naTela("m8")?.deleted).toBe(true);
  });

  it("a que não está carregada não entra no meio do histórico", async () => {
    mudar("m5", { content: "texto novo" });
    await editarMensagem("c1", "m5", "texto novo");
    avisa("dm.messageUpdated", { messageId: "m5", fields: ["content"] });
    expect(api.dmMessage).not.toHaveBeenCalled();
    expect(ids()?.[0]).toBe("m81");
  });

  it("a prévia da lista acompanha a edição e a exclusão; reação não a relê", () => {
    api.dmConversations.mockClear();
    avisa("dm.messageUpdated", { messageId: "m130", fields: ["reactions"] });
    expect(api.dmConversations).not.toHaveBeenCalled();
    avisa("dm.messageUpdated", { messageId: "m130", fields: ["deletedAt"] });
    expect(api.dmConversations).toHaveBeenCalledTimes(1);
  });

  it("quem respondeu a ela mostra a citação de agora: o texto apagado não fica na resposta", async () => {
    const citar = (excerpt: string | null) => ({ messageId: "m2", author: par, excerpt, deleted: excerpt === null });
    mudar("m129", { replyTo: citar("o que foi apagado") });
    await relerConversa("c1", 0);
    expect(naTela("m129")?.replyTo?.excerpt).toBe("o que foi apagado");
    mudar("m129", { replyTo: citar(null) });
    avisa("dm.messageUpdated", { messageId: "m2", fields: ["deletedAt"] });
    await vi.waitFor(() => expect(naTela("m129")?.replyTo?.excerpt).toBeNull());
  });

  it("entregue é um número só: não pergunta nada, e a página pedida antes dele não o devolve", async () => {
    let responder!: (p: unknown) => void;
    api.dmMessages.mockClear();
    api.dmMessages.mockReturnValueOnce(new Promise((ok) => { responder = ok; }));
    const lendo = relerConversa("c1");
    avisa("dm.delivered", { deliveredUpTo: 128 });
    expect(useDmStore.getState().entregueAte["c1"]).toBe(128);
    responder({ ...paginaDe(conversa), deliveredUpTo: 3 });
    await lendo;
    expect(useDmStore.getState().entregueAte["c1"]).toBe(128);
    expect(api.dmMessages).toHaveBeenCalledTimes(1);
  });

  it("o núcleo reiniciou com a edição no ar: a conversa relida diz se ela aconteceu", async () => {
    // B18 — o aviso manda conferir na conversa; ela não podia responder com o texto antigo.
    await rolarAteOComeco();
    mudar("m5", { content: "texto novo", editedAt: 9 });
    resyncDm({ tipo: "epoch" } as never);
    await vi.waitFor(() => expect(naTela("m5")?.content).toBe("texto novo"));
    expect(ids()).toHaveLength(130);
  });

  it("e a marca de leitura que não chegou a ele deixa de valer aqui: é a contagem dele que se vê", async () => {
    useDmStore.setState({ leuAte: { c1: 130 } });
    api.dmMessages.mockImplementation(async ({ cursor }) => ({ ...paginaDe(conversa, cursor), readUpTo: 40 }));
    resyncDm({ tipo: "epoch" } as never);
    await vi.waitFor(() => expect(useDmStore.getState().leuAte["c1"]).toBe(40));
  });

  it("perdeu-se um aviso: relê tudo o que tem desta conversa, e a lista", async () => {
    await rolarAteOComeco();
    mudar("m5", { reactions: [{ emoji: "👍", count: 1, mine: false, reactors: [par] }] });
    api.dmConversations.mockClear();
    resyncDm({ tipo: "stale", topic: "dm.messageUpdated" } as never);
    await vi.waitFor(() => expect(naTela("m5")?.reactions).toHaveLength(1));
    expect(api.dmConversations).toHaveBeenCalled();

    // O aviso perdido de outro assunto não relê nada.
    api.dmMessages.mockClear();
    resyncDm({ tipo: "stale", topic: "presence.changed" } as never);
    expect(api.dmMessages).not.toHaveBeenCalled();
  });

  describe("§31.13 — algo entrou no meio (`dm.reordered`)", () => {
    const nova = { ...msg("tarde", 100), author: { ...par, key: "bb" } };

    it("nada some da tela enquanto se relê, e o que entrou aparece no lugar dele", async () => {
      await rolarAteOComeco();
      const antes = ids();
      let soltar!: () => void;
      const porta = new Promise<void>((ok) => { soltar = ok; });
      conversa = [...faixa(1, 100), nova, ...faixa(101, 130)];
      api.dmMessages.mockImplementation(async ({ cursor }) => {
        await porta;
        return paginaDe(conversa, cursor);
      });
      avisa("dm.reordered", { fromOrdSum: 100 });
      expect(ids()).toEqual(antes);

      soltar();
      await vi.waitFor(() => expect(ids()).toEqual(conversa.map((m) => m.id)));
    });

    it("relê só até onde ela entrou, e não a conversa inteira", async () => {
      await rolarAteOComeco();
      conversa = [...faixa(1, 100), nova, ...faixa(101, 130)];
      api.dmMessages.mockClear();
      avisa("dm.reordered", { fromOrdSum: 100 });
      await vi.waitFor(() => expect(ids()).toHaveLength(131));
      expect(api.dmMessages).toHaveBeenCalledTimes(1);
    });

    it("as da outra pessoa ficam anotadas para a faixa, mesmo de uma conversa ainda não aberta", async () => {
      avisa("dm.late", { messageIds: ["tarde"] });
      await vi.waitFor(() => expect(useDmStore.getState().atrasadas["c1"]).toEqual(["tarde"]));
      ouvinte("dm.late")({ conversationId: "c2", messageIds: ["x", "y"] });
      await vi.waitFor(() => expect(useDmStore.getState().atrasadas["c2"]).toEqual(["x", "y"]));

      useDmStore.getState().tirarAtrasadas("c2", ["x"]);
      expect(useDmStore.getState().atrasadas["c2"]).toEqual(["y"]);
      useDmStore.getState().tirarAtrasadas("c2", ["y"]);
      expect(useDmStore.getState().atrasadas).not.toHaveProperty("c2");
    });
  });
});

describe("§31.18 — o teto de conversas no aceite", () => {
  it("`E_LIMIT_EXCEEDED` de `dm.accept` vira o aviso do teto de conversas, que não some calado", async () => {
    api.dmAccept.mockRejectedValue(Object.assign(new Error("cheio"), { code: "E_LIMIT_EXCEEDED" }));

    await aceitarConversa("c1");

    expect(toast.showToast).toHaveBeenCalledWith(TEXTO_TETO_DE_CONVERSAS, "error");
  });
});

describe("a recusa diz o motivo, quando ele vale numa conversa de dois", () => {
  const recusa = (code: string) => Object.assign(new Error("x"), { code });

  it("conversa de versão mais nova fala da conversa, e não de uma comunidade", async () => {
    api.dmReact.mockRejectedValue(recusa("E_VERSION_UNSUPPORTED"));
    await reagir("c1", "m1", "👍", true);
    const texto = toast.showToast.mock.calls[0]?.[0] as string;
    expect(texto).toMatch(/^Não foi possível reagir\. .*versão mais nova do Uniduni/);
    expect(texto).not.toMatch(/comunidade/);
  });

  it("frase que é de comunidade não aparece, nem código cru", async () => {
    for (const code of ["E_PERMISSION_DENIED", "E_INTERNAL", "E_NOT_FOUND"]) {
      toast.showToast.mockClear();
      api.dmReact.mockRejectedValue(recusa(code));
      await reagir("c1", "m1", "👍", true);
      expect(toast.showToast).toHaveBeenCalledWith("Não foi possível reagir.", "error");
    }
  });
});

describe("§31.10 — não há outbox, e a store não pode inventar uma", () => {
  it("envio que falha não deixa mensagem nenhuma na conversa", async () => {
    api.dmSend.mockRejectedValue(Object.assign(new Error("x"), { code: "E_INTERNAL" }));
    useDmStore.setState({
      ativa: "c1",
      porConversa: { c1: { mensagens: [], temMais: false } },
    });

    const ok = await enviarMensagem("c1", "oi");

    expect(ok).toBe(false);
    // Nada de `pending`/`failed`: os cinco estados de outbox não são declarados em §31.11
    // porque não podem ocorrer, e uma linha "falhou" seria um deles.
    expect(useDmStore.getState().porConversa["c1"]?.mensagens).toEqual([]);
    expect(toast.showToast).toHaveBeenCalledWith("A mensagem não foi escrita.", "error");
  });

  it("a edição recusada volta para quem editava: sem fila, só o editor ainda tem o texto", async () => {
    api.dmEdit.mockResolvedValueOnce({});
    expect(await editarMensagem("c1", "m1", "texto novo")).toBe(true);
    expect(toast.showToast).not.toHaveBeenCalled();

    api.dmEdit.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "E_PAYLOAD_TOO_LARGE" }));
    expect(await editarMensagem("c1", "m1", "texto novo")).toBe(false);
    expect(toast.showToast).toHaveBeenCalledWith(
      "Não foi possível editar. A mensagem é grande demais para enviar.",
      "error",
    );
  });

  it("a edição foi escrita mesmo que a releitura falhe: não se pede para salvar de novo", async () => {
    api.dmEdit.mockResolvedValueOnce({});
    api.dmMessage.mockRejectedValueOnce(new Error("rede"));
    expect(await editarMensagem("c1", "m1", "texto novo")).toBe(true);
  });

  // B18 — §15.2 passo 5 (emenda de 2026-12-01). O envio é síncrono com o log: se o núcleo
  // reiniciou com ele em voo, a mensagem pode estar escrita. Dizer que não foi era convidar a
  // mandá-la de novo. Verificado por mutação: tirar o ramo do desfecho incerto derruba o caso.
  it("resposta perdida não é \"não foi escrita\": o aviso manda conferir antes de repetir", async () => {
    api.dmSend.mockRejectedValue(Object.assign(new Error("x"), { code: "E_CORE_RESTARTED" }));
    useDmStore.setState({
      ativa: "c1",
      porConversa: { c1: { mensagens: [], temMais: false } },
    });

    expect(await enviarMensagem("c1", "oi")).toBe(false);
    expect(toast.showToast).toHaveBeenCalledWith(
      "O Uniduni reiniciou antes de confirmar. Confira na conversa se aconteceu antes de repetir.",
      "warning",
    );
    expect(toast.showToast).not.toHaveBeenCalledWith("A mensagem não foi escrita.", "error");
  });

  // B65 (emenda de 2026-12-01) — a conversa direta grava no core desta máquina (§31.10); o
  // disco cheio é o daqui, e o aviso diz isso em vez de só "não foi escrita".
  it("disco cheio nesta máquina tem motivo no aviso", async () => {
    api.dmSend.mockRejectedValue(Object.assign(new Error("disk is full"), { code: "E_STORAGE_FULL" }));
    useDmStore.setState({
      ativa: "c1",
      porConversa: { c1: { mensagens: [], temMais: false } },
    });

    expect(await enviarMensagem("c1", "oi")).toBe(false);
    expect(toast.showToast).toHaveBeenCalledWith(
      "A mensagem não foi escrita: faltou espaço em disco neste computador.",
      "error",
    );
  });

  it("quando o envio volta, a mensagem já está na tela: o campo não se esvazia antes dela", async () => {
    assinarDm();
    await abrirConversa("c1");
    api.dmMessages.mockClear();
    api.dmMessages.mockResolvedValue(paginaDe([msg("m9", 9)]));
    // O núcleo avisa da mensagem antes de responder a quem a escreveu.
    api.dmSend.mockImplementation(async () => {
      ouvinte("dm.appended")({ conversationId: "c1", fromOrdSum: 9, toOrdSum: 9, hasIncoming: false });
      return { messageId: "m9", ordSum: 9 };
    });

    expect(await enviarMensagem("c1", "oi")).toBe(true);
    expect(ids()).toEqual(["m9"]);
    expect(api.dmMessages).toHaveBeenCalledTimes(1);
  });
});

describe("A lista", () => {
  it("falha de consulta preserva o espelho em vez de esvaziar a tela", async () => {
    useDmStore.setState({
      conversas: [
        {
          conversationId: "c1",
          peer: par,
          state: "accepted",
          sync: "synced",
          unread: { count: 0 },
        },
      ],
    });
    api.dmConversations.mockRejectedValue(new Error("sem porta"));

    await sincronizarConversas();

    expect(useDmStore.getState().conversas).toHaveLength(1);
  });
});

describe("§31.14 — anexos, reusando §13 sem alteração", () => {
  const anexo = {
    blobsCoreKey: "ab".repeat(32),
    blobId: { byteOffset: 0, blockOffset: 0, blockLength: 1, byteLength: 9 },
    name: "nota.txt",
    sizeBytes: 9,
    kind: 0,
    hash: "cd".repeat(32),
    state: "local",
    progress: 1,
    revealMode: "open" as const,
  };

  it("o que vai no `dm.send` é o resultado do stage, nunca algo montado pela tela", async () => {
    api.dmSend.mockResolvedValue({ messageId: "m1", ordSum: 1 });

    await enviarMensagem("c1", "olha", anexo);

    expect(api.dmSend).toHaveBeenCalledWith({
      conversationId: "c1",
      content: "olha",
      attachment: anexo,
      clientRef: expect.any(String),
    });
  });

  it("baixar usa o `conversationId` no slot do escopo — §13.4 reutilizado sem alteração", () => {
    // §31.14: o escopo de um blob é o escopo de replicação dele, e numa DM ele é a
    // conversa (§31.1). O comando de §15.4 não ganha campo novo.
    //
    // Quem baixa é o MESMO `downloadStore` do cartão da comunidade (correção de
    // 2026-09-05): o `baixarAnexo` que existia aqui mandava `blob.download` e não escutava
    // nenhum dos cinco eventos de desfecho, então o cartão da DM nunca saía do botão.
    api.blobDownload.mockResolvedValue({ state: "downloading" });
    useDownloadStore.getState().reset();

    useDownloadStore.getState().iniciar(paraDominio({ ...anexo, progress: 0 }, "c1"));

    expect(api.blobDownload).toHaveBeenCalledWith({
      communityId: "c1",
      blobsCoreKey: anexo.blobsCoreKey,
      blobId: anexo.blobId,
    });
  });

  it("a correlação com `blob.progress` é o `blobIdHex` — os 16 primeiros bytes do hash", () => {
    // §15.6.1 (emenda de 2026-09-05, fecha B14). Sem esta igualdade o progresso do fio
    // chega chaveado por uma coisa e o cartão procura por outra: era exatamente o que
    // deixava o cartão da DM parado enquanto os bytes desciam.
    expect(paraDominio({ ...anexo, progress: 0 }, "c1").id).toBe(anexo.hash.slice(0, 32));
  });
});

describe("§31.16.1 — quem marca como lida é a tela que mostra a conversa", () => {
  it("abrir e receber não marcam: a janela pode estar atrás de outra", async () => {
    assinarDm();
    await abrirConversa("c1");
    ouvinte("dm.appended")({ conversationId: "c1", fromOrdSum: 1, toOrdSum: 2, hasIncoming: true });
    await vi.waitFor(() => expect(api.dmMessages).toHaveBeenCalledTimes(2));
    expect(api.dmMarkRead).not.toHaveBeenCalled();
  });

  it("a mensagem entra na tela antes da contagem dela", async () => {
    assinarDm();
    await abrirConversa("c1");
    const ordem: string[] = [];
    api.dmMessages.mockImplementationOnce(async () => {
      ordem.push("mensagem");
      return paginaDe([]);
    });
    api.dmConversations.mockImplementationOnce(async () => {
      ordem.push("contagem");
      return { conversations: [] };
    });
    ouvinte("dm.appended")({ conversationId: "c1", fromOrdSum: 1, toOrdSum: 2, hasIncoming: true });
    await vi.waitFor(() => expect(ordem).toEqual(["mensagem", "contagem"]));
  });

  it("marcar zera o selo na hora e leva a leitura até a última que está na tela", () => {
    useDmStore.setState({
      conversas: [{ conversationId: "c1", peer: par, unread: { count: 2 } }, { conversationId: "c2", peer: { key: "cc" }, unread: { count: 1 } }] as never,
      // A última da conversa é minha: a leitura é contada nas da outra pessoa.
      porConversa: { c1: { mensagens: [msg("m7", 7), msg("m9", 9), { ...msg("eu", 12), author: { ...par, key: "bb" } }], temMais: false } },
      leuAte: { c1: 3 },
    });
    marcarConversaLida("c1");
    expect(api.dmMarkRead).toHaveBeenCalledWith("c1");
    const { conversas, leuAte } = useDmStore.getState();
    expect(conversas.map((c) => c.unread.count)).toEqual([0, 1]);
    expect(leuAte["c1"]).toBe(9);
  });

  it("a página pedida antes de marcar não devolve a leitura para trás", async () => {
    useDmStore.setState({ leuAte: { c1: 9 } });
    await abrirConversa("c1");
    expect(useDmStore.getState().leuAte["c1"]).toBe(9);
  });
});

describe("§31.15 — bloquear e esquecer encerram a chamada desta conversa", () => {
  beforeEach(() => {
    voz.desligar.mockResolvedValue(undefined);
    useDmCallStore.getState().encerrou();
  });

  it("bloquear com a chamada de pé desliga ANTES do comando", async () => {
    // A ordem é o ponto: depois de `dm.block` o canal `p2p-dm/1` não autoriza mais nada
    // (§31.8(4)), e o `dm.callLeave` não teria por onde sair — o par ficaria com a chamada
    // de pé contra quem acabou de bloqueá-lo.
    const ordem: string[] = [];
    voz.desligar.mockImplementation(async () => {
      ordem.push("desligar");
    });
    api.dmBlock.mockImplementation(async () => {
      ordem.push("block");
      return {};
    });
    useDmCallStore.getState().chamando("c1");

    await bloquearConversa("c1");

    expect(ordem).toEqual(["desligar", "block"]);
  });

  it("esquecer com a chamada de pé desliga: a tela some, e com ela o único botão de sair", async () => {
    // Sem isto sobrava uma chamada órfã — microfone e câmera abertos, sem superfície para
    // encerrá-los, e ainda recusando a próxima com "Você já está numa chamada" (§15.4).
    api.dmForget.mockResolvedValue({});
    useDmCallStore.getState().chamando("c1");

    await esquecerConversa("c1");

    expect(voz.desligar).toHaveBeenCalledTimes(1);
  });

  it("bloquear uma conversa que NÃO é a da chamada não mexe na chamada", async () => {
    api.dmBlock.mockResolvedValue({});
    useDmCallStore.getState().chamando("outra");

    await bloquearConversa("c1");

    expect(voz.desligar).not.toHaveBeenCalled();
  });
});

describe("esquecer apaga deste computador (L-25)", () => {
  const estadoCom = (...ids: string[]) => {
    const de = <T,>(valor: (id: string) => T) => Object.fromEntries(ids.map((id) => [id, valor(id)]));
    return {
      porConversa: de((id) => ({ mensagens: [msg(`m-${id}`, 1)], temMais: false })),
      leuAte: de(() => 0),
      entregueAte: de(() => 0),
      atrasadas: de((id) => [`m-${id}`]),
      digitando: de(() => true),
      falhouAoCarregar: de(() => true),
    };
  };

  it("não sobra nada dela na memória, e a outra conversa fica como estava", async () => {
    api.dmForget.mockResolvedValue({});
    useDmStore.setState(estadoCom("c1", "c2"));

    expect(await esquecerConversa("c1")).toBe(true);

    expect(useDmStore.getState()).toMatchObject(estadoCom("c2"));
    const { porConversa, leuAte, entregueAte, atrasadas, digitando, falhouAoCarregar } = useDmStore.getState();
    for (const mapa of [porConversa, leuAte, entregueAte, atrasadas, digitando, falhouAoCarregar]) {
      expect(Object.keys(mapa)).toEqual(["c2"]);
    }
  });

  it("desistir na caixa do sistema não é falha: nada some, nada é dito e a chamada segue", async () => {
    api.dmForget.mockRejectedValue(Object.assign(new Error("x"), { code: "E_CANCELLED" }));
    useDmStore.setState(estadoCom("c1"));
    useDmCallStore.getState().chamando("c1");

    expect(await esquecerConversa("c1")).toBe(false);

    expect(useDmStore.getState()).toMatchObject(estadoCom("c1"));
    expect(voz.desligar).not.toHaveBeenCalled();
    expect(toast.showToast).not.toHaveBeenCalled();
  });
});
