// @vitest-environment jsdom
/**
 * A foto de perfil: para onde vai o foco depois de escolher a imagem, o arquivo que não abre, e
 * a recusa do núcleo dita em português.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import type { Identity } from "../../../domain/types";
import { IpcCommandError } from "../../../ipc/frames";
import { useIdentityStore } from "../../../store/identityStore";
import { useToastStore } from "../../../store/toastStore";
import { FotoDePerfilModal } from "../FotoDePerfilModal";

const abrirImagem = vi.fn();
beforeEach(() => {
  abrirImagem.mockReset();
  abrirImagem.mockResolvedValue({ width: 300, height: 200, close: vi.fn() });
  vi.stubGlobal("createImageBitmap", abrirImagem);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function escolher(nome: string) {
  fireEvent.change(screen.getByLabelText("Arquivo da foto"), { target: { files: [new File(["x"], nome)] } });
}

it("escolhida a imagem, o foco vai para o enquadramento", async () => {
  render(<FotoDePerfilModal onClose={vi.fn()} onSalvar={vi.fn()} />);
  screen.getByRole("button", { name: "Escolher imagem" }).focus();
  escolher("eu.png");
  const previa = await screen.findByRole("img", { name: /Prévia da foto/ });
  await waitFor(() => expect(document.activeElement).toBe(previa));
  expect(screen.getByRole("button", { name: "Salvar" }).hasAttribute("disabled")).toBe(false);
});

it("arquivo que não é imagem: diz o que serve e deixa escolher outra", async () => {
  abrirImagem.mockRejectedValue(new DOMException("", "InvalidStateError"));
  render(<FotoDePerfilModal onClose={vi.fn()} onSalvar={vi.fn()} />);
  escolher("contrato.pdf");
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Não foi possível abrir esta imagem. Use PNG, JPEG, WebP ou GIF.",
  );
  expect(screen.getByRole("button", { name: "Escolher imagem" })).toBeTruthy();
});

it("a recusa do núcleo sai em português, e o valor anterior volta", async () => {
  const eu = { id: "a".repeat(64), displayName: "Ana", handle: "k3f9-2mqa", avatarColor: "role-blue", publicKey: "a".repeat(64), presence: "online", createdAt: "" } as Identity;
  const recusar = () => Promise.reject(new IpcCommandError({ code: "E_STORAGE_FULL", message: "no space left on device" }));
  useIdentityStore.setState({ identity: eu });
  useIdentityStore.getState().configurarEscrita({ atualizar: recusar, definirPresenca: recusar });
  await act(async () => useIdentityStore.getState().updateIdentity({ displayName: "Bia" }));
  const avisos = useToastStore.getState().toasts.map((t) => t.message);
  expect(avisos).toContain("A alteração não foi salva. Faltou espaço em disco e a mudança não foi gravada.");
  expect(useIdentityStore.getState().identity?.displayName).toBe("Ana");
});
