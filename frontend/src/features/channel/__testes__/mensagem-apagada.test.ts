/**
 * A mensagem apagada é uma linha marcada, a mesma para todo mundo (B75, `frontend.md` §9 2.1,
 * emenda de 2026-11-30).
 *
 * O defeito que isto fixa: quem apagava via a linha SUMIR na sessão (`compose` pulava o id
 * de `deletedIds`), e quem não apagou — ou quem apagou, depois de reabrir — via uma linha com
 * a nota de U-20 escrita como conteúdo e a barra de ações inteira, que o `fold` recusa. A
 * citação de uma apagada mostrava a nota crua, e a de uma citada fora do trecho carregado não
 * aparecia.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { mensagem } from "../../../live/adaptadores";
import { compose, useMessageStore, type CanalDeEscrita } from "../../../store/messageStore";
import { citacaoDe, TEXTO_MENSAGEM_APAGADA } from "../citacao";
import type { AttachmentDto, MessageDto, UserRef } from "../../../ipc/dto";
import type { Message } from "../../../domain/types";

const CANAL = "ch-1";

const RAFAEL: UserRef = { key: "k-rafael", displayName: "Rafael", handle: "rafael", avatarColor: "role-blue", collision: false };

function dto(sobre: Partial<MessageDto> = {}): MessageDto {
  return {
    id: "m-1",
    seq: 1,
    channelId: CANAL,
    author: RAFAEL,
    content: "olá",
    authorTs: 1_000,
    hostTs: 1_000,
    clockSkewed: false,
    pinned: false,
    mentions: { identityKeys: [], roleIds: [], everyone: false },
    mentionsMe: false,
    reactions: [],
    ref: "r",
    deleted: false,
    hiddenByBan: false,
    ...sobre,
  };
}

function linha(sobre: Partial<Message> = {}): Message {
  return {
    id: "m-1",
    channelId: CANAL,
    authorId: "k-rafael",
    content: "olá",
    timestamp: new Date(1_000).toISOString(),
    edited: false,
    pinned: false,
    reactions: [],
    attachments: [],
    mentions: [],
    deliveryState: "sent",
    ...sobre,
  };
}

const visiveis = (base: Message[]) =>
  compose([CANAL], {}, {}, useMessageStore.getState().overrides, { [CANAL]: base }, {});

describe("o adaptador diz que a linha foi apagada, em vez de escrever a nota como conteúdo", () => {
  it("tombstone vira `deleted`, sem texto nenhum no lugar do conteúdo", () => {
    const m = mensagem(dto({ content: null, deleted: true }), "c1", null);
    expect(m.deleted).toBe(true);
    expect(m.content).toBe("");
  });

  it("mensagem viva não carrega a marca", () => {
    expect(mensagem(dto(), "c1", null).deleted).toBeUndefined();
  });

  it("a citação projetada atravessa — é ela que cita fora do trecho carregado", () => {
    const m = mensagem(dto({ replyTo: { messageId: "m-0", author: RAFAEL, excerpt: "a pergunta", deleted: false, hiddenByBan: false } }), "c1", null);
    expect(m.replyToId).toBe("m-0");
    expect(m.replyTo).toEqual({
      authorId: "k-rafael",
      autor: expect.objectContaining({ displayName: RAFAEL.displayName }),
      excerpt: "a pergunta",
      deleted: false,
    });
  });

  it("citada que não está projetada aqui (sem `author`) não vira citação", () => {
    const m = mensagem(dto({ replyTo: { messageId: "m-0", excerpt: null, deleted: false, hiddenByBan: false } }), "c1", null);
    expect(m.replyToId).toBe("m-0");
    expect(m.replyTo).toBeUndefined();
  });
});

describe("quem apagou vê a mesma linha marcada que os outros, na hora", () => {
  let apagar: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    useMessageStore.getState().reset();
    apagar = vi.fn(() => Promise.resolve({ opId: "op-1" }));
    const canal = {
      enviar: vi.fn(),
      reenviar: vi.fn(),
      cancelar: vi.fn(async () => undefined),
      editar: vi.fn(),
      apagar,
      fixar: vi.fn(),
      reagir: vi.fn(),
      abrirThread: vi.fn(),
      observarReatores: vi.fn(),
      observarThread: vi.fn(),
      marcarThreadLida: vi.fn(),
    } as unknown as CanalDeEscrita;
    useMessageStore.getState().configurarEscrita(canal);
  });

  it("apagar mantém a linha, marcada e sem fixação nem reação", () => {
    const viva = linha({ pinned: true, reactions: [{ emoji: "👍", count: 2, userIds: [] }] });
    useMessageStore.getState().deleteMessage(viva);

    const [m, ...resto] = visiveis([viva]);
    expect(resto).toEqual([]);
    expect(m.id).toBe("m-1");
    expect(m.deleted).toBe(true);
    expect(m.content).toBe("");
    expect(m.pinned).toBe(false);
    expect(m.reactions).toEqual([]);
    expect(apagar).toHaveBeenCalledWith(expect.objectContaining({ messageId: "m-1" }));
  });

  it("a marca da sessão e o tombstone projetado depois são a mesma linha", () => {
    const viva = linha();
    useMessageStore.getState().deleteMessage(viva);
    const naSessao = visiveis([viva])[0];
    const depoisDeReabrir = (useMessageStore.getState().reset(), visiveis([mensagem(dto({ content: null, deleted: true }), "c1", null)])[0]);
    expect({ deleted: naSessao.deleted, content: naSessao.content }).toEqual({
      deleted: depoisDeReabrir.deleted,
      content: depoisDeReabrir.content,
    });
  });

  it("a recusa devolve a linha como era", async () => {
    apagar.mockImplementation(() => Promise.reject(new Error("E_FORBIDDEN")));
    const viva = linha();
    useMessageStore.getState().deleteMessage(viva);
    await vi.waitFor(() => expect(visiveis([viva])[0]!.deleted).toBeUndefined());
    const [m] = visiveis([viva]);
    expect(m.deleted).toBeUndefined();
    expect(m.content).toBe("olá");
  });
});

describe("o anexo sai com o tombstone", () => {
  it("na hora em que se apaga, antes de o núcleo confirmar", () => {
    const attachment: AttachmentDto = {
      blobsCoreKey: "ab".repeat(32), blobId: { byteOffset: 0, blockOffset: 0, blockLength: 1, byteLength: 10 }, name: "aula.mp4",
      sizeBytes: 10, kind: 1, hash: "cd".repeat(32), state: "complete", progress: 1, revealMode: "open",
    };
    const viva = mensagem(dto({ attachment }), "c1", null);
    expect(visiveis([viva])[0]!.attachments.map((a) => a.name)).toEqual(["aula.mp4"]);
    useMessageStore.getState().configurarEscrita({ apagar: () => new Promise(() => {}) } as unknown as CanalDeEscrita);
    useMessageStore.getState().deleteMessage(viva);
    expect(visiveis([viva])[0]!.attachments).toEqual([]);
  });
});

describe("a citação de uma apagada diz o que houve", () => {
  const resposta = (sobre: Partial<Message> = {}) => linha({ id: "m-2", replyToId: "m-1", ...sobre });

  it("citada na tela e apagada: autor e a marca, sem o trecho", () => {
    expect(citacaoDe(resposta(), linha({ deleted: true, content: "" }))).toEqual({
      authorId: "k-rafael",
      texto: null,
      apagada: true,
      oculta: false,
    });
  });

  it("citada na tela e viva: o conteúdo dela, com o que a sessão editou", () => {
    expect(citacaoDe(resposta(), linha({ content: "editada" }))).toEqual({ authorId: "k-rafael", texto: "editada", apagada: false, oculta: false });
  });

  it("citada fora da tela: quem cita é o `replyTo` projetado", () => {
    const fora = resposta({ replyTo: { authorId: "k-rafael", excerpt: "lá atrás", deleted: false } });
    expect(citacaoDe(fora, undefined)).toEqual({ authorId: "k-rafael", texto: "lá atrás", apagada: false, oculta: false });
    const apagadaFora = resposta({ replyTo: { authorId: "k-rafael", excerpt: null, deleted: true } });
    expect(citacaoDe(apagadaFora, undefined)?.apagada).toBe(true);
  });

  it("sem citada na tela e sem projeção, não há o que citar", () => {
    expect(citacaoDe(resposta(), undefined)).toBeUndefined();
    expect(citacaoDe(linha(), undefined)).toBeUndefined();
  });

  it("o texto é o mesmo da conversa direta", () => {
    expect(TEXTO_MENSAGEM_APAGADA).toBe("Mensagem apagada");
  });
});
