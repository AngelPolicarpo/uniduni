/**
 * B15 (emenda de 2026-12-02) — a mensagem oculta por ban e o horário marcado de §6.7.
 *
 * O defeito da oculta: a tela a escondia por `query.bans`, que só responde a quem modera. O
 * membro comum via tudo, e a citação, os fixados, os links e os arquivos vazavam também para
 * quem moderava. Agora a consulta decide (`core/src/composition/queries.ts`), e a tela só lê a
 * marca na linha que sobra: a raiz de thread com resposta à mostra.
 *
 * O defeito do horário: `clockSkewed` chegava e era jogado fora, e a linha mostrava sempre o
 * horário que quem escreveu declarou.
 */

import { describe, expect, it } from "vitest";
import { mensagem } from "../../../live/adaptadores";
import { anexosDaMensagem } from "../../../store/messageStore";
import { citacaoDe, TEXTO_MENSAGEM_OCULTA } from "../citacao";
import { marcaDeHorario } from "../horario";
import type { MessageDto, UserRef } from "../../../ipc/dto";
import type { Attachment, Message } from "../../../domain/types";

const RAFAEL: UserRef = { key: "k-rafael", displayName: "Rafael", handle: "rafael", avatarColor: "role-blue", collision: false };

function dto(sobre: Partial<MessageDto> = {}): MessageDto {
  return {
    id: "m-1",
    seq: 1,
    channelId: "ch-1",
    author: RAFAEL,
    content: "o que o ban esconde",
    authorTs: 1_000,
    hostTs: 1_000,
    clockSkewed: false,
    pinned: false,
    mentions: { identityKeys: [], roleIds: [], everyone: false },
    mentionsMe: false,
    hasAttachment: false,
    deleted: false,
    hiddenByBan: false,
    ...sobre,
  };
}

function linha(sobre: Partial<Message> = {}): Message {
  return {
    id: "m-2",
    channelId: "ch-1",
    authorId: "k-ana",
    content: "respondendo",
    timestamp: new Date(1_000).toISOString(),
    edited: false,
    pinned: false,
    reactions: [],
    attachments: [],
    mentions: [],
    deliveryState: "sent",
    replyToId: "m-1",
    ...sobre,
  };
}

describe("§18.2 — a raiz oculta que fica na página", () => {
  it("chega marcada e sem o texto: nenhuma superfície da tela o usa", () => {
    const m = mensagem(dto({ hiddenByBan: true }), null);
    expect(m.hiddenByBan).toBe(true);
    expect(m.content).toBe("");
    expect(m.deleted).toBeUndefined();
  });

  it("a mensagem à mostra não carrega a marca", () => {
    const m = mensagem(dto(), null);
    expect(m.hiddenByBan).toBeUndefined();
    expect(m.content).toBe("o que o ban esconde");
  });

  it("os anexos dela não aparecem, nem os que a sessão já tinha detalhado", () => {
    const anexo = { id: "a-1", name: "a.txt" } as unknown as Attachment;
    expect(anexosDaMensagem({ ...linha(), hiddenByBan: true, attachments: [anexo] }, anexo)).toEqual([]);
    expect(anexosDaMensagem({ ...linha(), attachments: [anexo] }, undefined)).toHaveLength(1);
  });
});

describe("§18.2 — a citação de uma oculta não leva o trecho", () => {
  it("citada na tela: oculta, sem texto, e não 'apagada'", () => {
    expect(citacaoDe(linha(), mensagem(dto({ hiddenByBan: true }), null))).toMatchObject({
      authorId: "k-rafael",
      texto: null,
      apagada: false,
      oculta: true,
    });
  });

  it("citada fora da tela: a marca vem do `replyTo` projetado", () => {
    const m = mensagem(
      dto({ id: "m-2", replyTo: { messageId: "m-1", author: RAFAEL, excerpt: null, deleted: false, hiddenByBan: true } }),
      null,
    );
    expect(m.replyTo).toMatchObject({ authorId: "k-rafael", excerpt: null, deleted: false, hiddenByBan: true });
    expect(citacaoDe(m, undefined)).toMatchObject({ authorId: "k-rafael", texto: null, apagada: false, oculta: true });
  });

  it("apagada prevalece: a oculta que também foi apagada é apagada", () => {
    expect(citacaoDe(linha(), { ...linha({ id: "m-1" }), deleted: true, hiddenByBan: true })?.oculta).toBe(false);
  });

  it("o texto não diz 'apagada'", () => {
    expect(TEXTO_MENSAGEM_OCULTA).toBe("Mensagem oculta");
  });
});

describe("§6.7 — `clockSkewed` troca o horário exibido e acende a marca", () => {
  const DECLARADO = Date.UTC(2026, 11, 1, 9, 0);
  const CHEGADA = Date.UTC(2026, 11, 1, 15, 30);

  it("com a marca, a linha mostra a chegada ao host e guarda o declarado", () => {
    const m = mensagem(dto({ authorTs: DECLARADO, hostTs: CHEGADA, clockSkewed: true }), null);
    expect(m.timestamp).toBe(new Date(CHEGADA).toISOString());
    expect(m.horarioDeclarado).toBe(new Date(DECLARADO).toISOString());
  });

  it("sem a marca, mostra o declarado e não guarda nada a mais", () => {
    const m = mensagem(dto({ authorTs: DECLARADO, hostTs: DECLARADO + 500, clockSkewed: false }), null);
    expect(m.timestamp).toBe(new Date(DECLARADO).toISOString());
    expect(m.horarioDeclarado).toBeUndefined();
    expect(marcaDeHorario(m)).toBeNull();
  });

  it("o aviso não culpa o relógio de ninguém: a fila com o host offline é a causa comum", () => {
    const marca = marcaDeHorario(mensagem(dto({ authorTs: DECLARADO, hostTs: CHEGADA, clockSkewed: true }), null));
    expect(marca?.rotulo).toBe("horário de chegada");
    expect(marca?.detalhe).toContain("Quem escreveu marcou");
    expect(marca?.detalhe).toContain("esperado na fila");
    expect(marca?.detalhe).toContain("ou o relógio de quem escreveu estava errado");
  });
});
