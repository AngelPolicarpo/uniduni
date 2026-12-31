import { afterEach, describe, expect, it } from "vitest";
import type { Copia } from "../arquivoLocal";
import { proximaGravacao } from "../recursosLocais";
import { chaveConversa, chaveMensagem, mostrarMensagem, useStorageStore } from "../storageStore";

afterEach(() => useStorageStore.setState(useStorageStore.getInitialState(), true));

describe("recursos da conta", () => {
  it("ocultar guarda a data das conversas e respeita a escolha mais específica", () => {
    const estado = useStorageStore.getState;
    const { definir } = estado();
    definir("exibir", "history", false);
    const antes = estado().ocultoAte.history!;
    expect(mostrarMensagem(estado(), "a", "1", antes)).toBe(false);
    expect(mostrarMensagem(estado(), "a", "2", antes + 1)).toBe(true);
    definir("exibir", chaveConversa("a"), true);
    expect(mostrarMensagem(estado(), "a", "1", antes)).toBe(true);
    expect(mostrarMensagem(estado(), "b", "1", antes)).toBe(false);
    definir("exibir", chaveMensagem("a", "1"), false);
    expect(mostrarMensagem(estado(), "a", "1", antes)).toBe(false);
    definir("exibir", chaveMensagem("a", "1"), null);
    expect(mostrarMensagem(estado(), "a", "1", antes)).toBe(true);
  });

  it("as cópias são opcionais e continuam disponíveis depois que a lista sai da memória", () => {
    const msg: Copia = { id: "msg.a.1", conversa: "chat.a", tipo: "history", nome: "Bia", conteudo: "Olá", data: 1 };
    const avatar: Copia = { id: "avatar.b", tipo: "avatar", nome: "Bia", conteudo: "webp", data: 0 };
    const itens = new Map([msg, avatar].map((c) => [c.id, c]));
    expect(proximaGravacao(new Map(), itens, {})).toEqual({ incluir: [], apagar: [] });
    expect(proximaGravacao(new Map(), itens, { history: true, "chat.a": false, avatar: true }).incluir).toEqual([avatar]);
    expect(proximaGravacao(itens, new Map(), { history: true, avatar: true }).apagar).toEqual([]);
    expect(proximaGravacao(itens, new Map(), { history: true, avatar: true, "msg.a.1": false }).apagar).toEqual([msg.id]);
  });
});
