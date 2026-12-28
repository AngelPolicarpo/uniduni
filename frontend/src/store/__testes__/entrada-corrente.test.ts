/**
 * O desfecho de uma entrada só vale enquanto ela é a entrada corrente (`backend-v2.md` §17.4). A
 * resposta pode demorar, e nesse meio-tempo a pessoa troca de canal, sai ou tenta de novo: a que
 * chega depois é de um pedido que ninguém mais está esperando.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { IpcCommandError } from "../../ipc/frames";
import { useVoiceStore } from "../voiceStore";

const EU = "aa".repeat(32);
const canal = (id: string) => ({ id, communityId: "c1", name: id, type: "voice" as const, categoryId: "cat-1" }) as never;
const cheio = () => new IpcCommandError({ code: "E_CHANNEL_FULL", message: "" });
const voz = () => useVoiceStore.getState();

/** Cada pedido fica à espera de quem o responda. */
let pedidos: Array<{ canal: string; aceitar: () => void; recusar: (e: unknown) => void }>;
let sair: ReturnType<typeof vi.fn>;
const responder = async (f: () => void) => {
  f();
  await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
  pedidos = [];
  voz().configurarVoz({
    entrar: (a: { channelId: string }) =>
      new Promise<void>((aceitar, recusar) => pedidos.push({ canal: a.channelId, aceitar, recusar })),
    sair: (sair = vi.fn(async () => undefined)),
    definirMudo: vi.fn(),
    definirMudoImpositivo: vi.fn(),
    mudarSelf: vi.fn(),
  } as never);
});
afterEach(() => {
  voz().leave();
  voz().configurarVoz(null);
});

it("a recusa do canal anterior não aparece no novo", async () => {
  voz().join(canal("cheio"), EU);
  voz().join(canal("sala"), EU);
  await responder(() => pedidos[0]!.recusar(cheio()));
  expect(voz()).toMatchObject({ channelId: "sala", stage: "connecting", motivoDaFalha: null, semChamada: null });
  // Sair aqui abandonaria a entrada nova, que ainda espera a resposta.
  expect(sair).not.toHaveBeenCalled();
  await responder(() => pedidos[1]!.aceitar());
  voz().aplicarRoster([{ keyHex: EU }]);
  expect(voz().stage).toBe("connected");
});

it("nem depois de a pessoa ter saído", async () => {
  voz().join(canal("cheio"), EU);
  voz().leave();
  await responder(() => pedidos[0]!.recusar(cheio()));
  expect(voz()).toMatchObject({ channelId: null, stage: "connecting", motivoDaFalha: null, semChamada: null });
});

it("sair e entrar de novo no mesmo canal vale pela segunda resposta", async () => {
  voz().join(canal("sala"), EU);
  voz().leave();
  voz().join(canal("sala"), EU);
  await responder(() => pedidos[0]!.recusar(cheio()));
  expect(voz().semChamada).toBeNull();
  await responder(() => pedidos[1]!.recusar(cheio()));
  expect(voz()).toMatchObject({ stage: "failed", semChamada: { por: "recusa" } });
});

it("tentar de novo descarta a resposta da tentativa anterior", async () => {
  voz().join(canal("sala"), EU);
  voz().retryJoin();
  await responder(() => pedidos[0]!.recusar(cheio()));
  expect(voz().stage).toBe("connecting");
  voz().retryJoin();
  await responder(() => pedidos[1]!.recusar(cheio()));
  expect(voz().stage).toBe("connecting");
  await responder(() => pedidos[2]!.recusar(cheio()));
  expect(voz().stage).toBe("failed");
});

it("recusada a corrente, a pessoa sai da sala em que o núcleo ainda a tem", async () => {
  voz().join(canal("sala"), EU);
  await responder(() => pedidos[0]!.aceitar());
  voz().join(canal("cheio"), EU);
  expect(sair).not.toHaveBeenCalled();
  await responder(() => pedidos[1]!.recusar(cheio()));
  expect(sair).toHaveBeenCalledTimes(1);
});
