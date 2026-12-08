// @vitest-environment jsdom
/**
 * U-01 (emenda de 2026-12-08) — a terceira porta da 0.1. O que se prende é a ligação entre o
 * formulário e `identity.import` (via `useSessao.importarIdentidade`): cada recusa nomeada de
 * §15.4 vira a frase dela, `E_CANCELLED` não vira nada, a identidade de outra conta aponta para
 * Trocar de conta (§3.6), e o portão de L-2 retoma o IMPORT — não a criação — com a mesma frase.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";
import { IpcCommandError } from "../../../ipc/frames";
import { useSessao } from "../../../live/sessao";
import { useToastStore } from "../../../store/toastStore";
import { OnboardingScreen } from "../OnboardingScreen";
import { avisoDeRestauracao } from "../avisoDeRestauracao";

const importar = vi.fn<(frase: string) => Promise<{ communities: number }>>();
const aceitar = vi.fn<() => Promise<void>>();
const criar = vi.fn();

function recusa(code: string) {
  return new IpcCommandError({ code, message: "" });
}

function abrirRestaurar(frase: string) {
  fireEvent.click(screen.getByRole("button", { name: "Restaurar a partir de um backup" }));
  fireEvent.change(screen.getByLabelText("Frase secreta do backup"), { target: { value: frase } });
  fireEvent.click(screen.getByRole("button", { name: /Escolher o arquivo e restaurar/ }));
}

describe("0.1 — restaurar a partir de um backup (U-01)", () => {
  beforeEach(() => {
    importar.mockReset();
    aceitar.mockReset();
    criar.mockReset();
    useSessao.setState({
      importarIdentidade: importar,
      aceitarCofreInseguro: aceitar,
      criarIdentidade: criar,
    } as never);
    useToastStore.setState({ toasts: [] } as never);
  });
  afterEach(cleanup);

  it("o aviso diz quantas comunidades voltam", () => {
    expect(avisoDeRestauracao(0)).toBe("Identidade restaurada");
    expect(avisoDeRestauracao(1)).toContain("1 comunidade volta");
    expect(avisoDeRestauracao(3)).toContain("3 comunidades voltam");
  });

  it("sucesso: a frase vai ao import e o aviso sai pelo toast", async () => {
    importar.mockResolvedValue({ communities: 2 });
    render(<OnboardingScreen />);
    abrirRestaurar("minha frase");
    await vi.waitFor(() => expect(importar).toHaveBeenCalledWith("minha frase"));
    await vi.waitFor(() =>
      expect(useToastStore.getState().toasts.map((t) => t.message)).toContain(avisoDeRestauracao(2)),
    );
  });

  it("a identidade de outra conta aponta para Trocar de conta", async () => {
    importar.mockRejectedValue(recusa("E_IDENTITY_IN_OTHER_ACCOUNT"));
    render(<OnboardingScreen />);
    abrirRestaurar("minha frase");
    expect(await screen.findByText(/já está neste computador, em outra conta/)).toBeTruthy();
  });

  it("frase errada e arquivo estranho têm frases próprias; desistir do diálogo não mostra nada", async () => {
    importar.mockRejectedValueOnce(recusa("E_BAD_PASSPHRASE"));
    render(<OnboardingScreen />);
    abrirRestaurar("errada");
    expect(await screen.findByText(/não abre este backup/)).toBeTruthy();

    importar.mockRejectedValueOnce(recusa("E_MALFORMED"));
    fireEvent.click(await screen.findByRole("button", { name: /Escolher o arquivo e restaurar/ }));
    expect(await screen.findByText(/não é um backup de identidade/)).toBeTruthy();

    importar.mockRejectedValueOnce(recusa("E_CANCELLED"));
    fireEvent.change(screen.getByLabelText("Frase secreta do backup"), { target: { value: "outra" } });
    fireEvent.click(await screen.findByRole("button", { name: /Escolher o arquivo e restaurar/ }));
    await vi.waitFor(() => expect(importar).toHaveBeenCalledTimes(3));
    expect(screen.queryByText(/não abre este backup|não é um backup/)).toBeNull();
  });

  it("L-2: o portão aparece no import, e o aceite refaz o IMPORT com a mesma frase", async () => {
    importar.mockRejectedValueOnce(recusa("E_KEYSTORE_INSECURE")).mockResolvedValueOnce({ communities: 0 });
    aceitar.mockResolvedValue(undefined);
    render(<OnboardingScreen />);
    abrirRestaurar("frase do cofre");
    const caixa = await screen.findByLabelText("Entendo os riscos e quero restaurar a identidade assim mesmo.");
    fireEvent.click(caixa);
    fireEvent.click(screen.getByRole("button", { name: "Aceitar e continuar" }));
    await vi.waitFor(() => expect(importar).toHaveBeenCalledTimes(2));
    expect(importar).toHaveBeenLastCalledWith("frase do cofre");
    expect(aceitar).toHaveBeenCalledTimes(1);
    expect(criar).not.toHaveBeenCalled();
  });
});
