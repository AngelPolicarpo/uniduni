// @vitest-environment jsdom
/**
 * Entrar com um convite digitado (§7 0.3, U-03): o teclado do começo ao fim, a volta para
 * corrigir o código sem perder o texto, e nenhuma recusa com o código de §20 na tela.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";
import { api } from "../../../ipc/api";
import type { InvitePreview } from "../../../ipc/dto";
import { IpcCommandError } from "../../../ipc/frames";
import { useSessao } from "../../../live/sessao";
import { usePendingInviteStore } from "../../../store/inviteStore";
import { useUiStore } from "../../../store/uiStore";
import { conviteNoTexto } from "../conviteNoTexto";
import { JoinCommunityOverlay } from "../JoinCommunityOverlay";

const CODIGO = "X7K2-QM9F-RT4B-N8ZP";
const OFICINA: InvitePreview = {
  status: "ok",
  community: { id: "c1", name: "Oficina", iconColor: 2, memberCount: 1 },
  invitedBy: { key: "aa".repeat(32), displayName: "Ana", handle: "@ana" },
};

function recusa(code: string): IpcCommandError {
  return new IpcCommandError({ code, message: code } as never);
}

const inicial = { ui: useUiStore.getState(), sessao: useSessao.getState(), convite: usePendingInviteStore.getState() };

beforeEach(() => {
  useUiStore.setState(inicial.ui, true);
  useSessao.setState(inicial.sessao, true);
  usePendingInviteStore.setState(inicial.convite, true);
  vi.restoreAllMocks();
});
afterEach(cleanup);

/** Abre pelo "+", digita e confirma com Enter (o `submit` do formulário). */
function digitar(codigo: string) {
  useUiStore.getState().openJoinCommunity("manual");
  render(<JoinCommunityOverlay layout="modal" />);
  confirmar(codigo);
}
function campo(): HTMLInputElement {
  return screen.getByRole("textbox", { name: /link ou código do convite/i });
}
function confirmar(codigo: string) {
  fireEvent.change(campo(), { target: { value: codigo } });
  fireEvent.submit(campo().form!);
}

describe("o código digitado", () => {
  it("Enter no campo leva à prévia, e o foco chega ao botão de entrar", async () => {
    const resolver = vi.spyOn(api, "inviteResolve").mockResolvedValue(OFICINA);
    digitar(CODIGO);
    const entrar = await screen.findByRole("button", { name: "Entrar em Oficina" });
    expect(resolver).toHaveBeenCalledExactlyOnceWith(CODIGO);
    await waitFor(() => expect(document.activeElement).toBe(entrar));
    expect(screen.getByText("1 membro")).toBeTruthy();
  });

  it("código torto volta ao campo com o texto, e o corrigido pergunta de novo", async () => {
    const resolver = vi
      .spyOn(api, "inviteResolve")
      .mockRejectedValueOnce(recusa("E_MALFORMED"))
      .mockResolvedValueOnce(OFICINA);
    digitar("X7K2-QM9F");
    expect(await screen.findByText("Este convite não é válido ou expirou")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Voltar e corrigir" }));
    expect(campo().value).toBe("X7K2-QM9F");
    confirmar(CODIGO);
    expect(await screen.findByText("Oficina")).toBeTruthy();
    expect(resolver).toHaveBeenCalledTimes(2);
  });

  it("convite que o host recusou deixa usar outro, sem fechar", async () => {
    vi.spyOn(api, "inviteResolve").mockResolvedValueOnce({ status: "invalid" }).mockResolvedValueOnce(OFICINA);
    digitar(CODIGO);
    fireEvent.click(await screen.findByRole("button", { name: "Usar outro convite" }));
    confirmar(CODIGO);
    expect(await screen.findByText("Oficina")).toBeTruthy();
  });

  it("sem resposta de quem hospeda, mostra o código usado: uma letra trocada também acaba aqui", async () => {
    vi.spyOn(api, "inviteResolve").mockResolvedValue({ status: "unreachable" });
    digitar(CODIGO);
    expect(await screen.findByText(/O convite pode estar bom/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(CODIGO);
    fireEvent.click(screen.getByRole("button", { name: "Corrigir código" }));
    expect(campo().value).toBe(CODIGO);
  });

  it("a resposta que chega depois de voltar ao campo não repinta a prévia", async () => {
    let responder: (p: InvitePreview) => void = () => {};
    vi.spyOn(api, "inviteResolve")
      .mockResolvedValueOnce({ status: "unreachable" })
      .mockReturnValueOnce(new Promise((r) => (responder = r)));
    digitar(CODIGO);
    fireEvent.click(await screen.findByRole("button", { name: "Corrigir código" }));
    confirmar(CODIGO);
    act(() => screen.getByRole("button", { name: "Cancelar" }).click());
    await act(async () => responder(OFICINA));
    expect(useUiStore.getState().overlay).toBeNull();
  });
});

describe("chegando por link", () => {
  function abrirLink(link: string) {
    usePendingInviteStore.getState().setPendingInvite(link);
    useUiStore.getState().openJoinCommunity("link");
    render(<JoinCommunityOverlay layout="modal" />);
  }

  it("abre procurando, sem passar pela tela de falha", () => {
    vi.spyOn(api, "inviteResolve").mockReturnValue(new Promise(() => {}));
    abrirLink(CODIGO);
    expect(screen.getByText(/Procurando quem hospeda esta comunidade/)).toBeTruthy();
    expect(screen.queryByText(/Não foi possível/)).toBeNull();
  });

  it("link quebrado deixa colar outro convite, que é procurado", async () => {
    const resolver = vi.spyOn(api, "inviteResolve").mockResolvedValue(OFICINA);
    abrirLink("uniduni://join/CURTO");
    fireEvent.click(screen.getByRole("button", { name: "Usar outro convite" }));
    confirmar(CODIGO);
    expect(await screen.findByText("Oficina")).toBeTruthy();
    expect(resolver).toHaveBeenCalledExactlyOnceWith(CODIGO);
  });
});

describe("nenhum código de §20 na tela", () => {
  it.each([
    ["E_VERSION_UNSUPPORTED", /versões diferentes do Uniduni/],
    ["E_INTERNAL", /Não foi possível conferir este convite/],
    ["E_NO_PORT", /ainda está se reconectando/],
  ])("na prévia: %s", async (code, frase) => {
    vi.spyOn(api, "inviteResolve").mockRejectedValue(recusa(code));
    digitar(CODIGO);
    expect(await screen.findByText(frase)).toBeTruthy();
    expect(document.body.textContent).not.toContain("E_");
  });

  it.each([
    // O mesmo código, na estrutura da comunidade, é o limite DELA.
    ["E_LIMIT_EXCEEDED", /Você já participa do máximo de comunidades/],
    ["E_INTERNAL", /Não foi possível entrar agora/],
  ])("no resgate: %s, por cima da prévia", async (code, frase) => {
    vi.spyOn(api, "inviteResolve").mockResolvedValue(OFICINA);
    useSessao.setState({ entrarComunidade: vi.fn(async () => Promise.reject(recusa(code))) } as never);
    digitar(CODIGO);
    fireEvent.click(await screen.findByRole("button", { name: "Entrar em Oficina" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(frase);
    expect(document.body.textContent).not.toContain("E_");
    expect(screen.getByText("Oficina")).toBeTruthy();
  });
});

describe("conviteNoTexto", () => {
  it.each([
    ["o código como veio", CODIGO, CODIGO],
    ["minúsculas e espaços, que o núcleo já aceita", " x7k2 qm9f rt4b n8zp ", " x7k2 qm9f rt4b n8zp "],
    ["link com ponto no fim", "uniduni://join/X7K2QM9FRT4BN8ZP.", "X7K2QM9FRT4BN8ZP"],
    ["link com barra no fim", "uniduni://join/X7K2QM9FRT4BN8ZP/", "X7K2QM9FRT4BN8ZP"],
    ["a mensagem inteira", "Entra aí! uniduni://join/X7K2QM9FRT4BN8ZP até já", "X7K2QM9FRT4BN8ZP"],
    ["código com hífens numa frase", "usa o X7K2-QM9F-RT4B-N8ZP, vale até sexta", "X7K2-QM9F-RT4B-N8ZP"],
    ["código sem hífens numa frase", "com responsabilidade: X7K2QM9FRT4BN8ZP", "X7K2QM9FRT4BN8ZP"],
    ["texto sem convite", "com responsabilidade a gente chega", "com responsabilidade a gente chega"],
    ["código curto", "ABC-123", "ABC-123"],
  ])("%s", (_, texto, esperado) => {
    expect(conviteNoTexto(texto)).toBe(esperado);
  });
});
