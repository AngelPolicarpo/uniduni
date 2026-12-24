/**
 * A abertura de quem já tem conta. A rota `/` escolhe entre o primeiro uso e o shell por
 * `identityStore`, e esse espelho só era preenchido por uma segunda consulta, depois de a
 * sessão se declarar pronta: entre as duas, "Crie sua identidade" aparecia em toda partida.
 */

import { beforeEach, expect, it, vi } from "vitest";
import type { CoreStatus, IdentityDto } from "../../ipc/dto";

const api = vi.hoisted(() => ({
  coreStatus: vi.fn<() => Promise<unknown>>(),
  identity: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../ipc/api", () => ({
  api,
  cliente: { subscribe: vi.fn(), onResync: vi.fn(), handleCoreEpoch: vi.fn() },
}));

import { IpcCommandError } from "../../ipc/frames";
import { useSessao } from "../sessao";
import { sincronizarIdentidade } from "../sincronizacao";
import { useIdentityStore } from "../../store/identityStore";

const STATUS: CoreStatus = {
  phase: "ready",
  epoch: 1,
  coreVersion: "0",
  opVersion: 1,
  manifestSchemaVersion: 1,
  viewSchemaVersion: 1,
  keystore: "insecure-fallback",
  buildChannel: "dev",
};
const EU = {
  key: "ab".repeat(32),
  handle: "@abcd-2345",
  displayName: "Lia Mendes",
  avatarColor: 0,
  presence: "online",
  createdAt: 0,
} as unknown as IdentityDto;

beforeEach(() => {
  api.coreStatus.mockResolvedValue(STATUS);
  api.identity.mockResolvedValue(EU);
  useIdentityStore.setState({ identity: null });
  useSessao.setState({ estado: "conectando", identidade: null });
});

it("quando a sessão fica pronta, a identidade já está no espelho", async () => {
  const noInstanteDoPronto = new Promise<string | undefined>((dizer) => {
    const parar = useSessao.subscribe((s) => {
      if (s.estado !== "pronto") return;
      parar();
      dizer(useIdentityStore.getState().identity?.displayName);
    });
  });
  await useSessao.getState().recarregar();
  expect(await noInstanteDoPronto).toBe("Lia Mendes");
});

it("sem identidade, o espelho sai junto: nada de shell com a conta anterior", async () => {
  await useSessao.getState().recarregar();
  api.coreStatus.mockResolvedValue({ ...STATUS, phase: "awaiting-identity" });
  await useSessao.getState().recarregar();
  expect(useSessao.getState().estado).toBe("sem-identidade");
  expect(useIdentityStore.getState().identity).toBeNull();
});

it("a leitura que falha não leva quem já tem identidade ao “Crie sua identidade”", async () => {
  await sincronizarIdentidade();
  const eu = useIdentityStore.getState().identity;
  expect(eu?.displayName).toBe("Lia Mendes");
  api.identity.mockRejectedValueOnce(new IpcCommandError({ code: "E_TIMEOUT", message: "" } as never));
  await sincronizarIdentidade();
  expect(useIdentityStore.getState().identity).toBe(eu);
  api.identity.mockRejectedValueOnce(new IpcCommandError({ code: "E_NO_IDENTITY", message: "" } as never));
  await sincronizarIdentidade();
  expect(useIdentityStore.getState().identity).toBeNull();
});
