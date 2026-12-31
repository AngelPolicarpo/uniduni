/**
 * `backend-v2.md` §16.4 — ganhar a vez abre o microfone sozinho. Quem está com a chamada recolhida,
 * lendo outro canal, precisa ficar sabendo na hora.
 */
import { afterEach, beforeEach, expect, it } from "vitest";

import { useToastStore } from "../toastStore";
import { useVoiceStore } from "../voiceStore";

const EU = "aa".repeat(32);
const BIA = "bb".repeat(32);
const CANAL = { id: "palco", communityId: "c1", name: "Karaokê", type: "voice" as const, categoryId: "cat-1" };

const voz = () => useVoiceStore.getState();
const avisos = () => useToastStore.getState().toasts.map((t) => t.message);
const vezDe = (keyHex: string | null, espera: string[] = []) =>
  voz().aplicarFila({
    channelId: CANAL.id,
    open: true,
    items: espera.map((k) => ({ keyHex: k, queuedAt: 1 })),
    turn: keyHex === null ? null : { keyHex, endsAt: 1_000 },
  });

beforeEach(() => {
  useToastStore.setState({ toasts: [] });
  voz().join(CANAL as never, EU);
  voz().setExpanded(false);
  vezDe(BIA, [EU]);
});
afterEach(() => {
  voz().leave();
  useVoiceStore.setState({ selfMuted: false });
});

it("com a grade recolhida, a vez avisa que o microfone abriu, uma vez só", () => {
  expect(avisos()).toEqual([]);
  vezDe(EU);
  vezDe(EU, [BIA]);
  expect(avisos()).toEqual(["É a sua vez no karaokê. Seu microfone está aberto."]);
});

it("quem estava com o microfone fechado é chamado a abrir", () => {
  useVoiceStore.setState({ selfMuted: true });
  vezDe(EU);
  expect(avisos()).toEqual(["É a sua vez no karaokê. Ative o microfone para cantar."]);
});

it("com a grade à vista, quem diz é o painel da fila", () => {
  voz().setExpanded(true);
  vezDe(EU);
  expect(avisos()).toEqual([]);
});

it("a vez de outra pessoa não avisa ninguém", () => {
  vezDe(null);
  vezDe(BIA);
  expect(avisos()).toEqual([]);
});

it("avisa uma vez ao avançar para o primeiro lugar de espera", () => {
  vezDe(BIA, ["cc", EU]);
  vezDe(BIA, [EU]);
  vezDe(BIA, [EU]);
  expect(avisos()).toEqual(["Você é a próxima pessoa a cantar."]);
});
