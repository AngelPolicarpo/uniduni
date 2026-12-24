// @vitest-environment jsdom
/** `frontend.md` 2.3 e U-32 — o painel do Modo Música diz o que está acontecendo com a música. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useVoiceStore } from "../../../store/voiceStore";
import { MusicaQuickControls } from "../MusicaQuickControls";
import { VoiceControlBar } from "../VoiceControlBar";

const inicial = useVoiceStore.getState();
afterEach(() => {
  cleanup();
  useVoiceStore.setState(inicial, true);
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
      podeTransmitir
      canShareScreen={false}
      sharing={false}
      onChooseSource={() => undefined}
      onLeave={() => undefined}
    />,
  );
  expect(screen.getByRole("button", { name: /Modo Música/ })).toBeTruthy();
});

/** §17.5 item 1 — `music.start` cobra a permissão da tela, e ação que ela não autoriza não aparece (§15). */
it.each([true, false])("quem pode compartilhar a tela vê o Modo Música na barra (%s), e só quem pode", (pode) => {
  render(
    <VoiceControlBar
      channel={{ id: "ch", communityId: "c1", name: "Sala", type: "voice", categoryId: "k" } as never}
      local={undefined}
      podeTransmitir
      canShareScreen={pode}
      sharing={false}
      onChooseSource={() => undefined}
      onLeave={() => undefined}
    />,
  );
  expect(screen.queryByRole("button", { name: /Modo Música/ }) !== null).toBe(pode);
});
