// @vitest-environment jsdom
/**
 * A faixa da ligação da comunidade (§9 2.1, §11 B4): uma por vez, a que mais importa, e só quando há o que a pessoa precise
 * saber. Não ter ninguém online não impede nada.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const api = vi.hoisted(() => ({
  communityUseHere: vi.fn<(id: string) => Promise<unknown>>(),
  coreReproject: vi.fn<(id: string) => Promise<unknown>>(),
}));
vi.mock("../../../ipc/api", async (original) => ({ ...(await original<typeof import("../../../ipc/api")>()), api }));
vi.mock("../../../live/sincronizacao", async (original) => ({
  ...(await original<typeof import("../../../live/sincronizacao")>()),
  sincronizarComunidades: vi.fn(async () => undefined),
}));

import type { Community } from "../../../domain/types";
import { IpcCommandError } from "../../../ipc/frames";
import { sincronizarComunidades } from "../../../live/sincronizacao";
import { useMessageStore } from "../../../store/messageStore";
import { useToastStore } from "../../../store/toastStore";
import { AvisoDaLigacao } from "../AvisoDaLigacao";

type Ligacao = Partial<Community["connection"]>;
const comunidade = (connection: Ligacao, extra: Partial<Community> = {}): Community =>
  ({ id: "c1", name: "Oficina", memberCount: 5, isFounder: false, connection: { status: "connected", peers: 2, ...connection }, ...extra }) as Community;
const mostra = (connection: Ligacao, extra?: Partial<Community>) => {
  const { container, rerender } = render(<AvisoDaLigacao community={comunidade(connection, extra)} />);
  return {
    texto: () => container.textContent,
    faixas: () => container.childElementCount,
    muda: (c: Ligacao, e?: Partial<Community>) => rerender(<AvisoDaLigacao community={comunidade(c, e)} />),
  };
};
const passa = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const recusa = (code: string) => new IpcCommandError({ code, message: "" } as never);
let avisos: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  useMessageStore.setState({ naoChegaram: {} });
  avisos = vi.spyOn(useToastStore.getState(), "showToast").mockImplementation(() => "");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("quando não há o que dizer, não há faixa", () => {
  it.each<[string, Ligacao, Partial<Community>]>([
    ["ligada a gente em dia", {}, {}],
    ["procurando pessoas", { status: "searching", peers: 0 }, {}],
    ["abrindo", { status: "opening", peers: 0 }, {}],
    ["sozinha porque ainda não há mais ninguém nela", { status: "alone", peers: 0 }, { memberCount: 1 }],
    ["encerrada: quem explica é o cabeçalho", { status: "alone", peers: 0 }, { endedAt: Date.UTC(2026, 11, 1) }],
    ["deixada para trás: também é o cabeçalho", { status: "alone", peers: 0 }, { removedReason: "banned" }],
  ])("%s", (_qual, connection, extra) => {
    expect(mostra(connection, extra).texto()).toBe("");
  });
});

describe("sem mais ninguém online", () => {
  it("o que se escreve chega depois, e a faixa conta quantas ainda esperam", () => {
    const f = mostra({ status: "alone", peers: 0 });
    expect(f.texto()).toBe("Ninguém mais de Oficina está online. O que você escrever chega quando alguém aparecer.");
    act(() => useMessageStore.setState({ naoChegaram: { c1: new Set(["m1"]), outra: new Set(["x", "y"]) } }));
    expect(f.texto()).toMatch(/ Uma mensagem sua ainda espera por isso\.$/);
    act(() => useMessageStore.setState({ naoChegaram: { c1: new Set(["m1", "m2"]) } }));
    expect(f.texto()).toMatch(/ 2 mensagens suas ainda esperam por isso\.$/);
  });
});

describe("alcançando os outros", () => {
  it("só aparece quando demora, diz quanto falta, e nunca diz que acabou antes da hora", async () => {
    const f = mostra({ syncing: { done: 0, total: 1000 } });
    await passa(1_000);
    expect(f.texto()).toBe("");
    f.muda({ syncing: { done: 415, total: 1000 } });
    await passa(600);
    expect(f.texto()).toBe("Recebendo o que aconteceu enquanto você estava fora… 41%");
    f.muda({ syncing: { done: 1000, total: 1000 } });
    expect(f.texto()).toMatch(/ 99%$/);
    f.muda({});
    expect(f.texto()).toBe("");
    // Da próxima vez a espera recomeça.
    f.muda({ syncing: { done: 0, total: 0 } });
    expect(f.texto()).toBe("");
    await passa(1_500);
    expect(f.texto()).toMatch(/ 0%$/);
  });
});

describe("versões que não se entendem", () => {
  it("a minha é velha: digo eu o que fazer; a dos outros é velha: digo o que eles não recebem", () => {
    expect(mostra({ status: "incompatible", peers: 0 }).texto()).toBe(
      "Quem está online usa uma versão mais nova do Uniduni. Atualize o seu para voltar a receber e enviar mensagens em Oficina.",
    );
    cleanup();
    const f = mostra({ outdatedPeers: 1 });
    expect(f.texto()).toMatch(/^Uma pessoa online usa uma versão antiga/);
    f.muda({ outdatedPeers: 3 });
    expect(f.texto()).toMatch(/^3 pessoas online usam uma versão antiga/);
  });
});

describe("em uso em outro computador", () => {
  it("dá para trazer para este, uma vez só, e o botão espera a ligação mudar", async () => {
    api.communityUseHere.mockResolvedValue({});
    mostra({ status: "elsewhere", peers: 0 });
    expect(screen.getByText(/^Você está usando esta conta em outro computador, e Oficina fica parada neste\./)).toBeTruthy();
    const botao = screen.getByRole("button", { name: "Usar neste computador" });
    fireEvent.click(botao);
    fireEvent.click(botao);
    await passa(5_000);
    fireEvent.click(botao);
    expect(api.communityUseHere.mock.calls).toEqual([["c1"]]);
  });

  it("recusado, o motivo aparece e dá para tentar de novo", async () => {
    api.communityUseHere.mockRejectedValue(recusa("E_NOT_READY"));
    mostra({ status: "elsewhere", peers: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Usar neste computador" }));
    await passa(0);
    expect(avisos).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\.$/), "error");
    fireEvent.click(screen.getByRole("button", { name: "Usar neste computador" }));
    await passa(0);
    expect(api.communityUseHere).toHaveBeenCalledTimes(2);
  });
});

describe("não abriu neste computador", () => {
  const abre = () => mostra({ status: "failed", peers: 0, reason: "E_STORAGE_FULL" });

  it("diz por quê, e tentar de novo relê a lista", async () => {
    api.coreReproject.mockResolvedValue({});
    const f = abre();
    expect(f.texto()).toMatch(/^Não foi possível abrir Oficina neste computador \([^)]+\)\./);
    expect(f.texto()).not.toContain("E_");
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await passa(0);
    expect([api.coreReproject.mock.calls, vi.mocked(sincronizarComunidades).mock.calls.length]).toEqual([[["c1"]], 1]);
  });

  it("desistir na caixa do sistema não é erro; a recusa é", async () => {
    abre();
    const tenta = async (code: string) => {
      api.coreReproject.mockRejectedValueOnce(recusa(code));
      fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
      await passa(0);
    };
    await tenta("E_CANCELLED");
    expect(avisos).not.toHaveBeenCalled();
    await tenta("E_STORAGE_FULL");
    expect(avisos).toHaveBeenCalledTimes(1);
  });

  it("excluir a cópia pede confirmação antes", () => {
    abre();
    fireEvent.click(screen.getByRole("button", { name: "Excluir cópia" }));
    expect(screen.getByRole("dialog", { name: /Excluir a cópia de Oficina\?/ })).toBeTruthy();
  });
});

it("o relógio errado se diz junto da outra faixa: são dois problemas", () => {
  const f = mostra({ status: "alone", peers: 0 }, { clockSkewMs: 3 * 3_600_000 });
  expect(f.faixas()).toBe(2);
  expect(f.texto()).toContain("O relógio deste computador está 3 horas adiantado.");
});
