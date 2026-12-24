/**
 * A ponte de §31.16 entre o núcleo e a store da conversa direta — U-33 / B60.
 *
 * O que se afirma aqui é o comportamento que os testes de regra não alcançam, porque
 * depende de ordem e de chamada ao fio:
 *
 * - `dm.reordered` descarta a faixa **antes** da reconsulta (é o único dos doze eventos
 *   que aplica payload — ver o cabeçalho de `live/dm.ts`);
 * - abrir uma conversa chama `dm.activate` (residência do projetor, §31.16.1) e só marca
 *   como lida **depois** de carregar;
 * - `E_LIMIT_EXCEEDED` num pedido vira a superfície do teto de §31.9 regra 4, e não um
 *   toast que some;
 * - o envio que falha **não** deixa estado pendente na store: não há outbox (§31.10).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  dmConversations: vi.fn<() => Promise<unknown>>(),
  dmConversation: vi.fn<() => Promise<unknown>>(),
  dmMessages: vi.fn<() => Promise<unknown>>(),
  dmPrefs: vi.fn<() => Promise<unknown>>(),
  sharedCommunities: vi.fn<(keys: string[]) => Promise<unknown>>(),
  dmActivate: vi.fn<() => Promise<unknown>>(),
  dmMarkRead: vi.fn<() => Promise<unknown>>(),
  dmAccept: vi.fn<() => Promise<unknown>>(),
  dmOpen: vi.fn<() => Promise<unknown>>(),
  dmSend: vi.fn<() => Promise<unknown>>(),
  dmForget: vi.fn<() => Promise<unknown>>(),
  dmBlock: vi.fn<() => Promise<unknown>>(),
  dmMessage: vi.fn<() => Promise<unknown>>(),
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
  TEXTO_TETO_DE_CONVERSAS,
  aceitarConversa,
  apagarMensagem,
  assinarDm,
  bloquearConversa,
  carregarAnexo,
  carregarMensagens,
  editarMensagem,
  enviarMensagem,
  esquecerConversa,
  fecharConversa,
  reabrirUltimaConversa,
  reagir,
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
    conversationId: "c1",
    author: par,
    content: id,
    ts: 1,
    clockSkewed: false,
    ackAhead: false,
    hasAttachment: false,
    deleted: false,
  };
}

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
  });
  api.dmConversations.mockResolvedValue({ conversations: [] });
  api.dmMessages.mockResolvedValue({
    messages: [],
    hasMore: false,
    sync: "synced",
    lastReadOrdSum: -1,
    lastReadAuthorKey: "",
  });
  api.dmConversation.mockResolvedValue(null);
  api.dmMessage.mockResolvedValue(null);
  api.dmPrefs.mockResolvedValue({ contactPolicy: "anyone" });
  api.dmActivate.mockResolvedValue({ residency: "active" });
  api.dmMarkRead.mockResolvedValue({ unreadCount: 0 });
  api.sharedCommunities.mockResolvedValue({});
  useDmStore.setState({ emComum: {}, complementos: {} });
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
  it("chama `dm.activate` e só marca como lida DEPOIS de carregar", async () => {
    const ordem: string[] = [];
    api.dmActivate.mockImplementation(async () => {
      ordem.push("activate");
      return { residency: "active" };
    });
    api.dmMessages.mockImplementation(async () => {
      ordem.push("messages");
      return { messages: [msg("m1", 1)], hasMore: false, sync: "synced" };
    });
    api.dmMarkRead.mockImplementation(async () => {
      ordem.push("markRead");
      return { unreadCount: 0 };
    });

    await abrirConversa("c1");

    // Marcar antes de carregar daria por lido o que a tela ainda não tem (A28).
    expect(ordem).toEqual(["activate", "messages", "markRead"]);
    expect(useDmStore.getState().ativa).toBe("c1");
    expect(useDmStore.getState().porConversa["c1"]?.mensagens.map((m) => m.id)).toEqual(["m1"]);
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
    expect(useDmStore.getState().falhouAoCarregar["c1"]).toBe(false);
    expect(useDmStore.getState().porConversa["c1"]).toBeDefined();
  });

  it("sair das conversas e voltar reabre a que estava na tela", async () => {
    useDmStore.setState({ conversas: [item()] });
    await abrirConversa("c1");
    await fecharConversa();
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
    // O que confirma que ela abriu: `dm.activate` é o que decide a residência do projetor.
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

describe("o histórico que se carregou para trás", () => {
  const faixa = (de: number, ate: number) =>
    Array.from({ length: ate - de + 1 }, (_, i) => msg(`m${String(de + i)}`, de + i));
  const pagina = (de: number, ate: number, nextCursor?: string) => ({
    messages: faixa(de, ate),
    hasMore: nextCursor !== undefined,
    ...(nextCursor !== undefined ? { nextCursor } : {}),
    sync: "synced",
  });
  const naTela = () => useDmStore.getState().porConversa["c1"];
  const ordens = () => naTela()?.mensagens.map((m) => m.ordSum) ?? [];
  const ler = (p: unknown, cursor?: string) => {
    api.dmMessages.mockResolvedValueOnce(p);
    return carregarMensagens("c1", cursor);
  };

  it("chegar mensagem não devolve o \"Carregar anteriores\" a quem já tinha tudo", async () => {
    await ler(pagina(51, 100, "c-51"));
    await ler(pagina(1, 50), "c-51");
    expect(naTela()).toMatchObject({ temMais: false });
    // Chegou a 101: a página mais nova agora é 52–101.
    await ler(pagina(52, 101, "c-52"));
    expect(ordens()).toHaveLength(101);
    expect(naTela()).toMatchObject({ temMais: false });
  });

  it("nem faz o próximo clique reler o que já está na tela", async () => {
    await ler(pagina(151, 200, "c-151"));
    await ler(pagina(101, 150, "c-101"), "c-151");
    await ler(pagina(152, 201, "c-152"));
    expect(naTela()).toMatchObject({ temMais: true, cursorAnterior: "c-101" });
  });

  it("se a página nova não encosta no que havia, não esconde o buraco: recomeça dela", async () => {
    await ler(pagina(1, 40));
    // Chegaram 90 de uma vez: 41 a 80 não vieram nesta página.
    await ler(pagina(81, 130, "c-81"));
    expect(ordens()[0]).toBe(81);
    expect(naTela()).toMatchObject({ temMais: true, cursorAnterior: "c-81" });
    await ler(pagina(31, 80, "c-31"), "c-81");
    expect(ordens()).toEqual(faixa(31, 130).map((m) => m.ordSum));
  });

  it("uma página pedida antes de a lista recomeçar não abre outro buraco", async () => {
    await ler(pagina(151, 200, "c-151"));
    let responder!: (p: unknown) => void;
    api.dmMessages.mockReturnValueOnce(new Promise((ok) => { responder = ok; }));
    const antiga = carregarMensagens("c1", "c-151");
    await ler(pagina(301, 350, "c-301"));
    responder(pagina(101, 150, "c-101"));
    await antiga;
    expect(ordens()[0]).toBe(301);
    expect(naTela()).toMatchObject({ cursorAnterior: "c-301" });
  });
});

/**
 * A releitura alcança só as 50 mais novas. O que a pessoa carregou rolando para cima muda também,
 * e ficava na tela como estava: a edição gravava e o texto antigo continuava lá.
 */
describe("a mudança numa mensagem antiga chega à tela", () => {
  type Nucleo = Record<string, unknown> & DmMessageDto;
  let nucleo: Nucleo[] = [];
  const naTela = (id: string) => useDmStore.getState().porConversa["c1"]?.mensagens.find((m) => m.id === id);
  const ids = () => useDmStore.getState().porConversa["c1"]?.mensagens.map((m) => m.id);
  const mudar = (id: string, campos: Partial<DmMessageDto>) => {
    nucleo = nucleo.map((m) => (m.id === id ? { ...m, ...campos } : m));
  };
  const rolarAteOComeco = async () => {
    useDmStore.getState().limpar("c1");
    await abrirConversa("c1");
    await carregarMensagens("c1", "m81");
    await carregarMensagens("c1", "m31");
    expect(ids()).toHaveLength(130);
  };

  beforeEach(async () => {
    nucleo = Array.from({ length: 130 }, (_, i) => ({ ...msg(`m${i + 1}`, i + 1) }));
    (api.dmMessages as ReturnType<typeof vi.fn>).mockImplementation(async (a: { cursor?: string }) => {
      const fim = a.cursor === undefined ? nucleo.length : nucleo.findIndex((m) => m.id === a.cursor);
      const inicio = Math.max(0, fim - 50);
      return {
        messages: nucleo.slice(inicio, fim),
        hasMore: inicio > 0,
        ...(inicio > 0 ? { nextCursor: nucleo[inicio]?.id } : {}),
        sync: "synced",
      };
    });
    (api.dmMessage as ReturnType<typeof vi.fn>).mockImplementation(async (a: { messageId: string }) => {
      const m = nucleo.find((x) => x.id === a.messageId);
      return m === undefined ? null : { ...m, reactions: [] };
    });
    api.dmEdit.mockResolvedValue({});
    api.dmDelete.mockResolvedValue({});
    assinarDm();
    await rolarAteOComeco();
  });

  it("editei: o texto novo aparece", async () => {
    mudar("m5", { content: "texto novo", editedAt: 9 });
    await editarMensagem("c1", "m5", "texto novo");
    expect(naTela("m5")).toMatchObject({ content: "texto novo", editedAt: 9 });
    // E o resto da conversa fica onde estava.
    expect(ids()).toEqual(nucleo.map((m) => m.id));
  });

  it("apaguei: ela aparece apagada", async () => {
    mudar("m6", { content: null, deleted: true });
    await apagarMensagem("c1", "m6");
    expect(naTela("m6")).toMatchObject({ content: null, deleted: true });
  });

  it("a outra pessoa editou, com a conversa aberta ou fechada", async () => {
    mudar("m7", { content: "corrigida" });
    ouvinte("dm.messageUpdated")({ conversationId: "c1", messageId: "m7", fields: ["content"] });
    await vi.waitFor(() => expect(naTela("m7")?.content).toBe("corrigida"));

    await fecharConversa();
    mudar("m8", { content: null, deleted: true });
    ouvinte("dm.messageUpdated")({ conversationId: "c1", messageId: "m8", fields: ["deletedAt"] });
    await vi.waitFor(() => expect(naTela("m8")?.deleted).toBe(true));
  });

  it("a que não está carregada não entra no meio do histórico", async () => {
    useDmStore.getState().limpar("c1");
    await abrirConversa("c1");
    expect(ids()?.[0]).toBe("m81");
    mudar("m5", { content: "texto novo" });
    await editarMensagem("c1", "m5", "texto novo");
    ouvinte("dm.messageUpdated")({ conversationId: "c1", messageId: "m5", fields: ["content"] });
    await vi.waitFor(() => expect(api.dmMessages).toHaveBeenCalled());
    expect(ids()?.[0]).toBe("m81");
  });

  it("a prévia da lista acompanha a edição e a exclusão; reação não a relê", () => {
    api.dmConversations.mockClear();
    ouvinte("dm.messageUpdated")({ conversationId: "c1", messageId: "m130", fields: ["reactions"] });
    expect(api.dmConversations).not.toHaveBeenCalled();
    ouvinte("dm.messageUpdated")({ conversationId: "c1", messageId: "m130", fields: ["deletedAt"] });
    expect(api.dmConversations).toHaveBeenCalledTimes(1);
  });

  it("quem respondeu a ela mostra a citação de agora: o texto apagado não fica na resposta", async () => {
    const citar = (excerpt: string | null) => ({ messageId: "m0", author: par, excerpt, deleted: excerpt === null });
    useDmStore.getState().setComplemento("m9", { reactions: [], replyTo: citar("o que foi apagado") });
    mudar("m9", { replyTo: citar(null) });
    ouvinte("dm.messageUpdated")({ conversationId: "c1", messageId: "m0", fields: ["deletedAt"] });
    await vi.waitFor(() => expect(useDmStore.getState().complementos["m9"]?.replyTo?.excerpt).toBeNull());
  });

  it("entregue a que esperava há mais de uma página: deixa de dizer que não foi", async () => {
    for (const id of ["m40", "m41", "m128"]) mudar(id, { delivery: "written" });
    await rolarAteOComeco();
    expect(naTela("m40")?.delivery).toBe("written");

    for (const id of ["m40", "m41", "m128"]) mudar(id, { delivery: "delivered" });
    api.dmMessages.mockClear();
    ouvinte("dm.delivered")({ conversationId: "c1", deliveredUpTo: 3 });
    await vi.waitFor(() => expect(naTela("m40")?.delivery).toBe("delivered"));
    expect(naTela("m128")?.delivery).toBe("delivered");
    // Relê até a que esperava, e não a conversa inteira.
    expect(api.dmMessages).toHaveBeenCalledTimes(2);
  });

  it("o núcleo reiniciou com a edição no ar: a conversa relida diz se ela aconteceu", async () => {
    // B18 — o aviso manda conferir na conversa; ela não podia responder com o texto antigo.
    mudar("m5", { content: "texto novo", editedAt: 9 });
    await resyncDm({ tipo: "epoch" } as never);
    await vi.waitFor(() => expect(naTela("m5")?.content).toBe("texto novo"));
    expect(ids()).toHaveLength(130);
  });
});

describe("§31.13 — `dm.reordered` é o evento que a UI não pode ignorar", () => {
  it("descarta a faixa na hora, antes de a reconsulta voltar", async () => {
    assinarDm();
    useDmStore.setState({
      ativa: "c1",
      porConversa: {
        c1: {
          mensagens: [msg("m1", 1), msg("m2", 2), msg("m3", 3)],
          temMais: false,
          recarregando: false,
        },
      },
    });
    // A reconsulta fica pendurada: o que se mede é o estado ANTES de ela responder.
    api.dmMessages.mockReturnValue(new Promise(() => {}));

    ouvinte("dm.reordered")({ conversationId: "c1", fromOrdSum: 2 });

    const carregada = useDmStore.getState().porConversa["c1"];
    expect(carregada?.mensagens.map((m) => m.ordSum)).toEqual([1]);
    // Sem esta marca a conversa apareceria simplesmente encolhida.
    expect(carregada?.recarregando).toBe(true);
    expect(api.dmMessages).toHaveBeenCalled();
  });

  it("os outros eventos NÃO mexem na lista: são sinal para reconsultar (§15.1 r. 5)", async () => {
    assinarDm();
    useDmStore.setState({
      ativa: "c1",
      porConversa: { c1: { mensagens: [msg("m1", 1)], temMais: false, recarregando: false } },
    });
    api.dmMessages.mockReturnValue(new Promise(() => {}));

    ouvinte("dm.appended")({ conversationId: "c1", fromOrdSum: 1, toOrdSum: 2, hasIncoming: true });

    expect(useDmStore.getState().porConversa["c1"]?.mensagens).toHaveLength(1);
    expect(useDmStore.getState().porConversa["c1"]?.recarregando).toBe(false);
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
      porConversa: { c1: { mensagens: [], temMais: false, recarregando: false } },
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
      porConversa: { c1: { mensagens: [], temMais: false, recarregando: false } },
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
      porConversa: { c1: { mensagens: [], temMais: false, recarregando: false } },
    });

    expect(await enviarMensagem("c1", "oi")).toBe(false);
    expect(toast.showToast).toHaveBeenCalledWith(
      "A mensagem não foi escrita: faltou espaço em disco neste computador.",
      "error",
    );
  });

  it("envio que resolve recarrega a conversa — a mensagem já está no log", async () => {
    api.dmSend.mockResolvedValue({ messageId: "m9", ordSum: 9 });
    api.dmMessages.mockResolvedValue({ messages: [msg("m9", 9)], hasMore: false, sync: "synced" });

    expect(await enviarMensagem("c1", "oi")).toBe(true);
    expect(useDmStore.getState().porConversa["c1"]?.mensagens.map((m) => m.id)).toEqual(["m9"]);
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
    availablePeers: 0,
    hostAvailable: false,
  };

  it("o que vai no `dm.send` é o resultado do stage, nunca algo montado pela tela", async () => {
    api.dmSend.mockResolvedValue({ messageId: "m1", ordSum: 1 });
    api.dmMessages.mockResolvedValue({
    messages: [],
    hasMore: false,
    sync: "synced",
    lastReadOrdSum: -1,
    lastReadAuthorKey: "",
  });

    await enviarMensagem("c1", "olha", anexo);

    expect(api.dmSend).toHaveBeenCalledWith({
      conversationId: "c1",
      content: "olha",
      attachment: anexo,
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

describe("§31.16.1 — a marca de leitura só cai quando a tela ficou com a conversa", () => {
  it("a página que falhou NÃO marca como lida: o selo é de mensagem que ninguém viu", () => {
    // `carregarMensagens` engole a recusa por desenho (a tela segue legível com o que já
    // tinha); engoli-la E marcar como lida apagava o selo de uma conversa que não abriu.
    api.dmMessages.mockRejectedValue(new Error("rede"));

    return abrirConversa("c1").then(() => {
      expect(api.dmMarkRead).not.toHaveBeenCalled();
    });
  });

  it("trocar de conversa no meio da abertura não marca a que ficou para trás", async () => {
    // Abrir A e clicar em B: as promessas de A resolvem depois, e o `markRead` de A zerava
    // o selo de uma conversa que a tela nunca chegou a mostrar. `recarregarDetalhe` sempre
    // teve esta guarda; o `markRead` não tinha.
    api.dmMessages.mockImplementation(async () => {
      useDmStore.getState().setAtiva("c2");
      return { messages: [], hasMore: false, sync: "synced", lastReadOrdSum: -1, lastReadAuthorKey: "" };
    });

    await abrirConversa("c1");

    expect(api.dmMarkRead).not.toHaveBeenCalled();
  });
});

describe("§31.16.2 `dm.appended` — a conversa em foco não acumula não lidas", () => {
  it("lote COM `hasIncoming` na conversa aberta recarrega e remarca como lida", async () => {
    assinarDm();
    await abrirConversa("c1");
    api.dmMarkRead.mockClear();

    ouvinte("dm.appended")({ conversationId: "c1", fromOrdSum: 1, toOrdSum: 2, hasIncoming: true });
    await vi.waitFor(() => expect(api.dmMarkRead).toHaveBeenCalledWith("c1"));
  });

  it("lote SÓ MEU não remarca: não há o que dar por lido, e cada tecla viraria escrita", async () => {
    assinarDm();
    await abrirConversa("c1");
    api.dmMarkRead.mockClear();

    ouvinte("dm.appended")({ conversationId: "c1", fromOrdSum: 1, toOrdSum: 2, hasIncoming: false });
    await vi.waitFor(() => expect(api.dmMessages).toHaveBeenCalled());
    expect(api.dmMarkRead).not.toHaveBeenCalled();
  });

  it("lote de conversa que NÃO está em foco não recarrega nem marca", async () => {
    assinarDm();
    await abrirConversa("c1");
    api.dmMarkRead.mockClear();

    ouvinte("dm.appended")({ conversationId: "outra", fromOrdSum: 1, toOrdSum: 2, hasIncoming: true });
    expect(api.dmMarkRead).not.toHaveBeenCalled();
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
    useDmCallStore.getState().chamando({ conversationId: "c1", peerKey: "aa" });

    await bloquearConversa("c1");

    expect(ordem).toEqual(["desligar", "block"]);
  });

  it("esquecer com a chamada de pé desliga: a tela some, e com ela o único botão de sair", async () => {
    // Sem isto sobrava uma chamada órfã — microfone e câmera abertos, sem superfície para
    // encerrá-los, e ainda recusando a próxima com "Você já está numa chamada" (§15.4).
    api.dmForget.mockResolvedValue({});
    useDmCallStore.getState().chamando({ conversationId: "c1", peerKey: "aa" });

    await esquecerConversa("c1");

    expect(voz.desligar).toHaveBeenCalledTimes(1);
  });

  it("bloquear uma conversa que NÃO é a da chamada não mexe na chamada", async () => {
    api.dmBlock.mockResolvedValue({});
    useDmCallStore.getState().chamando({ conversationId: "outra", peerKey: "aa" });

    await bloquearConversa("c1");

    expect(voz.desligar).not.toHaveBeenCalled();
  });
});

describe("esquecer apaga deste computador (L-25)", () => {
  const estadoCom = (...ids: string[]) => {
    const de = <T,>(valor: (id: string) => T) => Object.fromEntries(ids.map((id) => [id, valor(id)]));
    const porMensagem = <T,>(valor: T) => Object.fromEntries(ids.map((id) => [`m-${id}`, valor]));
    return {
      porConversa: de((id) => ({ mensagens: [msg(`m-${id}`, 1)], temMais: false, recarregando: false })),
      cortes: de(() => ({ ordSum: 0, authorKey: "" })),
      digitando: de(() => true),
      falhouAoCarregar: de(() => false),
      // O nome do arquivo e o trecho citado também são conteúdo da conversa.
      anexos: porMensagem({ name: "contrato.pdf" } as never),
      complementos: porMensagem({
        reactions: [],
        replyTo: { messageId: "m0", author: par, excerpt: "o endereço é", deleted: false },
      } as never),
    };
  };

  it("não sobra nada dela na memória, e a outra conversa fica como estava", async () => {
    api.dmForget.mockResolvedValue({});
    useDmStore.setState(estadoCom("c1", "c2"));

    expect(await esquecerConversa("c1")).toBe(true);

    expect(useDmStore.getState()).toMatchObject(estadoCom("c2"));
    const { porConversa, cortes, digitando, falhouAoCarregar, anexos, complementos } = useDmStore.getState();
    for (const mapa of [porConversa, cortes, digitando, falhouAoCarregar, anexos, complementos]) {
      expect(Object.keys(mapa)).toHaveLength(1);
    }
  });

  it("desistir na caixa do sistema não é falha: nada some, nada é dito e a chamada segue", async () => {
    api.dmForget.mockRejectedValue(Object.assign(new Error("x"), { code: "E_CANCELLED" }));
    useDmStore.setState(estadoCom("c1"));
    useDmCallStore.getState().chamando({ conversationId: "c1", peerKey: "aa" });

    expect(await esquecerConversa("c1")).toBe(false);

    expect(useDmStore.getState()).toMatchObject(estadoCom("c1"));
    expect(voz.desligar).not.toHaveBeenCalled();
    expect(toast.showToast).not.toHaveBeenCalled();
  });
});

describe("§31.16.3 — o anexo que a consulta não devolveu", () => {
  it("grava `null` em vez de nada: sem isto o cartão pulsava para sempre", async () => {
    // As dependências do efeito do cartão não mudavam, então ele não rodava de novo — e
    // não havia erro nem botão. `hasAttachment` e `dm_attachments` saem da mesma tabela e
    // do mesmo lote, então isto é falha de consulta, não anexo a caminho.
    api.dmMessage.mockRejectedValue(new Error("rede"));

    await carregarAnexo("c1", "m1");

    expect(useDmStore.getState().anexos["m1"]).toBeNull();
  });
});
