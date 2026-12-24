/**
 * Criar e entrar só terminam quando a comunidade já está no rail. O `recarregar()` dispara a
 * releitura da lista e não espera por ela: quem abria a comunidade nova em seguida abria uma
 * que o espelho ainda não tinha, e o shell devolvia a pessoa para a primeira da lista.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const NOVA = "nova";
const api = vi.hoisted(() => ({
  coreStatus: vi.fn(async () => ({ phase: "ready", epoch: 1 })),
  identity: vi.fn(async () => null),
  communityCreate: vi.fn(async () => ({ communityId: "nova", defaultChannelId: "geral", seq: 1 })),
  inviteRedeem: vi.fn(async () => ({ communityId: "nova", defaultChannelId: "geral", seq: 1 })),
}));
vi.mock("../../ipc/api", () => ({
  api,
  cliente: { subscribe: vi.fn(), onResync: vi.fn(), handleCoreEpoch: vi.fn() },
}));

import { useCommunityStore } from "../../store/communityStore";
import { registrarResync, useSessao } from "../sessao";

let parar = () => undefined as unknown;
beforeEach(() => {
  vi.useFakeTimers();
  useCommunityStore.setState({ joinedCommunityIds: ["antiga"] });
});
afterEach(() => {
  parar();
  vi.useRealTimers();
});

const noRail = () => useCommunityStore.getState().joinedCommunityIds.includes(NOVA);
const ACOES: [string, () => Promise<unknown>][] = [
  ["criar", () => useSessao.getState().criarComunidade({ name: "Oficina", iconColor: 0 })],
  ["entrar", () => useSessao.getState().entrarComunidade({ codeOrLink: "X7K2-QM9F-RT4B-N8ZP" })],
];

it.each(ACOES)("%s: a releitura demora, e a ação espera por ela", async (_nome, acao) => {
  parar = registrarResync(() => {
    setTimeout(() => useCommunityStore.setState({ joinedCommunityIds: ["antiga", NOVA] }), 400);
  });
  const feita = acao().then(noRail);
  await vi.advanceTimersByTimeAsync(400);
  expect(await feita).toBe(true);
});

it("a releitura que nunca traz a comunidade não prende a tela para sempre", async () => {
  parar = registrarResync(() => undefined);
  const fim = vi.fn();
  void ACOES[0]![1]().then(fim);
  await vi.advanceTimersByTimeAsync(4_900);
  expect(fim).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(fim).toHaveBeenCalledOnce();
});
