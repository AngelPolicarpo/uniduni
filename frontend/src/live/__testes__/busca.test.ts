/**
 * O adaptador de `query.search` (§23.1) para os resultados que o painel desenha.
 *
 * O que se afirma: o hit do FTS atravessa com canal/autor/texto no lugar, o canal diz
 * se é de voz, o membro traz só o que o fio sabe dele (cor, presença e identificador
 * são do roster) e `partial`/`partialReason` atravessam SEM
 * tradução: as quatro causas são do fio, e inventar uma quinta aqui seria
 * mentir sobre a origem. Verificado por mutação: trocar `authorTs` por `hostTs`
 * na ordenação do timestamp derruba o caso do relógio.
 */

import { describe, expect, it } from "vitest";
import { resultadoDeBusca } from "../adaptadores";
import type { SearchResult } from "../../ipc/dto";

const BASE: SearchResult = {
  messages: [
    {
      id: "m-1",
      seq: 9,
      channelId: "ch-1",
      channelName: "geral",
      authorKeyHex: "aa".repeat(32),
      content: "a reunião mudou para quinta",
      snippet: "a reunião mudou para ‹quinta›",
      authorTs: 1_700_000_000_000,
      hostTs: 1_700_000_001_000,
      clockSkewed: false,
      editedAt: null,
      pinned: false,
      threadId: null,
    },
  ],
  channels: [{ id: "ch-2", name: "vendas", type: 0, categoryId: "cat-1" }],
  members: [
    { identityKeyHex: "bb".repeat(32), displayName: "Duda", nickname: "duduzinha" },
    { identityKeyHex: "cc".repeat(32), displayName: "Rafa", nickname: null },
  ],
  partial: false,
};

describe("resultadoDeBusca — o hit do FTS vira resultado de tela", () => {
  it("mensagem: canal, autor e texto vêm no hit; timestamp é o do AUTOR", () => {
    const r = resultadoDeBusca(BASE);
    expect(r.messages).toHaveLength(1);
    expect(r.messages[0]).toMatchObject({
      id: "m-1",
      channelId: "ch-1",
      channelName: "geral",
      authorId: "aa".repeat(32),
      content: "a reunião mudou para quinta",
    });
    // §23.2 ordena por recência; o relógio que vale é o do autor da mensagem,
    // não o hostTs do lote — um relógio de host adiantado não reescreve o passado.
    expect(r.messages[0].timestamp).toBe(new Date(1_700_000_000_000).toISOString());
  });

  it("canal: o tipo atravessa — o de voz entra na chamada, não abre como texto", () => {
    const voz = { id: "ch-3", name: "Mesa", type: 1, categoryId: "cat-1" };
    const r = resultadoDeBusca({ ...BASE, channels: [...BASE.channels, voz] });
    expect(r.channels).toEqual([
      { id: "ch-2", name: "vendas", type: "text" },
      { id: "ch-3", name: "Mesa", type: "voice" },
    ]);
  });

  it("membro: apelido entra quando existe; sem apelido é ausência, não vazio", () => {
    const r = resultadoDeBusca(BASE);
    expect(r.members).toEqual([
      { identityId: "bb".repeat(32), displayName: "Duda", nickname: "duduzinha" },
      { identityId: "cc".repeat(32), displayName: "Rafa" },
    ]);
  });

  it("partial e partialReason atravessam sem tradução", () => {
    const parcial = resultadoDeBusca({
      ...BASE,
      partial: true,
      partialReason: "catching-up",
    });
    expect(parcial.partial).toBe(true);
    expect(parcial.partialReason).toBe("catching-up");

    const inteira = resultadoDeBusca(BASE);
    expect(inteira.partial).toBe(false);
    expect("partialReason" in inteira).toBe(false);
  });
});
