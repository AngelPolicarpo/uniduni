// @vitest-environment jsdom
/**
 * 0.1 — criar identidade: o erro de nome aparece uma vez, no campo, e a recusa do núcleo
 * aparece embaixo, separada dele.
 *
 * As duas dividiam um estado só, e o erro de validação aparecia duas vezes: no campo e de novo
 * abaixo do avatar.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";
import { IpcCommandError } from "../../../ipc/frames";
import { useSessao } from "../../../live/sessao";
import { OnboardingScreen } from "../OnboardingScreen";

const criar = vi.fn();

beforeEach(() => {
  criar.mockReset();
  useSessao.setState({ criarIdentidade: criar } as never);
});
afterEach(cleanup);

describe("0.1 — o erro de nome", () => {
  it("nome vazio: o erro aparece uma vez só", () => {
    render(<OnboardingScreen />);
    fireEvent.blur(screen.getByLabelText("Nome de exibição"));
    expect(screen.getAllByText("Digite um nome de exibição.")).toHaveLength(1);
  });

  it("a recusa do núcleo aparece fora do campo, e o campo não fica marcado como inválido", async () => {
    criar.mockRejectedValue(new IpcCommandError({ code: "E_INTERNAL", message: "falhou" }));
    render(<OnboardingScreen />);
    const campo = screen.getByLabelText("Nome de exibição");
    fireEvent.change(campo, { target: { value: "Ana" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar identidade" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(campo.getAttribute("aria-invalid")).toBeNull();
  });

  it("a cor escolhida vai para o núcleo mesmo após trocar o nome", async () => {
    criar.mockRejectedValue(new IpcCommandError({ code: "E_INTERNAL", message: "falhou" }));
    render(<OnboardingScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Dourado" }));
    fireEvent.change(screen.getByLabelText("Nome de exibição"), { target: { value: "Ana" } });
    expect(screen.getByRole("button", { name: "Dourado", pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Criar identidade" }));
    expect(criar).toHaveBeenCalledWith({ displayName: "Ana", avatarColor: 0 });
    await screen.findByRole("alert");
  });

  it("o avatar aponta para Minha conta, em vez de dizer que não há foto", () => {
    render(<OnboardingScreen />);
    expect(screen.queryByText(/Sem upload de imagem/)).toBeNull();
    expect(screen.getByText(/Foto e outras cores ficam em Minha conta/)).toBeTruthy();
  });
});
