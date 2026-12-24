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
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("0.1 — o erro de nome", () => {
  it("Enter com o nome vazio: o erro aparece uma vez só", () => {
    render(<OnboardingScreen />);
    fireEvent.keyDown(screen.getByLabelText("Nome de exibição"), { key: "Enter" });
    expect(screen.getAllByText("Digite um nome de exibição.")).toHaveLength(1);
  });

  it("sair do campo vazio não acusa: o erro deslocava a tela e o clique em Restaurar se perdia", () => {
    render(<OnboardingScreen />);
    const campo = screen.getByLabelText("Nome de exibição");
    fireEvent.blur(campo);
    expect(screen.queryByRole("alert")).toBeNull();
    // Nome curto demais continua acusado, na linha em que estava a dica.
    expect(screen.getByText("Você pode mudar quando quiser.")).toBeTruthy();
    fireEvent.change(campo, { target: { value: "A" } });
    fireEvent.blur(campo);
    expect(screen.getByRole("alert").textContent).toMatch(/pelo menos 2/);
    expect(screen.queryByText("Você pode mudar quando quiser.")).toBeNull();
  });

  it("a recusa do núcleo aparece fora do campo, e o campo não fica marcado como inválido", async () => {
    criar.mockRejectedValue(new IpcCommandError({ code: "E_KEYSTORE_UNAVAILABLE", message: "keystore unavailable" }));
    render(<OnboardingScreen />);
    const campo = screen.getByLabelText("Nome de exibição");
    fireEvent.change(campo, { target: { value: "Ana" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar identidade" }));
    // A frase de quem lê, e não "E_KEYSTORE_UNAVAILABLE — keystore unavailable".
    expect((await screen.findByRole("alert")).textContent).toBe(
      "O cofre de chaves do sistema não respondeu. Tente de novo em instantes.",
    );
    expect(campo.getAttribute("aria-invalid")).toBeNull();
  });

  it("recusa sem frase própria diz o que fazer, e não o código do sistema", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    criar.mockRejectedValue(new IpcCommandError({ code: "EACCES", message: "EACCES" }));
    render(<OnboardingScreen />);
    fireEvent.change(screen.getByLabelText("Nome de exibição"), { target: { value: "Ana" } });
    fireEvent.click(screen.getByRole("button", { name: "Criar identidade" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Algo deu errado no Uniduni. Tente de novo; se continuar, feche e abra o aplicativo.",
    );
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
