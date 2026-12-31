// @vitest-environment jsdom
/**
 * Apertar para falar — soltar a tecla fecha o microfone, qualquer que seja o caractere que ela
 * produz na hora de soltar. `event.key` muda com Shift e Caps Lock ("v" abre, "V" solta), e o
 * microfone ficava aberto sem a pessoa saber.
 *
 * E a tecla que não escreve vale também com o cursor num campo: todas eram ignoradas ali, e quem
 * digitava durante a chamada não conseguia falar.
 */
import { cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettingsStore } from "../../../store/settingsStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { useFocoAoDigitar, usePushToTalk } from "../shellHooks";

const aplicar = vi.fn();
const inicial = useVoiceStore.getState();
let tela: { unmount: () => void };
beforeEach(() => {
  aplicar.mockReset();
  useVoiceStore.setState({ aplicarPTT: aplicar });
  useSettingsStore.setState({ pttAtivo: true, pttTecla: "v" });
  tela = renderHook(() => usePushToTalk());
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.useRealTimers();
  useVoiceStore.setState(inicial, true);
  useSettingsStore.setState(useSettingsStore.getInitialState());
});

it("digitar no fundo retoma a conversa sem interceptar a tecla de falar, atalhos ou outro campo", () => {
  renderHook(() => useFocoAoDigitar());
  document.body.innerHTML = '<section><textarea data-compositor></textarea></section><input type="search">';
  const campo = document.querySelector("textarea")!;
  vi.spyOn(campo, "getClientRects").mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  fireEvent.keyDown(document.body, { key: "v", code: "KeyV" });
  expect(aplicar).toHaveBeenLastCalledWith(true);
  fireEvent.keyUp(document.body, { key: "v", code: "KeyV" });
  fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
  expect(document.activeElement).toBe(document.body);
  aplicar.mockClear();
  expect(fireEvent.keyDown(document.body, { key: "v", code: "KeyV", ctrlKey: true })).toBe(true);
  expect(document.activeElement).toBe(campo);
  expect(aplicar).not.toHaveBeenCalled();
  const busca = document.querySelector("input")!;
  busca.focus();
  fireEvent.keyDown(busca, { key: "a" });
  fireEvent.keyDown(busca, { key: "v", code: "KeyV", ctrlKey: true });
  expect(document.activeElement).toBe(busca);
  busca.blur();
  campo.parentElement!.setAttribute("inert", "");
  fireEvent.keyDown(document.body, { key: "a" });
  expect(document.activeElement).toBe(document.body);
  campo.parentElement!.removeAttribute("inert");
  fireEvent.keyDown(document.body, { key: "a" });
  expect(document.activeElement).toBe(campo);
});

it("solta com Shift apertado: fecha", () => {
  fireEvent.keyDown(window, { key: "v", code: "KeyV" });
  expect(aplicar).toHaveBeenLastCalledWith(true);
  fireEvent.keyUp(window, { key: "V", code: "KeyV", shiftKey: true });
  expect(aplicar).toHaveBeenLastCalledWith(false);
});

it("com Caps Lock a mesma tecla continua abrindo", () => {
  fireEvent.keyDown(window, { key: "V", code: "KeyV" });
  expect(aplicar).toHaveBeenLastCalledWith(true);
});

it("soltar outra tecla não fecha o que esta abriu", () => {
  fireEvent.keyDown(window, { key: "v", code: "KeyV" });
  fireEvent.keyUp(window, { key: "Shift", code: "ShiftLeft" });
  expect(aplicar).toHaveBeenCalledTimes(1);
});

it("sair do shell com a tecla apertada fecha: ninguém veria ela ser solta", () => {
  fireEvent.keyDown(window, { key: "v", code: "KeyV" });
  tela.unmount();
  expect(aplicar).toHaveBeenLastCalledWith(false);
});

describe("com o foco num campo", () => {
  function campo(html: string): HTMLElement {
    document.body.innerHTML = html;
    const alvo = document.body.firstElementChild as HTMLElement;
    alvo.focus();
    return alvo;
  }
  const falarCom = (pttTecla: string) => useSettingsStore.setState({ pttTecla });

  it.each(["<textarea></textarea>", "<input />"])("a que não escreve abre e fecha em %s", (html) => {
    falarCom("F2");
    const alvo = campo(html);
    fireEvent.keyDown(alvo, { key: "F2", code: "F2" });
    expect(aplicar).toHaveBeenLastCalledWith(true);
    fireEvent.keyUp(alvo, { key: "F2", code: "F2" });
    expect(aplicar).toHaveBeenLastCalledWith(false);
  });

  it.each(["v", " ", "Enter", "ArrowLeft", "Shift"])("%j é do texto: não abre, e o campo a recebe", (key) => {
    falarCom(key);
    // `true`: ninguém chamou `preventDefault`.
    expect(fireEvent.keyDown(campo("<textarea></textarea>"), { key, code: "Tecla" })).toBe(true);
    expect(aplicar).not.toHaveBeenCalled();
  });

  it("Ctrl+C copia sem abrir o microfone", () => {
    vi.useFakeTimers();
    falarCom("Control");
    const alvo = campo("<textarea></textarea>");
    expect(fireEvent.keyDown(alvo, { key: "Control", code: "ControlLeft", ctrlKey: true })).toBe(true);
    vi.advanceTimersByTime(120);
    expect(fireEvent.keyDown(alvo, { key: "c", code: "KeyC", ctrlKey: true })).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(aplicar).not.toHaveBeenCalled();
  });

  it("Ctrl segurado é fala, e fecha ao soltar", () => {
    vi.useFakeTimers();
    falarCom("Control");
    const alvo = campo("<textarea></textarea>");
    fireEvent.keyDown(alvo, { key: "Control", code: "ControlLeft", ctrlKey: true });
    vi.advanceTimersByTime(60);
    fireEvent.keyDown(alvo, { key: "Control", code: "ControlLeft", ctrlKey: true, repeat: true });
    vi.advanceTimersByTime(200);
    expect(aplicar.mock.calls).toEqual([[true]]);
    fireEvent.keyUp(alvo, { key: "Control", code: "ControlLeft" });
    expect(aplicar).toHaveBeenLastCalledWith(false);
  });

  it("perder a janela antes de abrir não deixa o microfone aberto depois", () => {
    vi.useFakeTimers();
    falarCom("Alt");
    fireEvent.keyDown(campo("<textarea></textarea>"), { key: "Alt", code: "AltLeft", altKey: true });
    fireEvent.blur(window);
    vi.advanceTimersByTime(1000);
    expect(aplicar).not.toHaveBeenCalledWith(true);
  });

  it("um controle de volume em foco não escreve: a letra abre, e a seta é dele", () => {
    const volume = campo('<input type="range" />');
    fireEvent.keyDown(volume, { key: "v", code: "KeyV" });
    expect(aplicar).toHaveBeenLastCalledWith(true);
    aplicar.mockReset();
    falarCom("ArrowLeft");
    expect(fireEvent.keyDown(volume, { key: "ArrowLeft", code: "ArrowLeft" })).toBe(true);
    expect(aplicar).not.toHaveBeenCalled();
  });
});
