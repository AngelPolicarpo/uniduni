// @vitest-environment jsdom
/**
 * U-01 (emenda de 2026-12-08) — "Fazer backup da identidade". A regra da frase é pura e mora em
 * `fraseDoBackup.ts`; o que se prende aqui é a ligação dela ao comando: frase curta ou
 * confirmação diferente não chegam ao `identity.export`, a válida chega exatamente como foi
 * digitada, e desistir da caixa do sistema (`E_CANCELLED`) não vira aviso.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../testes/dialogoJsdom";

vi.mock("../../../ipc/api", () => ({
  api: { identityExport: vi.fn() },
}));

import { api } from "../../../ipc/api";
import { IpcCommandError } from "../../../ipc/frames";
import { useToastStore } from "../../../store/toastStore";
import { BackupDaIdentidadeModal } from "../BackupDaIdentidadeModal";
import {
  FRASE_MINIMA_CP,
  TEXTO_BACKUP_DOIS_COMPUTADORES,
  TEXTO_BACKUP_SEM_RECUPERACAO,
  validarFraseDoBackup,
} from "../fraseDoBackup";

const exportar = vi.mocked(api.identityExport);

function preencher(frase: string, confirmacao: string) {
  fireEvent.change(screen.getByLabelText("Frase secreta"), { target: { value: frase } });
  fireEvent.change(screen.getByLabelText("Repita a frase secreta"), { target: { value: confirmacao } });
  fireEvent.click(screen.getByRole("button", { name: "Salvar backup" }));
}

describe("validarFraseDoBackup", () => {
  it("conta code points, não unidades UTF-16", () => {
    // Quatro emojis são 8 unidades UTF-16 e 4 code points: curtos demais.
    expect(validarFraseDoBackup("😀😀😀😀", "😀😀😀😀")?.campo).toBe("frase");
    expect(validarFraseDoBackup("😀".repeat(FRASE_MINIMA_CP), "😀".repeat(FRASE_MINIMA_CP))).toBeUndefined();
  });

  it("tamanho primeiro, confirmação depois", () => {
    expect(validarFraseDoBackup("curta", "outra")?.campo).toBe("frase");
    expect(validarFraseDoBackup("frase longa o bastante", "frase longa o bastantE")?.campo).toBe("confirmacao");
    expect(validarFraseDoBackup("frase longa o bastante", "frase longa o bastante")).toBeUndefined();
  });
});

describe("BackupDaIdentidadeModal", () => {
  beforeEach(() => {
    exportar.mockReset();
    useToastStore.setState({ toasts: [] } as never);
  });
  afterEach(cleanup);

  it("mostra os dois textos obrigatórios de U-01", () => {
    render(<BackupDaIdentidadeModal onClose={() => {}} />);
    expect(screen.getByText(TEXTO_BACKUP_SEM_RECUPERACAO)).toBeTruthy();
    expect(screen.getByText(TEXTO_BACKUP_DOIS_COMPUTADORES)).toBeTruthy();
  });

  it("frase curta ou confirmação diferente não chegam ao comando", async () => {
    render(<BackupDaIdentidadeModal onClose={() => {}} />);
    preencher("curta", "curta");
    expect(await screen.findByText(/pelo menos 8 caracteres/)).toBeTruthy();
    preencher("frase longa o bastante", "frase longa diferente");
    expect(await screen.findByText("As duas frases não são iguais.")).toBeTruthy();
    expect(exportar).not.toHaveBeenCalled();
  });

  it("a frase válida vai ao identity.export como foi digitada, e o modal fecha com aviso", async () => {
    exportar.mockResolvedValue({});
    const fechar = vi.fn();
    render(<BackupDaIdentidadeModal onClose={fechar} />);
    preencher("  frase com espaços  ", "  frase com espaços  ");
    await vi.waitFor(() => expect(fechar).toHaveBeenCalled());
    expect(exportar).toHaveBeenCalledWith("  frase com espaços  ");
    expect(useToastStore.getState().toasts.map((t) => t.message)).toContain("Backup da identidade salvo");
  });

  it("desistir da caixa do sistema não vira aviso; outra recusa aparece em português", async () => {
    exportar.mockRejectedValueOnce(new IpcCommandError({ code: "E_CANCELLED", message: "" }));
    const fechar = vi.fn();
    render(<BackupDaIdentidadeModal onClose={fechar} />);
    preencher("frase longa o bastante", "frase longa o bastante");
    await vi.waitFor(() => expect(exportar).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fechar).not.toHaveBeenCalled();

    exportar.mockRejectedValueOnce(new IpcCommandError({ code: "E_STORAGE_FULL", message: "" }));
    fireEvent.click(await screen.findByRole("button", { name: "Salvar backup" }));
    expect((await screen.findByRole("alert")).textContent).toContain("espaço em disco");
  });
});
