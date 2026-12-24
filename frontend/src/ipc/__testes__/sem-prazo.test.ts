/**
 * O prazo de 10 s de §15.1 r. 6 é para resposta do núcleo. Nestes quatro comandos quem demora é a
 * pessoa, procurando o arquivo na caixa do sistema, ou o disco, com o arquivo inteiro a copiar: aos
 * 10 s (30 s no preparo do anexo) a tela dizia "A resposta demorou demais", e a resposta que chegava
 * depois era jogada fora: o arquivo escolhido não virava anexo, e o backup salvo aparecia como falha.
 */

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, cliente } from "../api";
import type { FrameFromCore, FrameToCore } from "../frames";

let enviados: FrameToCore[] = [];
let entregar: (quadro: FrameFromCore) => void = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { electron: { requestAuthToken: async () => ({ ok: true, token: "t" }) } });
  enviados = [];
  cliente.attach({
    postMessage: (quadro: FrameToCore) => void enviados.push(quadro),
    addEventListener: (_: "message", ouvir: (ev: { data: unknown }) => void) => {
      entregar = (data) => ouvir({ data });
    },
    start: () => {},
  });
  entregar({ t: "hello", epoch: cliente.epoch + 1, coreVersion: "teste", opVersion: 3, schemaVersion: 3 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  ["file.pickForAttachment", () => api.filePickForAttachment("c1")],
  ["blob.stage", () => api.blobStage("ticket-1")],
  ["identity.export", () => api.identityExport("frase")],
  ["identity.import", () => api.identityImport({ passphrase: "frase" })],
])("%s espera cinco minutos sem desistir", async (cmd, pedir) => {
  const resposta = pedir() as Promise<unknown>;
  const lida = resposta.then((data) => ({ data }), (erro: { code?: string }) => ({ erro: erro.code }));
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  const pedido = enviados.find((q) => q.t === "req" && q.cmd === cmd) as { id: number };
  entregar({ t: "res", epoch: cliente.epoch, id: pedido.id, ok: true, data: { chegou: true } });
  expect(await lida).toEqual({ data: { chegou: true } });
});
