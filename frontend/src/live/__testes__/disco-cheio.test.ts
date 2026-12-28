/**
 * B65 (emenda de 2026-12-01) — disco cheio, visto da tela.
 *
 * Sem espaço, o que se escreve espera na fila e sai quando o espaço volta. O que se afirma:
 *
 * - `core.storage` acende e apaga o estado da sessão, de onde a faixa do shell lê; o
 *   "Tentar agora" pergunta ao núcleo e aplica a resposta;
 * - o que nem na fila coube tem frase própria, e não o texto inglês do núcleo; as recusas
 *   síncronas e a conversa direta também.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ coreStorageCheck: vi.fn<() => Promise<{ state: string }>>() }));
const assinaturas = vi.hoisted(() => new Map<string, (d: unknown) => void>());
vi.mock("../../ipc/api", () => ({
  api,
  cliente: {
    subscribe: vi.fn((topic: string, fn: (d: unknown) => void) => {
      assinaturas.set(topic, fn);
    }),
    handleCoreEpoch: vi.fn(),
  },
}));

import { IpcCommandError } from "../../ipc/frames";
import type { CoreStatus } from "../../ipc/dto";
import { assinarCicloDoNucleo, useSessao } from "../sessao";
import { motivoDaRecusa } from "../recusas";
import { useMessageStore } from "../../store/messageStore";

const STATUS: CoreStatus = {
  phase: "ready",
  epoch: 1,
  coreVersion: "x",
  opVersion: 3,
  manifestSchemaVersion: 3,
  viewSchemaVersion: 8,
  keystore: "secure",
  buildChannel: "prod",
  storage: "ok",
};

beforeEach(() => {
  vi.clearAllMocks();
  useSessao.setState({ status: { ...STATUS } });
  useMessageStore.getState().reset();
});

describe("B65 — o estado do disco na sessão", () => {
  it("`core.storage` acende e apaga a faixa; valor estranho não mexe em nada", () => {
    assinarCicloDoNucleo();
    const ouvir = assinaturas.get("core.storage");
    expect(ouvir).toBeDefined();
    ouvir!({ state: "full" });
    expect(useSessao.getState().status?.storage).toBe("full");
    ouvir!({ state: "nao-existe" });
    expect(useSessao.getState().status?.storage).toBe("full");
    ouvir!({ state: "recovering" });
    expect(useSessao.getState().status?.storage).toBe("recovering");
  });

  it("\"Tentar agora\" pergunta ao núcleo e aplica a resposta", async () => {
    useSessao.setState({ status: { ...STATUS, storage: "full" } });
    api.coreStorageCheck.mockResolvedValueOnce({ state: "full" });
    await useSessao.getState().conferirEspaco();
    expect(api.coreStorageCheck).toHaveBeenCalledTimes(1);
    expect(useSessao.getState().status?.storage).toBe("full");

    api.coreStorageCheck.mockResolvedValueOnce({ state: "recovering" });
    await useSessao.getState().conferirEspaco();
    expect(useSessao.getState().status?.storage).toBe("recovering");
  });
});

describe("B65 — o que nem na fila coube", () => {
  it("o envio que o disco DESTA máquina recusou diz isso, não o texto inglês do núcleo", async () => {
    useMessageStore.getState().configurarEscrita({
      enviar: vi.fn(async () => {
        throw new IpcCommandError({ code: "E_STORAGE_FULL", message: "disk is full" });
      }),
    } as never);
    useMessageStore.getState().send({ communityId: "co-1", channelId: "ch-1", content: "olá", mentions: [] });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    const erros = Object.values(useMessageStore.getState().errosPorRef);
    expect(erros).toEqual(["sem espaço em disco neste computador"]);
  });
});

describe("B65 — as frases de recusa", () => {
  it("escrita síncrona recusada por disco cheio tem frase, não o código cru", () => {
    expect(motivoDaRecusa("E_STORAGE_FULL")).toBe("Faltou espaço em disco e a mudança não foi gravada.");
  });
});
