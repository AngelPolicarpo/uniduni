// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";
import type { CaptureSource } from "../../../ipc/bridge";
import { ShareSourceModal } from "../ShareSourceModal";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function fonte(kind: CaptureSource["kind"], name: string): CaptureSource {
  return { id: kind + ":1", kind, name, thumbnail: null, appIcon: null, displayId: null };
}

it("ignora uma lista de telas que chega depois de mudar para janelas", async () => {
  let concluir!: (fontes: CaptureSource[]) => void;
  const telas = new Promise<CaptureSource[]>((resolve) => { concluir = resolve; });
  const listar = vi.fn(({ kind }: { kind: CaptureSource["kind"] }) =>
    kind === "screen" ? telas : Promise.resolve([fonte("window", "Editor")]),
  );
  vi.stubGlobal("electron", {
    captureSupport: async () => ({ systemPicker: false, platform: "linux", screen: true, window: false, excludesOwnAudio: true }),
    listCaptureSources: listar,
  });
  const compartilhar = vi.fn();
  render(<ShareSourceModal onSelect={compartilhar} onClose={vi.fn()} />);
  await waitFor(() => expect(listar).toHaveBeenCalledWith({ kind: "screen" }));
  fireEvent.keyDown(screen.getByRole("tab", { name: "Tela inteira" }), { key: "ArrowRight" });
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Uma janela" }));
  const editor = await screen.findByRole("radio", { name: "Editor" });
  fireEvent.click(editor);
  await act(async () => concluir([fonte("screen", "Monitor")]));
  expect(screen.queryByRole("radio", { name: "Monitor" })).toBeNull();
  expect(editor.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Compartilhar" }));
  expect(compartilhar).toHaveBeenCalledWith({
    kind: "window", quality: "balanced", sourceId: "window:1", audio: false,
  });
});

it.each(["ausente", "incompleta"])("usa o navegador com a ponte do Electron %s", (estado) => {
  const listar = vi.fn();
  vi.stubGlobal("electron", estado === "ausente" ? undefined : { listCaptureSources: listar });
  const compartilhar = vi.fn();
  render(<ShareSourceModal onSelect={compartilhar} onClose={vi.fn()} />);
  expect(screen.getByText(/O navegador vai pedir/)).toBeTruthy();
  expect(listar).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Compartilhar" }));
  expect(compartilhar).toHaveBeenCalledWith({
    kind: "screen", quality: "balanced", sourceId: null, audio: false,
  });
});

it("no Windows, a janela não oferece som e diz por quê; a tela inteira oferece", async () => {
  vi.stubGlobal("electron", {
    captureSupport: async () => ({ systemPicker: false, platform: "win32", screen: true, window: false, excludesOwnAudio: true }),
    listCaptureSources: async ({ kind }: { kind: CaptureSource["kind"] }) => [fonte(kind, "Fonte")],
  });
  const compartilhar = vi.fn();
  render(<ShareSourceModal onSelect={compartilhar} onClose={vi.fn()} />);
  const daTela = await screen.findByRole("switch", { name: /áudio do sistema/ });
  await waitFor(() => expect(daTela.hasAttribute("disabled")).toBe(false));
  fireEvent.click(daTela);

  fireEvent.click(screen.getByRole("tab", { name: "Uma janela" }));
  const daJanela = screen.getByRole("switch", { name: /áudio da janela/ });
  expect(daJanela.hasAttribute("disabled")).toBe(true);
  expect(screen.getByText(/use Tela inteira/)).toBeTruthy();
  expect(screen.queryByText(/Só o som do aplicativo/)).toBeNull();

  fireEvent.click(await screen.findByRole("radio", { name: "Fonte" }));
  fireEvent.click(screen.getByRole("button", { name: "Compartilhar" }));
  expect(compartilhar).toHaveBeenCalledWith({
    kind: "window", quality: "balanced", sourceId: "window:1", audio: false,
  });
});

it.each([
  [true, /sem o áudio do Uniduni/],
  [false, /não consegue separar o áudio/],
  [undefined, /não consegue separar o áudio/],
])("o som do sistema diz se leva as vozes da chamada (excludesOwnAudio %s)", async (excludesOwnAudio, frase) => {
  vi.stubGlobal("electron", {
    captureSupport: async () => ({ systemPicker: false, platform: "win32", screen: true, window: false, excludesOwnAudio }),
    listCaptureSources: async ({ kind }: { kind: CaptureSource["kind"] }) => [fonte(kind, "Fonte")],
  });
  render(<ShareSourceModal onSelect={vi.fn()} onClose={vi.fn()} />);
  await screen.findByRole("radio", { name: "Fonte" });
  expect(screen.getByText(frase)).toBeTruthy();
  expect(screen.getByRole("switch", { name: /áudio do sistema/ }).hasAttribute("disabled")).toBe(!excludesOwnAudio);
});
