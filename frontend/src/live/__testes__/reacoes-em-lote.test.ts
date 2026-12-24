/**
 * Cada linha do canal pergunta pelas próprias reações (§15.6.1). O que se afirma: as respostas
 * que chegam juntas entram na store juntas. Uma escrita por resposta redesenhava a lista inteira
 * a cada uma, e um canal com muitas mensagens carregadas congelava a janela.
 *
 * Verificado por mutação: escrever direto no `.then` derruba o caso.
 */
import { afterEach, expect, it, vi } from "vitest";

const message = vi.hoisted(() => vi.fn());

vi.mock("../../ipc/api", () => ({
  api: new Proxy({}, { get: (_, comando) => (comando === "message" ? message : () => new Promise(() => {})) }),
  cliente: { subscribe: () => () => {}, onResync: () => () => {}, handleCoreEpoch: () => {} },
}));

import { useCommunityStore } from "../../store/communityStore";
import { useMessageStore } from "../../store/messageStore";
import { useSessao } from "../sessao";
import { iniciarSincronizacao } from "../sincronizacao";

afterEach(() => vi.useRealTimers());

it("cem respostas de reações viram um instante só de escrita", async () => {
  vi.useFakeTimers();
  useSessao.setState({ estado: "pronto", iniciar: async () => {} } as never);
  useCommunityStore.setState((s) => ({ remote: { ...s.remote, channels: { g: { communityId: "c" } as never } } }));
  message.mockImplementation(async ({ messageId }: { messageId: string }) => ({
    id: messageId,
    reactions: [{ emoji: "👍", count: 1, mine: false }],
  }));
  void iniciarSincronizacao();
  await vi.advanceTimersByTimeAsync(0);

  let escritas = 0;
  useMessageStore.subscribe((agora, antes) => {
    if (agora.remoteReactions !== antes.remoteReactions) escritas += 1;
  });
  for (let i = 0; i < 100; i += 1) useMessageStore.getState().hidratarReacoes("g", `m${i}`);

  // As respostas já chegaram, e nada foi redesenhado ainda.
  await vi.advanceTimersByTimeAsync(5);
  expect(message).toHaveBeenCalledTimes(100);
  expect(escritas).toBe(0);
  // Um temporizador só escreve as cem.
  await vi.advanceTimersToNextTimerAsync();
  expect(escritas).toBe(100);
  expect(useMessageStore.getState().remoteReactions.m99).toHaveLength(1);
});
