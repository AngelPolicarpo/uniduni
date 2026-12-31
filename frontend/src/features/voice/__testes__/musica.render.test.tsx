// @vitest-environment jsdom
/** `frontend.md` 2.3 e U-32 — o painel do Modo Música diz o que está acontecendo com a música. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../testes/dialogoJsdom";

import { useVoiceStore } from "../../../store/voiceStore";
import { MusicaQuickControls } from "../MusicaQuickControls";
import { VoiceControlBar } from "../VoiceControlBar";

vi.mock("../../../live/gravacao", async importOriginal => ({
  ...await importOriginal<typeof import("../../../live/gravacao")>(),
  gravacaoSuportada: () => true,
}));

const inicial = useVoiceStore.getState();
afterEach(() => {
  cleanup();
  useVoiceStore.setState(inicial, true);
});

it("abre os ajustes acima da barra e oferece três destinos quando o reverb está ligado", () => {
  useVoiceStore.setState({ musicaAtiva: true, reverb: { ligado: false, alvo: "voz", intensidade: 25 } });
  render(<MusicaQuickControls />);
  const abrir = screen.getByRole("button", { name: "Ajustes do Modo Música" });
  expect(screen.queryByRole("switch")).toBeNull();
  abrir.focus();
  fireEvent.click(abrir);
  expect(screen.queryByRole("radio")).toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: "Reverb" }));
  for (const [name, alvo] of [["Música", "musica"], ["Voz e música", "ambas"], ["Voz", "voz"]]) {
    fireEvent.click(screen.getByRole("radio", { name }));
    expect(useVoiceStore.getState().reverb).toMatchObject({ ligado: true, alvo });
  }
  fireEvent.change(screen.getByRole("slider", { name: "Intensidade" }), { target: { value: "45" } });
  expect(useVoiceStore.getState().reverb.intensidade).toBe(45);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(abrir);
  expect(abrir.getAttribute("aria-description")).toContain("45%");
  fireEvent.click(abrir);
  expect((screen.getByRole("radio", { name: "Voz" }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Fechar ajustes" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each([true, false])("a seta só abre os ajustes e permite voltar ao nível original (tocando = %s)", (ativa) => {
  const toggleMusica = vi.fn();
  useVoiceStore.setState({ musicaAtiva: ativa, toggleMusica });
  render(<MusicaQuickControls />);
  expect(screen.queryByRole("slider")).toBeNull();
  const seta = screen.getByRole("button", { name: "Ajustes do Modo Música" });
  fireEvent.click(seta);
  expect(seta.getAttribute("aria-expanded")).toBe("true");
  expect(screen.queryByRole("switch", { name: /microfone/i })).toBeNull();
  const slider = screen.getByRole("slider", { name: "Volume da música" });
  fireEvent.change(slider, { target: { value: "240" } });
  expect(useVoiceStore.getState().musicaVolume).toBe(240);
  expect(slider.getAttribute("aria-valuetext")).toBe("240%");
  fireEvent.click(screen.getByRole("button", { name: "Voltar a 100%" }));
  expect(useVoiceStore.getState().musicaVolume).toBe(100);
  fireEvent.click(seta);
  expect(screen.queryByRole("slider")).toBeNull();
  expect(toggleMusica).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: ativa ? "Desligar Modo Música" : /^Modo Música/ }));
  expect(toggleMusica).toHaveBeenCalledOnce();
});

it.each([false, true])("no karaokê os ajustes continuam acessíveis enquanto aguardo a vez (compacta = %s)", compacta => {
  const toggleMusica = vi.fn();
  const fila = { channelId: "canal", open: true, items: [], turn: null };
  useVoiceStore.setState({ toggleMusica, localId: "eu", fila });
  const { rerender } = render(<MusicaQuickControls karaoke compacta={compacta} />);
  const botao = screen.getByRole("button", { name: compacta ? "Música" : /^Modo Música/ });
  expect(botao.getAttribute("aria-disabled")).toBe("true");
  expect(botao.getAttribute("aria-description")).toContain("quando for a sua vez");
  fireEvent.click(botao);
  expect(toggleMusica).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Ajustes do Modo Música" }));
  expect(screen.getByRole("slider", { name: "Volume da música" })).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  useVoiceStore.setState({ fila: { ...fila, turn: { keyHex: "eu", endsAt: Date.now() + 30_000 } } });
  rerender(<MusicaQuickControls karaoke compacta={compacta} />);
  expect(botao.hasAttribute("aria-disabled")).toBe(false);
  expect(botao.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(botao);
  expect(toggleMusica).toHaveBeenCalledOnce();
});

describe("a música que o host cala", () => {
  it.each([
    [false, "Tocando música"],
    [true, "Ninguém ouve a música agora"],
  ])("imposição do host: %s", (mudoImposto, frase) => {
    useVoiceStore.setState({ musicaAtiva: true, mudoImposto });
    render(<MusicaQuickControls />);
    expect(screen.getByText(frase)).toBeTruthy();
  });
});

it("quem perde a permissão no meio da música ainda encontra onde pará-la", () => {
  useVoiceStore.setState({ musicaAtiva: true });
  render(
    <VoiceControlBar
      channel={{ id: "ch", communityId: "c1", name: "Sala", type: "voice", categoryId: "k" } as never}
      local={undefined}
      canShareScreen={false}
      sharing={false}
      onChooseSource={() => undefined}
      onLeave={() => undefined}
    />,
  );
  expect(screen.getByRole("button", { name: "Desligar Modo Música" })).toBeTruthy();
});

/** §17.5 item 1 — `music.start` cobra a permissão da tela, e ação que ela não autoriza não aparece (§15). */
it.each([true, false])("quem pode compartilhar a tela vê o Modo Música na barra (%s), e só quem pode", (pode) => {
  render(
    <VoiceControlBar
      channel={{ id: "ch", communityId: "c1", name: "Sala", type: "voice", categoryId: "k" } as never}
      local={undefined}
      canShareScreen={pode}
      sharing={false}
      onChooseSource={() => undefined}
      onLeave={() => undefined}
    />,
  );
  expect(screen.queryByRole("button", { name: /^Modo Música/ }) !== null).toBe(pode);
  expect(screen.queryByRole("button", { name: "Ajustes do Modo Música" }) !== null).toBe(pode);
});

it.each(["free", "admins", "queue"])("a ordem de leitura e do teclado prioriza as ações de %s", (modo) => {
  render(
    <VoiceControlBar
      channel={{ id: "ch", communityId: "c1", name: "Sala", type: "voice", categoryId: "k", speechMode: modo } as never}
      local={undefined}
      canShareScreen
      sharing={false}
      onChooseSource={() => undefined}
      onLeave={() => undefined}
    />,
  );
  const nomes = screen.getAllByRole("button").map(b => b.getAttribute("aria-label") ?? b.textContent);
  const imagem = ["Ligar câmera", "Compartilhar tela"];
  const som = ["Modo Música (áudio do computador)", "Ajustes do Modo Música", "Gravar a chamada neste computador"];
  const ordem = modo === "queue" ? [...som, ...imagem] : [...imagem, ...som];
  expect(nomes).toEqual([...ordem, "Sair da chamada"]);
});
