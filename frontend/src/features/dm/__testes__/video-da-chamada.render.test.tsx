// @vitest-environment jsdom
/**
 * As imagens de uma chamada de dois (§17.2, §31.15): a tela no palco e as câmeras ao lado, um `<video>` por imagem, e o som
 * da tela na saída e no volume que valem neste computador.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

const imagens = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../../live/telaStreams", async (original) => ({
  ...(await original<typeof import("../../../live/telaStreams")>()),
  telaRecebida: () => imagens.get("tela dela") ?? null,
  telaDoApresentador: () => imagens.get("minha tela") ?? null,
}));
vi.mock("../../../live/cameraStreams", async (original) => ({
  ...(await original<typeof import("../../../live/cameraStreams")>()),
  cameraRecebida: () => imagens.get("câmera dela") ?? null,
  cameraLocal: () => imagens.get("minha câmera") ?? null,
}));

import { useDmCallStore } from "../../../store/dmCallStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { useVoiceStore } from "../../../store/voiceStore";
import { DmVideoPanel } from "../DmVideoPanel";

const peer = { key: "bb".repeat(32), displayName: "Bia", handle: "@bia", avatarColor: 3 };
const inicial = [useDmCallStore, useSettingsStore, useVoiceStore].map((s) => [s, s.getState()] as const);
let tocou: ReturnType<typeof vi.fn>;
const saidas = new Map<Element, string>();

beforeEach(() => {
  for (const [s, estado] of inicial) (s.setState as (e: unknown, troca: true) => void)(estado, true);
  for (const nome of ["tela dela", "minha tela", "câmera dela", "minha câmera"]) imagens.set(nome, { nome });
  tocou = vi.fn(async () => undefined);
  HTMLMediaElement.prototype.play = tocou as never;
  saidas.clear();
  Object.defineProperty(HTMLMediaElement.prototype, "sinkId", { configurable: true, get(this: Element) { return saidas.get(this) ?? ""; } });
  Object.defineProperty(HTMLMediaElement.prototype, "setSinkId", {
    configurable: true,
    value: async function (this: Element, id: string) { saidas.set(this, id); },
  });
});
afterEach(cleanup);

const abre = (estado: object) => {
  useDmCallStore.setState({ conversationId: "c", estado: "na-chamada", ...estado });
  render(<DmVideoPanel peer={peer} nomeDoPar="Bia" />);
};
const video = (nome: string) => screen.getByLabelText(nome) as HTMLVideoElement;
const videos = () => [...document.querySelectorAll("video")];
const mostra = (v: HTMLVideoElement) => (v.srcObject as unknown as { nome: string } | null)?.nome ?? null;
const palco = () => video("Tela de Bia").closest("div.fixed");

describe("o que aparece", () => {
  it("uma chamada só de voz não ocupa a conversa", () => {
    abre({});
    expect(document.body.textContent).toBe("");
  });

  it("cada imagem tem um vídeo, com o que é e de quem", () => {
    abre({ cameraLigada: true, parComCamera: true, parComTela: true });
    expect(videos().map((v) => [v.getAttribute("aria-label"), mostra(v)])).toEqual([
      ["Tela de Bia", "tela dela"],
      ["Câmera de Você", "minha câmera"],
      ["Câmera de Bia @bia", "câmera dela"],
    ]);
  });

  it("a tela dela vai para o palco, e a minha só quando a dela não está", () => {
    abre({ telaLigada: true });
    expect(mostra(video("Sua tela"))).toBe("minha tela");
    act(() => useDmCallStore.getState().telaDoPar(true));
    expect(screen.queryByLabelText("Sua tela")).toBeNull();
    expect(mostra(video("Tela de Bia"))).toBe("tela dela");
    act(() => useDmCallStore.getState().telaDoPar(false));
    expect(mostra(video("Sua tela"))).toBe("minha tela");
  });

  it("a imagem que recomeça troca no mesmo vídeo; a mesma não é posta de novo, para não piscar", () => {
    abre({ parComTela: true });
    const v = video("Tela de Bia");
    let postas = 0;
    let atual: unknown = v.srcObject;
    Object.defineProperty(v, "srcObject", { configurable: true, get: () => atual, set: (x) => { atual = x; postas++; } });
    const avisa = () => act(() => useDmCallStore.setState((s) => ({ videoSeq: s.videoSeq + 1 })));
    avisa();
    expect(postas).toBe(0);
    imagens.set("tela dela", { nome: "outra" });
    avisa();
    expect([video("Tela de Bia") === v, mostra(v), postas]).toEqual([true, "outra", 1]);
  });

  it("fechado o painel, nenhum vídeo segura a imagem", () => {
    abre({ parComTela: true, parComCamera: true });
    const antes = videos();
    cleanup();
    expect(antes.map((v) => v.srcObject)).toEqual([null, null]);
  });
});

describe("a tela cheia", () => {
  it("é o mesmo vídeo noutro lugar: um segundo tocaria o som duas vezes", () => {
    abre({ parComTela: true });
    const v = video("Tela de Bia");
    fireEvent.click(screen.getByRole("button", { name: "Ver em tela cheia" }));
    expect([palco() !== null, video("Tela de Bia") === v, videos().length, mostra(v)]).toEqual([true, true, 1, "tela dela"]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect([palco(), video("Tela de Bia") === v]).toEqual([null, true]);
    fireEvent.doubleClick(v);
    expect(palco()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reduzir" }));
    expect(palco()).toBeNull();
  });

  it("a próxima tela não abre cheia sozinha", () => {
    abre({ parComTela: true, parComCamera: true });
    fireEvent.click(screen.getByRole("button", { name: "Ver em tela cheia" }));
    act(() => useDmCallStore.getState().telaDoPar(false));
    act(() => useDmCallStore.getState().telaDoPar(true));
    expect(palco()).toBeNull();
  });
});

describe("o som", () => {
  it("ajusta a transmissão sem trocar o vídeo e fecha primeiro o controle em tela cheia", () => {
    abre({ parComTela: true });
    const v = video("Tela de Bia");
    const fonte = v.srcObject;
    fireEvent.doubleClick(v);
    fireEvent.click(screen.getByRole("button", { name: "Volume da transmissão de Bia" }));
    const controle = screen.getByRole("slider", { name: "Volume da transmissão" });
    expect(controle.getAttribute("max")).toBe("300");
    fireEvent.change(controle, { target: { value: "60" } });
    expect(v.volume).toBeCloseTo(0.6);
    fireEvent.click(screen.getByRole("button", { name: "Silenciar" }));
    expect([v.muted, v.volume]).toEqual([true, 0]);
    fireEvent.click(screen.getByRole("button", { name: "Reativar som" }));
    expect([v.muted, v.volume]).toEqual([false, 0.6]);
    fireEvent.keyDown(controle, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(palco()).not.toBeNull();
    expect(v.srcObject).toBe(fonte);
    act(() => useSettingsStore.setState({ outputVolume: 50 }));
    expect(v.volume).toBeCloseTo(0.3);
    act(() => useDmCallStore.getState().telaDoPar(false));
    act(() => useDmCallStore.getState().telaDoPar(true));
    expect(video("Tela de Bia").volume).toBeCloseTo(0.3);
  });

  it("só o da tela dela: a minha voltaria pelo microfone, e a voz toca à parte", () => {
    abre({ parComTela: true, cameraLigada: true, parComCamera: true });
    expect(videos().map((v) => v.muted)).toEqual([false, true, true]);
    act(() => useDmCallStore.getState().telaMudou(true));
    act(() => useDmCallStore.getState().telaDoPar(false));
    expect(video("Sua tela").muted).toBe(true);
  });

  it("segue o volume, a saída e o ensurdecer deste computador", () => {
    abre({ parComTela: true });
    const v = video("Tela de Bia");
    act(() => useSettingsStore.setState({ outputVolume: 40, outputId: "fone" }));
    expect([v.volume, saidas.get(v)]).toEqual([0.4, "fone"]);
    act(() => useVoiceStore.setState({ selfDeafened: true }));
    expect([v.muted, v.volume]).toEqual([true, 0]);
    act(() => useVoiceStore.setState({ selfDeafened: false }));
    expect([v.muted, v.volume]).toEqual([false, 0.4]);
  });
});
